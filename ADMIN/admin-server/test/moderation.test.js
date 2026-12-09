const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const register = require('../src/routes/moderation');

const NOW = Symbol('now');
const PROMO_COLUMNS = ['clicks', 'dislikes', 'likes', 'neutrals', 'impressions', 'billedImpressions', 'billedClicks', 'tags'];
const ALL_USER_COLUMNS = ['id', 'username', 'email', 'credits', 'accountPlan', 'planExpiry', 'creatorRating', 'isBanned'];

/** Hand-rolled knex: records every write and answers reads from in-memory tables. */
function createFakeKnex({ tables = {}, userColumns = ALL_USER_COLUMNS, rawResults = {}, failOn = null } = {}) {
  const log = [];
  const state = { committed: false, rolledBack: false, trxOpened: false, trxLog: [] };

  const matches = (row, conds) =>
    conds.reduce((acc, cond, index) => {
      const hit = cond.op === 'like'
        ? String(row[cond.col] ?? '').includes(String(cond.val).replace(/%/g, ''))
        : row[cond.col] === cond.val;
      if (index === 0) return hit;
      return cond.bool === 'or' ? acc || hit : acc && hit;
    }, true);

  const builder = (table, sink) => {
    const conds = [];
    const q = {
      where(col, opOrVal, maybeVal) {
        if (maybeVal === undefined) conds.push({ bool: 'and', col, op: '=', val: opOrVal });
        else conds.push({ bool: 'and', col, op: opOrVal, val: maybeVal });
        return q;
      },
      andWhere(col, val) { return q.where(col, val); },
      orWhere(col, opOrVal, maybeVal) {
        q.where(col, opOrVal, maybeVal);
        conds[conds.length - 1].bool = 'or';
        return q;
      },
      select() { return q; },
      leftJoin() { return q; },
      whereRaw() { return q; },
      whereIn() { return q; },
      orderBy() { return q; },
      orderByRaw() { return q; },
      limit() { return q; },
      first() {
        if (failOn === `first:${table}`) return Promise.reject(new Error('boom'));
        return Promise.resolve((tables[table] || []).find((row) => matches(row, conds)));
      },
      update(values) {
        sink.push({ op: 'update', table, where: conds.map((c) => [c.col, c.val]), values });
        if (failOn === `update:${table}`) return Promise.reject(new Error('boom'));
        return Promise.resolve(1);
      },
      del() {
        sink.push({ op: 'del', table, where: conds.map((c) => [c.col, c.val]) });
        return Promise.resolve(1);
      },
      insert(values) {
        sink.push({ op: 'insert', table, values });
        return Promise.resolve([0]);
      },
      then(resolve, reject) {
        const rows = (tables[table] || []).filter((row) => conds.length === 0 || matches(row, conds));
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
    return q;
  };

  const knex = (table) => builder(table, log);
  knex.fn = { now: () => NOW };
  knex.raw = async (sql) => {
    const text = String(sql);
    log.push({ op: 'raw', sql: text.replace(/\s+/g, ' ').trim() });
    for (const [needle, result] of Object.entries(rawResults)) if (text.includes(needle)) return result;
    if (text.includes('information_schema.COLUMNS WHERE TABLE_SCHEMA')) return [userColumns.map((COLUMN_NAME) => ({ COLUMN_NAME }))];
    return [[]];
  };
  knex.transaction = async () => {
    state.trxOpened = true;
    const trxLog = state.trxLog;
    const trx = (table) => builder(table, trxLog);
    trx.fn = knex.fn;
    trx.commit = async () => { state.committed = true; log.push({ op: 'commit', writes: trxLog }); };
    trx.rollback = async () => { state.rolledBack = true; log.push({ op: 'rollback', writes: trxLog }); };
    trx.writes = trxLog;
    state.trx = trx;
    return trx;
  };
  return { knex, log, state, writes: () => log.filter((entry) => ['update', 'del', 'insert'].includes(entry.op)) };
}

async function setup(options = {}) {
  const fake = createFakeKnex(options);
  const notifications = [];
  const pool = {
    query: async (sql, params) => {
      if (options.notifyFails) throw new Error('notif down');
      notifications.push({ sql, params });
      return [[]];
    },
  };
  const app = express();
  app.use(express.json());
  const router = express.Router();
  register(router, { knex: fake.knex, pool, config: {}, dbName: 'test', stripe: null });
  app.use('/api/admin', router);
  const server = await new Promise((resolve) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s)); });
  const call = async (method, route, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin${route}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, json: await response.json().catch(() => null) };
  };
  // Notification rows from createNotif: [id, userId, type, title, message, priority, category, relatedpostId, actionUrl, createdAt]
  const notif = (index = 0) => {
    const p = notifications[index].params;
    return { id: p[0], userId: p[1], type: p[2], title: p[3], message: p[4], priority: p[5], category: p[6], relatedpostId: p[7], actionUrl: p[8] };
  };
  return { ...fake, notifications, notif, call, close: () => server.close() };
}

