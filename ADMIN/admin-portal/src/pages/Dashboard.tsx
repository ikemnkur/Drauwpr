import { Button, Card, ErrorBanner, KeyValue, LoadState, PageTitle, StatCard } from '../components/ui'
import { environmentItems, longUptime } from '../components/core/server'
import { useApi } from '../lib/hooks'
import { formatBytes, formatNumber, formatUsd } from '../lib/format'
import type { DashboardData } from '../types/core'

export default function Dashboard() {
  const state = useApi<DashboardData>('/dashboard', undefined, 30000)

  return (
    <>
      <PageTitle
        actions={
          <Button variant="outline" size="sm" onClick={state.reload} busy={state.loading && state.data !== null}>
            Refresh
          </Button>
        }
      >
        Dashboard
      </PageTitle>
      <LoadState state={state}>
        {({ server, database, backupBudget }) => {
          const heapPct = server.memory.heapTotal ? (server.memory.heapUsed / server.memory.heapTotal) * 100 : 0
          return (
            <>
              <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Uptime" value={longUptime(server.uptimeSeconds).split(' ').slice(0, 3).join(' ')} sub={`${formatNumber(server.uptimeSeconds)} seconds (admin server)`} />
                <StatCard label="Heap used" value={formatBytes(server.memory.heapUsed)} sub={`of ${formatBytes(server.memory.heapTotal)} heap (${heapPct.toFixed(0)}%)`} />
                <StatCard label="Database size" value={database.error ? '—' : `${formatNumber(database.databaseSize)} MB`} sub={database.database} />
                <StatCard
                  label="Tables"
                  value={database.error ? '—' : formatNumber(database.totalTables)}
                  sub={database.activeConnections === null || database.activeConnections === undefined ? undefined : `${formatNumber(database.activeConnections)} active connections`}
                />
              </div>

              {database.error && <ErrorBanner message={`Database unavailable: ${database.error}`} onRetry={state.reload} />}

              {backupBudget && (
                <Card title={`Backup spend — ${backupBudget.period}`}>
                  <div className="text-3xl font-bold">
                    {formatUsd(backupBudget.totalUsd)} / {formatUsd(backupBudget.monthlyBudgetUsd)}
                  </div>
                  <div className="mb-3 mt-1 text-sm text-ink-2">
                    {backupBudget.budgetUsedPct.toFixed(1)}% of monthly budget
                    {backupBudget.freeSyncsPaused && (
                      <>
                        {' · '}
                        <strong className="text-bad">free-plan syncs paused</strong>
                      </>
                    )}
                  </div>
                  <KeyValue
                    items={[
                      { label: 'Free plan', value: `${formatUsd(backupBudget.freeUsd)} of ${formatUsd(backupBudget.freeCapUsd)} cap (${backupBudget.freeCapUsedPct.toFixed(1)}%)` },
                      { label: 'Paid plans', value: formatUsd(backupBudget.planUsd) },
                      { label: 'Backup passes', value: formatUsd(backupBudget.passUsd) },
                      { label: 'Deferred syncs', value: formatNumber(backupBudget.deferredSyncs) },
                    ]}
                  />
                </Card>
              )}
              {!backupBudget && <ErrorBanner message="Backup budget unavailable" onRetry={state.reload} />}

              <Card title="Environment (admin server)">
                <KeyValue items={environmentItems(server)} />
              </Card>

              <p className="text-sm text-ink-2">
                Live traffic counters (requests, visitors, data transfer, top endpoints) are tracked in memory by the main server and are not available
                from the standalone admin server.
              </p>
            </>
          )
        }}
      </LoadState>
    </>
  )
}
