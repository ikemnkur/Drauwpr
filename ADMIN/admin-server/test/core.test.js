const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const register = require('../src/routes/core');
const { checkReadOnlyQuery } = require('../src/lib/coreSqlGuard');
const { serializeValue, serializeRow } = require('../src/lib/coreSerialize');
const logs = require('../src/lib/coreLogs');

// ── SQL guard ──
const allowed = (sql) => checkReadOnlyQuery(sql);
const denied = (sql) => {
  const v = checkReadOnlyQuery(sql);
  assert.equal(v.ok, false, `expected rejection: ${sql}`);
  return v;
};

test('guard allows plain read-only statements', () => {
  for (const sql of [
    'SELECT * FROM users LIMIT 10',
    '  select id, name from t where a = 1;  ',
    'SHOW TABLES',
    'SHOW CREATE TABLE `users`',
    'DESCRIBE users',
    'DESC users',
    'EXPLAIN SELECT * FROM users',
    'EXPLAIN FORMAT=JSON SELECT 1',
    "SELECT REPLACE(name, 'a', 'b'), created_at, update_time FROM t",
    "SELECT 'a;b' AS semi, \"x\" FROM t",
    "SELECT 'it''s' FROM t -- trailing comment",
    'SELECT `weird;name` FROM t',
  ]) assert.equal(allowed(sql).ok, true, sql);
});

test('guard adds an execution time limit to SELECT only', () => {
  assert.match(allowed('SELECT 1;').sql, /^SELECT \/\*\+ MAX_EXECUTION_TIME\(\d+\) \*\/ 1$/);
  assert.equal(allowed('SHOW TABLES;').sql, 'SHOW TABLES');
});

test('guard rejects empty and non-string input with 400', () => {
  for (const q of [undefined, null, '', '   ', 42, {}, ['SELECT 1']]) {
    const v = checkReadOnlyQuery(q);
    assert.equal(v.ok, false);
    assert.equal(v.status, 400);
  }
});

test('guard rejects writes and DDL with 403', () => {
  for (const sql of [
    'UPDATE users SET isBanned = 1',
    'DELETE FROM users',
    'INSERT INTO t VALUES (1)',
    'DROP TABLE users',
    'TRUNCATE users',
    'ALTER TABLE t ADD c INT',
    'CREATE TABLE x (a INT)',
    'REPLACE INTO t VALUES (1)',
    'SET @a = 1',
    'CALL do_it()',
    'GRANT ALL ON *.* TO x',
    'LOAD DATA INFILE "/etc/passwd" INTO TABLE t',
    'WITH x AS (SELECT 1) DELETE FROM t',
    '(SELECT 1)',
    '/* hi */ DELETE FROM t',
    'EXPLAIN UPDATE t SET a = 1',
    'EXPLAIN ANALYZE SELECT 1',
    'EXPLAIN DELETE FROM t',
  ]) assert.equal(denied(sql).status, 403, sql);
});

test('guard rejects stacked statements', () => {
  denied('SELECT 1; DROP TABLE users');
  denied('SELECT 1;; SELECT 2');
  denied('SHOW TABLES; SELECT 1');
  denied('SELECT 1; -- x\nDELETE FROM t');
  denied('SELECT 1 /* a */; /* b */ UPDATE t SET a=1');
});

test('guard rejects file, lock and stall primitives', () => {
  for (const sql of [
    "SELECT * FROM t INTO OUTFILE '/tmp/x'",
    "SELECT 1 INTO DUMPFILE '/tmp/x'",
    'SELECT 1 INTO @v',
    "SELECT LOAD_FILE('/etc/passwd')",
    'SELECT SLEEP(100)',
    "SELECT BENCHMARK(1000000000, MD5('a'))",
    "SELECT GET_LOCK('a', 100)",
    'SELECT * FROM t FOR UPDATE',
    'SELECT * FROM t LOCK IN SHARE MODE',
    'SELECT * FROM t FOR SHARE',
    'SELECT @a := 1',
    'select sleep (5)',
    'SELECT Sleep/**/(5)',
  ]) denied(sql);
});

