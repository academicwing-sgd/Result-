import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Clock, RefreshCw } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import type { AuthUser, NotificationFeedResponse, NotificationItem } from '../../types/domain';

interface NotificationCenterPanelProps {
  user: AuthUser;
}

const CATEGORY_LABELS: Record<string, string> = {
  ALL: 'All Categories',
  RESULT: 'Examination & Results',
  FORM: 'Dynamic Forms',
  SYSTEM: 'Account & System',
};

export function NotificationCenterPanel({ user }: NotificationCenterPanelProps) {
  const [feed, setFeed] = useState<NotificationFeedResponse>({ items: [], unread_count: 0, total_count: 0 });
  const [category, setCategory] = useState<string>('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [checkingDeadlines, setCheckingDeadlines] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canCheckDeadlines =
    user.role === 'SYSTEM_ADMIN' || user.role === 'DISTRICT_FOCAL_PERSON' || user.role === 'COLLEGE_CONTROLLER';

  const emitRefreshEvent = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hed-notifications-updated'));
    }
  };

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiClient.listNotifications({
        category: category === 'ALL' ? '' : category,
        unread_only: unreadOnly,
        limit: 120,
      });
      setFeed(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [category, unreadOnly]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  const handleMarkRead = async (item: NotificationItem) => {
    if (item.is_read) return;
    setBusyId(item.notification_id);
    setError(null);
    try {
      await apiClient.markNotificationRead(item.notification_id);
      await loadNotifications();
      emitRefreshEvent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark notification as read.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setMarkingAll(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.markAllNotificationsRead();
      setFeedback(`Marked ${res.marked_count} notification(s) as read.`);
      await loadNotifications();
      emitRefreshEvent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark all notifications as read.');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleCheckDeadlines = async () => {
    setCheckingDeadlines(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiClient.checkApproachingDeadlines();
      setFeedback(
        res.created_count > 0
          ? `Generated ${res.created_count} approaching-deadline reminder(s).`
          : 'All upcoming examination and form deadlines are already up to date.'
      );
      await loadNotifications();
      emitRefreshEvent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check upcoming deadlines.');
    } finally {
      setCheckingDeadlines(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#15803D] uppercase tracking-wider">
              <span>Centralized In-App Notifications</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-600">{feed.unread_count} Unread</span>
            </div>
            <h2 className="mt-1 text-xl font-semibold text-slate-900 flex items-center gap-2">
              <Bell className="h-5 w-5 text-[#0F294A]" />
              Notifications Inbox
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Alerts for teacher onboarding, subject assignments, examination cycles, submission approvals or returns, dynamic forms, and approaching deadlines.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canCheckDeadlines ? (
              <button
                type="button"
                onClick={handleCheckDeadlines}
                disabled={checkingDeadlines}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <Clock className="h-4 w-4 text-[#0F294A]" />
                {checkingDeadlines ? 'Checking...' : 'Check Deadlines'}
              </button>
            ) : null}
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={markingAll || feed.unread_count === 0}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-[#0F294A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a3d6b] disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" />
              {markingAll ? 'Updating...' : 'Mark All Read'}
            </button>
            <button
              type="button"
              onClick={loadNotifications}
              disabled={loading}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Filters Row */}
        <div className="mt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['ALL', 'RESULT', 'FORM', 'SYSTEM'] as const).map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#15803D] text-white'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer min-h-[40px]">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#0F294A]"
            />
            Show unread only
          </label>
        </div>

        {feedback ? (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {feedback}
          </div>
        ) : null}

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        ) : null}

        <div className="mt-5">
          {loading ? (
            <p className="text-sm text-slate-500 py-6">Loading notifications...</p>
          ) : feed.items.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-600">
              {unreadOnly
                ? 'No unread notifications in this category.'
                : 'No notifications recorded for your account yet.'}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-200">
              {feed.items.map((item) => (
                <div
                  key={item.notification_id}
                  className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 ${
                    item.is_read ? 'bg-white' : 'bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
                      <span className="font-semibold text-[#0F294A]">{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{new Date(item.created_at).toLocaleString('en-PK')}</span>
                      {item.reference_id ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Ref: {item.reference_id}</span>
                        </>
                      ) : null}
                      {!item.is_read ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-[#15803D]">UNREAD</span>
                        </>
                      ) : null}
                    </div>
                    <h3
                      className={`text-sm ${
                        item.is_read ? 'font-medium text-slate-800' : 'font-semibold text-slate-900'
                      }`}
                    >
                      {item.title}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{item.message}</p>
                  </div>

                  <div className="shrink-0 flex items-center">
                    {item.is_read ? (
                      <span className="text-xs text-slate-400 font-medium">Read</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(item)}
                        disabled={busyId === item.notification_id}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap"
                      >
                        {busyId === item.notification_id ? 'Saving...' : 'Mark Read'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <p className="mt-4 text-xs text-slate-500">
          Delivery Channel: Active In-App Notifications. Optional Email and WhatsApp notification connectors remain reserved for future external gateway integration.
        </p>
      </section>
    </div>
  );
}
