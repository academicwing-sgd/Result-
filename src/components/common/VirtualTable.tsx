import { type ReactNode, type RefObject } from 'react';
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';

export interface VirtualTableBodyProps<T> {
  items: readonly T[];
  scrollRef: RefObject<HTMLDivElement | null>;
  colSpan: number;
  estimateSize?: number;
  overscan?: number;
  virtualizeThreshold?: number;
  className?: string;
  getRowKey: (item: T, index: number) => string;
  renderRow: (item: T, index: number) => ReactNode;
  virtualizerRef?: RefObject<Virtualizer<HTMLDivElement, Element> | null>;
}

/**
 * Virtualized semantic <tbody> powered by @tanstack/react-virtual.
 * Uses top/bottom spacer rows to preserve native table column alignment,
 * sticky <thead> headers, and horizontal scroll behavior for large datasets.
 */
export function VirtualTableBody<T>({
  items,
  scrollRef,
  colSpan,
  estimateSize = 56,
  overscan = 10,
  virtualizeThreshold = 60,
  className = 'divide-y divide-slate-100',
  getRowKey,
  renderRow,
  virtualizerRef,
}: VirtualTableBodyProps<T>) {
  const shouldVirtualize = items.length > virtualizeThreshold;

  const virtualizer = useVirtualizer({
    count: shouldVirtualize ? items.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    overscan,
    getItemKey: (index) => {
      const item = items[index];
      return item !== undefined ? getRowKey(item, index) : index;
    },
  });

  if (virtualizerRef) {
    virtualizerRef.current = shouldVirtualize ? virtualizer : null;
  }

  if (!shouldVirtualize) {
    return (
      <tbody className={className}>
        {items.map((item, index) => renderRow(item, index))}
      </tbody>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const paddingTop = virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? Math.max(0, totalSize - virtualItems[virtualItems.length - 1].end)
      : 0;

  return (
    <tbody className={className}>
      {paddingTop > 0 ? (
        <tr aria-hidden="true">
          <td colSpan={colSpan} style={{ height: paddingTop, padding: 0, border: 0 }} />
        </tr>
      ) : null}
      {virtualItems.map((virtualRow) => {
        const item = items[virtualRow.index];
        if (item === undefined) return null;
        return renderRow(item, virtualRow.index);
      })}
      {paddingBottom > 0 ? (
        <tr aria-hidden="true">
          <td colSpan={colSpan} style={{ height: paddingBottom, padding: 0, border: 0 }} />
        </tr>
      ) : null}
    </tbody>
  );
}