const noDdlWrites = (log) => log.filter((entry) => entry.op === 'raw').every((entry) => /^(CREATE TABLE IF NOT EXISTS|SELECT)/.test(entry.sql));

// ─── report status ───────────────────────────────────────────────────────────

test('report status: validates id and status, 404 for unknown report, no writes', async () => {
  const t = await setup({ tables: { reports: [{ id: 7, status: 'pending' }] } });
  try {
    assert.deepEqual((await t.call('POST', '/moderation/report/abc/status', { status: 'resolved' })).json, { ok: false, error: 'Invalid report id' });
    const bad = await t.call('POST', '/moderation/report/7/status', { status: 'banned' });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, 'Invalid report status');
    assert.equal((await t.call('POST', '/moderation/report/7/status', {})).status, 400);
    const missing = await t.call('POST', '/moderation/report/99/status', { status: 'resolved' });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, 'Report not found');
    assert.deepEqual(t.writes(), []);
  } finally { t.close(); }
});

test('report status: resolved/dismissed set resolvedAt, others clear it; note trimmed; status lowercased', async () => {
  const t = await setup({ tables: { reports: [{ id: 7, status: 'pending' }] } });
  try {
    const resolved = await t.call('POST', '/moderation/report/7/status', { status: ' Resolved ', moderatorNote: '  handled  ' });
    assert.deepEqual(resolved.json, { ok: true });
    await t.call('POST', '/moderation/report/7/status', { status: 'dismissed' });
    await t.call('POST', '/moderation/report/7/status', { status: 'reviewed', moderatorNote: 'looking' });
    await t.call('POST', '/moderation/report/7/status', { status: 'pending' });
    const w = t.writes();
    assert.equal(w.length, 4);
    assert.deepEqual(w[0], { op: 'update', table: 'reports', where: [['id', 7]], values: { status: 'resolved', moderatorNote: 'handled', resolvedAt: NOW } });
    assert.equal(w[1].values.resolvedAt, NOW);
    assert.equal(w[1].values.moderatorNote, '');
    assert.deepEqual(w[2].values, { status: 'reviewed', moderatorNote: 'looking', resolvedAt: null });
    assert.equal(w[3].values.resolvedAt, null);
    assert.equal(t.notifications.length, 0);
  } finally { t.close(); }
});

test('report status: database failure returns 500 with error body', async () => {
  const t = await setup({ tables: { reports: [{ id: 7 }] }, failOn: 'update:reports' });
  try {
    const res = await t.call('POST', '/moderation/report/7/status', { status: 'reviewed' });
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'boom' });
  } finally { t.close(); }
});

// ─── ban ─────────────────────────────────────────────────────────────────────

test('ban: unknown user rolls back, returns 404, sends no notification', async () => {
  const t = await setup({ tables: { userData: [] } });
  try {
    const res = await t.call('POST', '/moderation/user/nope/ban', { reason: 'x' });
    assert.equal(res.status, 404);
    assert.deepEqual(res.json, { ok: false, error: 'User not found' });
    assert.equal(t.state.rolledBack, true);
    assert.equal(t.state.committed, false);
    assert.equal(t.notifications.length, 0);
    assert.deepEqual(t.state.trxLog, []);
  } finally { t.close(); }
});

test('ban: blank user id is rejected before opening a transaction', async () => {
  const t = await setup();
  try {
    const res = await t.call('POST', '/moderation/user/%20/ban', { reason: 'x' });
    assert.equal(res.status, 400);
    assert.equal(res.json.error, 'Invalid user id');
    assert.equal(t.state.trxOpened, false);
  } finally { t.close(); }
});