test('guard cannot be bypassed with comments, executable comments, quotes or backslashes', () => {
  denied('SELECT /*! SLEEP(5) */ 1');
  denied('SELECT /*!50000 1 INTO OUTFILE "/x" */ 1');
  denied('SELECT /*+ MAX_EXECUTION_TIME(1) */ 1');
  denied('SELECT /*M! 1 */ 1');
  denied("SELECT 'unterminated");
  denied('SELECT 1 /* unterminated');
  denied("SELECT '\\'; DROP TABLE users; -- '");
  denied('SELECT 1\0; DROP TABLE t');
  denied('SELECT 1 # comment\n; DROP TABLE t');
  denied('SELECT 1 -- comment\n; DROP TABLE t');
});

test('guard ignores forbidden words inside strings and comments', () => {
  assert.equal(allowed("SELECT 'INTO OUTFILE; SLEEP(1)' AS t").ok, true);
  assert.equal(allowed('SELECT 1 /* INTO OUTFILE */').ok, true);
  assert.equal(allowed('SELECT `into` FROM t').ok, true);
  assert.equal(allowed('SELECT 1 -- DROP TABLE x').ok, true);
});

// ── Serialization ──
test('serializeValue handles Buffers, Dates, BigInt, JSON and long text', () => {
  assert.equal(serializeValue(null), null);
  assert.equal(serializeValue(undefined), null);
  assert.equal(serializeValue(5), 5);
  assert.equal(serializeValue(Infinity), 'Infinity');
  assert.equal(serializeValue(10n), '10');
  assert.equal(serializeValue(new Date('2026-01-02T03:04:05Z')), '2026-01-02T03:04:05.000Z');
  assert.equal(serializeValue(new Date('nope')), null);
  assert.deepEqual(serializeValue(Buffer.from([1, 2, 255])), { $type: 'binary', length: 3, hex: '0102ff' });
  const bigBuf = serializeValue(Buffer.alloc(1000, 1));
  assert.equal(bigBuf.length, 1000);
  assert.equal(bigBuf.hex.length, 128);
  assert.equal(serializeValue({ a: 1, b: [2n] }), '{"a":1,"b":["2"]}');
  const long = serializeValue('x'.repeat(5000));
  assert.equal(long.$type, 'text');
  assert.equal(long.length, 5000);
  assert.equal(long.value.length, 4000);
  assert.doesNotThrow(() => JSON.stringify(serializeRow({ a: 1n, b: Buffer.from('hi'), c: new Date(), d: null })));
});

// ── Log parsing / filtering ──
const SAMPLE = [
  '2026-12-08T06:26:49.200Z [INFO]: Server started',
  '2026-12-08T06:26:50.000Z [WARN]: Slow query',
  '2026-12-08T06:26:51.000Z [ERROR]: Boom: Error: x',
  '    at fn (file.js:1:1)',
  '    at other (file.js:2:2)',
  'total garbage line',
  '2026-12-08T06:26:52.000Z [DEBUG]: odd level',
  '--- Log rotated on 2026-12-09T00:00:00.000Z ---',
  '2026-12-09T00:00:01.000Z [INFO]: after rotation\r',
  '',
].join('\n');

test('parseLogText groups continuation lines, handles odd levels and rotation markers', () => {
  const entries = logs.parseLogText(SAMPLE);
  assert.equal(entries.length, 6);
  assert.deepEqual(entries.map((e) => e.level), ['info', 'warn', 'error', 'info', 'info', 'info']);
  assert.match(entries[2].message, /^Boom: Error: x\n {4}at fn[\s\S]*total garbage line$/);
  assert.equal(entries[4].timestamp, '2026-12-09T00:00:00.000Z');
  assert.equal(entries[5].message, 'after rotation');
});

