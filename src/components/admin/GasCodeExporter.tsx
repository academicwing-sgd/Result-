import { useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  RotateCcw,
  Search,
} from 'lucide-react';
import { GAS_BACKEND_FILES, GAS_BACKEND_README, type GasBackendFileEntry } from '../../data/gasBackendBundle';

async function copyTextWithMobileFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (common inside mobile iframes)
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function GasCodeExporter() {
  const [copiedFiles, setCopiedFiles] = useState<Record<string, boolean>>({});
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'warn'; text: string } | null>(null);
  const previewTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleFiles = normalizedQuery
    ? GAS_BACKEND_FILES.filter(
        (f) =>
          f.fileName.toLowerCase().includes(normalizedQuery) ||
          f.appsScriptName.toLowerCase().includes(normalizedQuery) ||
          f.summary.toLowerCase().includes(normalizedQuery)
      )
    : GAS_BACKEND_FILES;

  const copiedCount = GAS_BACKEND_FILES.filter((f) => copiedFiles[f.fileName]).length;

  const handleCopyFile = async (entry: GasBackendFileEntry) => {
    const ok = await copyTextWithMobileFallback(entry.content);
    if (ok) {
      setCopiedFiles((prev) => ({ ...prev, [entry.fileName]: true }));
      setFeedback({
        type: 'success',
        text: `Copied ${entry.fileName} (${entry.content.split('\n').length} lines). Paste it into Apps Script file "${entry.appsScriptName}".`,
      });
    } else {
      setExpandedFile(entry.fileName);
      setFeedback({
        type: 'warn',
        text: `Automatic clipboard access was blocked by your mobile browser. Tap inside the code box below for ${entry.fileName}, choose Select All, and tap Copy.`,
      });
      setTimeout(() => {
        if (previewTextareaRef.current) {
          previewTextareaRef.current.focus();
          previewTextareaRef.current.select();
          previewTextareaRef.current.setSelectionRange(0, entry.content.length);
        }
      }, 60);
    }
  };

  const handleCopyName = async (entry: GasBackendFileEntry) => {
    const ok = await copyTextWithMobileFallback(entry.appsScriptName);
    if (ok) {
      setFeedback({
        type: 'success',
        text: `Copied script name "${entry.appsScriptName}".`,
      });
    }
  };

  const handleSelectPreviewAll = () => {
    if (!previewTextareaRef.current) return;
    previewTextareaRef.current.focus();
    previewTextareaRef.current.select();
    previewTextareaRef.current.setSelectionRange(0, previewTextareaRef.current.value.length);
  };

  const handleDownloadAllBundle = () => {
    const sections = GAS_BACKEND_FILES.map(
      (f) =>
        `================================================================================\n` +
        `FILE ${String(f.order).padStart(2, '0')}: ${f.fileName} (Apps Script Name: ${f.appsScriptName})\n` +
        `================================================================================\n\n` +
        f.content
    ).join('\n\n');

    const fullText =
      `HED SARGODHA EXAM PORTAL — STANDALONE GOOGLE APPS SCRIPT BACKEND (GAS_BACKEND)\n\n` +
      sections +
      `\n\n================================================================================\nREADME.md\n================================================================================\n\n` +
      GAS_BACKEND_README;

    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `HED_Sargodha_GAS_BACKEND_All_${GAS_BACKEND_FILES.length}_Files.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2">
            <Code2 className="h-5 w-5 text-[#0F294A] shrink-0" />
            <h3 className="text-base sm:text-lg font-semibold text-slate-900">
              Google Apps Script Backend Code (Mobile Copy Center)
            </h3>
          </div>
          <p className="mt-1 text-xs sm:text-sm text-slate-600">
            Copy each of the {GAS_BACKEND_FILES.length} files below with one tap and paste directly into{' '}
            <span className="font-mono text-slate-800">script.google.com</span>. When adding a new
            Script in Apps Script, enter the name without <span className="font-mono">.gs</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <BookOpen className="h-4 w-4" />
            {showGuide ? 'Hide Setup Guide' : 'Setup Guide'}
          </button>
          <button
            type="button"
            onClick={handleDownloadAllBundle}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#0F294A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1a3d6b]"
          >
            <Download className="h-4 w-4" />
            Download All (.txt)
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-slate-800 tabular-nums">
            Copied {copiedCount} / {GAS_BACKEND_FILES.length} files
          </span>
          <div className="w-28 sm:w-40 h-2 rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-[#15803D] transition-all"
              style={{ width: `${Math.round((copiedCount / GAS_BACKEND_FILES.length) * 100)}%` }}
            />
          </div>
        </div>
        {copiedCount > 0 ? (
          <button
            type="button"
            onClick={() => {
              setCopiedFiles({});
              setFeedback(null);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Progress
          </button>
        ) : null}
      </div>

      {feedback ? (
        <div
          className={`rounded-lg border px-4 py-3 text-xs sm:text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          {feedback.text}
        </div>
      ) : null}

      {showGuide ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-slate-800">GAS_BACKEND/README.md</h4>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextWithMobileFallback(GAS_BACKEND_README);
                if (ok) {
                  setFeedback({ type: 'success', text: 'Copied setup guide (README.md).' });
                }
              }}
              className="min-h-[36px] inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Guide
            </button>
          </div>
          <textarea
            readOnly
            value={GAS_BACKEND_README}
            rows={12}
            className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-800 focus:outline-none"
          />
        </div>
      ) : null}

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter script files (e.g. MasterDataService, Router, Config)..."
            aria-label="Filter Google Apps Script files"
            className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-900 focus:border-[#0F294A] focus:outline-none"
          />
        </div>
        {searchQuery ? (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 shrink-0"
          >
            Show All ({GAS_BACKEND_FILES.length})
          </button>
        ) : null}
      </div>

      <div className="space-y-3">
        {visibleFiles.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
            No Google Apps Script files match &ldquo;{searchQuery}&rdquo;.
          </div>
        ) : null}
        {visibleFiles.map((entry) => {
          const isCopied = Boolean(copiedFiles[entry.fileName]);
          const isExpanded = expandedFile === entry.fileName;
          const lineCount = entry.content.split('\n').length;

          return (
            <div
              key={entry.fileName}
              className={`rounded-xl border transition-colors ${
                isCopied ? 'border-emerald-300 bg-emerald-50/40' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center justify-center rounded-md bg-[#0F294A] px-2 py-0.5 text-[11px] font-mono font-semibold text-white tabular-nums">
                      {String(entry.order).padStart(2, '0')}
                    </span>
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {entry.fileName}
                    </span>
                    {!entry.isManifest ? (
                      <button
                        type="button"
                        onClick={() => handleCopyName(entry)}
                        title="Tap to copy exact script name for Apps Script"
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-mono text-slate-700 hover:bg-slate-200"
                      >
                        Script name: {entry.appsScriptName}
                        <Copy className="h-3 w-3 text-slate-500" />
                      </button>
                    ) : (
                      <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        Manifest
                      </span>
                    )}
                    {isCopied ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                        <Check className="h-3 w-3" />
                        Copied
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-slate-600">
                    {entry.summary}{' '}
                    <span className="font-mono text-slate-400">({lineCount} lines)</span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyFile(entry)}
                    className={`flex-1 sm:flex-initial min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
                      isCopied
                        ? 'bg-[#15803D] text-white hover:bg-[#166534]'
                        : 'bg-[#0F294A] text-white hover:bg-[#1a3d6b]'
                    }`}
                  >
                    {isCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {isCopied ? 'Copied Again' : 'Copy Code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpandedFile(isExpanded ? null : entry.fileName)}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {isExpanded ? (
                      <>
                        Hide
                        <ChevronUp className="h-4 w-4" />
                      </>
                    ) : (
                      <>
                        View
                        <ChevronDown className="h-4 w-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>

              {isExpanded ? (
                <div className="border-t border-slate-200 bg-slate-50 p-3 sm:p-4 space-y-2 rounded-b-xl">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600">
                      Tap inside box or tap Select All if needed on mobile
                    </span>
                    <button
                      type="button"
                      onClick={handleSelectPreviewAll}
                      className="min-h-[36px] rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Select All
                    </button>
                  </div>
                  <textarea
                    ref={previewTextareaRef}
                    readOnly
                    value={entry.content}
                    rows={12}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs text-slate-800 focus:border-[#0F294A] focus:outline-none"
                  />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