test('ban: permanent ban writes ban fields in a transaction and notifies the user', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1', username: 'bob' }] } });
  try {
    const res = await t.call('POST', '/moderation/user/U1/ban', { reason: '  spamming  ', durationDays: '' });
    assert.deepEqual(res.json, { ok: true });
    assert.equal(t.state.committed, true);
    assert.equal(t.state.rolledBack, false);
    assert.deepEqual(t.state.trxLog, [
      { op: 'update', table: 'userData', where: [['id', 'U1']], values: { isBanned: 1, banReason: 'spamming', banDate: NOW, banDuration: null } },
    ]);
    assert.equal(t.notifications.length, 1);
    assert.match(t.notifications[0].sql, /INSERT IGNORE INTO notifications/);
    assert.deepEqual({ ...t.notif(), id: undefined }, {
      id: undefined,
      userId: 'U1',
      type: 'account_banned',
      title: 'Account restricted',
      message: 'Your account has been suspended. Reason: spamming',
      priority: 'error',
      category: 'moderation',
      relatedpostId: null,
      actionUrl: '/help',
    });
    assert.equal(t.writes().length, 0, 'nothing written outside the transaction');
  } finally { t.close(); }
});

test('ban: duration parsed (days), default reason used, non-positive/invalid durations mean permanent', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    await t.call('POST', '/moderation/user/U1/ban', { durationDays: '7' });
    await t.call('POST', '/moderation/user/U1/ban', { reason: 'r', durationDays: 30 });
    await t.call('POST', '/moderation/user/U1/ban', { reason: 'r', durationDays: '-5' });
    await t.call('POST', '/moderation/user/U1/ban', { reason: 'r', durationDays: 'abc' });
    const updates = t.state.trxLog.map((w) => w.values);
    assert.equal(updates[0].banReason, 'Banned by admin moderation review');
    assert.equal(updates[0].banDuration, 7);
    assert.equal(updates[1].banDuration, 30);
    assert.equal(updates[2].banDuration, null);
    assert.equal(updates[3].banDuration, null);
    assert.equal(t.notif(0).message, 'Your account has been suspended for 7 day(s). Reason: Banned by admin moderation review');
    assert.equal(t.notif(1).message, 'Your account has been suspended for 30 day(s). Reason: r');
    assert.equal(t.notif(2).message, 'Your account has been suspended. Reason: r');
  } finally { t.close(); }
});

test('ban: source report is resolved with the ban reason merged into the moderator note', async () => {
  const t = await setup({
    tables: { userData: [{ id: 'U1' }], reports: [{ id: 12, moderatorNote: ' earlier note ' }, { id: 13, moderatorNote: null }] },
  });
  try {
    await t.call('POST', '/moderation/user/U1/ban', { reason: 'scam', sourceReportId: 12 });
    await t.call('POST', '/moderation/user/U1/ban', { reason: 'scam', sourceReportId: 13 });
    const w = t.state.trxLog.filter((entry) => entry.table === 'reports');
    assert.deepEqual(w[0], { op: 'update', table: 'reports', where: [['id', 12]], values: { status: 'resolved', moderatorNote: 'earlier note\nBan action: scam', resolvedAt: NOW } });
    assert.equal(w[1].values.moderatorNote, 'Ban action: scam');
  } finally { t.close(); }
});

test('ban: missing or non-positive source report is ignored', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }], reports: [] } });
  try {
    for (const sourceReportId of [999, 0, -3, 'x', undefined]) {
      const res = await t.call('POST', '/moderation/user/U1/ban', { reason: 'r', sourceReportId });
      assert.equal(res.status, 200);
    }
    assert.ok(t.state.trxLog.every((entry) => entry.table === 'userData'));
  } finally { t.close(); }
});

test('ban: failure inside the transaction rolls back and returns 500 without notifying', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] }, failOn: 'update:userData' });
  try {
    const res = await t.call('POST', '/moderation/user/U1/ban', { reason: 'r' });
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'boom' });
    assert.equal(t.state.rolledBack, true);
    assert.equal(t.state.committed, false);
    assert.equal(t.notifications.length, 0);
  } finally { t.close(); }
});

