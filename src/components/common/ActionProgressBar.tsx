import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { subscribeApiActivity, type ApiActivityState } from '../../services/apiClient';

/**
 * Fixed top-of-viewport progress bar that automatically highlights every active
 * API read/save/delete/update across the entire portal. Uses a short reveal delay
 * so instant cached actions never flicker, and a minimum visible time so quick
 * saves still give clear visual confirmation.
 */
export function GlobalRequestProgressBar() {
  const [activity, setActivity] = useState<ApiActivityState>({
    activeCount: 0,
    mutationCount: 0,
  });
  const [visible, setVisible] = useState(false);
  const [showSaveBadge, setShowSaveBadge] = useState(false);
  const showTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const shownAtRef = useRef<number>(0);

  useEffect(() => {
    return subscribeApiActivity((next) => {
      setActivity(next);
    });
  }, []);

  useEffect(() => {
    const isActive = activity.activeCount > 0;
    const isMutating = activity.mutationCount > 0;

    if (isActive) {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (!visible && showTimerRef.current === null) {
        // Show immediately for mutations (saves/deletes), brief debounce for reads
        const delay = isMutating ? 30 : 120;
        showTimerRef.current = window.setTimeout(() => {
          showTimerRef.current = null;
          shownAtRef.current = Date.now();
          setVisible(true);
        }, delay);
      }
      if (isMutating) {
        setShowSaveBadge(true);
      }
    } else {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
      if (visible) {
        const elapsed = Date.now() - shownAtRef.current;
        const remaining = Math.max(0, 260 - elapsed);
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
        }
        hideTimerRef.current = window.setTimeout(() => {
          hideTimerRef.current = null;
          setVisible(false);
          setShowSaveBadge(false);
        }, remaining);
      } else {
        setShowSaveBadge(false);
      }
    }
  }, [activity.activeCount, activity.mutationCount, visible]);

  useEffect(() => {
    return () => {
      if (showTimerRef.current !== null) window.clearTimeout(showTimerRef.current);
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  if (!visible) return null;

  return (
    <>
      <div
        role="progressbar"
        aria-label={showSaveBadge ? 'Saving changes' : 'Loading data'}
        aria-busy="true"
        className="fixed top-0 inset-x-0 z-[100] h-[3.5px] bg-[#0F294A]/15 overflow-hidden pointer-events-none"
      >
        <div
          className={`h-full w-full hed-progress-indeterminate ${
            showSaveBadge
              ? 'bg-gradient-to-r from-[#0F294A] via-[#15803D] to-[#0F294A]'
              : 'bg-gradient-to-r from-[#1a3d6b] via-[#0F294A] to-[#15803D]'
          }`}
        />
      </div>

      {showSaveBadge ? (
        <div
          aria-live="polite"
          className="fixed top-3 right-3 z-[99] pointer-events-none inline-flex items-center gap-2 rounded-lg border border-[#0F294A]/20 bg-white/95 px-3 py-1.5 text-xs font-semibold text-[#0F294A] shadow-md backdrop-blur-sm"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#15803D] shrink-0" />
          <span>Processing{activity.mutationCount > 1 ? ` (${activity.mutationCount})` : '...'}</span>
        </div>
      ) : null}
    </>
  );
}

interface ButtonProgressFillProps {
  /** Percentage from 0 to 100. Omit for smooth indeterminate shimmer. */
  percent?: number | null;
  tone?: 'navy' | 'green' | 'red';
}

/**
 * Animated progress bar fill designed to sit inside a `relative overflow-hidden`
 * action button while a save/assign/delete request is in progress.
 */
export function ButtonProgressFill({ percent = null, tone = 'green' }: ButtonProgressFillProps) {
  const fillClass =
    tone === 'red'
      ? 'bg-gradient-to-r from-red-700 via-red-600 to-rose-500'
      : tone === 'navy'
        ? 'bg-gradient-to-r from-[#0F294A] via-[#1a3d6b] to-[#15803D]'
        : 'bg-gradient-to-r from-[#15803D] via-emerald-600 to-[#0F294A]';

  if (typeof percent === 'number' && Number.isFinite(percent)) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    return (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      >
        <span
          className={`absolute inset-y-0 left-0 ${fillClass} transition-all duration-200 ease-out`}
          style={{ width: `${clamped}%` }}
        />
        <span className="hed-progress-shimmer absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent" />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <span className={`hed-progress-indeterminate absolute inset-y-0 w-full opacity-90 ${fillClass}`} />
    </span>
  );
}
