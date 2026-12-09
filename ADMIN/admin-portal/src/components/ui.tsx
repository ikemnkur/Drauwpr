import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'

export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'accent'

const toneText: Record<Tone, string> = {
  neutral: 'text-ink',
  good: 'text-good',
  warn: 'text-warn',
  bad: 'text-bad',
  accent: 'text-accent',
}

const toneBadge: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-ink-2',
  good: 'bg-good/15 text-good',
  warn: 'bg-warn/15 text-warn',
  bad: 'bg-bad/15 text-bad',
  accent: 'bg-accent/15 text-accent',
}

/** Maps the status words used across the admin pages to a colour. */
export function statusTone(status: string | null | undefined): Tone {
  const s = String(status ?? '').toLowerCase()
  if (['approved', 'active', 'completed', 'complete', 'verified', 'succeeded', 'paid', 'resolved', 'confirmed', 'ok', 'healthy', 'connected'].includes(s)) return 'good'
  if (['pending', 'open', 'under_review', 'in_review', 'processing', 'queued', 'reviewing', 'warn', 'warning', 'past_due'].includes(s)) return 'warn'
  if (['rejected', 'banned', 'failed', 'cancelled', 'canceled', 'removed', 'error', 'declined', 'refunded', 'expired', 'dismissed'].includes(s)) return 'bad'
  return 'neutral'
}

export function PageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">{children}</h1>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Card({ title, actions, children, className = '' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`mb-5 rounded-card border border-line bg-surface p-5 ${className}`}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-xs font-semibold uppercase tracking-wider text-accent-2">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

export function StatCard({ label, value, sub, tone = 'neutral' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone }) {
  return (
    <div className="rounded-card border border-line bg-surface p-5">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-accent-2">{label}</h3>
      <div className={`text-3xl font-bold ${toneText[tone]}`}>{value}</div>
      {sub && <div className="mt-1 text-sm text-ink-2">{sub}</div>}
    </div>
  )
}

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${toneBadge[tone]}`}>{children}</span>
}

/** Badge coloured from a status string. */
export function StatusBadge({ status }: { status: string | null | undefined }) {
  return <Badge tone={statusTone(status)}>{status || '—'}</Badge>
}

type Variant = 'primary' | 'danger' | 'outline' | 'ghost'
const variants: Record<Variant, string> = {
  primary: 'bg-accent text-white hover:opacity-85',
  danger: 'bg-bad text-white hover:opacity-85',
  outline: 'border border-line text-ink hover:border-accent',
  ghost: 'text-ink-2 hover:text-ink',
}

export function Button({
  variant = 'primary',
  busy = false,
  size = 'md',
  className = '',
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; size?: 'sm' | 'md' }) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center gap-2 rounded-md font-semibold transition-opacity disabled:opacity-50 ${
        size === 'sm' ? 'px-3 py-1 text-xs' : 'px-4 py-2 text-sm'
      } ${variants[variant]} ${className}`}
    >
      {busy && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  )
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex justify-center py-12">
      <Loader2 className="h-6 w-6 animate-spin text-ink-2" aria-label={label} />
    </div>
  )
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="mb-4 flex items-center gap-3 rounded-md border border-bad/40 bg-bad/10 px-4 py-3 text-sm text-bad">
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span className="flex-1">{message}</span>
      {onRetry && (
        <button onClick={onRetry} className="underline hover:no-underline">
          Retry
        </button>
      )}
    </div>
  )
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line px-6 py-10 text-center text-sm text-ink-2">{children}</div>
}

/** Renders the right thing for a useApi() result: spinner, error, or the loaded content. */
export function LoadState<T>({
  state,
  children,
}: {
  state: { data: T | null; error: string | null; loading: boolean; reload: () => void }
  children: (data: T) => ReactNode
}) {
  if (state.error && !state.data) return <ErrorBanner message={state.error} onRetry={state.reload} />
  if (!state.data) return <Spinner />
  return (
    <>
      {state.error && <ErrorBanner message={state.error} onRetry={state.reload} />}
      {children(state.data)}
    </>
  )
}

export interface Column<T> {
  key: string
  header: ReactNode
  render: (row: T) => ReactNode
  className?: string
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty = 'Nothing to show.',
  onRowClick,
}: {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string | number
  empty?: ReactNode
  onRowClick?: (row: T) => void
}) {
  if (rows.length === 0) return <EmptyState>{empty}</EmptyState>
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className="border-b border-line px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-2">
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={`hover:bg-surface-2 ${onRowClick ? 'cursor-pointer' : ''}`}
            >
              {columns.map((column) => (
                <td key={column.key} className={`border-b border-line px-3 py-2.5 align-top ${column.className ?? ''}`}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: ReactNode }[]; value: T; onChange: (value: T) => void }) {
  return (
    <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          role="tab"
          aria-selected={tab.value === value}
          onClick={() => onChange(tab.value)}
          className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
            tab.value === value ? 'border-accent text-accent' : 'border-transparent text-ink-2 hover:text-ink'
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

export function KeyValue({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
      {items.map((item, index) => (
        <div key={index} className="contents">
          <dt className="text-ink-2">{item.label}</dt>
          <dd className="min-w-0 break-words">{item.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Pagination({ total, limit, offset, onChange }: { total: number; limit: number; offset: number; onChange: (offset: number) => void }) {
  if (total <= limit) return null
  const page = Math.floor(offset / limit) + 1
  const pages = Math.ceil(total / limit)
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-ink-2">
      <span>
        {offset + 1}–{Math.min(offset + limit, total)} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>
          Previous
        </Button>
        <span>
          Page {page} / {pages}
        </span>
        <Button variant="outline" size="sm" disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>
          Next
        </Button>
      </div>
    </div>
  )
}