test('parseLogText tolerates empty input and leading garbage', () => {
  assert.deepEqual(logs.parseLogText(''), []);
  const entries = logs.parseLogText('orphan line\n2026-01-01T00:00:00Z [INFO]: ok');
  assert.equal(entries[0].level, 'unknown');
  assert.equal(entries[0].timestamp, null);
  assert.equal(entries[1].message, 'ok');
  assert.doesNotThrow(() => logs.parseLogText('\u0000\uffff[[[ ]]]: \n\n\n'));
});

test('parseLogText caps very long messages', () => {
  const entries = logs.parseLogText(`2026-01-01T00:00:00Z [ERROR]: ${'a'.repeat(50000)}`);
  assert.ok(entries[0].message.length < 10100);
  assert.match(entries[0].message, /\[truncated\]$/);
});

test('filterEntries filters by level and search, newest first, with window counts', () => {
  const entries = logs.parseLogText(SAMPLE);
  const all = logs.filterEntries(entries, { limit: 100 });
  assert.equal(all.entries[0].message, 'after rotation');
  assert.deepEqual(all.counts, { total: 6, info: 4, warn: 1, error: 1 });

  const errors = logs.filterEntries(entries, { level: 'error' });
  assert.equal(errors.matched, 1);
  assert.equal(errors.counts.total, 6);

  const search = logs.filterEntries(entries, { search: 'SLOW' });
  assert.equal(search.entries.length, 1);
  assert.equal(search.entries[0].level, 'warn');

  assert.equal(logs.filterEntries(entries, { limit: 2 }).entries.length, 2);
  assert.equal(logs.parseLimit('99999'), logs.MAX_LIMIT);
  assert.equal(logs.parseLimit('abc'), 100);
  assert.equal(logs.parseLimit('-5'), 100);
});

// ── Fixtures for log files ──
function makeLogDir() {
  const base = fs.mkdtempSync(path.join(__dirname, 'core-logs-'));
  const dir = path.join(base, 'logs');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'universal_old.log'), '2026-12-07T00:00:00.000Z [INFO]: old file\n');
  fs.writeFileSync(path.join(dir, 'universal_new.log'), SAMPLE);
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a log');
  fs.writeFileSync(path.join(base, 'secret.log'), 'TOP SECRET');
  const old = new Date(Date.now() - 86400000);
  fs.utimesSync(path.join(dir, 'universal_old.log'), old, old);
  return { base, dir, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

test('resolveLogFile accepts only plain *.log names inside the log directory', async () => {
  const { base, dir, cleanup } = makeLogDir();
  try {
    const ok = await logs.resolveLogFile(dir, 'universal_new.log');
    assert.equal(ok.path, path.join(fs.realpathSync(dir), 'universal_new.log'));

    for (const bad of ['../secret.log', '..%2Fsecret.log', '/etc/passwd', path.join(base, 'secret.log'), 'sub/universal_new.log',
      '..\\secret.log', 'notes.txt', '.hidden.log', '', `${'a'.repeat(300)}.log`, 'universal_new.log\0', undefined, null, ['universal_new.log'], { a: 1 }]) {
      await assert.rejects(() => logs.resolveLogFile(dir, bad), (err) => err instanceof logs.LogError && err.status === 400, String(bad));
    }
    await assert.rejects(() => logs.resolveLogFile(dir, 'missing.log'), (err) => err.status === 404);
  } finally {
    cleanup();
  }
});

test('resolveLogFile rejects symlinks that escape the log directory', async () => {
  const { base, dir, cleanup } = makeLogDir();
  try {
    fs.symlinkSync(path.join(base, 'secret.log'), path.join(dir, 'link.log'));
    await assert.rejects(() => logs.resolveLogFile(dir, 'link.log'), (err) => err instanceof logs.LogError);
    assert.deepEqual((await logs.listLogFiles(dir)).map((f) => f.name).sort(), ['universal_new.log', 'universal_old.log']);
  } finally {
    cleanup();
  }
});

test('readTail returns only the last bytes and drops the cut first line', async () => {
  const { dir, cleanup } = makeLogDir();
  try {
    const file = path.join(dir, 'universal_new.log');
    const full = await logs.readTail(file);
    assert.equal(full.truncated, false);
    assert.equal(full.text, SAMPLE);
    const tail = await logs.readTail(file, 100);
    assert.equal(tail.truncated, true);
    assert.ok(SAMPLE.endsWith(tail.text));
    assert.ok(tail.text.length < 100);
  } finally {
    cleanup();
  }
});

// ── HTTP endpoint shapes with a fake ctx ──
function fakeKnex(overrides = {}) {
  const calls = [];
  return {
    calls,
    async raw(sql, params = []) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      for (const [needle, handler] of Object.entries(overrides)) {
        if (sql.includes(needle)) return typeof handler === 'function' ? handler(sql, params) : handler;
      }
      if (/SELECT 1$/.test(sql.trim())) return [[{ 1: 1 }]];
      if (sql.includes('SUM(data_length')) return [[{ size_mb: '12.50' }]];
      if (sql.includes('COUNT(*) as count FROM information_schema.TABLES')) return [[{ count: 3 }]];
      if (sql.includes('PROCESSLIST')) return [[{ count: 2 }]];
      if (sql.includes('FROM information_schema.TABLES WHERE TABLE_SCHEMA')) {
        return [[{ name: 'users', tbl_rows: 10, size_mb: '0.10', engine: 'InnoDB' }, { name: 'posts', tbl_rows: null, size_mb: '0.00', engine: null }]];
      }
      throw new Error(`unexpected SQL: ${sql}`);
    },
  };
}

