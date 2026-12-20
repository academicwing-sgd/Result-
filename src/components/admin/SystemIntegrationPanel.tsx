import { Suspense, useEffect, useState } from 'react';
import { CheckCircle2, Database, RefreshCw, Server } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { WORKSHEET_NAMES, type GasStatusInfo } from '../../types/domain';
import { PanelErrorBoundary, lazyWithRetry } from '../common/ChunkErrorBoundary';

const GasCodeExporter = lazyWithRetry(() =>
  import('./GasCodeExporter').then((m) => ({ default: m.GasCodeExporter }))
);

export function SystemIntegrationPanel() {
  const [status, setStatus] = useState<GasStatusInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.getGasStatus();
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check backend integration status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleBootstrapSheets = async () => {
    setBootstrapping(true);
    setMessage(null);
    setError(null);
    try {
      const res = await apiClient.bootstrapRemoteSheets();
      setMessage(
        `Verified ${res.totalWorksheets} worksheets in Google Sheets (${res.createdSheets.length} created, ${res.verifiedSheets.length} existing preserved).`
      );
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to bootstrap Google Sheets workbook.');
    } finally {
      setBootstrapping(false);
    }
  };

  const worksheets = Array.isArray(status?.worksheets) && status.worksheets.length > 0
    ? status.worksheets
    : WORKSHEET_NAMES;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Google Sheets &amp; Apps Script Backend Integration
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Server-side connection status for the central 28-worksheet Google Sheets workbook and
              Google Drive file repository.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadStatus}
              disabled={loading}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Checking...' : 'Refresh Status'}
            </button>
            <button
              type="button"
              disabled={bootstrapping || !status?.gasConfigured}
              onClick={handleBootstrapSheets}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-lg bg-[#15803D] px-4 py-2 text-xs font-medium text-white hover:bg-[#166534] disabled:opacity-50 whitespace-nowrap"
            >
              <Database className="h-3.5 w-3.5" />
              {bootstrapping ? 'Initializing...' : 'Initialize 28 Sheets'}
            </button>
          </div>
        </div>

        {message ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {message}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {error}
          </div>
        ) : null}

        {loading && !status ? (
          <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            Checking Google Apps Script and 28-worksheet database configuration...
          </div>
        ) : null}

        {status ? (
          <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Server className="h-4 w-4 text-[#0F294A]" />
                <span>Active Data Engine</span>
              </div>
              <p className="mt-2 text-sm font-semibold text-slate-900">
                {status.backendMode === 'GAS_GOOGLE_SHEETS'
                  ? 'Live Google Apps Script + Sheets'
                  : 'Server-Side 28-Table SQLite Store'}
              </p>
              <p className="mt-1 text-xs text-slate-600">{status.gasMessage}</p>
              {status.backendMode === 'GAS_GOOGLE_SHEETS' ? (
                <p className="mt-1.5 text-[11px] font-mono text-slate-500">
                  Live version: {status.gasVersion || 'Older / unversioned deployment'}
                </p>
              ) : null}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                <span>Environment Secrets</span>
              </div>
              <dl className="mt-2 space-y-1 text-xs text-slate-700">
                <div className="flex justify-between">
                  <dt>GAS_WEB_APP_URL</dt>
                  <dd className="font-mono">{status.gasConfigured ? 'Configured' : 'Unset'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>SPREADSHEET_ID</dt>
                  <dd className="font-mono">{status.spreadsheetConfigured ? 'Configured' : 'Unset'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>DRIVE_ROOT_FOLDER_ID</dt>
                  <dd className="font-mono">{status.driveFolderConfigured ? 'Configured' : 'Unset'}</dd>
                </div>
              </dl>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Database className="h-4 w-4 text-[#0F294A]" />
                <span>Schema Coverage</span>
              </div>
              <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
                {worksheets.length}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Central workbook tables and Google Sheets tabs synchronized across all modules.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      <PanelErrorBoundary title="Google Apps Script code copy center could not be loaded">
        <Suspense
          fallback={
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
              Loading Google Apps Script code copy center...
            </div>
          }
        >
          <GasCodeExporter />
        </Suspense>
      </PanelErrorBoundary>

      {status ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900">
            Central Workbook Worksheet Registry ({worksheets.length} Tabs)
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            These exact tab names are provisioned idempotently by Google Apps Script without
            overwriting existing rows.
          </p>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            {worksheets.map((name, idx) => (
              <div
                key={name}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono text-slate-800 flex items-center justify-between"
              >
                <span className="truncate">{name}</span>
                <span className="text-slate-400 tabular-nums ml-2">{String(idx + 1).padStart(2, '0')}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
