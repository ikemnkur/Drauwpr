import { useState } from 'react'
import type { CellValue, DbRow } from '../../types/core'

const PREVIEW_CHARS = 120

function Expandable({ text, note }: { text: string; note?: string }) {
  const [open, setOpen] = useState(false)
  if (text.length <= PREVIEW_CHARS) return <span className="whitespace-pre-wrap break-words">{text}</span>
  return (
    <span className="whitespace-pre-wrap break-words">
      {open ? text : `${text.slice(0, PREVIEW_CHARS)}…`}{' '}
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="text-xs text-accent underline hover:no-underline">
        {open ? 'show less' : 'expand'}
      </button>
      {open && note && <span className="mt-1 block text-xs text-warn">{note}</span>}
    </span>
  )
}

/** One database cell: NULL is visually distinct, long values are truncated with an expand toggle. */
export function Cell({ value }: { value: CellValue }) {
  if (value === null) return <span className="rounded bg-surface-2 px-1.5 py-0.5 text-xs font-semibold italic text-ink-2">NULL</span>
  if (typeof value === 'object') {
    if (value.$type === 'binary') {
      return (
        <span className="font-mono text-xs text-ink-2" title={`${value.length} bytes`}>
          0x{value.hex}
          {value.length > value.hex.length / 2 ? '…' : ''} ({value.length} B)
        </span>
      )
    }
    return <Expandable text={value.value} note={`Showing the first ${value.value.length.toLocaleString()} of ${value.length.toLocaleString()} characters.`} />
  }
  return <Expandable text={String(value)} />
}

/** Scrollable grid used by the table browser and the query runner. */
export function ResultTable({ columns, rows, empty = 'No records' }: { columns: string[]; rows: DbRow[]; empty?: string }) {
  if (columns.length === 0) return <div className="py-6 text-center text-sm text-ink-2">{empty}</div>
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse font-mono text-xs">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className="whitespace-nowrap border-b border-line px-3 py-2 text-left font-semibold text-ink-2">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-6 text-center font-sans text-sm text-ink-2">
                {empty}
              </td>
            </tr>
          )}
          {rows.map((row, index) => (
            <tr key={index} className="hover:bg-surface-2">
              {columns.map((column) => (
                <td key={column} className="max-w-md border-b border-line px-3 py-2 align-top">
                  <Cell value={row[column] ?? null} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
