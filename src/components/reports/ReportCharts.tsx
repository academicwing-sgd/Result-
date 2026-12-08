import { useState } from 'react';
import type { AnalyticsYearComparison } from '../../types/domain';

export interface BarChartDatum {
  id: string;
  label: string;
  sublabel?: string;
  value: number; // 0-100 percentage or numeric value
  displayValue: string;
  detailText: string;
  tone?: 'navy' | 'emerald' | 'amber' | 'slate';
}

export interface PieChartSlice {
  id: string;
  label: string;
  value: number;
  color: string;
}

export function HorizontalBarChart({
  title,
  subtitle,
  items,
  maxValue = 100,
  emptyMessage = 'No recorded metrics available for this filter.',
}: {
  title: string;
  subtitle: string;
  items: BarChartDatum[];
  maxValue?: number;
  emptyMessage?: string;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const topItems = items.slice(0, 10);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
      <div className="pb-3 border-b border-slate-100">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
      </div>

      {topItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">{emptyMessage}</div>
      ) : (
        <div className="mt-4 space-y-3">
          {topItems.map((item) => {
            const pct = maxValue > 0 ? Math.max(0, Math.min(100, (item.value / maxValue) * 100)) : 0;
            const fill =
              item.tone === 'emerald'
                ? 'bg-[#15803D]'
                : item.tone === 'amber'
                  ? 'bg-amber-600'
                  : item.tone === 'slate'
                    ? 'bg-slate-600'
                    : 'bg-[#0F294A]';
            const isHovered = hoveredId === item.id;
            return (
              <div
                key={item.id}
                onMouseEnter={() => setHoveredId(item.id)}
                onMouseLeave={() => setHoveredId(null)}
                className="group"
              >
                <div className="flex items-baseline justify-between gap-3 text-xs">
                  <div className="min-w-0 truncate">
                    <span className="font-medium text-slate-800">{item.label}</span>
                    {item.sublabel ? (
                      <span className="ml-1.5 text-slate-400">{item.sublabel}</span>
                    ) : null}
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                    {item.displayValue}
                  </span>
                </div>
                <div className="mt-1.5 h-2.5 w-full rounded bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded transition-all duration-300 ${fill} ${isHovered ? 'opacity-90' : ''}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">{item.detailText}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DonutPieChart({
  title,
  subtitle,
  slices,
  centerLabel,
  centerValue,
  emptyMessage = 'No candidate outcome records found.',
}: {
  title: string;
  subtitle: string;
  slices: PieChartSlice[];
  centerLabel: string;
  centerValue: string;
  emptyMessage?: string;
}) {
  const [activeSlice, setActiveSlice] = useState<string | null>(null);
  const total = slices.reduce((acc, s) => acc + Math.max(0, s.value), 0);

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  let cumulativePct = 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
      <div className="pb-3 border-b border-slate-100">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
      </div>

      {total === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">{emptyMessage}</div>
      ) : (
        <div className="mt-5 flex flex-col sm:flex-row items-center gap-6">
          <div className="relative h-40 w-40 shrink-0">
            <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90" role="img" aria-label={title}>
              <circle cx="80" cy="80" r={radius} fill="none" stroke="#F1F5F9" strokeWidth="22" />
              {slices
                .filter((s) => s.value > 0)
                .map((slice) => {
                  const pct = slice.value / total;
                  const dashLen = pct * circumference;
                  const dashOffset = -cumulativePct * circumference;
                  cumulativePct += pct;
                  const isActive = activeSlice === slice.id;
                  return (
                    <circle
                      key={slice.id}
                      cx="80"
                      cy="80"
                      r={radius}
                      fill="none"
                      stroke={slice.color}
                      strokeWidth={isActive ? 26 : 22}
                      strokeDasharray={`${dashLen} ${circumference}`}
                      strokeDashoffset={dashOffset}
                      className="transition-all duration-200 cursor-pointer"
                      onMouseEnter={() => setActiveSlice(slice.id)}
                      onMouseLeave={() => setActiveSlice(null)}
                    />
                  );
                })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
              <span className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
                {centerValue}
              </span>
              <span className="text-[11px] font-medium text-slate-500">{centerLabel}</span>
            </div>
          </div>

          <div className="w-full space-y-2.5">
            {slices.map((slice) => {
              const pct = total > 0 ? ((slice.value / total) * 100).toFixed(1) : '0.0';
              return (
                <div
                  key={slice.id}
                  onMouseEnter={() => setActiveSlice(slice.id)}
                  onMouseLeave={() => setActiveSlice(null)}
                  className={`flex items-center justify-between gap-3 py-1 px-2 rounded transition-colors ${
                    activeSlice === slice.id ? 'bg-slate-50' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: slice.color }}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-medium text-slate-700 truncate">{slice.label}</span>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-900 shrink-0">
                    <span className="font-semibold">{slice.value}</span>
                    <span className="text-slate-400 ml-1.5">({pct}%)</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function YearComparisonChart({
  comparison,
}: {
  comparison: AnalyticsYearComparison;
}) {
  const y1 = comparison.first_year;
  const y2 = comparison.second_year;
  const hasAny = y1.appeared > 0 || y2.appeared > 0 || comparison.by_subject.length > 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            First Year (HSSC-I) vs. Second Year (HSSC-II) Comparison
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Side-by-side pass rates across overall cohort and shared subjects
          </p>
        </div>
        <div className="flex items-center gap-4 text-[11px] font-medium text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#15803D]" aria-hidden="true" />
            First Year
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#0F294A]" aria-hidden="true" />
            Second Year
          </span>
        </div>
      </div>

      {!hasAny ? (
        <div className="py-10 text-center text-xs text-slate-500">
          No First Year or Second Year examination entries recorded for the selected filters.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 rounded-lg p-3.5">
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">First Year (HSSC-I)</span>
                <span className="font-mono tabular-nums font-bold text-[#15803D]">
                  {y1.pass_percentage.toFixed(1)}%
                </span>
              </div>
              <div className="mt-1.5 h-2.5 w-full rounded bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-[#15803D] rounded transition-all"
                  style={{ width: `${Math.min(100, y1.pass_percentage)}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                Unique Students: {y1.unique_students} · Appeared: {y1.appeared} · Passed: {y1.passed}
              </p>
            </div>
            <div>
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">Second Year (HSSC-II)</span>
                <span className="font-mono tabular-nums font-bold text-[#0F294A]">
                  {y2.pass_percentage.toFixed(1)}%
                </span>
              </div>
              <div className="mt-1.5 h-2.5 w-full rounded bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-[#0F294A] rounded transition-all"
                  style={{ width: `${Math.min(100, y2.pass_percentage)}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                Unique Students: {y2.unique_students} · Appeared: {y2.appeared} · Passed: {y2.passed}
              </p>
            </div>
          </div>

          {comparison.by_subject.length > 0 ? (
            <div className="space-y-2.5 pt-1">
              {comparison.by_subject.slice(0, 6).map((subj) => (
                <div key={subj.subject_id}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 truncate">
                      {subj.subject_code ? `${subj.subject_code} · ` : ''}
                      {subj.subject_name}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-600 shrink-0 ml-2">
                      1st: {subj.first_year_pass_pct.toFixed(1)}% | 2nd: {subj.second_year_pass_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1 space-y-1">
                    <div className="h-1.5 w-full rounded bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#15803D] rounded"
                        style={{ width: `${Math.min(100, subj.first_year_pass_pct)}%` }}
                      />
                    </div>
                    <div className="h-1.5 w-full rounded bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#0F294A] rounded"
                        style={{ width: `${Math.min(100, subj.second_year_pass_pct)}%` }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
