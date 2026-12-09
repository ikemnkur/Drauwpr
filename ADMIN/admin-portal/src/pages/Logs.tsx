import { useState, type FormEvent } from 'react'
import { Badge, Button, EmptyState, LoadState, PageTitle, StatCard, type Tone } from '../components/ui'
import { tokenStore } from '../lib/api'
import { useApi } from '../lib/hooks'
import { useToast } from '../components/Toast'
import { formatBytes, formatDateTime } from '../lib/format'
import type { LogEntry, LogLevel, LogsResponse } from '../types/core'

const LEVEL_TONE: Record<LogLevel, Tone> = { info: 'accent', warn: 'warn', error: 'bad', unknown: 'neutral' }
const API_BASE = import.meta.env.VITE_API_URL || ''

// The export endpoint needs the bearer token, so it is fetched and saved as a blob instead of using a plain link.
async function downloadLogFile(file: string | null) {
  const query = file ? `?file=${encodeURIComponent(file)}` : ''
  const token = tokenStore.get()
  const response = await fetch(`${API_BASE}/api/admin/logs/export${query}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || 'Export failed')
  }
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = file || 'server.log'
  link.click()
  URL.revokeObjectURL(url)
}

function LogRow({ entry }: { entry: LogEntry }) {
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-line px-1 py-2 text-sm last:border-b-0">
      <span className="w-44 shrink-0 text-xs text-ink-2">{entry.timestamp ? formatDateTime(entry.timestamp) : '—'}</span>
      <span className="w-16 shrink-0">
        <Badge tone={LEVEL_TONE[entry.level]}>{entry.level}</Badge>
      </span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-xs">{entry.message}</span>
    </div>
  )
}

export default function Logs() {
  const notify = useToast()
  const [level, setLevel] = useState('all')
  const [limit, setLimit] = useState(100)
  const [file, setFile] = useState('')
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [auto, setAuto] = useState(false)
  const [exporting, setExporting] = useState(false)

  const state = useApi<LogsResponse>('/logs', { level, limit, file, search }, auto ? 5000 : undefined)

  const submitSearch = (event: FormEvent) => {
    event.preventDefault()
    setSearch(draft.trim())
  }

  const exportFile = async (name: string | null) => {
    setExporting(true)
    try {
      await downloadLogFile(name)
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Export failed')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageTitle>Server logs</PageTitle>
      <LoadState state={state}>
        {(data) => (
          <>
            <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Total" value={data.counts.total.toLocaleString()} sub={data.windowTruncated ? 'in the most recent part of the file' : 'in this file'} />
              <StatCard label="Info" value={data.counts.info.toLocaleString()} tone="good" />
              <StatCard label="Warnings" value={data.counts.warn.toLocaleString()} tone="warn" />
              <StatCard label="Errors" value={data.counts.error.toLocaleString()} tone="bad" />
            </div>

            <form onSubmit={submitSearch} className="mb-4 flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-xs text-ink-2">
                Filter
                <select value={level} onChange={(e) => setLevel(e.target.value)}>
                  <option value="all">All</option>
                  <option value="info">Info</option>
                  <option value="warn">Warnings</option>
                  <option value="error">Errors</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-ink-2">
                Limit
                <input
                  type="number"
                  min={10}
                  max={500}
                  step={10}
                  value={limit}
                  onChange={(e) => setLimit(Math.min(500, Math.max(10, Number(e.target.value) || 100)))}
                  className="w-24"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-ink-2">
                Log file
                <select value={file} onChange={(e) => setFile(e.target.value)} className="max-w-xs">
                  <option value="">Newest ({data.file ?? 'none'})</option>
                  {data.files.map((f) => (
                    <option key={f.name} value={f.name}>
                      {f.name} ({formatBytes(f.size)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-48 flex-1 flex-col gap-1 text-xs text-ink-2">
                Search
                <input type="search" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search messages…" />
              </label>
              <Button type="submit" variant="outline">
                Search
              </Button>
              <label className="flex items-center gap-2 pb-2 text-sm">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                Auto-refresh 5 s
              </label>
              <Button type="button" variant="outline" onClick={state.reload} busy={state.loading}>
                Refresh
              </Button>
              <Button type="button" variant="outline" onClick={() => exportFile(data.file)} busy={exporting} disabled={!data.file}>
                Export file
              </Button>
            </form>

            <p className="mb-3 text-xs text-ink-2">
              {data.file ? (
                <>
                  <span className="font-mono">{data.file}</span> · {formatBytes(data.size)} · updated {formatDateTime(data.modified)} · showing {data.entries.length.toLocaleString()} of{' '}
                  {data.matched.toLocaleString()} matching entries, newest first
                  {data.windowTruncated && ` · only the last ${formatBytes(data.windowBytes)} of the file are searched (export for the full file)`}
                </>
              ) : (
                'No log files found.'
              )}
            </p>

            <section className="max-h-[60vh] overflow-y-auto rounded-card border border-line bg-surface p-3" aria-label="Log entries">
              {data.entries.length === 0 ? <EmptyState>No logs to display</EmptyState> : data.entries.map((entry, index) => <LogRow key={index} entry={entry} />)}
            </section>
          </>
        )}
      </LoadState>
    </>
  )
}