test('ban: a failing notification does not fail the ban', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] }, notifyFails: true });
  try {
    const res = await t.call('POST', '/moderation/user/U1/ban', { reason: 'r' });
    assert.equal(res.status, 200);
    assert.equal(t.state.committed, true);
  } finally { t.close(); }
});

// ─── unban ───────────────────────────────────────────────────────────────────

test('unban: 404 for unknown user, no writes or notifications', async () => {
  const t = await setup({ tables: { userData: [] } });
  try {
    const res = await t.call('POST', '/moderation/user/zzz/unban', {});
    assert.equal(res.status, 404);
    assert.deepEqual(res.json, { ok: false, error: 'User not found' });
    assert.deepEqual(t.writes(), []);
    assert.equal(t.notifications.length, 0);
  } finally { t.close(); }
});

test('unban: clears ban fields and notifies the user', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1', isBanned: 1 }] } });
  try {
    assert.deepEqual((await t.call('POST', '/moderation/user/U1/unban', {})).json, { ok: true });
    assert.deepEqual(t.writes(), [
      { op: 'update', table: 'userData', where: [['id', 'U1']], values: { isBanned: 0, banReason: null, banDate: null, banDuration: null } },
    ]);
    const n = t.notif();
    assert.equal(n.userId, 'U1');
    assert.equal(n.type, 'account_restored');
    assert.equal(n.title, 'Account access restored');
    assert.equal(n.message, 'An admin removed the restriction on your account.');
    assert.equal(n.priority, 'success');
    assert.equal(n.category, 'account');
    assert.equal(n.actionUrl, '/account');
  } finally { t.close(); }
});

// ─── notifications ───────────────────────────────────────────────────────────

test('notifications: target, title and message are required', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1', username: 'bob' }] } });
  try {
    for (const body of [{}, { target: 'bob', title: 't' }, { target: 'bob', message: 'm' }, { title: 't', message: 'm' }, { target: ' ', title: 't', message: 'm' }]) {
      const res = await t.call('POST', '/moderation/notifications', body);
      assert.equal(res.status, 400);
      assert.equal(res.json.error, 'Target, title, and message are required');
    }
    assert.equal(t.notifications.length, 0);
  } finally { t.close(); }
});

test('notifications: unknown target returns 404', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1', username: 'bob' }] } });
  try {
    const res = await t.call('POST', '/moderation/notifications', { target: 'ghost', title: 't', message: 'm' });
    assert.equal(res.status, 404);
    assert.equal(res.json.error, 'User not found');
    assert.equal(t.notifications.length, 0);
  } finally { t.close(); }
});

test('notifications: resolves by username or id, applies defaults and sanitises priority/category', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1', username: 'bob' }] } });
  try {
    assert.deepEqual((await t.call('POST', '/moderation/notifications', { target: 'bob', title: ' Hi ', message: ' there ' })).json, { ok: true });
    await t.call('POST', '/moderation/notifications', {
      target: 'U1', title: 'T', message: 'M', priority: 'WARNING', category: 'Account', actionUrl: ' /acct ',
    });
    await t.call('POST', '/moderation/notifications', { target: 'U1', title: 'T', message: 'M', priority: 'bogus', category: 'bogus' });
    await t.call('POST', '/moderation/notifications', { target: 'U1', title: 'T', message: 'M', category: 'credit refund' });

    assert.deepEqual({ ...t.notif(0), id: undefined }, {
      id: undefined, userId: 'U1', type: 'admin_message', title: 'Hi', message: 'there', priority: 'info', category: 'moderation', relatedpostId: null, actionUrl: null,
    });
    assert.equal(t.notif(1).priority, 'warning');
    assert.equal(t.notif(1).category, 'account');
    assert.equal(t.notif(1).actionUrl, '/acct');
    assert.equal(t.notif(2).priority, 'info');
    assert.equal(t.notif(2).category, 'system');
    assert.equal(t.notif(3).category, 'credit_purchase');
    assert.deepEqual(t.writes(), []);
  } finally { t.close(); }
});

test('notifications: notification insert failure returns 500', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1', username: 'bob' }] }, notifyFails: true });
  try {
    const res = await t.call('POST', '/moderation/notifications', { target: 'bob', title: 't', message: 'm' });
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'notif down' });
  } finally { t.close(); }
});

