import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Image as ImageIcon,
  Plus,
  Save,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type {
  FormBuilderCatalogs,
  FormFieldConfig,
  FormSubmissionRecord,
  FormTemplateRecord,
  FormUploadedFileInfo,
} from '../../types/domain';
import { isFormFieldRequired, isFormFieldVisible, isFormValuePresent } from '../../utils/formConditions';

interface DynamicFormRunnerProps {
  form: FormTemplateRecord;
  catalogs: FormBuilderCatalogs;
  mode?: 'live' | 'preview';
  initialSubmission?: FormSubmissionRecord | null;
  mySubmissions?: FormSubmissionRecord[];
  onBack?: () => void;
  onSubmitted?: (submission: FormSubmissionRecord) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export const DynamicFormRunner: React.FC<DynamicFormRunnerProps> = ({
  form,
  catalogs,
  mode = 'live',
  initialSubmission = null,
  mySubmissions = [],
  onBack,
  onSubmitted,
}) => {
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<string | null>(
    initialSubmission?.form_submission_id || null
  );
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [repeatSections, setRepeatSections] = useState<Record<string, Array<Record<string, unknown>>>>({});
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [confirmedSubmission, setConfirmedSubmission] = useState<FormSubmissionRecord | null>(null);

  const activeSubObj = useMemo(
    () =>
      (selectedSubmissionId
        ? mySubmissions.find((s) => s.form_submission_id === selectedSubmissionId)
        : initialSubmission) || null,
    [initialSubmission, mySubmissions, selectedSubmissionId]
  );

  const useHistoricalSnapshot = Boolean(
    mode === 'live' &&
      activeSubObj?.status === 'SUBMITTED' &&
      activeSubObj.schema_snapshot &&
      Array.isArray(activeSubObj.schema_snapshot.fields) &&
      activeSubObj.schema_snapshot.fields.length > 0 &&
      (form.status !== 'PUBLISHED' || !form.allow_edit_before_deadline)
  );

  const effectiveFields = useMemo(
    () => (useHistoricalSnapshot && activeSubObj?.schema_snapshot ? activeSubObj.schema_snapshot.fields : form.fields),
    [activeSubObj, form.fields, useHistoricalSnapshot]
  );

  const sections = useMemo(() => {
    const rawList =
      useHistoricalSnapshot && activeSubObj?.schema_snapshot?.sections?.length
        ? activeSubObj.schema_snapshot.sections
        : form.sections || [];
    const list = [...rawList].sort((a, b) => a.order - b.order);
    return list.length > 0
      ? list
      : [{ section_id: 'sec_1', title: 'General Information', description: '', order: 0, is_repeatable: false, max_repeats: 10 }];
  }, [activeSubObj, form.sections, useHistoricalSnapshot]);

  useEffect(() => {
    const sub = activeSubObj;

    const initAns: Record<string, unknown> = {};
    const initRepeat: Record<string, Array<Record<string, unknown>>> = {};

    for (const sec of sections) {
      if (sec.is_repeatable) {
        initRepeat[sec.section_id] = [{}];
      }
    }

    for (const f of effectiveFields) {
      if (f.default_value) {
        initAns[f.field_key] = f.default_value;
      }
    }

    if (sub) {
      const secById = new Map(sections.map((s) => [s.section_id, s]));
      for (const f of effectiveFields) {
        const ansItem = sub.answers[f.field_key];
        if (!ansItem) continue;
        const sec = secById.get(f.section_id);
        if (sec?.is_repeatable && Array.isArray(ansItem.value_json)) {
          const arr = ansItem.value_json;
          const existingRows = initRepeat[sec.section_id] || [];
          while (existingRows.length < Math.max(1, arr.length)) {
            existingRows.push({});
          }
          arr.forEach((v, idx) => {
            existingRows[idx] = { ...(existingRows[idx] || {}), [f.field_key]: v };
          });
          initRepeat[sec.section_id] = existingRows;
        } else {
          initAns[f.field_key] = ansItem.value_json !== undefined && ansItem.value_json !== null ? ansItem.value_json : ansItem.value_text;
        }
      }
    }

    setAnswers(initAns);
    setRepeatSections(initRepeat);
    setErrorMsg(null);
  }, [activeSubObj, effectiveFields, form.form_id, sections]);

  const deadlinePassed = form.deadline_at ? Date.now() > new Date(form.deadline_at).getTime() : false;
  const isReadOnly =
    mode === 'live' &&
    (form.status !== 'PUBLISHED' ||
      (activeSubObj?.status === 'SUBMITTED' && (!form.allow_edit_before_deadline || deadlinePassed)) ||
      (!activeSubObj && !form.allow_multiple_submissions && mySubmissions.some((s) => s.status === 'SUBMITTED')));

  const updateAnswer = (fieldKey: string, val: unknown) => {
    setAnswers((prev) => ({ ...prev, [fieldKey]: val }));
  };

  const updateRepeatAnswer = (sectionId: string, rowIdx: number, fieldKey: string, val: unknown) => {
    setRepeatSections((prev) => {
      const rows = [...(prev[sectionId] || [{}])];
      rows[rowIdx] = { ...(rows[rowIdx] || {}), [fieldKey]: val };
      return { ...prev, [sectionId]: rows };
    });
  };

  const addRepeatRow = (sectionId: string, maxRepeats = 10) => {
    setRepeatSections((prev) => {
      const rows = prev[sectionId] || [{}];
      if (rows.length >= maxRepeats) return prev;
      return { ...prev, [sectionId]: [...rows, {}] };
    });
  };

  const removeRepeatRow = (sectionId: string, rowIdx: number) => {
    setRepeatSections((prev) => {
      const rows = [...(prev[sectionId] || [])];
      if (rows.length <= 1) return prev;
      rows.splice(rowIdx, 1);
      return { ...prev, [sectionId]: rows };
    });
  };

  const handleFileChange = async (
    field: FormFieldConfig,
    file: File | null,
    repeatCtx?: { sectionId: string; rowIdx: number }
  ) => {
    if (!file) return;
    setErrorMsg(null);

    if (mode === 'preview') {
      const mockFile: FormUploadedFileInfo = {
        file_id: `PREVIEW-${Date.now()}`,
        file_name: file.name,
        mime_type: file.type || 'application/octet-stream',
        size_bytes: file.size,
      };
      if (repeatCtx) {
        updateRepeatAnswer(repeatCtx.sectionId, repeatCtx.rowIdx, field.field_key, mockFile);
      } else {
        updateAnswer(field.field_key, mockFile);
      }
      return;
    }

    const key = repeatCtx ? `${repeatCtx.sectionId}_${repeatCtx.rowIdx}_${field.field_key}` : field.field_key;
    setUploadingKey(key);
    try {
      const base64 = await readFileAsBase64(file);
      const uploaded = await apiClient.uploadFormFile(form.form_id, {
        field_type: field.field_type === 'IMAGE_UPLOAD' ? 'IMAGE_UPLOAD' : 'FILE_UPLOAD',
        file_name: file.name,
        mime_type: file.type || 'application/octet-stream',
        data_base64: base64,
        max_file_mb: field.validation?.max_file_mb ?? undefined,
      });
      if (repeatCtx) {
        updateRepeatAnswer(repeatCtx.sectionId, repeatCtx.rowIdx, field.field_key, uploaded);
      } else {
        updateAnswer(field.field_key, uploaded);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadingKey(null);
    }
  };

  const validateSectionFields = (secId?: string): string | null => {
    const targetFields = secId ? effectiveFields.filter((f) => f.section_id === secId) : effectiveFields;
    const secMap = new Map(sections.map((s) => [s.section_id, s]));

    for (const f of targetFields) {
      if (f.field_type === 'INSTRUCTIONS' || f.field_type === 'SECTION_HEADING') continue;
      const sec = secMap.get(f.section_id);
      if (sec?.is_repeatable) {
        const rows = repeatSections[sec.section_id] || [{}];
        for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
          const rowVals = { ...answers, ...(rows[rIdx] || {}) };
          if (!isFormFieldVisible(f, rowVals)) continue;
          const req = isFormFieldRequired(f, rowVals);
          const val = rows[rIdx]?.[f.field_key];
          if (req && !isFormValuePresent(val)) {
            return `"${f.label}" is required in ${sec.title} (Entry #${rIdx + 1}).`;
          }
        }
        continue;
      }

      if (!isFormFieldVisible(f, answers)) continue;
      const req = isFormFieldRequired(f, answers);
      const val = answers[f.field_key];
      if (req && !isFormValuePresent(val)) {
        return `"${f.label}" is required.`;
      }
    }
    return null;
  };

  const handleSaveDraft = async () => {
    if (mode === 'preview') {
      setStatusBanner('Preview mode: Draft validation passed cleanly.');
      return;
    }
    setErrorMsg(null);
    setStatusBanner(null);
    setSavingDraft(true);
    try {
      const res = await apiClient.saveFormDraft(form.form_id, {
        form_submission_id: activeSubObj?.form_submission_id || null,
        answers,
        repeat_sections: repeatSections,
      });
      setSelectedSubmissionId(res.submission.form_submission_id);
      setStatusBanner(`Draft saved (${res.submission.form_submission_id}).`);
      onSubmitted?.(res.submission);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusBanner(null);

    const clientErr = validateSectionFields();
    if (clientErr) {
      setErrorMsg(clientErr);
      return;
    }

    if (mode === 'preview') {
      setStatusBanner('Interactive Preview validated all visible & conditional fields successfully.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiClient.submitFormResponse(form.form_id, {
        form_submission_id: activeSubObj?.form_submission_id || null,
        answers,
        repeat_sections: repeatSections,
      });
      setConfirmedSubmission(res.submission);
      onSubmitted?.(res.submission);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit form response.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderFieldInput = (
    field: FormFieldConfig,
    val: unknown,
    onChange: (nextVal: unknown) => void,
    required: boolean,
    repeatCtx?: { sectionId: string; rowIdx: number }
  ) => {
    const commonCls =
      'w-full min-h-[44px] rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500';
    const uploadKey = repeatCtx ? `${repeatCtx.sectionId}_${repeatCtx.rowIdx}_${field.field_key}` : field.field_key;

    switch (field.field_type) {
      case 'INSTRUCTIONS':
        return (
          <div className="rounded-md bg-slate-50 p-3.5 text-sm text-slate-700 border border-slate-200">
            <p className="font-semibold text-slate-900">{field.label}</p>
            {field.help_text && <p className="mt-1 whitespace-pre-line text-slate-600">{field.help_text}</p>}
          </div>
        );

      case 'SECTION_HEADING':
        return (
          <div className="border-b border-slate-200 pb-2 pt-2">
            <h4 className="text-base font-semibold text-[#0F294A]">{field.label}</h4>
            {field.help_text && <p className="mt-0.5 text-xs text-slate-500">{field.help_text}</p>}
          </div>
        );

      case 'SHORT_TEXT':
        return (
          <input
            type="text"
            className={commonCls}
            value={String(val ?? '')}
            disabled={isReadOnly}
            placeholder={field.placeholder || 'Enter response...'}
            minLength={field.validation?.min_length ?? undefined}
            maxLength={field.validation?.max_length ?? undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'LONG_TEXT':
        return (
          <textarea
            rows={4}
            className={`${commonCls} min-h-[100px]`}
            value={String(val ?? '')}
            disabled={isReadOnly}
            placeholder={field.placeholder || 'Enter detailed response...'}
            minLength={field.validation?.min_length ?? undefined}
            maxLength={field.validation?.max_length ?? undefined}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'NUMBER':
        return (
          <input
            type="number"
            step="any"
            className={commonCls}
            value={val === undefined || val === null ? '' : String(val)}
            disabled={isReadOnly}
            min={field.validation?.min_value ?? undefined}
            max={field.validation?.max_value ?? undefined}
            placeholder={field.placeholder || '0'}
            onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
          />
        );

      case 'EMAIL':
        return (
          <input
            type="email"
            className={commonCls}
            value={String(val ?? '')}
            disabled={isReadOnly}
            placeholder={field.placeholder || 'name@example.edu.pk'}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'MOBILE':
        return (
          <input
            type="tel"
            className={commonCls}
            value={String(val ?? '')}
            disabled={isReadOnly}
            placeholder={field.placeholder || '03001234567'}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'DATE':
        return (
          <input
            type="date"
            className={commonCls}
            value={String(val ?? '')}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'TIME':
        return (
          <input
            type="time"
            className={commonCls}
            value={String(val ?? '')}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'DATETIME':
        return (
          <input
            type="datetime-local"
            className={commonCls}
            value={String(val ?? '')}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'DROPDOWN':
        return (
          <select
            className={commonCls}
            value={String(val ?? '')}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">-- Select option --</option>
            {field.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        );

      case 'YES_NO':
        return (
          <div className="flex flex-wrap gap-3">
            {['Yes', 'No'].map((opt) => {
              const selected = String(val ?? '').toLowerCase() === opt.toLowerCase();
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={isReadOnly}
                  onClick={() => onChange(opt)}
                  className={`min-h-[44px] min-w-[110px] rounded-md border px-4 text-sm font-medium transition ${
                    selected
                      ? 'border-[#0F294A] bg-[#0F294A] text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        );

      case 'SINGLE_CHOICE':
        return (
          <div className="space-y-2">
            {field.options.map((opt) => (
              <label
                key={opt}
                className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-800 hover:bg-slate-50"
              >
                <input
                  type="radio"
                  name={`${uploadKey}_radio`}
                  checked={String(val ?? '') === opt}
                  disabled={isReadOnly}
                  onChange={() => onChange(opt)}
                  className="h-4 w-4 text-[#0F294A]"
                />
                <span>{opt}</span>
              </label>
            ))}
          </div>
        );

      case 'MULTIPLE_CHOICE':
      case 'CHECKBOX': {
        const opts = field.options.length > 0 ? field.options : ['Confirm / Agreed'];
        const currentArr = Array.isArray(val) ? val.map(String) : val ? [String(val)] : [];
        return (
          <div className="space-y-2">
            {opts.map((opt) => {
              const checked = currentArr.includes(opt);
              return (
                <label
                  key={opt}
                  className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-800 hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isReadOnly}
                    onChange={(e) => {
                      if (e.target.checked) {
                        onChange([...currentArr, opt]);
                      } else {
                        onChange(currentArr.filter((x) => x !== opt));
                      }
                    }}
                    className="h-4 w-4 rounded text-[#0F294A]"
                  />
                  <span>{opt}</span>
                </label>
              );
            })}
          </div>
        );
      }

      case 'COLLEGE_SELECT': {
        const selectedId =
          typeof val === 'object' && val !== null
            ? String((val as Record<string, unknown>).college_id || '')
            : String(val ?? '');
        return (
          <select
            className={commonCls}
            value={selectedId}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">-- Select College --</option>
            {catalogs.colleges.map((c) => (
              <option key={c.college_id} value={c.college_id}>
                {c.college_name} ({c.college_code} · {c.tehsil})
              </option>
            ))}
          </select>
        );
      }

      case 'TEACHER_SELECT': {
        const selectedId =
          typeof val === 'object' && val !== null
            ? String((val as Record<string, unknown>).teacher_id || '')
            : String(val ?? '');
        return (
          <select
            className={commonCls}
            value={selectedId}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">-- Select Teacher --</option>
            {catalogs.teachers.map((t) => (
              <option key={t.teacher_id} value={t.teacher_id}>
                {t.full_name} ({t.designation || t.username})
              </option>
            ))}
          </select>
        );
      }

      case 'SUBJECT_SELECT': {
        const selectedId =
          typeof val === 'object' && val !== null
            ? String((val as Record<string, unknown>).subject_id || '')
            : String(val ?? '');
        return (
          <select
            className={commonCls}
            value={selectedId}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">-- Select Subject --</option>
            {catalogs.subjects.map((s) => (
              <option key={s.subject_id} value={s.subject_id}>
                {s.subject_name} ({s.subject_code})
              </option>
            ))}
          </select>
        );
      }

      case 'CLASS_SELECT': {
        const selectedId =
          typeof val === 'object' && val !== null
            ? String((val as Record<string, unknown>).class_id || '')
            : String(val ?? '');
        return (
          <select
            className={commonCls}
            value={selectedId}
            disabled={isReadOnly}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">-- Select Class --</option>
            {catalogs.classes.map((c) => (
              <option key={c.class_id} value={c.class_id}>
                {c.class_name} ({c.class_code})
              </option>
            ))}
          </select>
        );
      }

      case 'FILE_UPLOAD':
      case 'IMAGE_UPLOAD': {
        const fileObj =
          typeof val === 'object' && val !== null ? (val as Partial<FormUploadedFileInfo>) : null;
        const isImg = field.field_type === 'IMAGE_UPLOAD';
        return (
          <div className="space-y-2">
            <label className="flex min-h-[48px] cursor-pointer items-center justify-between rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-2.5 hover:border-[#0F294A]">
              <span className="flex items-center gap-2 text-sm text-slate-700">
                {isImg ? <ImageIcon className="h-4 w-4 text-[#0F294A]" /> : <Upload className="h-4 w-4 text-[#0F294A]" />}
                {uploadingKey === uploadKey
                  ? 'Uploading securely...'
                  : fileObj?.file_name
                  ? `Uploaded: ${fileObj.file_name}`
                  : isImg
                  ? 'Choose Image (PNG, JPG, WEBP)'
                  : 'Choose File (PDF, Office, CSV, Image)'}
              </span>
              <input
                type="file"
                disabled={isReadOnly || uploadingKey === uploadKey}
                accept={isImg ? 'image/png,image/jpeg,image/webp,image/gif' : '.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp'}
                className="hidden"
                onChange={(e) => handleFileChange(field, e.target.files?.[0] || null, repeatCtx)}
              />
              <span className="text-xs font-semibold text-[#0F294A]">Browse</span>
            </label>
            {fileObj?.file_id && !String(fileObj.file_id).startsWith('PREVIEW-') && (
              <button
                type="button"
                onClick={() => apiClient.downloadFormFileBlob(String(fileObj.file_id), String(fileObj.file_name || 'file'))}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F294A] hover:underline"
              >
                <Download className="h-3.5 w-3.5" />
                Download {fileObj.file_name}
              </button>
            )}
            {required && !fileObj?.file_id && (
              <p className="text-[11px] text-slate-500">Attachment required before submission.</p>
            )}
          </div>
        );
      }

      default:
        return null;
    }
  };

  if (confirmedSubmission) {
    return (
      <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
        <CheckCircle2 className="mx-auto h-12 w-12 text-[#15803D]" />
        <h3 className="mt-3 text-xl font-bold text-slate-900">Response Submitted Successfully</h3>
        <p className="mt-1 text-sm text-slate-600">
          Your submission for <span className="font-semibold text-slate-900">{form.title}</span> has been recorded.
        </p>
        <div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-4 text-left text-sm">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <span className="text-slate-500">Form Submission ID</span>
            <span className="font-mono font-semibold text-[#0F294A]">{confirmedSubmission.form_submission_id}</span>
          </div>
          <div className="mt-2 flex items-center justify-between border-b border-slate-200 pb-2">
            <span className="text-slate-500">Form Version</span>
            <span className="font-mono">v{confirmedSubmission.form_version}</span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-slate-500">Submitted At</span>
            <span className="font-mono">
              {confirmedSubmission.submitted_at ? confirmedSubmission.submitted_at.slice(0, 19).replace('T', ' ') : 'Just now'}
            </span>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] rounded-md bg-[#0F294A] px-5 text-sm font-semibold text-white hover:bg-[#173B6A]"
            >
              Return to Forms List
            </button>
          )}
        </div>
      </div>
    );
  }

  const visibleSections = form.is_multipage ? [sections[Math.min(currentPageIndex, sections.length - 1)]] : sections;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F294A] hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Forms
              </button>
            )}
            <h2 className="text-xl font-bold text-slate-900">{form.title || 'Untitled Form'}</h2>
            {form.description && <p className="text-sm text-slate-600">{form.description}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-mono font-semibold text-slate-700">
              {form.scope_level} · v{form.version}
            </span>
            {form.is_mandatory && (
              <span className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                Mandatory
              </span>
            )}
            {form.deadline_at && (
              <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-slate-700">
                <Clock className="h-3.5 w-3.5 text-slate-500" />
                Due {form.deadline_at.slice(0, 16).replace('T', ' ')}
              </span>
            )}
          </div>
        </div>

        {form.instructions && (
          <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-700">
            <p className="flex items-center gap-1.5 font-semibold text-[#0F294A]">
              <FileText className="h-4 w-4" />
              Instructions
            </p>
            <p className="mt-1 whitespace-pre-line">{form.instructions}</p>
          </div>
        )}

        {mode === 'live' && mySubmissions.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="font-medium text-slate-700">
              Your previous submissions ({mySubmissions.length}):
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedSubmissionId || ''}
                onChange={(e) => setSelectedSubmissionId(e.target.value || null)}
                className="min-h-[36px] rounded border border-slate-300 bg-white px-2.5 text-xs"
              >
                {form.allow_multiple_submissions && <option value="">+ Start New Submission</option>}
                {mySubmissions.map((s) => (
                  <option key={s.form_submission_id} value={s.form_submission_id}>
                    {s.form_submission_id} — {s.status} (v{s.form_version})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {isReadOnly && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>
              {form.status !== 'PUBLISHED'
                ? `This form is currently ${form.status} and read-only.`
                : deadlinePassed
                ? 'Submission deadline has passed. Responses are locked.'
                : 'Your response has already been submitted and editing is locked.'}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusBanner && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusBanner}</span>
          </div>
        )}
      </div>

      {form.is_multipage && sections.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3">
          <span className="text-xs font-semibold text-slate-600">
            Page {currentPageIndex + 1} of {sections.length}: {sections[currentPageIndex]?.title}
          </span>
          <div className="flex gap-1.5">
            {sections.map((s, idx) => (
              <button
                key={s.section_id}
                type="button"
                onClick={() => setCurrentPageIndex(idx)}
                className={`h-8 min-w-[32px] rounded px-2.5 text-xs font-semibold ${
                  idx === currentPageIndex
                    ? 'bg-[#0F294A] text-white'
                    : 'border border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                {idx + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {visibleSections.map((section) => {
          const secFields = effectiveFields
            .filter((f) => f.section_id === section.section_id)
            .sort((a, b) => a.field_order - b.field_order);

          return (
            <div key={section.section_id} className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="border-b border-slate-200 pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-[#0F294A]">{section.title}</h3>
                  {section.is_repeatable && (
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      Repeatable Section (Max {section.max_repeats || 10})
                    </span>
                  )}
                </div>
                {section.description && <p className="mt-1 text-xs text-slate-500">{section.description}</p>}
              </div>

              {section.is_repeatable ? (
                <div className="mt-4 space-y-5 divide-y divide-slate-200">
                  {(repeatSections[section.section_id] || [{}]).map((rowObj, rIdx) => {
                    const rowValues = { ...answers, ...rowObj };
                    return (
                      <div key={rIdx} className={rIdx > 0 ? 'pt-5' : ''}>
                        <div className="mb-3 flex items-center justify-between">
                          <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                            Entry #{rIdx + 1}
                          </span>
                          {!isReadOnly && (repeatSections[section.section_id] || []).length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeRepeatRow(section.section_id, rIdx)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          )}
                        </div>
                        <div className="space-y-4">
                          {secFields.map((f) => {
                            if (!isFormFieldVisible(f, rowValues)) return null;
                            const req = isFormFieldRequired(f, rowValues);
                            return (
                              <div key={f.field_id} className="space-y-1.5">
                                {f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING' && (
                                  <label className="block text-sm font-semibold text-slate-800">
                                    {f.label}
                                    {req && <span className="ml-1 text-red-600">*</span>}
                                  </label>
                                )}
                                {renderFieldInput(
                                  f,
                                  rowObj[f.field_key],
                                  (val) => updateRepeatAnswer(section.section_id, rIdx, f.field_key, val),
                                  req,
                                  { sectionId: section.section_id, rowIdx: rIdx }
                                )}
                                {f.help_text && f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING' && (
                                  <p className="text-xs text-slate-500">{f.help_text}</p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {!isReadOnly && (repeatSections[section.section_id] || []).length < (section.max_repeats || 10) && (
                    <div className="pt-3">
                      <button
                        type="button"
                        onClick={() => addRepeatRow(section.section_id, section.max_repeats || 10)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3.5 text-xs font-semibold text-[#0F294A] hover:bg-slate-100"
                      >
                        <Plus className="h-4 w-4" />
                        Add Another {section.title} Entry
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-4 space-y-5">
                  {secFields.map((f) => {
                    if (!isFormFieldVisible(f, answers)) return null;
                    const req = isFormFieldRequired(f, answers);
                    return (
                      <div key={f.field_id} className="space-y-1.5">
                        {f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING' && (
                          <label className="block text-sm font-semibold text-slate-800">
                            {f.label}
                            {req && <span className="ml-1 text-red-600">*</span>}
                          </label>
                        )}
                        {renderFieldInput(
                          f,
                          answers[f.field_key],
                          (val) => updateAnswer(f.field_key, val),
                          req
                        )}
                        {f.help_text && f.field_type !== 'INSTRUCTIONS' && f.field_type !== 'SECTION_HEADING' && (
                          <p className="text-xs text-slate-500">{f.help_text}</p>
                        )}
                      </div>
                    );
                  })}
                  {secFields.length === 0 && (
                    <p className="text-xs italic text-slate-400">No questions configured in this section.</p>
                  )}
                </div>
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2">
            {form.is_multipage && currentPageIndex > 0 && (
              <button
                type="button"
                onClick={() => setCurrentPageIndex((p) => Math.max(0, p - 1))}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <ChevronLeft className="h-4 w-4" />
                Previous
              </button>
            )}
            {!isReadOnly && (
              <button
                type="button"
                disabled={savingDraft}
                onClick={handleSaveDraft}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {savingDraft ? 'Saving...' : 'Save Draft'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {form.is_multipage && currentPageIndex < sections.length - 1 ? (
              <button
                type="button"
                onClick={() => {
                  const err = validateSectionFields(sections[currentPageIndex].section_id);
                  if (err) {
                    setErrorMsg(err);
                    return;
                  }
                  setErrorMsg(null);
                  setCurrentPageIndex((p) => Math.min(sections.length - 1, p + 1));
                }}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-md bg-[#0F294A] px-5 text-sm font-semibold text-white hover:bg-[#173B6A]"
              >
                Next Page
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              !isReadOnly && (
                <button
                  type="submit"
                  disabled={submitting || uploadingKey !== null}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md bg-[#15803D] px-5 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  {submitting ? 'Submitting...' : activeSubObj?.status === 'SUBMITTED' ? 'Update Submission' : 'Submit Form'}
                </button>
              )
            )}
          </div>
        </div>
      </form>
    </div>
  );
};
