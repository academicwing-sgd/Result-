import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Copy,
  Eye,
  GripVertical,
  Layers,
  Lock,
  Plus,
  Save,
  Send,
  Settings,
  Sliders,
  Trash2,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
  AuthUser,
  FormAssignmentConfig,
  FormBuilderCatalogs,
  FormConditionOperator,
  FormConditionRule,
  FormFieldConfig,
  FormFieldType,
  FormScopeLevel,
  FormSectionConfig,
  FormStatus,
  FormTemplateRecord,
} from '../../types/domain';
import { DynamicFormRunner } from './DynamicFormRunner';

interface DynamicFormBuilderProps {
  currentUser: AuthUser;
  catalogs: FormBuilderCatalogs;
  initialForm?: FormTemplateRecord | null;
  onBack: () => void;
  onSaved: (saved: FormTemplateRecord) => void;
}

const PALETTE_GROUPS: Array<{
  group: string;
  items: Array<{ type: FormFieldType; label: string; districtOnly?: boolean }>;
}> = [
  {
    group: 'Text & Numeric',
    items: [
      { type: 'SHORT_TEXT', label: 'Short Text' },
      { type: 'LONG_TEXT', label: 'Long Text' },
      { type: 'NUMBER', label: 'Number' },
      { type: 'EMAIL', label: 'Email' },
      { type: 'MOBILE', label: 'Mobile Number' },
    ],
  },
  {
    group: 'Dates & Choices',
    items: [
      { type: 'DATE', label: 'Date' },
      { type: 'TIME', label: 'Time' },
      { type: 'DATETIME', label: 'Date & Time' },
      { type: 'DROPDOWN', label: 'Dropdown' },
      { type: 'SINGLE_CHOICE', label: 'Single Choice' },
      { type: 'MULTIPLE_CHOICE', label: 'Multiple Choice' },
      { type: 'CHECKBOX', label: 'Checkbox' },
      { type: 'YES_NO', label: 'Yes / No' },
    ],
  },
  {
    group: 'Uploads & Academic',
    items: [
      { type: 'FILE_UPLOAD', label: 'File Upload' },
      { type: 'IMAGE_UPLOAD', label: 'Image Upload' },
      { type: 'COLLEGE_SELECT', label: 'College Selection', districtOnly: true },
      { type: 'TEACHER_SELECT', label: 'Teacher Selection' },
      { type: 'SUBJECT_SELECT', label: 'Subject Selection' },
      { type: 'CLASS_SELECT', label: 'Class Selection' },
    ],
  },
  {
    group: 'Layout & Guidance',
    items: [
      { type: 'SECTION_HEADING', label: 'Section Heading' },
      { type: 'INSTRUCTIONS', label: 'Instructions Block' },
    ],
  },
];

