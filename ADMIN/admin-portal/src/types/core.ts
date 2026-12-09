export interface ProcessInfo {
  uptimeSeconds: number
  nodeVersion: string
  environment: string
  platform: string
  arch: string
  pid: number
  memory: { heapUsed: number; heapTotal: number; rss: number; external: number }
}

export interface BackupBudget {
  period: string
  totalUsd: number
  freeUsd: number
  planUsd: number
  passUsd: number
  deferredSyncs: number
  monthlyBudgetUsd: number
  freeCapUsd: number
  budgetUsedPct: number
  freeCapUsedPct: number
  freeSyncsPaused: boolean
}

export interface DbOverview {
  database: string
  host: string
  port: number
  databaseSize: number
  totalTables: number
  activeConnections: number | null
}

export interface DashboardData {
  checkedAt: string
  server: ProcessInfo
  database: (Partial<DbOverview> & { host: string; port: number; database: string; error: string | null })
  backupBudget: BackupBudget | null
}

export interface HealthData {
  status: 'healthy' | 'degraded'
  checkedAt: string
  server: ProcessInfo
  database: {
    status: 'connected' | 'error'
    latencyMs: number | null
    error: string | null
    host: string
    port: number
    database: string
  }
}

export type LogLevel = 'info' | 'warn' | 'error' | 'unknown'

export interface LogEntry {
  timestamp: string | null
  level: LogLevel
  message: string
}

export interface LogFileInfo {
  name: string
  size: number
  modified: string
}

export interface LogsResponse {
  file: string | null
  files: LogFileInfo[]
  size: number
  modified: string | null
  windowTruncated: boolean
  windowBytes: number
  limit: number
  level: string
  search: string
  counts: { total: number; info: number; warn: number; error: number }
  matched: number
  entries: LogEntry[]
}

/** Row values as serialized by the admin server: Buffers and over-long text arrive as tagged objects. */
export type CellValue =
  | null
  | string
  | number
  | boolean
  | { $type: 'binary'; length: number; hex: string }
  | { $type: 'text'; value: string; length: number }

export type DbRow = Record<string, CellValue>

export interface DbTableSummary {
  name: string
  rows: number | null
  sizeMb: number | null
  engine: string | null
}

export interface DbOverviewResponse extends DbOverview {
  tables: DbTableSummary[]
}

export interface TableColumn {
  name: string
  type: string
  key: string
  nullable: boolean
}

export interface TableData {
  table: string
  columns: TableColumn[]
  records: DbRow[]
  total: number
  limit: number
  offset: number
}

export interface QueryResult {
  success: boolean
  results: DbRow[]
  columns: string[]
  rowCount: number
  truncated: boolean
}
