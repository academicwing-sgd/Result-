import { useCallback, useEffect, useState } from 'react';
import { Shield, Trash2 } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { ROLE_LABELS, type SessionInfo } from '../../types/domain';

export function SessionsPanel() {
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiClient.getActiveSessions();
      setSessions(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load active sessions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleRevoke = async (sessionId: string) => {
    try {
      await apiClient.revokeSession(sessionId);
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke session.');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex items-center justify-between pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Shield className="h-5 w-5 text-[#0F294A]" />
            Active Sessions & Expiration Control
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Active authenticated sessions with 8-hour absolute expiration and 60-minute idle timeout.
          </p>
        </div>
      </div>

      {error ? (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      ) : null}

      <div className="mt-4 overflow-x-auto">
        {loading ? (
          <p className="text-sm text-slate-500">Loading active sessions...</p>
        ) : sessions.length === 0 ? (
          <p className="text-sm text-slate-500">No active sessions found.</p>
        ) : (
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2.5 pr-4 font-semibold">Session ID</th>
                <th className="py-2.5 pr-4 font-semibold">Role</th>
                <th className="py-2.5 pr-4 font-semibold">Last Activity</th>
                <th className="py-2.5 pr-4 font-semibold">Expires At</th>
                <th className="py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.map((s) => (
                <tr key={s.session_id} className="hover:bg-slate-50">
                  <td className="py-3 pr-4 font-mono text-xs text-slate-700">{s.session_id}</td>
                  <td className="py-3 pr-4 text-xs text-slate-700">{ROLE_LABELS[s.role]}</td>
                  <td className="py-3 pr-4 font-mono text-xs tabular-nums text-slate-600">
                    {new Date(s.last_activity_at).toLocaleString()}
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs tabular-nums text-slate-600">
                    {new Date(s.expires_at).toLocaleString()}
                  </td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleRevoke(s.session_id)}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