const CHOICE_FIELD_TYPES = new Set<FormFieldType>(['DROPDOWN', 'SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'CHECKBOX']);

const CONDITION_OPERATORS: Array<{ value: FormConditionOperator; label: string }> = [
  { value: 'equals', label: 'Equals' },
  { value: 'not_equals', label: 'Does Not Equal' },
  { value: 'contains', label: 'Contains' },
  { value: 'not_empty', label: 'Is Filled' },
  { value: 'empty', label: 'Is Empty' },
  { value: 'gt', label: 'Greater Than (>)' },
  { value: 'lt', label: 'Less Than (<)' },
];

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function slugKey(label: string, idx: number): string {
  const s = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return s || `question_${idx + 1}`;
}

export const DynamicFormBuilder: React.FC<DynamicFormBuilderProps> = ({
  currentUser,
  catalogs,
  initialForm = null,
  onBack,
  onSaved,
}) => {
  const scopeLevel: FormScopeLevel =
    initialForm?.scope_level || (currentUser.role === 'COLLEGE_CONTROLLER' ? 'COLLEGE' : 'DISTRICT');
  const ownerCollegeId = scopeLevel === 'COLLEGE' ? initialForm?.owner_college_id || currentUser.college_id : null;

  const [formId, setFormId] = useState<string | undefined>(initialForm?.form_id);
  const [formStatus, setFormStatus] = useState<FormStatus>(initialForm?.status || 'DRAFT');
  const [formVersion, setFormVersion] = useState<number>(initialForm?.version || 1);
  const [versionHistory, setVersionHistory] = useState(initialForm?.version_history || []);

  const [title, setTitle] = useState(initialForm?.title || '');
  const [description, setDescription] = useState(initialForm?.description || '');
  const [instructions, setInstructions] = useState(initialForm?.instructions || '');
  const [deadlineAt, setDeadlineAt] = useState(
    initialForm?.deadline_at ? initialForm.deadline_at.slice(0, 16) : ''
  );
  const [isMandatory, setIsMandatory] = useState(initialForm?.is_mandatory ?? true);
  const [allowMultiple, setAllowMultiple] = useState(initialForm?.allow_multiple_submissions ?? false);
  const [allowEditBeforeDeadline, setAllowEditBeforeDeadline] = useState(
    initialForm?.allow_edit_before_deadline ?? false
  );
  const [isMultipage, setIsMultipage] = useState(initialForm?.is_multipage ?? false);

  const [sections, setSections] = useState<FormSectionConfig[]>(
    initialForm?.sections && initialForm.sections.length > 0
      ? initialForm.sections
      : [{ section_id: 'sec_1', title: 'General Information', description: '', order: 0, is_repeatable: false, max_repeats: 10 }]
  );
  const [activeSectionId, setActiveSectionId] = useState<string>(
    initialForm?.sections?.[0]?.section_id || 'sec_1'
  );
  const [fields, setFields] = useState<FormFieldConfig[]>(initialForm?.fields || []);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(
    initialForm?.fields?.[0]?.field_id || null
  );

  // Assignments state
  const initAssignMode = (() => {
    const a = initialForm?.assignments || [];
    if (scopeLevel === 'DISTRICT') {
      return a.some((x) => x.target_type === 'COLLEGES') ? 'SELECTED' : 'ALL';
    }
    return a.some((x) => x.target_type === 'USERS') ? 'SELECTED' : 'ALL';
  })();
  const [assignMode, setAssignMode] = useState<'ALL' | 'SELECTED'>(initAssignMode);
  const [selectedCollegeIds, setSelectedCollegeIds] = useState<string[]>(
    (initialForm?.assignments || [])
      .filter((a) => a.target_type === 'COLLEGES' && a.target_college_id)
      .map((a) => String(a.target_college_id))
  );
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(
    (initialForm?.assignments || [])
      .filter((a) => a.target_type === 'USERS' && a.target_user_id)
      .map((a) => String(a.target_user_id))
  );

  const [activeTab, setActiveTab] = useState<'builder' | 'distribution' | 'preview'>('builder');
  const [dragFieldId, setDragFieldId] = useState<string | null>(null);
  const [dragPaletteType, setDragPaletteType] = useState<FormFieldType | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [targetSearch, setTargetSearch] = useState('');

  const selectedField = useMemo(
    () => fields.find((f) => f.field_id === selectedFieldId) || null,
    [fields, selectedFieldId]
  );

  const addFieldOfType = (ftype: FormFieldType, targetSectionId?: string, insertIndex?: number) => {
    if (scopeLevel === 'COLLEGE' && ftype === 'COLLEGE_SELECT') return;
    const paletteItem = PALETTE_GROUPS.flatMap((g) => g.items).find((i) => i.type === ftype);
    const baseLabel = paletteItem ? paletteItem.label : ftype;
    const nextIdx = fields.length;
    const newId = makeId('FLD');
    const secId = targetSectionId || activeSectionId || sections[0].section_id;

    let candidateKey = slugKey(baseLabel, nextIdx);
    const existingKeys = new Set(fields.map((f) => f.field_key));
    let suffix = 2;
    while (existingKeys.has(candidateKey)) {
      candidateKey = `${slugKey(baseLabel, nextIdx)}_${suffix++}`;
    }

    const newField: FormFieldConfig = {
      field_id: newId,
      section_id: secId,
      field_order: nextIdx,
      field_key: candidateKey,
      label: `${baseLabel} ${nextIdx + 1}`,
      field_type: ftype,
      placeholder: '',
      help_text: '',
      default_value: '',
      is_required: false,
      options: CHOICE_FIELD_TYPES.has(ftype)
        ? ftype === 'CHECKBOX'
          ? ['Option 1']
          : ['Option 1', 'Option 2']
        : [],
      validation: {},
      conditional: {},
    };

    setFields((prev) => {
      const next = [...prev];
      if (insertIndex !== undefined && insertIndex >= 0 && insertIndex <= next.length) {
        next.splice(insertIndex, 0, newField);
      } else {
        next.push(newField);
      }
      return next.map((f, idx) => ({ ...f, field_order: idx }));
    });
    setSelectedFieldId(newId);
  };

  const updateSelectedField = (patch: Partial<FormFieldConfig>) => {
    if (!selectedFieldId) return;
    setFields((prev) =>
      prev.map((f) => (f.field_id === selectedFieldId ? { ...f, ...patch } : f))
    );
  };

  const duplicateField = (field: FormFieldConfig) => {
    const newId = makeId('FLD');
    const copy: FormFieldConfig = {
      ...JSON.parse(JSON.stringify(field)),
      field_id: newId,
      field_key: `${field.field_key}_copy_${Math.floor(Math.random() * 90 + 10)}`,
      label: `${field.label} (Copy)`,
    };
    setFields((prev) => {
      const idx = prev.findIndex((f) => f.field_id === field.field_id);
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next.map((f, i) => ({ ...f, field_order: i }));
    });
    setSelectedFieldId(newId);
  };

  const deleteField = (fieldId: string) => {
    setFields((prev) => {
      const next = prev.filter((f) => f.field_id !== fieldId).map((f, i) => ({ ...f, field_order: i }));
      if (selectedFieldId === fieldId) {
        setSelectedFieldId(next[0]?.field_id || null);
      }
      return next;
    });
  };

  const moveField = (fieldId: string, delta: -1 | 1) => {
    setFields((prev) => {
      const idx = prev.findIndex((f) => f.field_id === fieldId);
      if (idx === -1) return prev;
      const targetIdx = idx + delta;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(targetIdx, 0, item);
      return next.map((f, i) => ({ ...f, field_order: i }));
    });
  };

  const handleCanvasDropOnField = (targetFieldId: string) => {
    if (dragPaletteType) {
      const targetIdx = fields.findIndex((f) => f.field_id === targetFieldId);
      const targetField = fields[targetIdx];
      addFieldOfType(dragPaletteType, targetField?.section_id, targetIdx >= 0 ? targetIdx : undefined);
      setDragPaletteType(null);
      return;
    }
    if (!dragFieldId || dragFieldId === targetFieldId) return;
    setFields((prev) => {
      const fromIdx = prev.findIndex((f) => f.field_id === dragFieldId);
      const toIdx = prev.findIndex((f) => f.field_id === targetFieldId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      moved.section_id = next[toIdx]?.section_id || moved.section_id;
      next.splice(toIdx, 0, moved);
      return next.map((f, i) => ({ ...f, field_order: i }));
    });
    setDragFieldId(null);
  };

  const addSection = () => {
    const newId = `sec_${sections.length + 1}_${Math.random().toString(36).slice(2, 5)}`;
    setSections((prev) => [
      ...prev,
      {
        section_id: newId,
        title: `Section ${prev.length + 1}`,
        description: '',
        order: prev.length,
        is_repeatable: false,
        max_repeats: 10,
      },
    ]);
    setActiveSectionId(newId);
  };

  const removeSection = (secId: string) => {
    if (sections.length <= 1) return;
    const fallbackId = sections.find((s) => s.section_id !== secId)!.section_id;
    setSections((prev) => prev.filter((s) => s.section_id !== secId).map((s, idx) => ({ ...s, order: idx })));
    setFields((prev) => prev.map((f) => (f.section_id === secId ? { ...f, section_id: fallbackId } : f)));
    if (activeSectionId === secId) setActiveSectionId(fallbackId);
  };

  const buildAssignmentsPayload = (): FormAssignmentConfig[] => {
    if (scopeLevel === 'DISTRICT') {
      if (assignMode === 'ALL') return [{ target_type: 'ALL_COLLEGES' }];
      return selectedCollegeIds.map((cid) => ({ target_type: 'COLLEGES', target_college_id: cid }));
    }
    if (assignMode === 'ALL') return [{ target_type: 'ALL_COLLEGE_TEACHERS', target_college_id: ownerCollegeId }];
    return selectedUserIds.map((uid) => ({
      target_type: 'USERS',
      target_college_id: ownerCollegeId,
      target_user_id: uid,
    }));
  };

  const handleSave = async (publishNow = false) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (!title.trim()) {
      setErrorMsg('Please enter a Form Title before saving.');
      return;
    }
    if (fields.length === 0) {
      setErrorMsg('Add at least one field to the form canvas before saving.');
      return;
    }
    if (assignMode === 'SELECTED') {
      if (scopeLevel === 'DISTRICT' && selectedCollegeIds.length === 0) {
        setErrorMsg('Select at least one college in Distribution Settings, or switch to All Colleges.');
        setActiveTab('distribution');
        return;
      }
      if (scopeLevel === 'COLLEGE' && selectedUserIds.length === 0) {
        setErrorMsg('Select at least one teacher/staff member in Distribution Settings, or switch to All College Teachers.');
        setActiveTab('distribution');
        return;
      }
    }

    setSaving(true);
    try {
      const saved = await apiClient.saveForm({
        form_id: formId,
        title: title.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        scope_level: scopeLevel,
        owner_college_id: ownerCollegeId,
        is_mandatory: isMandatory,
        allow_multiple_submissions: allowMultiple,
        allow_edit_before_deadline: allowEditBeforeDeadline,
        is_multipage: isMultipage,
        deadline_at: deadlineAt ? new Date(deadlineAt).toISOString() : null,
        sections,
        fields,
        assignments: buildAssignmentsPayload(),
        publish_now: publishNow,
      });
      setFormId(saved.form_id);
      setFormStatus(saved.status);
      setFormVersion(saved.version);
      setVersionHistory(saved.version_history || []);
      setFields(saved.fields);
      setSuccessMsg(
        publishNow
          ? `Form published cleanly (v${saved.version}). Assigned recipients have been notified.`
          : `Form saved (${saved.status} · v${saved.version}).`
      );
      onSaved(saved);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save form.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (nextStatus: FormStatus) => {
    if (!formId) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      const updated = await apiClient.setFormStatus(formId, nextStatus);
      setFormStatus(updated.status);
      setVersionHistory(updated.version_history || []);
      setSuccessMsg(`Form status changed to ${updated.status}.`);
      onSaved(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to change form status.');
    } finally {
      setSaving(false);
    }
  };

  const previewFormObject: FormTemplateRecord = {
    form_id: formId || 'PREVIEW',
    title: title || 'Untitled Form Preview',
    description,
    instructions,
    scope_level: scopeLevel,
    owner_role: currentUser.role,
    owner_college_id: ownerCollegeId,
    created_by: currentUser.user_id,
    status: 'PUBLISHED',
    is_mandatory: isMandatory,
    allow_multiple_submissions: allowMultiple,
    allow_edit_before_deadline: allowEditBeforeDeadline,
    is_multipage: isMultipage,
    version: formVersion,
    sections,
    fields,
    assignments: buildAssignmentsPayload(),
    version_history: versionHistory,
    deadline_at: deadlineAt ? new Date(deadlineAt).toISOString() : null,
    published_at: null,
    closed_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const addConditionRule = (target: 'visibility' | 'required') => {
    if (!selectedField) return;
    const otherFields = fields.filter(
      (f) => f.field_id !== selectedField.field_id && f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING'
    );
    const firstKey = otherFields[0]?.field_key || '';
    const newRule: FormConditionRule = { source_field_key: firstKey, operator: 'equals', value: '' };
    const currentCond = selectedField.conditional || {};
    if (target === 'visibility') {
      updateSelectedField({
        conditional: {
          ...currentCond,
          visibility_rules: [...(currentCond.visibility_rules || []), newRule],
        },
      });
    } else {
      updateSelectedField({
        conditional: {
          ...currentCond,
          required_rules: [...(currentCond.required_rules || []), newRule],
        },
      });
    }
  };

  const updateConditionRule = (
    target: 'visibility' | 'required',
    ruleIdx: number,
    patch: Partial<FormConditionRule>
  ) => {
    if (!selectedField) return;
    const currentCond = selectedField.conditional || {};
    const list =
      target === 'visibility'
        ? [...(currentCond.visibility_rules || [])]
        : [...(currentCond.required_rules || [])];
    list[ruleIdx] = { ...list[ruleIdx], ...patch };
    updateSelectedField({
      conditional:
        target === 'visibility'
          ? { ...currentCond, visibility_rules: list }
          : { ...currentCond, required_rules: list },
    });
  };

  const removeConditionRule = (target: 'visibility' | 'required', ruleIdx: number) => {
    if (!selectedField) return;
    const currentCond = selectedField.conditional || {};
    const list =
      target === 'visibility'
        ? [...(currentCond.visibility_rules || [])]
        : [...(currentCond.required_rules || [])];
    list.splice(ruleIdx, 1);
    updateSelectedField({
      conditional:
        target === 'visibility'
          ? { ...currentCond, visibility_rules: list }
          : { ...currentCond, required_rules: list },
    });
  };

  const filteredColleges = catalogs.colleges.filter((c) =>
    `${c.college_name} ${c.college_code} ${c.tehsil}`.toLowerCase().includes(targetSearch.toLowerCase())
  );
  const filteredTeachers = catalogs.teachers.filter((t) =>
    `${t.full_name} ${t.username} ${t.designation}`.toLowerCase().includes(targetSearch.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Top Builder Toolbar */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F294A] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Forms Manager
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">
                {formId ? `Edit Form: ${title || 'Untitled'}` : 'Create Dynamic Form'}
              </h2>
              <span className="rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                {scopeLevel} · {formStatus} · v{formVersion}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(false)}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {formStatus === 'PUBLISHED' ? 'Save New Version' : 'Save Draft'}
            </button>

            {formStatus !== 'PUBLISHED' ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSave(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-md bg-[#15803D] px-4 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                Publish Form
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleStatusChange('DRAFT')}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3.5 text-sm font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Unpublish
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleStatusChange('CLOSED')}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-md border border-red-300 bg-red-50 px-3.5 text-sm font-semibold text-red-800 hover:bg-red-100"
                >
                  <Lock className="h-4 w-4" />
                  Close Form
                </button>
              </>
            )}
          </div>
        </div>

        {/* Builder Sub-tabs */}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-3">
          {[
            { id: 'builder', label: 'Visual Form Designer', icon: Layers },
            { id: 'distribution', label: 'Settings, Deadline & Recipients', icon: Settings },
            { id: 'preview', label: 'Live Interactive Preview', icon: Eye },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-md px-3.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-[#0F294A] text-white'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {errorMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}
      </div>

      {activeTab === 'preview' && (
        <DynamicFormRunner form={previewFormObject} catalogs={catalogs} mode="preview" />
      )}

      {activeTab === 'distribution' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-base font-bold text-[#0F294A]">Form Policies & Schedule</h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Form Title *</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Monthly College Infrastructure & Faculty Audit"
                className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief purpose of this data collection form..."
                className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Submission Instructions</label>
              <textarea
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="Guidelines shown at the top of the form..."
                className="mt-1 w-full rounded-md border border-slate-300 p-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Submission Deadline</label>
              <input
                type="datetime-local"
                value={deadlineAt}
                onChange={(e) => setDeadlineAt(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="space-y-2.5 border-t border-slate-200 pt-3">
              {[
                { label: 'Mandatory Form (Required for assigned recipients)', checked: isMandatory, set: setIsMandatory },
                { label: 'Allow Multiple Submissions per User / College', checked: allowMultiple, set: setAllowMultiple },
                { label: 'Allow Editing Submitted Response Before Deadline', checked: allowEditBeforeDeadline, set: setAllowEditBeforeDeadline },
                { label: 'Multi-Page Mode (1 section per page)', checked: isMultipage, set: setIsMultipage },
              ].map((opt) => (
                <label key={opt.label} className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    onChange={(e) => opt.set(e.target.checked)}
                    className="h-4 w-4 rounded text-[#0F294A]"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>

            {versionHistory.length > 0 && (
              <div className="border-t border-slate-200 pt-3">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Published Version History
                </p>
                <div className="mt-2 space-y-1.5">
                  {versionHistory.map((vh) => (
                    <div key={vh.version} className="flex items-center justify-between rounded bg-slate-50 px-3 py-1.5 text-xs">
                      <span className="font-mono font-semibold text-[#0F294A]">v{vh.version} — {vh.title}</span>
                      <span className="font-mono text-slate-500">{vh.published_at.slice(0, 16).replace('T', ' ')}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-base font-bold text-[#0F294A]">
              {scopeLevel === 'DISTRICT' ? 'Target Colleges (District Sargodha)' : 'Target Teachers & Staff (Own College)'}
            </h3>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setAssignMode('ALL')}
                className={`min-h-[40px] rounded-md border px-3.5 text-xs font-semibold ${
                  assignMode === 'ALL'
                    ? 'border-[#0F294A] bg-[#0F294A] text-white'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                {scopeLevel === 'DISTRICT' ? 'All Active Colleges' : 'All Active College Teachers'}
              </button>
              <button
                type="button"
                onClick={() => setAssignMode('SELECTED')}
                className={`min-h-[40px] rounded-md border px-3.5 text-xs font-semibold ${
                  assignMode === 'SELECTED'
                    ? 'border-[#0F294A] bg-[#0F294A] text-white'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                {scopeLevel === 'DISTRICT' ? 'Select Specific Colleges' : 'Select Specific Teachers / Staff'}
              </button>
            </div>

            {assignMode === 'SELECTED' && (
              <div className="space-y-2.5">
                <input
                  type="text"
                  value={targetSearch}
                  onChange={(e) => setTargetSearch(e.target.value)}
                  placeholder={scopeLevel === 'DISTRICT' ? 'Search college name, code, tehsil...' : 'Search teacher name or username...'}
                  className="min-h-[40px] w-full rounded-md border border-slate-300 px-3 text-sm"
                />
                <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200 divide-y divide-slate-200">
                  {scopeLevel === 'DISTRICT'
                    ? filteredColleges.map((c) => {
                        const checked = selectedCollegeIds.includes(c.college_id);
                        return (
                          <label key={c.college_id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) setSelectedCollegeIds((p) => [...p, c.college_id]);
                                else setSelectedCollegeIds((p) => p.filter((x) => x !== c.college_id));
                              }}
                              className="h-4 w-4 rounded text-[#0F294A]"
                            />
                            <div>
                              <p className="font-medium text-slate-900">{c.college_name}</p>
                              <p className="text-xs text-slate-500 font-mono">{c.college_code} · Tehsil {c.tehsil}</p>
                            </div>
                          </label>
                        );
                      })
                    : filteredTeachers.map((t) => {
                        const checked = selectedUserIds.includes(t.user_id);
                        return (
                          <label key={t.user_id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) setSelectedUserIds((p) => [...p, t.user_id]);
                                else setSelectedUserIds((p) => p.filter((x) => x !== t.user_id));
                              }}
                              className="h-4 w-4 rounded text-[#0F294A]"
                            />
                            <div>
                              <p className="font-medium text-slate-900">{t.full_name}</p>
                              <p className="text-xs text-slate-500 font-mono">@{t.username} · {t.designation || 'Teacher'}</p>
                            </div>
                          </label>
                        );
                      })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'builder' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Left: 21 Field Types Palette */}
          <div className="xl:col-span-3 rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[#0F294A]">Field Palette</h3>
              <p className="text-xs text-slate-500">Click or drag any field onto the form canvas.</p>
            </div>
            <div className="space-y-4 max-h-[680px] overflow-y-auto pr-1">
              {PALETTE_GROUPS.map((grp) => (
                <div key={grp.group} className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{grp.group}</p>
                  <div className="grid grid-cols-2 xl:grid-cols-1 gap-1.5">
                    {grp.items
                      .filter((it) => !(scopeLevel === 'COLLEGE' && it.districtOnly))
                      .map((it) => (
                        <button
                          key={it.type}
                          type="button"
                          draggable
                          onDragStart={() => setDragPaletteType(it.type)}
                          onDragEnd={() => setDragPaletteType(null)}
                          onClick={() => addFieldOfType(it.type)}
                          className="flex min-h-[38px] items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-xs font-medium text-slate-800 hover:border-[#0F294A] hover:bg-white"
                        >
                          <span>{it.label}</span>
                          <Plus className="h-3.5 w-3.5 text-slate-400" />
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Center: Form Title, Sections & Drag-and-Drop Canvas */}
          <div className="xl:col-span-5 space-y-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Enter Form Title (e.g. Faculty Workload & Subject Return)"
                className="w-full border-b border-slate-200 pb-2 text-lg font-bold text-slate-900 placeholder:text-slate-400 focus:border-[#0F294A] focus:outline-none"
              />
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Form description or instructions..."
                className="w-full rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700 focus:border-[#0F294A] focus:outline-none"
              />
            </div>

            {/* Sections Tabs + Repeatable toggle */}
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Sections / Pages ({sections.length})
                </span>
                <button
                  type="button"
                  onClick={addSection}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2.5 text-xs font-semibold text-[#0F294A] hover:bg-slate-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Section
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sections.map((sec) => (
                  <button
                    key={sec.section_id}
                    type="button"
                    onClick={() => setActiveSectionId(sec.section_id)}
                    className={`rounded px-3 py-1.5 text-xs font-semibold ${
                      activeSectionId === sec.section_id
                        ? 'bg-[#0F294A] text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    {sec.title}
                  </button>
                ))}
              </div>
              {(() => {
                const sec = sections.find((s) => s.section_id === activeSectionId) || sections[0];
                if (!sec) return null;
                return (
                  <div className="grid grid-cols-1 gap-2 rounded bg-slate-50 p-3 text-xs sm:grid-cols-2">
                    <div>
                      <label className="font-semibold text-slate-600">Section Title</label>
                      <input
                        type="text"
                        value={sec.title}
                        onChange={(e) =>
                          setSections((prev) =>
                            prev.map((s) => (s.section_id === sec.section_id ? { ...s, title: e.target.value } : s))
                          )
                        }
                        className="mt-1 min-h-[36px] w-full rounded border border-slate-300 bg-white px-2 text-xs"
                      />
                    </div>
                    <div className="flex items-end justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(sec.is_repeatable)}
                          onChange={(e) =>
                            setSections((prev) =>
                              prev.map((s) =>
                                s.section_id === sec.section_id ? { ...s, is_repeatable: e.target.checked } : s
                              )
                            )
                          }
                          className="h-4 w-4 rounded text-[#0F294A]"
                        />
                        Repeatable Section
                      </label>
                      {sections.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeSection(sec.section_id)}
                          className="text-xs font-semibold text-red-700 hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Canvas Drop Zone */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragPaletteType) {
                  addFieldOfType(dragPaletteType, activeSectionId);
                  setDragPaletteType(null);
                }
              }}
              className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5 min-h-[260px]"
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Questions in Form ({fields.length})
                </span>
                <span className="text-[11px] text-slate-400">Drag rows or use arrows to reorder</span>
              </div>

              {fields.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-sm text-slate-500">
                  Click or drag fields from the left Palette to build your form.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {fields.map((f, idx) => {
                    const isSelected = f.field_id === selectedFieldId;
                    const secTitle = sections.find((s) => s.section_id === f.section_id)?.title || 'Section';
                    return (
                      <div
                        key={f.field_id}
                        draggable
                        onDragStart={() => setDragFieldId(f.field_id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleCanvasDropOnField(f.field_id);
                        }}
                        onClick={() => setSelectedFieldId(f.field_id)}
                        className={`cursor-pointer p-3 transition ${
                          isSelected ? 'bg-slate-50 ring-1 ring-inset ring-[#0F294A]' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2">
                            <GripVertical className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                            <div>
                              <p className="text-sm font-semibold text-slate-900">
                                {idx + 1}. {f.label}
                                {f.is_required && <span className="ml-1 text-red-600">*</span>}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500">
                                {f.field_type} · key: {f.field_key} · {secTitle}
                                {(f.conditional?.visibility_rules?.length || 0) > 0 && ' · Conditional'}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              title="Move Up"
                              disabled={idx === 0}
                              onClick={() => moveField(f.field_id, -1)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Move Down"
                              disabled={idx === fields.length - 1}
                              onClick={() => moveField(f.field_id, 1)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Duplicate Question"
                              onClick={() => duplicateField(f)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-200"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Delete Question"
                              onClick={() => deleteField(f.field_id)}
                              className="rounded p-1.5 text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Question Property & Conditional Logic Inspector */}
          <div className="xl:col-span-4 rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2 border-b border-slate-200 pb-2.5">
              <Sliders className="h-4 w-4 text-[#0F294A]" />
              <h3 className="text-sm font-bold text-[#0F294A]">Question Inspector</h3>
            </div>

            {!selectedField ? (
              <p className="py-10 text-center text-xs text-slate-500">
                Select any question on the canvas to configure labels, validation rules, options, and conditional logic.
              </p>
            ) : (
              <div className="mt-3 space-y-3.5 max-h-[650px] overflow-y-auto pr-1 text-xs">
                <div>
                  <label className="font-semibold text-slate-700">Field Label *</label>
                  <input
                    type="text"
                    value={selectedField.label}
                    onChange={(e) => updateSelectedField({ label: e.target.value })}
                    className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2.5 text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-semibold text-slate-700">Unique Field Key</label>
                    <input
                      type="text"
                      value={selectedField.field_key}
                      onChange={(e) =>
                        updateSelectedField({
                          field_key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
                        })
                      }
                      className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700">Section</label>
                    <select
                      value={selectedField.section_id}
                      onChange={(e) => updateSelectedField({ section_id: e.target.value })}
                      className="mt-1 min-h-[38px] w-full rounded border border-slate-300 bg-white px-2 text-xs"
                    >
                      {sections.map((s) => (
                        <option key={s.section_id} value={s.section_id}>
                          {s.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="font-semibold text-slate-700">Help Text / Guidance</label>
                  <input
                    type="text"
                    value={selectedField.help_text || ''}
                    onChange={(e) => updateSelectedField({ help_text: e.target.value })}
                    className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2.5 text-xs"
                  />
                </div>

                {selectedField.field_type !== 'INSTRUCTIONS' && selectedField.field_type !== 'SECTION_HEADING' && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-semibold text-slate-700">Placeholder</label>
                        <input
                          type="text"
                          value={selectedField.placeholder || ''}
                          onChange={(e) => updateSelectedField({ placeholder: e.target.value })}
                          className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="font-semibold text-slate-700">Default Value</label>
                        <input
                          type="text"
                          value={selectedField.default_value || ''}
                          onChange={(e) => updateSelectedField({ default_value: e.target.value })}
                          className="mt-1 min-h-[38px] w-full rounded border border-slate-300 px-2.5 text-xs"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-800">
                      <input
                        type="checkbox"
                        checked={selectedField.is_required}
                        onChange={(e) => updateSelectedField({ is_required: e.target.checked })}
                        className="h-4 w-4 rounded text-[#0F294A]"
                      />
                      Required Question
                    </label>
                  </>
                )}

                {CHOICE_FIELD_TYPES.has(selectedField.field_type) && (
                  <div className="border-t border-slate-200 pt-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-700">Options List</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedField({
                            options: [...selectedField.options, `Option ${selectedField.options.length + 1}`],
                          })
                        }
                        className="text-xs font-semibold text-[#0F294A] hover:underline"
                      >
                        + Add Option
                      </button>
                    </div>
                    {selectedField.options.map((opt, oIdx) => (
                      <div key={oIdx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) => {
                            const next = [...selectedField.options];
                            next[oIdx] = e.target.value;
                            updateSelectedField({ options: next });
                          }}
                          className="min-h-[34px] flex-1 rounded border border-slate-300 px-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateSelectedField({
                              options: selectedField.options.filter((_, idx) => idx !== oIdx),
                            })
                          }
                          className="rounded p-1.5 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Validation Limits */}
                {(selectedField.field_type === 'NUMBER' ||
                  selectedField.field_type === 'SHORT_TEXT' ||
                  selectedField.field_type === 'LONG_TEXT' ||
                  selectedField.field_type === 'FILE_UPLOAD' ||
                  selectedField.field_type === 'IMAGE_UPLOAD') && (
                  <div className="border-t border-slate-200 pt-3 space-y-2">
                    <p className="font-bold text-slate-700">Validation Bounds</p>
                    {selectedField.field_type === 'NUMBER' && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          placeholder="Min value"
                          value={selectedField.validation?.min_value ?? ''}
                          onChange={(e) =>
                            updateSelectedField({
                              validation: {
                                ...selectedField.validation,
                                min_value: e.target.value === '' ? null : Number(e.target.value),
                              },
                            })
                          }
                          className="min-h-[36px] rounded border border-slate-300 px-2"
                        />
                        <input
                          type="number"
                          placeholder="Max value"
                          value={selectedField.validation?.max_value ?? ''}
                          onChange={(e) =>
                            updateSelectedField({
                              validation: {
                                ...selectedField.validation,
                                max_value: e.target.value === '' ? null : Number(e.target.value),
                              },
                            })
                          }
                          className="min-h-[36px] rounded border border-slate-300 px-2"
                        />
                      </div>
                    )}
                    {(selectedField.field_type === 'SHORT_TEXT' || selectedField.field_type === 'LONG_TEXT') && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="number"
                            placeholder="Min length"
                            value={selectedField.validation?.min_length ?? ''}
                            onChange={(e) =>
                              updateSelectedField({
                                validation: {
                                  ...selectedField.validation,
                                  min_length: e.target.value === '' ? null : Number(e.target.value),
                                },
                              })
                            }
                            className="min-h-[36px] rounded border border-slate-300 px-2"
                          />
                          <input
                            type="number"
                            placeholder="Max length"
                            value={selectedField.validation?.max_length ?? ''}
                            onChange={(e) =>
                              updateSelectedField({
                                validation: {
                                  ...selectedField.validation,
                                  max_length: e.target.value === '' ? null : Number(e.target.value),
                                },
                              })
                            }
                            className="min-h-[36px] rounded border border-slate-300 px-2"
                          />
                        </div>
                        <input
                          type="text"
                          placeholder="Custom regex pattern (optional)"
                          value={selectedField.validation?.pattern || ''}
                          onChange={(e) =>
                            updateSelectedField({
                              validation: { ...selectedField.validation, pattern: e.target.value },
                            })
                          }
                          className="min-h-[36px] w-full rounded border border-slate-300 px-2 font-mono"
                        />
                      </div>
                    )}
                    {(selectedField.field_type === 'FILE_UPLOAD' || selectedField.field_type === 'IMAGE_UPLOAD') && (
                      <input
                        type="number"
                        min={1}
                        max={5}
                        placeholder="Max file size (MB, max 5)"
                        value={selectedField.validation?.max_file_mb ?? ''}
                        onChange={(e) =>
                          updateSelectedField({
                            validation: {
                              ...selectedField.validation,
                              max_file_mb: e.target.value === '' ? null : Number(e.target.value),
                            },
                          })
                        }
                        className="min-h-[36px] w-full rounded border border-slate-300 px-2"
                      />
                    )}
                  </div>
                )}

                {/* Conditional Visibility & Conditional Required */}
                {selectedField.field_type !== 'SECTION_HEADING' && (
                  <div className="border-t border-slate-200 pt-3 space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-700">Conditional Visibility</span>
                        <button
                          type="button"
                          onClick={() => addConditionRule('visibility')}
                          className="font-semibold text-[#0F294A] hover:underline"
                        >
                          + Add Rule
                        </button>
                      </div>
                      {(selectedField.conditional?.visibility_rules || []).map((rule, rIdx) => (
                        <div key={rIdx} className="space-y-1 rounded bg-slate-50 p-2">
                          <select
                            value={rule.source_field_key}
                            onChange={(e) => updateConditionRule('visibility', rIdx, { source_field_key: e.target.value })}
                            className="min-h-[32px] w-full rounded border border-slate-300 bg-white px-2"
                          >
                            {fields
                              .filter((f) => f.field_id !== selectedField.field_id)
                              .map((f) => (
                                <option key={f.field_id} value={f.field_key}>
                                  {f.label} ({f.field_key})
                                </option>
                              ))}
                          </select>
                          <div className="flex gap-1">
                            <select
                              value={rule.operator}
                              onChange={(e) =>
                                updateConditionRule('visibility', rIdx, {
                                  operator: e.target.value as FormConditionOperator,
                                })
                              }
                              className="min-h-[32px] flex-1 rounded border border-slate-300 bg-white px-1.5"
                            >
                              {CONDITION_OPERATORS.map((op) => (
                                <option key={op.value} value={op.value}>
                                  {op.label}
                                </option>
                              ))}
                            </select>
                            {rule.operator !== 'empty' && rule.operator !== 'not_empty' && (
                              <input
                                type="text"
                                placeholder="Value"
                                value={rule.value || ''}
                                onChange={(e) => updateConditionRule('visibility', rIdx, { value: e.target.value })}
                                className="min-h-[32px] w-24 rounded border border-slate-300 px-2"
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => removeConditionRule('visibility', rIdx)}
                              className="rounded px-1.5 text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-700">Conditional Required</span>
                        <button
                          type="button"
                          onClick={() => addConditionRule('required')}
                          className="font-semibold text-[#0F294A] hover:underline"
                        >
                          + Add Rule
                        </button>
                      </div>
                      {(selectedField.conditional?.required_rules || []).map((rule, rIdx) => (
                        <div key={rIdx} className="space-y-1 rounded bg-slate-50 p-2">
                          <select
                            value={rule.source_field_key}
                            onChange={(e) => updateConditionRule('required', rIdx, { source_field_key: e.target.value })}
                            className="min-h-[32px] w-full rounded border border-slate-300 bg-white px-2"
                          >
                            {fields
                              .filter((f) => f.field_id !== selectedField.field_id)
                              .map((f) => (
                                <option key={f.field_id} value={f.field_key}>
                                  {f.label} ({f.field_key})
                                </option>
                              ))}
                          </select>
                          <div className="flex gap-1">
                            <select
                              value={rule.operator}
                              onChange={(e) =>
                                updateConditionRule('required', rIdx, {
                                  operator: e.target.value as FormConditionOperator,
                                })
                              }
                              className="min-h-[32px] flex-1 rounded border border-slate-300 bg-white px-1.5"
                            >
                              {CONDITION_OPERATORS.map((op) => (
                                <option key={op.value} value={op.value}>
                                  {op.label}
                                </option>
                              ))}
                            </select>
                            {rule.operator !== 'empty' && rule.operator !== 'not_empty' && (
                              <input
                                type="text"
                                placeholder="Value"
                                value={rule.value || ''}
                                onChange={(e) => updateConditionRule('required', rIdx, { value: e.target.value })}
                                className="min-h-[32px] w-24 rounded border border-slate-300 px-2"
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => removeConditionRule('required', rIdx)}
                              className="rounded px-1.5 text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
