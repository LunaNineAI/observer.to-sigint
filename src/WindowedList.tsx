import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

export function WindowedList<T>({
  items,
  getKey,
  estimateSize = 48,
  focusId = null,
  matchesFocus,
  className,
  renderItem,
}: {
  items: readonly T[]
  getKey: (item: T, index: number) => string
  estimateSize?: number
  focusId?: string | null
  matchesFocus?: (item: T, focusId: string) => boolean
  className?: string
  renderItem: (item: T, index: number) => ReactNode
}) {
  const parentRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateSize,
    overscan: 8,
    getItemKey: (index) => getKey(items[index] as T, index),
  })
  const focusIndex = focusId == null || !matchesFocus
    ? -1
    : items.findIndex((item) => matchesFocus(item, focusId))

  useLayoutEffect(() => {
    if (focusIndex < 0) return
    virtualizer.scrollToIndex(focusIndex, { align: 'center' })
  }, [focusIndex, virtualizer])

  return (
    <div ref={parentRef} className={className ? `windowed-scroll ${className}` : 'windowed-scroll'}>
      <div className="windowed-space" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => {
          const item = items[row.index]
          if (item == null) return null
          return (
            <div
              key={String(row.key)}
              data-index={row.index}
              ref={virtualizer.measureElement as Ref<HTMLDivElement>}
              className="windowed-row"
              style={{ transform: `translateY(${row.start}px)` }}
            >
              {renderItem(item, row.index)}
            </div>
          )
        })}
      </div>
    </div>
  )
}
