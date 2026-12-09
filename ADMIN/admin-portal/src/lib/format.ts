export function formatNumber(value: number | string | null | undefined): string {
  const n = Number(value)
  return Number.isFinite(n) ? n.toLocaleString() : '—'
}

export function formatUsd(value: number | string | null | undefined, digits = 2): string {
  const n = Number(value)
  return Number.isFinite(n) ? `$${n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}` : '—'
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** "2d 4h", "35m", "12s". */
export function formatDuration(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds)) return '—'
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return h ? `${d}d ${h}h` : `${d}d`
  if (h > 0) return m ? `${h}h ${m}m` : `${h}h`
  if (m > 0) return `${m}m`
  return `${seconds}s`
}

/** Accepts ISO strings, MySQL datetimes, Date objects or epoch milliseconds. */
export function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d/.test(value) ? value.replace(' ', 'T') : value)
  return Number.isNaN(date.getTime()) ? null : date
}

export function formatDate(value: string | number | Date | null | undefined): string {
  const date = toDate(value)
  return date ? date.toLocaleDateString() : '—'
}

export function formatDateTime(value: string | number | Date | null | undefined): string {
  const date = toDate(value)
  return date ? date.toLocaleString() : '—'
}

export function timeAgo(value: string | number | Date | null | undefined): string {
  const date = toDate(value)
  if (!date) return '—'
  const seconds = Math.round((Date.now() - date.getTime()) / 1000)
  if (seconds < 0) return 'in the future'
  if (seconds < 5) return 'just now'
  return `${formatDuration(seconds)} ago`
}

export function truncate(text: string | null | undefined, length = 80): string {
  if (!text) return ''
  return text.length > length ? `${text.slice(0, length - 1)}…` : text
}
