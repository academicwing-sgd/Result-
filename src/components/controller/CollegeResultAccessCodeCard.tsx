import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ButtonProgressFill } from '../common/ActionProgressBar';

interface CollegeResultAccessCodeCardProps {
  collegeId: string;
  collegeName: string;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateReadableAccessCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
}

export function CollegeResultAccessCodeCard({
  collegeId,
  collegeName,
}: CollegeResultAccessCodeCardProps) {
  const [savedCode, setSavedCode] = useState('');
  const [draftCode, setDraftCode] = useState('');
  const [isConfigured, setIsConfigured] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showCode, setShowCode] = useState(true);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setFeedback(null);
    apiClient
      .getControllerResultAccessCode(collegeId)
      .then((data) => {
        if (!active) return;
        setSavedCode(data.access_code || '');
        setDraftCode(data.access_code || '');
        setIsConfigured(Boolean(data.is_configured));
        setUpdatedAt(data.updated_at || null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load the College Result Access Code.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [collegeId]);

  const normalizedDraft = draftCode.trim().toUpperCase();
  const isDirty = normalizedDraft !== savedCode;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (!/^[A-Z0-9-]{4,24}$/.test(normalizedDraft)) {
      setError('Use 4 to 24 letters, numbers, or hyphens only (no spaces).');
      return;
    }

    setSaving(true);
    try {
      const updated = await apiClient.saveControllerResultAccessCode({
        college_id: collegeId,
        access_code: normalizedDraft,
      });
      setSavedCode(updated.access_code);
      setDraftCode(updated.access_code);
      setIsConfigured(updated.is_configured);
      setUpdatedAt(updated.updated_at);
      setFeedback(
        'Result Access Code saved. Students must enter this code along with their Roll Number to view or download their DMC online.'
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save Result Access Code.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleCopy() {
    const valueToCopy = normalizedDraft || savedCode;
    if (!valueToCopy) return;
    try {
      await navigator.clipboard.writeText(valueToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setError('Unable to copy automatically. Please select and copy the code manually.');
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#0F294A]" />
            Student Result Access Code (DMC Privacy Protection)
          </h3>
          <p className="text-xs text-slate-600 max-w-2xl">
            Protect student results and DMCs for <strong>{collegeName}</strong>. Students must enter this mandatory code along with their College and Roll Number on the public result page. Share it only with your college&apos;s students (and rotate it anytime if needed).
          </p>
        </div>

        {loading ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 shrink-0">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading...
          </span>
        ) : isConfigured ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-xs font-semibold text-[#15803D] shrink-0 whitespace-nowrap">
            <ShieldCheck className="h-3.5 w-3.5" />
            Protected &amp; Active
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-800 shrink-0 whitespace-nowrap">
            <ShieldAlert className="h-3.5 w-3.5" />
            Not Set · Lookup Locked
          </span>
        )}
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      {feedback ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-[#15803D] shrink-0" />
          <span>{feedback}</span>
        </div>
      ) : null}

      <form onSubmit={handleSave} className="space-y-3">
        <div className="flex flex-col md:flex-row md:items-end gap-3">
          <div className="flex-1 min-w-0">
            <label
              htmlFor="ctrl-result-access-code"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              College Result Access Code (4–24 characters: A–Z, 0–9, hyphen)
            </label>
            <div className="relative">
              <input
                id="ctrl-result-access-code"
                type={showCode ? 'text' : 'password'}
                value={draftCode}
                disabled={loading || saving}
                onChange={(e) => {
                  setDraftCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
                  setFeedback(null);
                  setError(null);
                }}
                placeholder="e.g. GGW-2026 or tap Generate"
                maxLength={24}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white pl-3.5 pr-11 text-sm font-mono font-semibold tracking-wider text-slate-900 uppercase focus:outline-none focus:ring-2 focus:ring-[#0F294A]"
              />
              <button
                type="button"
                onClick={() => setShowCode((v) => !v)}
                aria-label={showCode ? 'Hide access code' : 'Show access code'}
                className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                {showCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading || saving}
              onClick={() => {
                setDraftCode(generateReadableAccessCode());
                setFeedback(null);
                setError(null);
              }}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Generate
            </button>

            <button
              type="button"
              disabled={loading || !normalizedDraft}
              onClick={() => void handleCopy()}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-[#0F294A] hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-[#15803D]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy Code'}
            </button>

            <button
              type="submit"
              disabled={loading || saving || !normalizedDraft || (!isDirty && isConfigured)}
              className="relative overflow-hidden min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-55 whitespace-nowrap"
            >
              {saving ? <ButtonProgressFill tone="green" /> : null}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Saving Code...
                  </>
                ) : (
                  'Save Access Code'
                )}
              </span>
            </button>
          </div>
        </div>

        <p className="text-[11px] text-slate-500">
          {updatedAt
            ? `Last updated: ${new Date(updatedAt).toLocaleString('en-PK')}.`
            : 'Public result search stays locked for your college until you save an access code.'}{' '}
          Changing the code immediately stops old codes from working.
        </p>
      </form>
    </section>
  );
}