// ─── feedback archive ────────────────────────────────────────────────────────

test('feedback archive: invalid id is 400; valid id deletes that row only', async () => {
  const t = await setup();
  try {
    const bad = await t.call('POST', '/moderation/feedback/abc/archive', {});
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.json, { ok: false, error: 'Invalid feedback id' });
    assert.deepEqual(t.writes(), []);

    assert.deepEqual((await t.call('POST', '/moderation/feedback/42/archive', {})).json, { ok: true });
    assert.deepEqual(t.writes(), [{ op: 'del', table: 'feedback', where: [['id', 42]] }]);
  } finally { t.close(); }
});

// ─── account flag ────────────────────────────────────────────────────────────

test('account flag: validation (description required) and 404 for unknown user', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    const noDesc = await t.call('POST', '/moderation/account/U1/flag', { reason: 'spam', description: '   ' });
    assert.equal(noDesc.status, 400);
    assert.deepEqual(noDesc.json, { ok: false, error: 'Description is required' });
    const missing = await t.call('POST', '/moderation/account/nope/flag', { reason: 'spam', description: 'd' });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { ok: false, error: 'User not found' });
    assert.deepEqual(t.writes(), []);
  } finally { t.close(); }
});

test('account flag: inserts an actioned flag and notifies when requested', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    const res = await t.call('POST', '/moderation/account/U1/flag', { reason: ' SCAM ', description: ' bad actor ', notify: true });
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.reason, 'scam');
    assert.match(res.json.id, /^[0-9a-f-]{36}$/);
    const w = t.writes();
    assert.equal(w.length, 1);
    assert.deepEqual(w[0], {
      op: 'insert',
      table: 'userFlags',
      values: { id: res.json.id, userId: 'U1', flaggedBy: 'U1', reason: 'scam', description: 'bad actor', moderatorNote: 'Admin manual flag', status: 'actioned' },
    });
    const n = t.notif();
    assert.equal(n.type, 'account_flagged');
    assert.equal(n.title, 'Account flagged for review');
    assert.equal(n.message, 'An admin flagged your account for scam. Note: bad actor');
    assert.equal(n.priority, 'warning');
    assert.equal(n.category, 'moderation');
    assert.equal(n.actionUrl, '/help');
  } finally { t.close(); }
});

test('account flag: unknown reason falls back to other; no notification unless notify is set', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    const res = await t.call('POST', '/moderation/account/U1/flag', { reason: 'rude', description: 'd' });
    assert.equal(res.json.reason, 'other');
    assert.equal(t.writes()[0].values.reason, 'other');
    assert.equal(t.notifications.length, 0);
  } finally { t.close(); }
});

test('account flag: a failing notification is swallowed', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] }, notifyFails: true });
  try {
    const res = await t.call('POST', '/moderation/account/U1/flag', { reason: 'spam', description: 'd', notify: true });
    assert.equal(res.status, 200);
    assert.equal(t.writes().length, 1);
  } finally { t.close(); }
});

// ─── account update ──────────────────────────────────────────────────────────

test('account update: 404 for unknown user and 400 when nothing valid is supplied', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    assert.equal((await t.call('POST', '/moderation/account/nope/update', { setCredits: 5 })).status, 404);
    for (const body of [{}, { setCredits: '', accountPlan: '', creatorRating: '' }, { notify: true }]) {
      const res = await t.call('POST', '/moderation/account/U1/update', body);
      assert.equal(res.status, 400);
      assert.deepEqual(res.json, { ok: false, error: 'No valid updates provided' });
    }
    assert.deepEqual(t.writes(), []);
  } finally { t.close(); }
});

test('account update: validates credits, rating and plan expiry', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    const cases = [
      [{ setCredits: -1 }, 'Credits must be a non-negative number'],
      [{ setCredits: 'abc' }, 'Credits must be a non-negative number'],
      [{ creatorRating: 101 }, 'Creator rating must be between 0 and 100'],
      [{ creatorRating: -0.5 }, 'Creator rating must be between 0 and 100'],
      [{ creatorRating: 'x' }, 'Creator rating must be between 0 and 100'],
      [{ planExpiry: 'not a date' }, 'Invalid plan expiry date'],
    ];
    for (const [body, error] of cases) {
      const res = await t.call('POST', '/moderation/account/U1/update', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.json.error, error);
    }
    assert.deepEqual(t.writes(), []);
  } finally { t.close(); }
});

