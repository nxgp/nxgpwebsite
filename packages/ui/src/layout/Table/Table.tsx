import { useId } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Skeleton } from '../../states/Skeleton/Skeleton'

export type TableColumn<T> = {
  /** Key of the row field shown when there is no `render`. */
  key: string
  /** The column header text. */
  header: string
  /** `end` right-aligns numbers and short values. Defaults to `start`. */
  align?: 'start' | 'end'
  /** Makes this column's cells row headers (`<th scope="row">`). Use for the cell that names the row. */
  rowHeader?: boolean
  /** Custom cell content. Without it the cell shows `String(row[key])`. */
  render?: (row: T) => ReactNode
  /** Extra classes for the header and its cells. */
  className?: string
}

export type TableProps<T> = {
  /** Required. Names the table and its scrollable region. */
  caption: string
  /** Hides the caption visually; screen readers still hear it. */
  captionHidden?: boolean
  columns: ReadonlyArray<TableColumn<T>>
  rows: ReadonlyArray<T>
  getRowKey: (row: T, index: number) => string
  /** Shows a skeleton in place of the rows and sets `aria-busy`. */
  loading?: boolean
  /** Shown instead of the rows when there are none, for example an `EmptyState`. */
  empty?: ReactNode
  className?: string
}

const cellPadding = 'px-4 py-3'

function cellText(row: unknown, key: string): string {
  if (row !== null && typeof row === 'object') {
    const value = (row as Record<string, unknown>)[key]
    return value === undefined || value === null ? '' : String(value)
  }
  return ''
}

/**
 * A data table (board 08, evidence). The wrapper is a focusable, named region, so a wide table
 * scrolls inside it by keyboard and the page never scrolls sideways. The caption names both.
 * While `loading` it shows a skeleton and sets `aria-busy`; with no rows it shows `empty`.
 */
export function Table<T>({
  caption,
  captionHidden = false,
  columns,
  rows,
  getRowKey,
  loading = false,
  empty,
  className,
}: TableProps<T>) {
  const captionId = useId()
  if (typeof caption !== 'string' || !caption.trim()) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('Table: caption is required; rendering nothing.')
    }
    return null
  }

  const captionEl = (
    <caption
      id={captionId}
      className={cn(captionHidden ? 'sr-only' : 'px-4 py-3 text-left text-app-small font-medium text-navy')}
    >
      {caption}
    </caption>
  )

  const isEmpty = !loading && rows.length === 0
  const customEmpty = isEmpty && empty !== undefined && empty !== null && empty !== false

  return (
    <div
      role="region"
      aria-labelledby={captionId}
      aria-busy={loading ? 'true' : undefined}
      tabIndex={0}
      className={cn('focus-ring relative overflow-x-auto border border-line bg-surface', className)}
    >
      <table className="w-full border-collapse">
        {captionEl}
        {loading || customEmpty ? null : (
          <>
            <thead>
              <tr className="bg-cloud">
                {columns.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={cn(
                      'label-app whitespace-nowrap font-normal text-ink-faint',
                      cellPadding,
                      column.align === 'end' ? 'text-right' : 'text-left',
                      column.className,
                    )}
                  >
                    {column.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isEmpty ? (
                <tr>
                  <td colSpan={columns.length} className={cn('text-app-small text-ink-soft', cellPadding)}>
                    Nothing to show yet.
                  </td>
                </tr>
              ) : (
                rows.map((row, index) => (
                  <tr key={getRowKey(row, index)} className="border-b border-line last:border-b-0">
                    {columns.map((column) => {
                      const content = column.render ? column.render(row) : cellText(row, column.key)
                      const align = column.align === 'end' ? 'text-right' : 'text-left'
                      return column.rowHeader ? (
                        <th
                          key={column.key}
                          scope="row"
                          className={cn('text-app-small font-medium text-navy', cellPadding, 'text-left', column.className)}
                        >
                          {content}
                        </th>
                      ) : (
                        <td key={column.key} className={cn('text-app-small text-ink', cellPadding, align, column.className)}>
                          {content}
                        </td>
                      )
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </>
        )}
      </table>
      {loading ? <Skeleton variant="list" label={caption} className="border-0!" /> : null}
      {customEmpty ? empty : null}
    </div>
  )
}
