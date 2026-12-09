/**
 * Core admin pages: dashboard, health, logs, database manager.
 *
 * Ported from server/server-admin.js. The standalone admin server does not share memory with the main
 * server, so the legacy in-memory `analytics` counters and `logs.entries` buffer no longer exist; logs are read
 * (read-only) from the main server's log files on disk instead.
 */
const fs = require('fs');
const path = require('path');
const { getBudgetStatus } = require('../../../server/billing/budget');
const { checkReadOnlyQuery } = require('../lib/coreSqlGuard');
const { serializeRow } = require('../lib/coreSerialize');
const logs = require('../lib/coreLogs');

const MAX_TABLE_PAGE = 500;
const MAX_QUERY_ROWS = 1000;
const MAX_SEARCH_CHARS = 200;

const quoteIdent = (name) => `\`${String(name).replace(/`/g, '``')}\``;
const num = (value) => (value === null || value === undefined ? null : Number(value));
const asString = (value) => (typeof value === 'string' ? value : '');

function processInfo() {
  const mem = process.memoryUsage();
  return {
    uptimeSeconds: Math.floor(process.uptime()),
    nodeVersion: process.version,
    environment: process.env.NODE_ENV || 'development',
    platform: process.platform,
    arch: process.arch,
    pid: process.pid,
    memory: { heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, rss: mem.rss, external: mem.external },
  };
}

function dbTarget(ctx) {
  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    database: ctx.dbName,
  };
}

async function loadBackupBudget(ctx) {
  if (!ctx.pool) return null;
  try {
    return await getBudgetStatus(ctx.pool);
  } catch (err) {
    console.error('Admin backup budget error:', err.message || err);
    return null;
  }
}

async function loadDbOverview(ctx) {
  const { knex, dbName } = ctx;
  const [sizeRes] = await knex.raw(
    'SELECT ROUND(SUM(data_length + index_length)/1024/1024, 2) AS size_mb FROM information_schema.TABLES WHERE table_schema = ?', [dbName]);
  const [tableRes] = await knex.raw('SELECT COUNT(*) as count FROM information_schema.TABLES WHERE table_schema = ?', [dbName]);
  let connections = null;
  try {
    const [connRes] = await knex.raw('SELECT COUNT(*) as count FROM information_schema.PROCESSLIST WHERE DB = ?', [dbName]);
    connections = num((connRes[0] || {}).count);
  } catch {
    // PROCESSLIST needs the PROCESS privilege on some servers; the rest of the overview is still useful.
  }
  return {
    databaseSize: num((sizeRes[0] || {}).size_mb) || 0,
    totalTables: num((tableRes[0] || {}).count) || 0,
    activeConnections: connections,
  };
}

async function findTable(ctx, name) {
  const [rows] = await ctx.knex.raw(
    'SELECT table_name AS name FROM information_schema.TABLES WHERE table_schema = ? AND table_name = ?', [ctx.dbName, name]);
  return rows.length ? String(rows[0].name) : null;
}