test('account update: rejects fields whose column is missing from userData', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] }, userColumns: ['id', 'username'] });
  try {
    assert.equal((await t.call('POST', '/moderation/account/U1/update', { setCredits: 1 })).json.error, 'credits column is not available in userData');
    assert.equal((await t.call('POST', '/moderation/account/U1/update', { accountPlan: 'pro' })).json.error, 'accountPlan column is not available in userData');
    assert.equal((await t.call('POST', '/moderation/account/U1/update', { planExpiry: '' })).json.error, 'planExpiry column is not available in userData');
    assert.equal((await t.call('POST', '/moderation/account/U1/update', { creatorRating: 5 })).json.error, 'creatorRating column is not available in userData');
    assert.deepEqual(t.writes(), []);
  } finally { t.close(); }
});

test('account update: writes only the supplied fields (credits floored) and notifies with a summary', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    const res = await t.call('POST', '/moderation/account/U1/update', {
      setCredits: '1500.9', accountPlan: ' pro ', planExpiry: '2030-01-02T03:04:00.000Z', creatorRating: '87.5', notify: true,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, {
      ok: true,
      updates: { credits: 1500, accountPlan: 'pro', planExpiry: '2030-01-02T03:04:00.000Z', creatorRating: 87.5 },
    });
    const w = t.writes();
    assert.equal(w.length, 1);
    assert.equal(w[0].table, 'userData');
    assert.deepEqual(w[0].where, [['id', 'U1']]);
    assert.deepEqual(Object.keys(w[0].values), ['credits', 'accountPlan', 'planExpiry', 'creatorRating']);
    assert.ok(w[0].values.planExpiry instanceof Date);
    assert.equal(w[0].values.planExpiry.toISOString(), '2030-01-02T03:04:00.000Z');
    const n = t.notif();
    assert.equal(n.type, 'account_updated');
    assert.equal(n.title, 'Account updated by admin');
    assert.match(n.message, /^Your account settings were updated\. credits: 1500; accountPlan: pro; planExpiry: .+; creatorRating: 87\.5$/);
    assert.equal(n.priority, 'info');
    assert.equal(n.category, 'account');
    assert.equal(n.actionUrl, '/account');
  } finally { t.close(); }
});

test('account update: blank planExpiry clears it; zero credits allowed; no notification without notify', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] } });
  try {
    const res = await t.call('POST', '/moderation/account/U1/update', { setCredits: 0, planExpiry: '' });
    assert.deepEqual(res.json, { ok: true, updates: { credits: 0, planExpiry: null } });
    assert.deepEqual(t.writes()[0].values, { credits: 0, planExpiry: null });
    assert.equal(t.notifications.length, 0);

    await t.call('POST', '/moderation/account/U1/update', { planExpiry: '', accountPlan: 'free', notify: true });
    assert.match(t.notif().message, /planExpiry: cleared/);
  } finally { t.close(); }
});

test('account update: database failure returns 500', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1' }] }, failOn: 'update:userData' });
  try {
    const res = await t.call('POST', '/moderation/account/U1/update', { setCredits: 3 });
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'boom' });
    assert.equal(t.notifications.length, 0);
  } finally { t.close(); }
});

// ─── GET endpoints ───────────────────────────────────────────────────────────

test('GET /moderation: returns stats, reports, feedback with extracted targets and banned users', async () => {
  const reports = [
    { id: 1, status: 'pending', targetType: 'user', targetId: 'U2' },
    { id: 2, status: 'reviewed', targetType: 'post', targetId: 'P1' },
    { id: 3, status: 'resolved', targetType: 'user', targetId: 'U3' },
  ];
  const t = await setup({
    rawResults: { 'FROM reports r': [reports, []] },
    tables: {
      feedback: [{ id: 5, message: 'Abuse tip\nTarget user: eve (ID: U9)\nmore', title: 'T' }, { id: 6, message: null }],
      userData: [{ id: 'U2', username: 'eve', isBanned: 1, banReason: 'x', banDate: '2025-01-01', banDuration: 3 }, { id: 'U1', isBanned: 0 }],
    },
  });
  try {
    const res = await t.call('GET', '/moderation');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.stats, { openReports: 2, feedback: 2, bannedUsers: 1 });
    assert.equal(res.json.reports.length, 3);
    assert.equal(res.json.feedback[0].targetId, 'U9');
    assert.equal(res.json.feedback[0].targetUsername, 'eve');
    assert.equal(res.json.feedback[1].targetId, '');
    assert.equal(res.json.bannedUsers[0].id, 'U2');
    assert.deepEqual(t.writes(), []);
    assert.ok(noDdlWrites(t.log));
  } finally { t.close(); }
});

