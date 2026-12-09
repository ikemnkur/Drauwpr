import { formatBytes } from '../../lib/format'
import type { ProcessInfo } from '../../types/core'

/** "2d 4h 3m 5s" — more precise than formatDuration(), like the legacy health page. */
export function longUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return `${d}d ${h}h ${m}m ${Math.floor(seconds % 60)}s`
}

export function environmentItems(server: ProcessInfo) {
  return [
    { label: 'Node', value: server.nodeVersion },
    { label: 'Env', value: server.environment },
    { label: 'RSS', value: formatBytes(server.memory.rss) },
    { label: 'External', value: formatBytes(server.memory.external) },
    { label: 'Platform', value: `${server.platform} ${server.arch}` },
    { label: 'PID', value: server.pid },
  ]
}