async function serve(ctxPartial) {
  const app = express();
  app.use(express.json());
  const router = express.Router();
  const ctx = { knex: fakeKnex(), pool: null, config: {}, dbName: 'testdb', stripe: null, ...ctxPartial };
  register(router, ctx);
  app.use('/api/admin', router);
  const server = await new Promise((resolve) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/admin`;
  const call = async (method, route, body) => {
    const response = await fetch(base + route, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: response.status, json, text, headers: response.headers };
  };
  return { ctx, call, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}

test('GET /dashboard returns real process + database info and no analytics fields', async () => {
  const s = await serve({ pool: { query: async () => { throw new Error('no db'); } } });
  try {
    const { status, json } = await s.call('GET', '/dashboard');
    assert.equal(status, 200);
    assert.equal(typeof json.server.uptimeSeconds, 'number');
    assert.equal(json.server.nodeVersion, process.version);
    assert.ok(json.server.memory.heapUsed > 0);
    assert.deepEqual([json.database.databaseSize, json.database.totalTables, json.database.activeConnections], [12.5, 3, 2]);
    assert.equal(json.database.database, 'testdb');
    assert.equal(json.backupBudget, null);
    assert.equal('analytics' in json, false);
    assert.equal(JSON.stringify(json).includes('visitors'), false);
  } finally {
    await s.close();
  }
});

test('GET /dashboard survives a failing database', async () => {
  const s = await serve({ knex: fakeKnex({ information_schema: () => { throw new Error('db down'); } }) });
  try {
    const { status, json } = await s.call('GET', '/dashboard');
    assert.equal(status, 200);
    assert.equal(json.database.error, 'db down');
  } finally {
    await s.close();
  }
});

test('GET /backup-budget returns 503 when the budget cannot be computed', async () => {
  const s = await serve({ pool: null });
  try {
    const { status, json } = await s.call('GET', '/backup-budget');
    assert.equal(status, 503);
    assert.deepEqual(json, { error: 'Backup budget unavailable' });
  } finally {
    await s.close();
  }
});

test('GET /health reports healthy and degraded', async () => {
  let s = await serve();
  try {
    const { status, json } = await s.call('GET', '/health');
    assert.equal(status, 200);
    assert.equal(json.status, 'healthy');
    assert.equal(json.database.status, 'connected');
    assert.equal(typeof json.database.latencyMs, 'number');
    assert.equal(json.database.database, 'testdb');
  } finally {
    await s.close();
  }
  s = await serve({ knex: fakeKnex({ 'SELECT 1': () => { throw new Error('ECONNREFUSED'); } }) });
  try {
    const { json } = await s.call('GET', '/health');
    assert.equal(json.status, 'degraded');
    assert.equal(json.database.status, 'error');
    assert.equal(json.database.error, 'ECONNREFUSED');
  } finally {
    await s.close();
  }
});

test('GET /logs reads the newest file, filters, and rejects bad input', async () => {
  const { dir, cleanup } = makeLogDir();
  const s = await serve({ config: { logFilePath: path.join(dir, 'universal_new.log') } });
  try {
    let r = await s.call('GET', '/logs');
    assert.equal(r.status, 200);
    assert.equal(r.json.file, 'universal_new.log');
    assert.equal(r.json.files.length, 2);
    assert.equal(r.json.counts.total, 6);
    assert.equal(r.json.entries[0].message, 'after rotation');
    assert.equal(JSON.stringify(r.json).includes(dir), false, 'absolute paths must not leak');

    r = await s.call('GET', '/logs?level=error&limit=5');
    assert.equal(r.json.entries.length, 1);
    r = await s.call('GET', '/logs?type=warn');
    assert.equal(r.json.entries.length, 1);
    r = await s.call('GET', '/logs?search=garbage');
    assert.equal(r.json.matched, 1);
    r = await s.call('GET', '/logs?file=universal_old.log');
    assert.equal(r.json.entries[0].message, 'old file');

    assert.equal((await s.call('GET', '/logs?level=bogus')).status, 400);
    assert.equal((await s.call('GET', '/logs?file=../secret.log')).status, 400);
    assert.equal((await s.call('GET', '/logs?file=nope.log')).status, 404);
    assert.equal((await s.call('GET', '/logs?file=a&file=b')).status, 400);
  } finally {
    await s.close();
    cleanup();
  }
});

test('GET /logs falls back to the newest file and handles a missing directory', async () => {
  const { dir, cleanup } = makeLogDir();
  const s = await serve({ config: { logFilePath: path.join(dir, 'does-not-exist.log') } });
  try {
    const r = await s.call('GET', '/logs');
    assert.equal(r.status, 200);
    assert.equal(r.json.file, 'universal_new.log');
  } finally {
    await s.close();
  }
  const missing = await serve({ config: { logFilePath: path.join(dir, 'nope', 'x.log') } });
  try {
    const r = await missing.call('GET', '/logs');
    assert.equal(r.status, 404);
    assert.equal(r.json.error, 'Log directory not found');
    assert.equal((await missing.call('GET', '/logs/export')).status, 404);
  } finally {
    await missing.close();
    cleanup();
  }
});

test('GET /logs/export streams the file as an attachment and refuses path traversal', async () => {
  const { dir, cleanup } = makeLogDir();
  const s = await serve({ config: { logFilePath: path.join(dir, 'universal_new.log') } });
  try {
    let r = await s.call('GET', '/logs/export');
    assert.equal(r.status, 200);
    assert.equal(r.text, SAMPLE);
    assert.match(r.headers.get('content-disposition'), /^attachment; filename="universal_new\.log"$/);
    assert.match(r.headers.get('content-type'), /^text\/plain/);

    r = await s.call('GET', '/logs/export?file=universal_old.log');
    assert.match(r.text, /old file/);

    for (const bad of ['../secret.log', '..%2Fsecret.log', '%2Fetc%2Fpasswd', 'notes.txt', '....log']) {
      r = await s.call('GET', `/logs/export?file=${bad}`);
      assert.ok([400, 404].includes(r.status), `${bad} -> ${r.status}`);
      assert.equal(r.text.includes('SECRET'), false);
    }
  } finally {
    await s.close();
    cleanup();
  }
});

test('POST /logs/clear no longer exists', async () => {
  const s = await serve();
  try {
    assert.equal((await s.call('POST', '/logs/clear', {})).status, 404);
  } finally {
    await s.close();
  }
});

test('GET /db returns the overview with normalised table rows', async () => {
  const s = await serve();
  try {
    const { status, json } = await s.call('GET', '/db');
    assert.equal(status, 200);
    assert.equal(json.database, 'testdb');
    assert.equal(json.totalTables, 3);
    assert.deepEqual(json.tables, [
      { name: 'users', rows: 10, sizeMb: 0.1, engine: 'InnoDB' },
      { name: 'posts', rows: null, sizeMb: 0, engine: null },
    ]);
  } finally {
    await s.close();
  }
});

test('GET /db/table/:name validates the table, quotes identifiers and serializes rows', async () => {
  const knex = fakeKnex({
    'table_schema = ? AND table_name = ?': (sql, params) =>
      sql.includes('COLUMN_NAME') ? [[
        { name: 'id', type: 'int', columnKey: 'PRI', nullable: 'NO' },
        { name: 'bio', type: 'text', columnKey: '', nullable: 'YES' },
        { name: 'we`ird', type: 'blob', columnKey: '', nullable: 'YES' },
      ]] : params[1] === 'users' ? [[{ name: 'users' }]] : [[]],
    'COUNT(*) as total': [[{ total: 2 }]],
    'SELECT * FROM': [[
      { id: 1, bio: null, 'we`ird': Buffer.from('ab') },
      { id: 2n, bio: 'y'.repeat(5000), 'we`ird': new Date('2026-01-01T00:00:00Z') },
    ]],
  });
  const s = await serve({ knex });
  try {
    let r = await s.call('GET', '/db/table/nope');
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { error: 'Table not found' });
    assert.equal(knex.calls.some((c) => c.sql.includes('`nope`')), false, 'unvalidated name must never reach SQL');

    knex.calls.length = 0;
    r = await s.call('GET', '/db/table/users?limit=9999&offset=-4&search=a%25');
    assert.equal(r.status, 200);
    assert.equal(r.json.table, 'users');
    assert.equal(r.json.limit, 500);
    assert.equal(r.json.offset, 0);
    assert.equal(r.json.total, 2);
    assert.deepEqual(r.json.columns[0], { name: 'id', type: 'int', key: 'PRI', nullable: false });
    assert.equal(r.json.records[0].bio, null);
    assert.deepEqual(r.json.records[0]['we`ird'], { $type: 'binary', length: 2, hex: '6162' });
    assert.equal(r.json.records[1].id, '2');
    assert.equal(r.json.records[1].bio.$type, 'text');
    assert.equal(r.json.records[1]['we`ird'], '2026-01-01T00:00:00.000Z');

    const data = knex.calls.find((c) => c.sql.startsWith('SELECT * FROM'));
    assert.match(data.sql, /^SELECT \* FROM `users` WHERE `id` LIKE \? OR `bio` LIKE \? OR `we``ird` LIKE \? LIMIT \? OFFSET \?$/);
    assert.deepEqual(data.params, ['%a%%', '%a%%', '%a%%', 500, 0]);
  } finally {
    await s.close();
  }
});