test('GET /moderation: failures produce a 500 JSON error', async () => {
  const t = await setup({ rawResults: { 'FROM reports r': [[], []] } });
  try {
    t.knex.raw = async () => { throw new Error('db down'); };
    const res = await t.call('GET', '/moderation');
    assert.equal(res.status, 500);
    assert.equal(res.json.message, 'db down');
  } finally { t.close(); }
});

test('GET /moderation/accounts: no query returns an empty result', async () => {
  const t = await setup();
  try {
    const res = await t.call('GET', '/moderation/accounts');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { query: '', user: null, posts: [], promos: [], userFlags: [], walletTransactions: [] });
  } finally { t.close(); }
});

test('GET /moderation/accounts: unmatched lookup returns user null', async () => {
  const t = await setup({ tables: { userData: [{ id: 'U1', username: 'bob', email: 'b@x.test' }] } });
  try {
    const res = await t.call('GET', '/moderation/accounts?q=zzz');
    assert.equal(res.json.query, 'zzz');
    assert.equal(res.json.user, null);
  } finally { t.close(); }
});

test('GET /moderation/accounts: exact then partial lookup, whitelists account fields, parses social links', async () => {
  const user = {
    id: 'U1', username: 'bob', email: 'bob@x.test', passwordHash: 'SECRET', twoFactorSecret: 'SECRET', credits: 10, accountPlan: 'pro',
    socialLinks: '{"twitter":"https://t.test/bob"}', isBanned: 1, banReason: 'r', bio: 'hi',
  };
  const t = await setup({
    tables: {
      userData: [user],
      posts: [{ id: 'P1', creatorId: 'U1', title: 'a' }, { id: 'P2', creatorId: 'other' }],
      promoSubmissions: [{ id: 'S1', userId: 'U1' }],
      'userFlags as uf': [{ id: 'F1', 'uf.userId': 'U1' }],
      walletTransactions: [{ id: 'W1', userId: 'U1' }],
      'information_schema.COLUMNS': PROMO_COLUMNS.map((COLUMN_NAME) => ({ COLUMN_NAME, TABLE_NAME: 'promoSubmissions' })),
    },
  });
  try {
    for (const q of ['bob', 'ob', 'bob@x.test', 'U1']) {
      const res = await t.call('GET', `/moderation/accounts?q=${encodeURIComponent(q)}`);
      assert.equal(res.json.user?.id, 'U1', q);
    }
    const res = await t.call('GET', '/moderation/accounts?q=bob');
    assert.equal(res.json.user.passwordHash, undefined);
    assert.equal(res.json.user.twoFactorSecret, undefined);
    assert.deepEqual(res.json.user.socialLinks, { twitter: 'https://t.test/bob' });
    assert.equal(res.json.user.credits, 10);
    assert.equal(res.json.user.planExpiry, null);
    assert.deepEqual(res.json.posts.map((p) => p.id), ['P1']);
    assert.deepEqual(res.json.promos.map((p) => p.id), ['S1']);
    assert.equal(res.json.walletTransactions.length, 1);
    assert.deepEqual(t.writes(), []);
    assert.ok(noDdlWrites(t.log));
  } finally { t.close(); }
});

test('GET /moderation/accounts: adds missing promoSubmissions columns like the legacy bootstrap', async () => {
  const t = await setup();
  try {
    await t.call('GET', '/moderation/accounts');
    const alter = t.log.find((entry) => entry.op === 'raw' && entry.sql.startsWith('ALTER TABLE promoSubmissions'));
    assert.ok(alter);
    assert.match(alter.sql, /ADD COLUMN clicks INT DEFAULT 0.*ADD COLUMN tags TINYTEXT/);
  } finally { t.close(); }
});
