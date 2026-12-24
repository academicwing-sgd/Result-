import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ImagePlus,
  Loader2,
  PenTool,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { CollegeBrandingAssets } from '../../types/domain';
import {
  processCollegeLogoFile,
  processSignatureFile,
  readCachedCollegeBranding,
  saveCachedCollegeBranding,
} from '../../utils/brandingImages';

interface CollegeBrandingCardProps {
  collegeId: string;
  collegeName: string;
}

type AssetKey =
  | 'logo_data_url'
  | 'controller_signature_data_url'
  | 'principal_signature_data_url';

export function CollegeBrandingCard({ collegeId, collegeName }: CollegeBrandingCardProps) {
  const [branding, setBranding] = useState<CollegeBrandingAssets>({
    college_id: collegeId,
    logo_data_url: null,
    controller_signature_data_url: null,
    principal_signature_data_url: null,
    updated_at: null,
  });
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<AssetKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const logoInputRef = useRef<HTMLInputElement>(null);
  const ctrlInputRef = useRef<HTMLInputElement>(null);
  const prinInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const cached = readCachedCollegeBranding(collegeId);
    if (cached) {
      setBranding(cached);
    }
    apiClient
      .getControllerBranding(collegeId)
      .then((data) => {
        if (!active) return;
        setBranding(data);
        saveCachedCollegeBranding(data);
        setError(null);
      })
      .catch(() => {
        // Keep cached copy silently if remote backend is not yet updated
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [collegeId]);

  async function handleFileSelect(key: AssetKey, file: File | undefined) {
    if (!file) return;
    setError(null);
    setSuccess(null);
    setSavingKey(key);
    try {
      const processedDataUrl =
        key === 'logo_data_url'
          ? await processCollegeLogoFile(file)
          : await processSignatureFile(file);

      const label =
        key === 'logo_data_url'
          ? 'College official logo'
          : key === 'controller_signature_data_url'
            ? 'Controller of Examinations signature'
            : 'Principal signature';

      const optimistic: CollegeBrandingAssets = {
        ...branding,
        college_id: collegeId,
        [key]: processedDataUrl,
        updated_at: new Date().toISOString(),
      };

      try {
        const saved = await apiClient.saveControllerBranding({
          college_id: collegeId,
          [key]: processedDataUrl,
        });
        setBranding(saved);
        saveCachedCollegeBranding(saved);
        setSuccess(`${label} saved and active for all Student DMC PDFs.`);
      } catch (apiErr) {
        // Save locally as a fallback when live Apps Script hasn't been redeployed yet
        const msg = apiErr instanceof Error ? apiErr.message : '';
        if (msg.includes('UNKNOWN_ACTION') || msg.includes('404')) {
          setBranding(optimistic);
          saveCachedCollegeBranding(optimistic);
          setSuccess(
            `${label} saved on this browser for DMC exports. Redeploy the Google Apps Script backend to sync it across all devices.`
          );
        } else {
          throw apiErr;
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process and save image.');
    } finally {
      setSavingKey(null);
    }
  }

  async function handleRemove(key: AssetKey) {
    setError(null);
    setSuccess(null);
    setSavingKey(key);
    const label =
      key === 'logo_data_url'
        ? 'College official logo'
        : key === 'controller_signature_data_url'
          ? 'Controller of Examinations signature'
          : 'Principal signature';
    const optimistic: CollegeBrandingAssets = {
      ...branding,
      college_id: collegeId,
      [key]: null,
      updated_at: new Date().toISOString(),
    };
    try {
      const saved = await apiClient.saveControllerBranding({
        college_id: collegeId,
        [key]: '',
      });
      setBranding(saved);
      saveCachedCollegeBranding(saved);
      setSuccess(
        key === 'logo_data_url'
          ? `${label} removed. Default HED Sargodha crest will be shown on DMCs.`
          : `${label} removed. Signature line will print blank on DMCs.`
      );
    } catch (apiErr) {
      const msg = apiErr instanceof Error ? apiErr.message : '';
      if (msg.includes('UNKNOWN_ACTION') || msg.includes('404')) {
        setBranding(optimistic);
        saveCachedCollegeBranding(optimistic);
        setSuccess(`${label} removed from this browser.`);
      } else {
        setError(msg || 'Unable to remove image.');
      }
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-200">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <ImagePlus className="h-4 w-4 text-[#0F294A]" />
            DMC Official Logo &amp; Electronic Signatures
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Customize Student Detailed Marks Certificates generated for {collegeName}. Images are
            automatically resized and white paper backgrounds are cleaned for signatures.
          </p>
        </div>
        {branding.updated_at && !loading && (
          <span className="text-[11px] font-mono text-slate-500 shrink-0">
            Updated {new Date(branding.updated_at).toLocaleDateString('en-PK')}
          </span>
        )}
      </div>

      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{success}</span>
        </div>
      )}

      {loading ? (
        <div className="mt-5 flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading uploaded DMC logo and signatures...
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* 1. Official College Logo */}
          <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between bg-slate-50/50">
            <div>
              <div className="text-xs font-semibold text-slate-900">College Official Logo</div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Replaces the top-left HED Sargodha crest on this college&apos;s Student DMCs.
              </p>

              {/* Preview matching navy DMC header */}
              <div className="mt-3.5 rounded-md bg-[#0F294A] py-4 px-3 flex flex-col items-center justify-center border-b-[3px] border-[#C59B27]">
                <div className="h-16 w-16 rounded-full bg-white ring-2 ring-[#C59B27] flex items-center justify-center overflow-hidden p-1">
                  {branding.logo_data_url ? (
                    <img
                      src={branding.logo_data_url}
                      alt={`${collegeName} logo`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <span className="text-[10px] font-bold text-[#0F294A] text-center leading-tight">
                      DEFAULT
                      <br />
                      HED
                    </span>
                  )}
                </div>
                <span className="mt-2 text-[10px] text-slate-200">
                  {branding.logo_data_url ? 'Custom college crest active' : 'Using default HED Sargodha crest'}
                </span>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleFileSelect('logo_data_url', file);
                }}
              />
              <button
                type="button"
                disabled={savingKey !== null}
                onClick={() => logoInputRef.current?.click()}
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
              >
                {savingKey === 'logo_data_url' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {branding.logo_data_url ? 'Replace Logo' : 'Upload Logo'}
              </button>
              {branding.logo_data_url && (
                <button
                  type="button"
                  disabled={savingKey !== null}
                  onClick={() => void handleRemove('logo_data_url')}
                  className="min-h-[36px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:opacity-50"
                  title="Remove logo"
                  aria-label="Remove college logo"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 2. Controller of Examinations Signature */}
          <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between bg-slate-50/50">
            <div>
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <PenTool className="h-3.5 w-3.5 text-[#0F294A]" />
                Controller of Examinations Signature
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Placed above the left signature line on Student DMCs.
              </p>

              <div className="mt-3.5 rounded-md bg-white border border-slate-200 px-4 pt-5 pb-3 flex flex-col items-center justify-end min-h-[112px]">
                <div className="h-11 w-full flex items-end justify-center mb-1">
                  {branding.controller_signature_data_url ? (
                    <img
                      src={branding.controller_signature_data_url}
                      alt="Controller of Examinations signature"
                      className="max-h-11 max-w-[180px] object-contain"
                    />
                  ) : (
                    <span className="text-[11px] text-slate-400 italic">No signature uploaded</span>
                  )}
                </div>
                <div className="w-40 border-t border-slate-500 pt-1 text-center">
                  <div className="text-[10px] font-semibold text-slate-900">
                    Controller of Examinations
                  </div>
                  <div className="text-[9px] text-slate-500">College Examination Cell</div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <input
                ref={ctrlInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleFileSelect('controller_signature_data_url', file);
                }}
              />
              <button
                type="button"
                disabled={savingKey !== null}
                onClick={() => ctrlInputRef.current?.click()}
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
              >
                {savingKey === 'controller_signature_data_url' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {branding.controller_signature_data_url ? 'Replace Signature' : 'Upload Signature'}
              </button>
              {branding.controller_signature_data_url && (
                <button
                  type="button"
                  disabled={savingKey !== null}
                  onClick={() => void handleRemove('controller_signature_data_url')}
                  className="min-h-[36px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:opacity-50"
                  title="Remove signature"
                  aria-label="Remove Controller signature"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* 3. Principal Signature & Stamp */}
          <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between bg-slate-50/50">
            <div>
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <PenTool className="h-3.5 w-3.5 text-[#15803D]" />
                Principal Signature &amp; Stamp
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Placed above the right signature line on Student DMCs.
              </p>

              <div className="mt-3.5 rounded-md bg-white border border-slate-200 px-4 pt-5 pb-3 flex flex-col items-center justify-end min-h-[112px]">
                <div className="h-11 w-full flex items-end justify-center mb-1">
                  {branding.principal_signature_data_url ? (
                    <img
                      src={branding.principal_signature_data_url}
                      alt="Principal signature"
                      className="max-h-11 max-w-[180px] object-contain"
                    />
                  ) : (
                    <span className="text-[11px] text-slate-400 italic">No signature uploaded</span>
                  )}
                </div>
                <div className="w-40 border-t border-slate-500 pt-1 text-center">
                  <div className="text-[10px] font-semibold text-slate-900">
                    Principal Signature &amp; Stamp
                  </div>
                  <div className="text-[9px] text-slate-500">Official Seal Required</div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <input
                ref={prinInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleFileSelect('principal_signature_data_url', file);
                }}
              />
              <button
                type="button"
                disabled={savingKey !== null}
                onClick={() => prinInputRef.current?.click()}
                className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F294A] text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
              >
                {savingKey === 'principal_signature_data_url' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {branding.principal_signature_data_url ? 'Replace Signature' : 'Upload Signature'}
              </button>
              {branding.principal_signature_data_url && (
                <button
                  type="button"
                  disabled={savingKey !== null}
                  onClick={() => void handleRemove('principal_signature_data_url')}
                  className="min-h-[36px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:opacity-50"
                  title="Remove signature"
                  aria-label="Remove Principal signature"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <p className="mt-4 text-[11px] text-slate-500">
        Tip: For best print quality, upload a square PNG/JPG college logo and clear photos of black
        or blue ink signatures on white paper. Coloured stamps on signatures are preserved.
      </p>
    </section>
  );
}