test('GET /db/table/:name returns 500 with the legacy error shape on SQL failure', async () => {
  const s = await serve({ knex: fakeKnex({ 'AND table_name = ?': () => { throw new Error('boom'); } }) });
  try {
    const r = await s.call('GET', '/db/table/users');
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { error: 'Failed to retrieve records', message: 'boom' });
  } finally {
    await s.close();
  }
});

test('GET /db/stats and /db/tables keep the legacy shapes', async () => {
  const knex = fakeKnex({
    table_collation: [[{ table_name: 'users', table_rows: 1, size_mb: '0.1', engine: 'InnoDB', table_collation: 'utf8mb4' }]],
    create_time: [[{ name: 'users', rows: 1, size: '0.10', engine: 'InnoDB', create_time: null, update_time: null }]],
  });
  const s = await serve({ knex });
  try {
    const stats = await s.call('GET', '/db/stats');
    assert.equal(stats.status, 200);
    assert.deepEqual(Object.keys(stats.json).sort(), ['activeConnections', 'databaseName', 'databaseSize', 'host', 'port', 'tables', 'totalTables']);
    const tables = await s.call('GET', '/db/tables');
    assert.equal(tables.json.tables[0].size, '0.10 MB');
  } finally {
    await s.close();
  }
});

test('POST /db/query rejects unsafe SQL before touching the database', async () => {
  const knex = fakeKnex();
  const s = await serve({ knex });
  try {
    const bodies = [
      ['DELETE FROM users', 403],
      ['SELECT 1; DROP TABLE users', 403],
      ["SELECT * FROM t INTO OUTFILE '/tmp/x'", 403],
      ['SELECT SLEEP(30)', 403],
      ['', 400],
    ];
    for (const [query, status] of bodies) {
      const r = await s.call('POST', '/db/query', { query });
      assert.equal(r.status, status, query);
      assert.ok(r.json.error);
    }
    assert.equal((await s.call('POST', '/db/query', {})).status, 400);
    assert.equal((await s.call('POST', '/db/query', { query: { $ne: 1 } })).status, 400);
    assert.equal(knex.calls.length, 0, 'no SQL may be executed for rejected queries');
    assert.equal((await s.call('POST', '/db/query', { query: 'DELETE FROM x' })).json.error, 'Only SELECT, SHOW, DESCRIBE, and EXPLAIN SELECT queries are allowed');
  } finally {
    await s.close();
  }
});

