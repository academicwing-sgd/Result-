import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Loader2,
  MessageCircle,
  Phone,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import {
  normalizePakistanPhone,
  readDispatchState,
  writeDispatchState,
} from '../../utils/resultDispatch';
import { ButtonProgressFill } from '../common/ActionProgressBar';

interface CollegeWhatsappNumberCardProps {
  collegeId: string;
  collegeName: string;
  onSaved?: (savedNumber: string) => void;
  compact?: boolean;
  onOpenBulkSender?: () => void;
}

export function CollegeWhatsappNumberCard({
  collegeId,
  collegeName,
  onSaved,
  compact = false,
  onOpenBulkSender,
}: CollegeWhatsappNumberCardProps) {
  const [savedNumber, setSavedNumber] = useState('');
  const [draftNumber, setDraftNumber] = useState('');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setFeedback(null);

    const localFallback =
      readDispatchState().college_whatsapp_numbers?.[collegeId] || '';

    apiClient
      .getControllerWhatsappNumber(collegeId)
      .then((data) => {
        if (!active) return;
        const val = data.whatsapp_number || localFallback;
        setSavedNumber(val);
        setDraftNumber(val);
        setUpdatedAt(data.updated_at || null);
        if (val) onSaved?.(val);
      })
      .catch(() => {
        if (!active) return;
        setSavedNumber(localFallback);
        setDraftNumber(localFallback);
        if (localFallback) onSaved?.(localFallback);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [collegeId]);

  const trimmedDraft = draftNumber.trim();
  const normalized = normalizePakistanPhone(trimmedDraft);
  const isDirty = trimmedDraft !== savedNumber;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (trimmedDraft && !normalized.valid) {
      setError('Enter a valid mobile number (e.g. 03001234567 or +923001234567).');
      return;
    }

    setSaving(true);
    const localState = readDispatchState();
    const nextLocal = {
      ...localState,
      college_whatsapp_numbers: {
        ...(localState.college_whatsapp_numbers || {}),
        [collegeId]: trimmedDraft,
      },
    };
    writeDispatchState(nextLocal);

    try {
      const updated = await apiClient.saveControllerWhatsappNumber({
        college_id: collegeId,
        whatsapp_number: trimmedDraft,
      });
      setSavedNumber(updated.whatsapp_number);
      setDraftNumber(updated.whatsapp_number);
      setUpdatedAt(updated.updated_at);
      onSaved?.(updated.whatsapp_number);
      setFeedback(
        updated.whatsapp_number
          ? 'College WhatsApp number saved as the intended sender account.'
          : 'College WhatsApp number cleared.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // If an older live backend does not have this endpoint yet, keep local copy safely
      if (/unknown action|404|not found/i.test(msg)) {
        setSavedNumber(trimmedDraft);
        setDraftNumber(trimmedDraft);
        onSaved?.(trimmedDraft);
        setFeedback('Saved on this device. Redeploy backend to sync across devices.');
      } else {
        setError(msg || 'Unable to save WhatsApp number.');
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className={`bg-white border border-slate-200 rounded-xl ${
        compact ? 'p-4 sm:p-5 space-y-3' : 'p-6 space-y-4'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 pb-3 border-b border-slate-200">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <MessageCircle className="h-4 w-4 text-[#15803D]" />
            Official College WhatsApp Number (Manual Result Sharing)
          </h3>
          <p className="text-xs text-slate-600 max-w-2xl">
            Register the personal WhatsApp number for <strong>{collegeName}</strong> as the
            intended sender account when sharing results via WhatsApp Click-to-Chat (no paid
            WhatsApp Business API required).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {loading ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading...
            </span>
          ) : savedNumber && normalizePakistanPhone(savedNumber).valid ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-xs font-semibold text-[#15803D] whitespace-nowrap">
              <ShieldCheck className="h-3.5 w-3.5" />
              Registered · {savedNumber}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-800 whitespace-nowrap">
              <ShieldAlert className="h-3.5 w-3.5" />
              Not Registered
            </span>
          )}
        </div>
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

      <form onSubmit={handleSave} className="space-y-2.5">
        <div className="flex flex-col md:flex-row md:items-end gap-3">
          <div className="flex-1 min-w-0">
            <label
              htmlFor={`ctrl-wa-number-${collegeId}`}
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Controller&apos;s Registered WhatsApp Number (Pakistan or International)
            </label>
            <div className="relative">
              <Phone className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id={`ctrl-wa-number-${collegeId}`}
                type="tel"
                inputMode="tel"
                value={draftNumber}
                disabled={loading || saving}
                onChange={(e) => {
                  setDraftNumber(e.target.value);
                  setError(null);
                  setFeedback(null);
                }}
                placeholder="e.g. 03001234567 or +923001234567"
                maxLength={24}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#15803D]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="submit"
              disabled={loading || saving || (!isDirty && Boolean(savedNumber))}
              className="relative overflow-hidden min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#15803D] text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-55 whitespace-nowrap"
            >
              {saving ? <ButtonProgressFill tone="green" /> : null}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Save WhatsApp Number'
                )}
              </span>
            </button>

            {onOpenBulkSender ? (
              <button
                type="button"
                onClick={onOpenBulkSender}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] whitespace-nowrap"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                Send Results via WhatsApp
              </button>
            ) : null}
          </div>
        </div>

        <p className="text-[11px] text-slate-500 leading-relaxed">
          Note: Standard WhatsApp links (<span className="font-mono">wa.me</span>) always open in
          the WhatsApp account currently active on your phone or browser and cannot automatically
          force a specific sender number. On dual-app Android phones or WhatsApp Web, make sure
          your registered number above is the active account before pressing Send.
          {updatedAt ? ` Last updated: ${new Date(updatedAt).toLocaleString('en-PK')}.` : ''}
        </p>
      </form>
    </section>
  );
}
