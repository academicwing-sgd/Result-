import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Building2, Edit3, Plus, Power, Search, X } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { CollegeRecord } from '../../types/domain';

export function CollegesQuickPanel() {
  const [colleges, setColleges] = useState<CollegeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [tehsilFilter, setTehsilFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  // Create fields
  const [collegeCode, setCollegeCode] = useState('');
  const [collegeName, setCollegeName] = useState('');
  const [tehsil, setTehsil] = useState('Sargodha');
  const [genderType, setGenderType] = useState<'BOYS' | 'GIRLS' | 'COED'>('BOYS');
  const [principalName, setPrincipalName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Edit modal
  const [editTarget, setEditTarget] = useState<CollegeRecord | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editName, setEditName] = useState('');
  const [editTehsil, setEditTehsil] = useState('');
  const [editGender, setEditGender] = useState<'BOYS' | 'GIRLS' | 'COED'>('BOYS');
  const [editPrincipal, setEditPrincipal] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const loadColleges = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiClient.listColleges();
      setColleges(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load colleges.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadColleges();
  }, [loadColleges]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      const created = await apiClient.createCollege({
        college_code: collegeCode,
        college_name: collegeName,
        tehsil,
        gender_type: genderType,
        principal_name: principalName,
        contact_phone: contactPhone,
        email,
      });
      setCollegeCode('');
      setCollegeName('');
      setPrincipalName('');
      setContactPhone('');
      setEmail('');
      setShowCreate(false);
      setFeedback(`Registered college ${created.college_name} (${created.college_code}).`);
      await loadColleges();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register college.');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (c: CollegeRecord) => {
    setEditTarget(c);
    setEditCode(c.college_code);
    setEditName(c.college_name);
    setEditTehsil(c.tehsil || 'Sargodha');
    setEditGender(c.gender_type || 'BOYS');
    setEditPrincipal(c.principal_name || '');
    setEditPhone(c.contact_phone || '');
    setEditEmail(c.email || '');
  };

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await apiClient.updateCollege(editTarget.college_id, {
        college_code: editCode,
        college_name: editName,
        tehsil: editTehsil,
        gender_type: editGender,
        principal_name: editPrincipal,
        contact_phone: editPhone,
        email: editEmail,
      });
      setEditTarget(null);
      setFeedback(`Updated college record ${updated.college_name} (${updated.college_code}).`);
      await loadColleges();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update college.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleStatus = async (c: CollegeRecord) => {
    setError(null);
    setFeedback(null);
    try {
      await apiClient.setCollegeStatus(c.college_id, !c.is_active);
      setFeedback(`${c.college_name} is now ${!c.is_active ? 'Active' : 'Deactivated'}.`);
      await loadColleges();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update college status.');
    }
  };

  const uniqueTehsils = Array.from(new Set(colleges.map((c) => c.tehsil).filter(Boolean))).sort();

  const filtered = colleges.filter((c) => {
    if (tehsilFilter && c.tehsil !== tehsilFilter) return false;
    if (statusFilter === 'ACTIVE' && !c.is_active) return false;
    if (statusFilter === 'INACTIVE' && c.is_active) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        c.college_name.toLowerCase().includes(q) ||
        c.college_code.toLowerCase().includes(q) ||
        (c.principal_name || '').toLowerCase().includes(q) ||
        (c.tehsil || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">District Sargodha Colleges Registry</h2>
            <p className="mt-1 text-sm text-slate-600">
              Register, edit, filter, and manage activation state for affiliated public colleges in District Sargodha.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b] whitespace-nowrap self-start"
          >
            <Plus className="h-4 w-4" />
            {showCreate ? 'Close Form' : 'Register College'}
          </button>
        </div>

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        ) : null}

        {showCreate ? (
          <form
            onSubmit={handleCreate}
            className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-b border-slate-200 pb-6"
          >
            <div>
              <label htmlFor="colCode" className="block text-xs font-medium text-slate-700 mb-1">
                College Code
              </label>
              <input
                id="colCode"
                type="text"
                required
                value={collegeCode}
                onChange={(e) => setCollegeCode(e.target.value)}
                placeholder="e.g. SGD-GC-01"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="colName" className="block text-xs font-medium text-slate-700 mb-1">
                Official College Name
              </label>
              <input
                id="colName"
                type="text"
                required
                value={collegeName}
                onChange={(e) => setCollegeName(e.target.value)}
                placeholder="e.g. Govt. Graduate College, Sargodha"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="colTehsil" className="block text-xs font-medium text-slate-700 mb-1">
                Tehsil
              </label>
              <input
                id="colTehsil"
                type="text"
                required
                value={tehsil}
                onChange={(e) => setTehsil(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="colGender" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                id="colGender"
                value={genderType}
                onChange={(e) => setGenderType(e.target.value as 'BOYS' | 'GIRLS' | 'COED')}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="BOYS">Boys</option>
                <option value="GIRLS">Girls</option>
                <option value="COED">Co-Education</option>
              </select>
            </div>
            <div>
              <label htmlFor="colPrincipal" className="block text-xs font-medium text-slate-700 mb-1">
                Principal Name
              </label>
              <input
                id="colPrincipal"
                type="text"
                value={principalName}
                onChange={(e) => setPrincipalName(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="colPhone" className="block text-xs font-medium text-slate-700 mb-1">
                Contact Phone
              </label>
              <input
                id="colPhone"
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="colEmail" className="block text-xs font-medium text-slate-700 mb-1">
                Official Email
              </label>
              <input
                id="colEmail"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] px-5 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save College'}
              </button>
            </div>
          </form>
        ) : null}

        {/* Search & Filters */}
        <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search college code, name, or principal..."
              className="w-full min-h-[40px] rounded-lg border border-slate-300 pl-9 pr-3 py-1.5 text-sm"
            />
          </div>
          <select
            aria-label="Filter by tehsil"
            value={tehsilFilter}
            onChange={(e) => setTehsilFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All Tehsils</option>
            {uniqueTehsils.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by college status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active Only</option>
            <option value="INACTIVE">Inactive Only</option>
          </select>
          <span className="text-xs text-slate-500 tabular-nums">{filtered.length} college(s)</span>
        </div>

        <div className="mt-4 overflow-x-auto">
          {loading ? (
            <p className="text-sm text-slate-500">Loading registered colleges...</p>
          ) : filtered.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
              <Building2 className="h-6 w-6 mx-auto text-slate-400 mb-2" />
              {colleges.length === 0
                ? 'No colleges registered yet. Click "Register College" to add the first institution.'
                : 'No colleges match your search or filter criteria.'}
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-semibold">Code</th>
                  <th className="py-2.5 pr-4 font-semibold">College Name</th>
                  <th className="py-2.5 pr-4 font-semibold">Tehsil</th>
                  <th className="py-2.5 pr-4 font-semibold">Category</th>
                  <th className="py-2.5 pr-4 font-semibold">Principal</th>
                  <th className="py-2.5 pr-4 font-semibold">Status</th>
                  <th className="py-2.5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((c) => (
                  <tr key={c.college_id} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-mono text-xs text-slate-700">{c.college_code}</td>
                    <td className="py-3 pr-4 font-medium text-slate-900">{c.college_name}</td>
                    <td className="py-3 pr-4 text-slate-600">{c.tehsil}</td>
                    <td className="py-3 pr-4 text-slate-600">{c.gender_type}</td>
                    <td className="py-3 pr-4 text-slate-600">{c.principal_name || '—'}</td>
                    <td className="py-3 pr-4 text-xs font-medium">
                      <span className={c.is_active ? 'text-[#15803D]' : 'text-red-700'}>
                        {c.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(c)}
                          className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(c)}
                          className={`min-h-[34px] inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium ${
                            c.is_active
                              ? 'border-red-200 text-red-700 hover:bg-red-50'
                              : 'border-emerald-200 text-emerald-800 hover:bg-emerald-50'
                          }`}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {c.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Edit College Modal */}
      {editTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 px-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Edit College · {editTarget.college_code}</h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleEditSubmit} className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">College Code</label>
                <input
                  type="text"
                  required
                  value={editCode}
                  onChange={(e) => setEditCode(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={editGender}
                  onChange={(e) => setEditGender(e.target.value as 'BOYS' | 'GIRLS' | 'COED')}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="BOYS">Boys</option>
                  <option value="GIRLS">Girls</option>
                  <option value="COED">Co-Education</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Official College Name</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tehsil</label>
                <input
                  type="text"
                  required
                  value={editTehsil}
                  onChange={(e) => setEditTehsil(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Principal Name</label>
                <input
                  type="text"
                  value={editPrincipal}
                  onChange={(e) => setEditPrincipal(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Contact Phone</label>
                <input
                  type="tel"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Official Email</label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
                >
                  {editSaving ? 'Updating...' : 'Save Updates'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