test('POST /db/query runs allowed queries, serializes values and caps rows', async () => {
  const many = Array.from({ length: 1500 }, (_, i) => ({ n: i }));
  const knex = fakeKnex({
    'FROM many': [many, [{ name: 'n' }]],
    'FROM t': [[{ a: 1, b: null, c: Buffer.from('z'), d: 7n }], [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }]],
  });
  const s = await serve({ knex });
  try {
    let r = await s.call('POST', '/db/query', { query: 'SELECT * FROM t;' });
    assert.equal(r.status, 200);
    assert.equal(r.json.success, true);
    assert.equal(r.json.rowCount, 1);
    assert.deepEqual(r.json.columns, ['a', 'b', 'c', 'd']);
    assert.deepEqual(r.json.results[0], { a: 1, b: null, c: { $type: 'binary', length: 1, hex: '7a' }, d: '7' });
    assert.match(knex.calls[0].sql, /^SELECT \/\*\+ MAX_EXECUTION_TIME\(\d+\) \*\/ \* FROM t$/);

    r = await s.call('POST', '/db/query', { query: 'SELECT * FROM many' });
    assert.equal(r.json.rowCount, 1500);
    assert.equal(r.json.results.length, 1000);
    assert.equal(r.json.truncated, true);
  } finally {
    await s.close();
  }
});

test('POST /db/query maps database failures to the legacy 500 shape', async () => {
  const s = await serve({ knex: fakeKnex({ 'FROM t': () => { throw new Error('Table does not exist'); } }) });
  try {
    const r = await s.call('POST', '/db/query', { query: 'SELECT * FROM t' });
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { error: 'Query execution failed', message: 'Table does not exist' });
  } finally {
    await s.close();
  }
});
