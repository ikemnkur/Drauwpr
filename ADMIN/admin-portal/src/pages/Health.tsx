import { Badge, Button, Card, KeyValue, LoadState, PageTitle } from '../components/ui'
import { longUptime } from '../components/core/server'
import { useApi } from '../lib/hooks'
import { formatBytes, formatDateTime } from '../lib/format'
import type { HealthData } from '../types/core'

export default function Health() {
  const state = useApi<HealthData>('/health', undefined, 30000)

  return (
    <>
      <PageTitle
        actions={
          <Button variant="outline" size="sm" onClick={state.reload} busy={state.loading && state.data !== null}>
            Refresh
          </Button>
        }
      >
        Health check
      </PageTitle>
      <LoadState state={state}>
        {({ status, server, database, checkedAt }) => (
          <>
            <div className="grid gap-5 lg:grid-cols-2">
              <Card title="Server status">
                <div className="mb-4 flex items-center gap-3">
                  <span className={`h-3 w-3 rounded-full ${status === 'healthy' ? 'bg-good' : 'bg-warn'}`} aria-hidden="true" />
                  <span className="text-2xl font-bold">{status === 'healthy' ? 'Healthy' : 'Degraded'}</span>
                </div>
                <KeyValue
                  items={[
                    { label: 'Uptime', value: longUptime(server.uptimeSeconds) },
                    { label: 'Environment', value: server.environment },
                    { label: 'Node', value: server.nodeVersion },
                    { label: 'Platform', value: `${server.platform} ${server.arch}` },
                    { label: 'PID', value: server.pid },
                  ]}
                />
              </Card>
              <Card title="Resources">
                <KeyValue
                  items={[
                    { label: 'Heap used', value: formatBytes(server.memory.heapUsed) },
                    { label: 'Heap total', value: formatBytes(server.memory.heapTotal) },
                    { label: 'RSS', value: formatBytes(server.memory.rss) },
                    { label: 'External', value: formatBytes(server.memory.external) },
                  ]}
                />
              </Card>
            </div>
            <Card title="Database">
              <div className="mb-4 flex items-center gap-3">
                <span className={`h-3 w-3 rounded-full ${database.status === 'connected' ? 'bg-good' : 'bg-bad'}`} aria-hidden="true" />
                <span className="text-lg font-semibold">{database.status === 'connected' ? 'Connected' : `Error: ${database.error ?? 'unknown'}`}</span>
                {database.latencyMs !== null && <Badge tone="neutral">{database.latencyMs} ms</Badge>}
              </div>
              <KeyValue
                items={[
                  { label: 'Host', value: database.host },
                  { label: 'Port', value: database.port },
                  { label: 'Database', value: database.database || '—' },
                ]}
              />
            </Card>
            <p className="mt-6 text-center text-sm text-ink-2">Last checked: {formatDateTime(checkedAt)} · refreshes every 30 s</p>
          </>
        )}
      </LoadState>
    </>
  )
}