module.exports = function register(router, ctx) {
  const { knex } = ctx;

  // ── Backup budget ──
  router.get('/backup-budget', async (_req, res) => {
    const budget = await loadBackupBudget(ctx);
    if (!budget) return res.status(503).json({ error: 'Backup budget unavailable' });
    res.json(budget);
  });

  // ── Dashboard ──
  router.get('/dashboard', async (_req, res) => {
    const [backupBudget, database] = await Promise.all([
      loadBackupBudget(ctx),
      loadDbOverview(ctx)
        .then((overview) => ({ ...dbTarget(ctx), ...overview, error: null }))
        .catch((err) => ({ ...dbTarget(ctx), error: err.message })),
    ]);
    res.json({ checkedAt: new Date().toISOString(), server: processInfo(), database, backupBudget });
  });

  // ── Health ──
  router.get('/health', async (_req, res) => {
    const started = Date.now();
    let database;
    try {
      await knex.raw('SELECT 1');
      database = { status: 'connected', latencyMs: Date.now() - started, error: null };
    } catch (err) {
      database = { status: 'error', latencyMs: null, error: err.message };
    }
    res.json({
      status: database.status === 'connected' ? 'healthy' : 'degraded',
      checkedAt: new Date().toISOString(),
      server: processInfo(),
      database: { ...database, ...dbTarget(ctx) },
    });
  });

  // ── Logs (main server's files on disk, read-only) ──
  async function pickLogFile(dir, preferred, requested) {
    if (requested !== undefined && requested !== '') return logs.resolveLogFile(dir, requested);
    const files = await logs.listLogFiles(dir);
    const name = (preferred && files.some((f) => f.name === preferred) ? preferred : files[0] && files[0].name) || null;
    return name ? logs.resolveLogFile(dir, name) : null;
  }

  const logFailure = (res, err, fallback) => {
    if (err instanceof logs.LogError) return res.status(err.status).json({ error: err.message });
    return res.status(500).json({ error: fallback, message: err.message });
  };

  router.get('/logs', async (req, res) => {
    const level = asString(req.query.level || req.query.type).toLowerCase() || 'all';
    if (level !== 'all' && !logs.LEVELS.includes(level)) return res.status(400).json({ error: 'Invalid level filter' });
    const limit = logs.parseLimit(req.query.limit);
    const search = asString(req.query.search).slice(0, MAX_SEARCH_CHARS);

    try {
      const { dir, preferred } = logs.resolveLogSource(ctx.config);
      const files = await logs.listLogFiles(dir);
      const file = await pickLogFile(dir, preferred, req.query.file);
      if (!file) {
        return res.json({
          file: null, files, size: 0, modified: null, windowTruncated: false, windowBytes: logs.TAIL_BYTES, limit, level, search,
          counts: { total: 0, info: 0, warn: 0, error: 0 }, matched: 0, entries: [],
        });
      }
      const tail = await logs.readTail(file.path);
      const view = logs.filterEntries(logs.parseLogText(tail.text), { level, search, limit });
      res.json({
        file: path.basename(file.path), files, size: file.size, modified: file.modified,
        windowTruncated: tail.truncated, windowBytes: logs.TAIL_BYTES, limit, level, search, ...view,
      });
    } catch (err) {
      logFailure(res, err, 'Failed to read logs');
    }
  });

  router.get('/logs/export', async (req, res) => {
    try {
      const { dir, preferred } = logs.resolveLogSource(ctx.config);
      const file = await pickLogFile(dir, preferred, req.query.file);
      if (!file) return res.status(404).json({ error: 'No log files found' });

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(file.path)}"`);
      res.setHeader('Content-Length', String(file.size));
      if (file.size === 0) return res.end();
      const stream = fs.createReadStream(file.path, { end: file.size - 1 });
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    } catch (err) {
      if (res.headersSent) return res.destroy();
      logFailure(res, err, 'Failed to export log file');
    }
  });

  // ── Database manager ──
  router.get('/db', async (_req, res) => {
    try {
      const overview = await loadDbOverview(ctx);
      const [tables] = await knex.raw(`
        SELECT TABLE_NAME AS name, TABLE_ROWS AS tbl_rows, ROUND((DATA_LENGTH+INDEX_LENGTH)/1024/1024, 2) AS size_mb, ENGINE AS engine
        FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`, [ctx.dbName]);
      res.json({
        ...dbTarget(ctx),
        ...overview,
        tables: tables.map((t) => ({ name: t.name, rows: num(t.tbl_rows), sizeMb: num(t.size_mb), engine: t.engine || null })),
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to retrieve database overview', message: err.message });
    }
  });

  router.get('/db/stats', async (_req, res) => {
    try {
      const overview = await loadDbOverview(ctx);
      const [tables] = await knex.raw(
        'SELECT table_name, table_rows, ROUND((data_length+index_length)/1024/1024,2) AS size_mb, engine, table_collation FROM information_schema.TABLES WHERE table_schema = ? ORDER BY table_name',
        [ctx.dbName]);
      const { host, port } = dbTarget(ctx);
      res.json({ ...overview, tables, databaseName: ctx.dbName, host, port });
    } catch (err) {
      res.status(500).json({ error: 'Failed to retrieve database statistics', message: err.message });
    }
  });

  router.get('/db/tables', async (_req, res) => {
    try {
      const [tables] = await knex.raw(`
        SELECT table_name as name, table_rows as \`rows\`, ROUND((data_length+index_length)/1024/1024,2) AS size, engine, create_time, update_time
        FROM information_schema.TABLES WHERE table_schema = ? ORDER BY table_name`, [ctx.dbName]);
      res.json({ tables: tables.map((t) => ({ ...t, size: `${t.size} MB` })) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to retrieve tables', message: err.message });
    }
  });

  router.get('/db/table/:tableName', async (req, res) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), MAX_TABLE_PAGE);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      const search = asString(req.query.search).slice(0, MAX_SEARCH_CHARS);

      // The name only reaches SQL after it matched information_schema; the canonical spelling is used from then on.
      const tableName = await findTable(ctx, req.params.tableName);
      if (!tableName) return res.status(404).json({ error: 'Table not found' });

      const [columns] = await knex.raw(
        `SELECT COLUMN_NAME AS name, COLUMN_TYPE AS type, COLUMN_KEY AS columnKey, IS_NULLABLE AS nullable
         FROM information_schema.COLUMNS WHERE table_schema = ? AND table_name = ? ORDER BY ORDINAL_POSITION`,
        [ctx.dbName, tableName]);

      let countQ = `SELECT COUNT(*) as total FROM ${quoteIdent(tableName)}`;
      let dataQ = `SELECT * FROM ${quoteIdent(tableName)}`;
      const params = [];
      if (search && columns.length) {
        const cond = columns.map((c) => `${quoteIdent(c.name)} LIKE ?`).join(' OR ');
        countQ += ` WHERE ${cond}`;
        dataQ += ` WHERE ${cond}`;
        params.push(...columns.map(() => `%${search}%`));
      }

      const [countRes] = await knex.raw(countQ, params);
      dataQ += ' LIMIT ? OFFSET ?';
      const [records] = await knex.raw(dataQ, [...params, limit, offset]);

      res.json({
        table: tableName,
        columns: columns.map((c) => ({ name: c.name, type: c.type, key: c.columnKey || '', nullable: c.nullable === 'YES' })),
        records: records.map(serializeRow),
        total: num(countRes[0].total),
        limit,
        offset,
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to retrieve records', message: err.message });
    }
  });

  router.post('/db/query', async (req, res) => {
    const verdict = checkReadOnlyQuery(req.body && req.body.query);
    if (!verdict.ok) {
      return res.status(verdict.status).json({ error: verdict.error, ...(verdict.message ? { message: verdict.message } : {}) });
    }

    try {
      const [raw, fields] = await knex.raw(verdict.sql);
      const rows = Array.isArray(raw) ? raw : [raw];
      const results = rows.slice(0, MAX_QUERY_ROWS).map(serializeRow);
      const columns = Array.isArray(fields) ? fields.map((f) => f.name) : results[0] ? Object.keys(results[0]) : [];
      res.json({ success: true, results, columns, rowCount: rows.length, truncated: rows.length > MAX_QUERY_ROWS });
    } catch (err) {
      res.status(500).json({ error: 'Query execution failed', message: err.message });
    }
  });
};
