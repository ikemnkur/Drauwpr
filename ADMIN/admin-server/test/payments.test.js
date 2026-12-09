const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const register = require('../src/routes/payments');

// ───────────── In-memory fake knex ─────────────
// Supports the subset of the query builder used by the payments routes, a recorded operation log,
// real transaction semantics (writes are applied to a snapshot that is discarded on rollback) and failure injection.

const clone = (value) => structuredClone(value);
const NOW = 'NOW()';

function matches(row, conditions) {
  if (!conditions.length) return true;
  const groups = [];
  for (const cond of conditions) {
    if (cond.bool === 'or' || !groups.length) groups.push([cond]);
    else groups[groups.length - 1].push(cond);
  }
  return groups.some((group) => group.every((c) => (c.kind === 'in' ? c.val.includes(row[c.col]) : row[c.col] === c.val)));
}

class Query {
  constructor(db, tables, table, scope) {
    this.db = db;
    this.tables = tables;
    this.table = table;
    this.scope = scope;
    this.conds = [];
    this.mode = 'select';
    this.payload = null;
  }

  where(col, val) { this.conds.push({ bool: 'and', kind: 'eq', col, val }); return this; }
  orWhere(col, val) { this.conds.push({ bool: 'or', kind: 'eq', col, val }); return this; }
  whereIn(col, val) { this.conds.push({ bool: 'and', kind: 'in', col, val }); return this; }
  select() { return this; }
  orderBy() { return this; }
  limit() { return this; }
  first() { this.mode = 'first'; return this; }
  update(values) { this.mode = 'update'; this.payload = values; return this; }
  increment(col, by) { this.mode = 'increment'; this.payload = { col, by }; return this; }
  insert(row) { this.mode = 'insert'; this.payload = row; return this; }
  then(resolve, reject) { return this.exec().then(resolve, reject); }
  catch(fn) { return this.exec().catch(fn); }

  async exec() {
    const { db, table, scope } = this;
    const failure = db.failures.find((f) => f.table === table && f.op === this.mode && (f.times === undefined || f.times > 0));
    if (failure) {
      if (failure.times !== undefined) failure.times -= 1;
      throw failure.error;
    }
    const rows = (this.tables[table] ||= []);
    const hit = rows.filter((row) => matches(row, this.conds));
    const where = this.conds.map((c) => `${c.bool}:${c.col}${c.kind === 'in' ? ' in ' : '='}${JSON.stringify(c.val)}`);
    switch (this.mode) {
      case 'select': return clone(hit);
      case 'first': return hit[0] ? clone(hit[0]) : undefined;
      case 'update':
        db.log.push({ op: 'update', table, scope, where, values: clone(this.payload) });
        hit.forEach((row) => Object.assign(row, this.payload));
        return hit.length;
      case 'increment':
        db.log.push({ op: 'increment', table, scope, where, col: this.payload.col, by: this.payload.by });
        hit.forEach((row) => { row[this.payload.col] = Number(row[this.payload.col] || 0) + this.payload.by; });
        return hit.length;
      case 'insert':
        db.log.push({ op: 'insert', table, scope, row: clone(this.payload) });
        rows.push(clone(this.payload));
        return [0];
      default: throw new Error(`unsupported mode ${this.mode}`);
    }
  }
}

function createDb(seed = {}, { stripe = null } = {}) {
  const db = { tables: clone(seed), log: [], failures: [], pool: [] };
  const attach = (fn) => {
    fn.fn = { now: () => NOW };
    return fn;
  };
  const knex = attach((table) => new Query(db, db.tables, table, 'knex'));
  knex.raw = async (sql, params) => { db.log.push({ op: 'raw', sql, params }); return [[]]; };
  knex.schema = { hasTable: async (name) => Object.prototype.hasOwnProperty.call(db.tables, name) };
  knex.transaction = async () => {
    db.log.push({ op: 'begin' });
    const snapshot = clone(db.tables);
    const trx = attach((table) => new Query(db, snapshot, table, 'trx'));
    trx.rollback = async () => { db.log.push({ op: 'rollback' }); };
    // commit in place so the table objects held by tests stay valid
    trx.commit = async () => {
      for (const key of Object.keys(db.tables)) delete db.tables[key];
      Object.assign(db.tables, snapshot);
      db.log.push({ op: 'commit' });
    };
    return trx;
  };
  const pool = { query: async (sql, params) => { db.pool.push({ sql, params }); db.log.push({ op: 'pool.query', sql, params }); return [[]]; } };
  return { db, ctx: { knex, pool, config: {}, dbName: 'test', stripe } };
}

async function setup(seed, opts) {
  const { db, ctx } = createDb(seed, opts);
  const app = express();
  app.use(express.json());
  const router = express.Router();
  register(router, ctx);
  app.use('/api/admin', router);
  const server = await new Promise((resolve) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s)); });
  const call = async (method, route) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin${route}`, { method });
    return { status: response.status, json: await response.json().catch(() => null) };
  };
  return { db, ctx, call, close: () => server.close() };
}

const writes = (db) => db.log.filter((e) => ['update', 'increment', 'insert'].includes(e.op));
const ops = (db) => db.log.map((e) => e.op);
const credits = (db, id) => db.tables.userData.find((u) => u.id === id).credits;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function withApp(seed, fn, opts) {
  const app = await setup(seed, opts);
  try { await fn(app); } finally { app.close(); }
}

const baseUsers = () => [{ id: 'u1', credits: 100 }];

// ═════════════ Credit purchases ═════════════

const purchaseSeed = (overrides = {}) => ({
  CreditPurchases: [{ id: 'p1', userId: 'u1', paymentMethod: 'btc', credits: 500, amountPaid: 5, status: 'processing', ...overrides }],
  userData: baseUsers(),
  walletTransactions: [],
  notifications: [],
});

test('purchases: invalid action returns 400 without opening a transaction', async () => {
  await withApp(purchaseSeed(), async ({ db, call }) => {
    for (const action of ['refund', 'constructor', 'toString']) {
      const res = await call('POST', `/review/purchases/p1/${action}`);
      assert.equal(res.status, 400);
      assert.deepEqual(res.json, { ok: false, error: 'Invalid action' });
    }
    assert.deepEqual(db.log, []);
  });
});

test('purchases: unknown id returns 404 and rolls back', async () => {
  await withApp(purchaseSeed(), async ({ db, call }) => {
    const res = await call('POST', '/review/purchases/nope/approve');
    assert.equal(res.status, 404);
    assert.deepEqual(res.json, { ok: false, error: 'Purchase not found' });
    assert.deepEqual(ops(db), ['begin', 'rollback']);
  });
});

test('purchases: approving an already completed purchase is rejected and credits nothing', async () => {
  await withApp(purchaseSeed({ status: 'completed' }), async ({ db, call }) => {
    const res = await call('POST', '/review/purchases/p1/approve');
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, { ok: false, error: 'This purchase has already been approved' });
    assert.deepEqual(writes(db), []);
    assert.equal(credits(db, 'u1'), 100);
    assert.deepEqual(ops(db), ['begin', 'rollback']);
  });
});

test('purchases: approve credits the user, writes the exact wallet row and notifies after commit', async () => {
  await withApp(purchaseSeed({ paymentMethod: 'stripe', credits: 1500 }), async ({ db, call }) => {
    const res = await call('POST', '/review/purchases/p1/approve');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ok: true });

    assert.equal(db.tables.CreditPurchases[0].status, 'completed');
    assert.equal(credits(db, 'u1'), 1600);

    const w = writes(db);
    assert.equal(w.length, 4);
    assert.deepEqual(w[0], { op: 'update', table: 'CreditPurchases', scope: 'trx', where: ['and:id="p1"'], values: { status: 'completed' } });
    assert.deepEqual(w[1], { op: 'increment', table: 'userData', scope: 'trx', where: ['and:id="u1"'], col: 'credits', by: 1500 });
    assert.equal(w[2].table, 'walletTransactions');
    assert.equal(w[2].scope, 'trx');
    const { id, ...wallet } = w[2].row;
    assert.match(id, UUID);
    assert.deepEqual(wallet, {
      userId: 'u1',
      type: 'credit_purchase',
      amount: 1500,
      balanceAfter: 1600,
      relatedPurchaseId: 'p1',
      description: 'Admin approved STRIPE payment',
      created_at: NOW,
    });

    assert.equal(w[3].table, 'notifications');
    assert.equal(w[3].scope, 'knex');
    const { id: nid, ...notif } = w[3].row;
    assert.match(nid, UUID);
    assert.deepEqual(notif, {
      userId: 'u1',
      type: 'credit_purchase',
      title: 'Payment approved',
      message: `Your STRIPE payment for ${(1500).toLocaleString()} credits has been approved.`,
      priority: 'success',
      category: 'buyer',
      createdAt: NOW,
    });
    // notification is only written after the transaction committed
    const order = ops(db);
    assert.ok(order.indexOf('commit') < order.lastIndexOf('insert'));
  });
});

test('purchases: approving twice only credits once', async () => {
  await withApp(purchaseSeed(), async ({ db, call }) => {
    assert.equal((await call('POST', '/review/purchases/p1/approve')).status, 200);
    assert.equal((await call('POST', '/review/purchases/p1/approve')).status, 400);
    assert.equal(credits(db, 'u1'), 600);
    assert.equal(db.tables.walletTransactions.length, 1);
  });
});

test('purchases: approve with zero credits or no user only updates the status', async () => {
  for (const overrides of [{ credits: 0 }, { userId: null }]) {
    await withApp(purchaseSeed(overrides), async ({ db, call }) => {
      const res = await call('POST', '/review/purchases/p1/approve');
      assert.equal(res.status, 200);
      assert.equal(db.tables.CreditPurchases[0].status, 'completed');
      assert.equal(writes(db).length, 1);
      assert.equal(credits(db, 'u1'), 100);
    });
  }
});

test('purchases: reject marks failed, leaves credits alone and notifies', async () => {
  await withApp(purchaseSeed({ paymentMethod: 'eth' }), async ({ db, call }) => {
    const res = await call('POST', '/review/purchases/p1/reject');
    assert.equal(res.status, 200);
    assert.equal(db.tables.CreditPurchases[0].status, 'failed');
    assert.equal(credits(db, 'u1'), 100);
    assert.equal(db.tables.walletTransactions.length, 0);
    assert.equal(db.tables.notifications.length, 1);
    assert.deepEqual(
      { ...db.tables.notifications[0], id: undefined },
      {
        id: undefined,
        userId: 'u1',
        type: 'payment_rejected',
        title: 'Payment rejected',
        message: 'Your ETH payment was rejected during admin review.',
        priority: 'warning',
        category: 'buyer',
        createdAt: NOW,
      },
    );
  });
});

test('purchases: processing (hold) only changes the status', async () => {
  await withApp(purchaseSeed({ status: 'failed' }), async ({ db, call }) => {
    const res = await call('POST', '/review/purchases/p1/processing');
    assert.equal(res.status, 200);
    assert.equal(db.tables.CreditPurchases[0].status, 'processing');
    assert.equal(writes(db).length, 1);
    assert.equal(db.tables.notifications.length, 0);
  });
});

test('purchases: wallet insert and notification failures do not fail the approval', async () => {
  await withApp(purchaseSeed(), async ({ db, call }) => {
    db.failures.push({ table: 'walletTransactions', op: 'insert', error: new Error('no table') });
    db.failures.push({ table: 'notifications', op: 'insert', error: new Error('bad category') });
    const res = await call('POST', '/review/purchases/p1/approve');
    assert.equal(res.status, 200);
    assert.equal(credits(db, 'u1'), 600);
    assert.equal(db.tables.CreditPurchases[0].status, 'completed');
  });
});

test('purchases: a database error rolls everything back and returns 500', async () => {
  await withApp(purchaseSeed(), async ({ db, call }) => {
    db.failures.push({ table: 'userData', op: 'increment', error: new Error('deadlock') });
    const res = await call('POST', '/review/purchases/p1/approve');
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'deadlock' });
    assert.equal(db.tables.CreditPurchases[0].status, 'processing');
    assert.equal(credits(db, 'u1'), 100);
    assert.ok(ops(db).includes('rollback'));
    assert.ok(!ops(db).includes('commit'));
  });
});

test('purchases GET: returns rows, counts and echoes filters', async () => {
  const seed = {
    CreditPurchases: [
      { id: 'a', status: 'processing', paymentMethod: 'stripe', credits: 1 },
      { id: 'b', status: 'completed', paymentMethod: 'btc', credits: 2 },
      { id: 'c', status: 'failed', paymentMethod: 'sol', credits: 3 },
      { id: 'd', status: 'refunded', paymentMethod: 'stripe', credits: 4 },
    ],
  };
  await withApp(seed, async ({ call }) => {
    const all = await call('GET', '/review/purchases');
    assert.equal(all.status, 200);
    assert.deepEqual(all.json.counts, { total: 4, pending: 1, completed: 1, failed: 2, stripe: 2, crypto: 2 });
    assert.equal(all.json.purchases.length, 4);

    const filtered = await call('GET', '/review/purchases?status=completed&paymentMethod=btc');
    assert.deepEqual(filtered.json.purchases.map((p) => p.id), ['b']);
    assert.deepEqual(filtered.json.filters, { status: 'completed', paymentMethod: 'btc' });
    assert.equal(filtered.json.counts.total, 4);
  });
});

// ═════════════ Stripe payments ═════════════

const stripeSeed = ({ payment = {}, purchase = {}, noPurchase = false } = {}) => ({
  stripeTransactions: [{
    id: 7, stripePaymentIntentId: 'pi_1', stripeBalanceTransactionId: 'txn_1', stripeChargeId: 'ch_1', stripeSourceId: 'src_1', status: 'processing', ...payment,
  }],
  CreditPurchases: noPurchase ? [] : [{ id: 'p1', userId: 'u1', paymentMethod: 'stripe', stripePaymentIntentId: 'pi_1', credits: 250, status: 'processing', ...purchase }],
  userData: baseUsers(),
  walletTransactions: [],
  notifications: [],
});

test('stripe payment: invalid action 400 and unknown payment 404', async () => {
  await withApp(stripeSeed(), async ({ db, call }) => {
    const bad = await call('POST', '/review/stripe/payment/pi_1/delete');
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.json, { ok: false, error: 'Invalid action' });
    assert.deepEqual(db.log, []);

    const missing = await call('POST', '/review/stripe/payment/pi_nope/approve');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { ok: false, error: 'Stripe payment not found' });
    assert.deepEqual(ops(db), ['begin', 'rollback']);
  });
});

test('stripe payment: the id may be a payment intent, balance transaction, charge or source id', async () => {
  for (const id of ['pi_1', 'txn_1', 'ch_1', 'src_1']) {
    await withApp(stripeSeed(), async ({ db, call }) => {
      const res = await call('POST', `/review/stripe/payment/${id}/processing`);
      assert.equal(res.status, 200, id);
      assert.equal(db.tables.stripeTransactions[0].status, 'processing');
    });
  }
});

test('stripe payment: approve updates payment + purchase, credits once and writes the ledger row', async () => {
  await withApp(stripeSeed(), async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/payment/pi_1/approve');
    assert.deepEqual(res.json, { ok: true });
    assert.equal(db.tables.stripeTransactions[0].status, 'succeeded');
    assert.equal(db.tables.stripeTransactions[0].syncedAt, NOW);
    assert.equal(db.tables.CreditPurchases[0].status, 'completed');
    assert.equal(credits(db, 'u1'), 350);

    const w = writes(db).filter((e) => e.scope === 'trx');
    assert.deepEqual(w.map((e) => `${e.op}:${e.table}`), [
      'update:stripeTransactions',
      'update:CreditPurchases',
      'increment:userData',
      'insert:walletTransactions',
    ]);
    assert.deepEqual(w[0].where, ['and:id=7']);
    assert.deepEqual(w[0].values, { status: 'succeeded', syncedAt: NOW });
    assert.deepEqual(w[1].values, { status: 'completed' });
    assert.equal(w[2].by, 250);
    const { id, ...wallet } = w[3].row;
    assert.match(id, UUID);
    assert.deepEqual(wallet, {
      userId: 'u1', type: 'credit_purchase', amount: 250, balanceAfter: 350, relatedPurchaseId: 'p1', description: 'Admin approved Stripe payment',
    });

    // notification goes through the pool helper (INSERT IGNORE) after commit
    assert.equal(db.pool.length, 1);
    assert.match(db.pool[0].sql, /INSERT IGNORE INTO notifications/);
    const [, userId, type, title, message, priority, category] = db.pool[0].params;
    assert.deepEqual([userId, type, title, message, priority, category], [
      'u1', 'credit_purchase', 'Stripe payment approved', 'Your Stripe payment for 250 credits has been approved.', 'success', 'credit_purchase',
    ]);
    const order = ops(db);
    assert.ok(order.indexOf('commit') < order.indexOf('pool.query'));
  });
});

test('stripe payment: approving a payment whose purchase is already completed never double-credits', async () => {
  await withApp(stripeSeed({ purchase: { status: 'completed' } }), async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/payment/pi_1/approve');
    assert.equal(res.status, 200);
    assert.equal(credits(db, 'u1'), 100);
    assert.equal(db.tables.walletTransactions.length, 0);
    assert.equal(db.pool.length, 0);
  });
});

test('stripe payment: approve without a linked purchase only touches the Stripe row', async () => {
  await withApp(stripeSeed({ noPurchase: true }), async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/payment/pi_1/approve');
    assert.equal(res.status, 200);
    assert.equal(writes(db).length, 1);
    assert.equal(db.tables.stripeTransactions[0].status, 'succeeded');
    assert.equal(db.pool.length, 0);
  });
});

test('stripe payment: purchases can be linked through the charge id', async () => {
  await withApp(stripeSeed({ purchase: { stripePaymentIntentId: 'other', stripeChargeId: 'ch_1' } }), async ({ db, call }) => {
    await call('POST', '/review/stripe/payment/pi_1/approve');
    assert.equal(db.tables.CreditPurchases[0].status, 'completed');
    assert.equal(credits(db, 'u1'), 350);
  });
});

test('stripe payment: rejecting a completed purchase is blocked', async () => {
  await withApp(stripeSeed({ purchase: { status: 'completed' } }), async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/payment/pi_1/reject');
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, { ok: false, error: 'Completed Stripe purchases should not be rejected from this screen' });
    assert.deepEqual(writes(db), []);
    assert.deepEqual(ops(db), ['begin', 'rollback']);
  });
});

test('stripe payment: reject cancels the payment, fails the purchase and notifies', async () => {
  await withApp(stripeSeed(), async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/payment/pi_1/reject');
    assert.equal(res.status, 200);
    assert.equal(db.tables.stripeTransactions[0].status, 'canceled');
    assert.equal(db.tables.CreditPurchases[0].status, 'failed');
    assert.equal(credits(db, 'u1'), 100);
    const [, , type, title, message, priority] = db.pool[0].params;
    assert.deepEqual([type, title, message, priority], [
      'payment_rejected', 'Stripe payment rejected', 'Your Stripe payment was marked as rejected by an admin review.', 'warning',
    ]);
  });
});

test('stripe payment: processing sets both rows to processing without notification', async () => {
  await withApp(stripeSeed({ payment: { status: 'succeeded' }, purchase: { status: 'failed' } }), async ({ db, call }) => {
    await call('POST', '/review/stripe/payment/pi_1/processing');
    assert.equal(db.tables.stripeTransactions[0].status, 'processing');
    assert.equal(db.tables.CreditPurchases[0].status, 'processing');
    assert.equal(db.pool.length, 0);
  });
});

test('stripe payment: wallet type truncation falls back to the legacy enum value', async () => {
  await withApp(stripeSeed(), async ({ db, call }) => {
    const error = Object.assign(new Error('Data truncated'), { code: 'WARN_DATA_TRUNCATED', sqlMessage: "Data truncated for column 'type' at row 1" });
    db.failures.push({ table: 'walletTransactions', op: 'insert', error, times: 1 });
    const res = await call('POST', '/review/stripe/payment/pi_1/approve');
    assert.equal(res.status, 200);
    assert.equal(db.tables.walletTransactions.length, 1);
    assert.equal(db.tables.walletTransactions[0].type, 'purchase');
  });
});

test('stripe payment: other wallet errors are swallowed like legacy (credits still applied)', async () => {
  await withApp(stripeSeed(), async ({ db, call }) => {
    db.failures.push({ table: 'walletTransactions', op: 'insert', error: new Error('boom') });
    const res = await call('POST', '/review/stripe/payment/pi_1/approve');
    assert.equal(res.status, 200);
    assert.equal(credits(db, 'u1'), 350);
    assert.equal(db.tables.walletTransactions.length, 0);
  });
});

test('stripe payment: database error rolls back the whole approval', async () => {
  await withApp(stripeSeed(), async ({ db, call }) => {
    db.failures.push({ table: 'userData', op: 'increment', error: new Error('lock timeout') });
    const res = await call('POST', '/review/stripe/payment/pi_1/approve');
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'lock timeout' });
    assert.equal(db.tables.stripeTransactions[0].status, 'processing');
    assert.equal(db.tables.CreditPurchases[0].status, 'processing');
  });
});

// ═════════════ Stripe subscriptions ═════════════

const subSeed = (overrides = {}) => ({
  subscriptions: [{ id: 1, stripe_subscription_id: 'sub_1', user_id: 'u1', status: 'active', ...overrides }],
});

test('subscription: invalid action 400, unknown subscription 404', async () => {
  await withApp(subSeed(), async ({ db, call }) => {
    const bad = await call('POST', '/review/stripe/subscription/sub_1/refund');
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.json, { ok: false, error: 'Invalid action' });
    assert.deepEqual(writes(db), []);

    const missing = await call('POST', '/review/stripe/subscription/sub_x/approve');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { ok: false, error: 'Subscription not found' });
    assert.deepEqual(writes(db), []);
  });
});

test('subscription: reject cancels at period end and notifies with warning', async () => {
  await withApp(subSeed(), async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/subscription/sub_1/reject');
    assert.deepEqual(res.json, { ok: true });
    assert.deepEqual(writes(db)[0].values, { status: 'canceled', cancel_at_period_end: 1, canceled_at: NOW, updated_at: NOW });
    const [, userId, type, title, message, priority, category] = db.pool[0].params;
    assert.deepEqual([userId, type, title, message, priority, category], [
      'u1', 'subscription_update', 'Subscription status updated', 'Your subscription is now marked as canceled.', 'warning', 'moderation',
    ]);
  });
});

test('subscription: approve and processing map to active / incomplete', async () => {
  await withApp(subSeed({ status: 'canceled' }), async ({ db, call }) => {
    await call('POST', '/review/stripe/subscription/sub_1/approve');
    assert.deepEqual(writes(db)[0].values, { status: 'active', cancel_at_period_end: 0, canceled_at: null, updated_at: NOW });
    assert.equal(db.pool[0].params[5], 'info');
    await call('POST', '/review/stripe/subscription/sub_1/processing');
    assert.equal(db.tables.subscriptions[0].status, 'incomplete');
    assert.match(db.pool[1].params[4], /marked as incomplete/);
  });
});

test('subscription: no notification when the subscription has no user', async () => {
  await withApp(subSeed({ user_id: null }), async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/subscription/sub_1/approve');
    assert.equal(res.status, 200);
    assert.equal(db.pool.length, 0);
  });
});

// ═════════════ Stripe sync ═════════════

test('stripe sync: Stripe not configured returns the legacy 500 and writes nothing', async () => {
  await withApp({ stripeTransactions: [] }, async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/sync');
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'Stripe secret key is not configured' });
    assert.deepEqual(db.log, []);
  });
});

test('stripe sync: upserts payment intents and balance transactions using the configured client', async () => {
  const calls = [];
  const stripe = {
    paymentIntents: {
      list: async (args) => {
        calls.push(['pi', args]);
        return {
          data: [
            { id: 'pi_new', status: 'succeeded', amount: 1999, amount_received: 1999, currency: 'usd', created: 1700000000, customer: { id: 'cus_1', email: 'a@example.test' }, metadata: { session_id: 'cs_1' }, payment_method_types: ['card'] },
            { id: 'pi_old', status: 'processing', amount: 500, currency: 'usd' },
          ],
        };
      },
    },
    balanceTransactions: {
      list: async (args) => {
        calls.push(['bt', args]);
        return { data: [{ id: 'txn_new', amount: 1999, fee: 88, net: 1911, currency: 'usd', type: 'charge', created: 1700000000, source: { id: 'ch_9', object: 'charge', status: 'succeeded', billing_details: { email: 'b@example.test' } } }] };
      },
    },
  };
  await withApp({ stripeTransactions: [{ id: 1, stripePaymentIntentId: 'pi_old' }] }, async ({ db, call }) => {
    const res = await call('POST', '/review/stripe/sync');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ok: true, inserted: 2, updated: 1, paymentIntentsScanned: 2, balanceTransactionsScanned: 1, scanned: 3 });
    assert.deepEqual(calls[0], ['pi', { limit: 100, expand: ['data.customer', 'data.latest_charge'] }]);
    assert.deepEqual(calls[1], ['bt', { limit: 100, expand: ['data.source'] }]);

    assert.deepEqual(db.log[0].values, { stripeChargeId: null });
    const raws = db.log.filter((e) => e.op === 'raw');
    assert.equal(raws.length, 3);
    for (const r of raws) {
      assert.match(r.sql, /ON DUPLICATE KEY UPDATE/);
      assert.equal(r.params.length, 27);
    }
    const [type, balanceId, intentId, chargeId, sessionId, customerId, , , sourceId, sourceType, status, amount, amountReceived, fee, net, currency, , , , customerEmail, , livemode, , , createdAt] = raws[0].params;
    assert.deepEqual([type, balanceId, intentId, chargeId, sessionId, customerId, sourceId, sourceType, status, amount, amountReceived, fee, net, currency, customerEmail, livemode, createdAt], [
      'payment_intent', null, 'pi_new', null, 'cs_1', 'cus_1', 'pi_new', 'payment_intent', 'succeeded', 1999, 1999, 0, 1999, 'USD', 'a@example.test', 0, '2023-11-14 22:13:20',
    ]);
    const bt = raws[2].params;
    assert.deepEqual([bt[0], bt[1], bt[3], bt[8], bt[9], bt[10], bt[12], bt[13], bt[14], bt[19]], [
      'balance_transaction', 'txn_new', 'ch_9', 'ch_9', 'charge', 'succeeded', 1999, 88, 1911, 'b@example.test',
    ]);
  }, { stripe });
});

// ═════════════ Crypto purchases ═════════════

const cryptoSeed = (overrides = {}) => ({
  CreditPurchases: [{ id: 'c1', userId: 'u1', paymentMethod: 'ltc', credits: 800, status: 'processing', txHash: '0xabc', ...overrides }],
  userData: baseUsers(),
  walletTransactions: [],
  notifications: [],
});

test('crypto action: validation and not-found (non-crypto purchases are invisible)', async () => {
  await withApp(cryptoSeed({ paymentMethod: 'stripe' }), async ({ db, call }) => {
    assert.equal((await call('POST', '/review/crypto/c1/zap')).status, 400);
    const missing = await call('POST', '/review/crypto/c1/approve');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { ok: false, error: 'Crypto purchase not found' });
    assert.deepEqual(writes(db), []);
  });
});

test('crypto action: approve credits the user with the crypto ledger description', async () => {
  await withApp(cryptoSeed(), async ({ db, call }) => {
    const res = await call('POST', '/review/crypto/c1/approve');
    assert.deepEqual(res.json, { ok: true });
    assert.equal(db.tables.CreditPurchases[0].status, 'completed');
    assert.equal(credits(db, 'u1'), 900);
    const { id, ...wallet } = db.tables.walletTransactions[0];
    assert.match(id, UUID);
    assert.deepEqual(wallet, {
      userId: 'u1', type: 'credit_purchase', amount: 800, balanceAfter: 900, relatedPurchaseId: 'c1', description: 'Admin approved crypto purchase (LTC)',
    });
    const [, , type, title, message, priority] = db.pool[0].params;
    assert.deepEqual([type, title, message, priority], ['credit_purchase', 'Crypto payment approved', 'Your LTC payment for 800 credits has been approved.', 'success']);
  });
});

test('crypto action: approving a completed purchase is a no-credit status write', async () => {
  await withApp(cryptoSeed({ status: 'completed' }), async ({ db, call }) => {
    const res = await call('POST', '/review/crypto/c1/approve');
    assert.equal(res.status, 200);
    assert.equal(credits(db, 'u1'), 100);
    assert.equal(db.tables.walletTransactions.length, 0);
  });
});

test('crypto action: completed purchases cannot be rejected', async () => {
  await withApp(cryptoSeed({ status: 'completed' }), async ({ db, call }) => {
    const res = await call('POST', '/review/crypto/c1/reject');
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, { ok: false, error: 'Completed crypto purchases cannot be rejected without a separate refund flow' });
    assert.deepEqual(writes(db), []);
    assert.equal(db.tables.CreditPurchases[0].status, 'completed');
  });
});

test('crypto action: reject and processing', async () => {
  await withApp(cryptoSeed(), async ({ db, call }) => {
    await call('POST', '/review/crypto/c1/processing');
    assert.equal(db.tables.CreditPurchases[0].status, 'processing');
    assert.equal(db.pool.length, 0);
    await call('POST', '/review/crypto/c1/reject');
    assert.equal(db.tables.CreditPurchases[0].status, 'failed');
    assert.equal(credits(db, 'u1'), 100);
    const [, , type, title, message, priority] = db.pool[0].params;
    assert.deepEqual([type, title, message, priority], ['payment_rejected', 'Crypto payment rejected', 'Your LTC payment was rejected during admin review.', 'warning']);
  });
});

test('crypto action: error rolls back', async () => {
  await withApp(cryptoSeed(), async ({ db, call }) => {
    db.failures.push({ table: 'userData', op: 'increment', error: new Error('nope') });
    const res = await call('POST', '/review/crypto/c1/approve');
    assert.equal(res.status, 500);
    assert.equal(db.tables.CreditPurchases[0].status, 'processing');
  });
});

test('crypto GET: joins chain tables with purchases, converts cents to dollars and filters', async () => {
  const seed = {
    CreditPurchases: [
      { id: 'c1', txHash: 'h1', paymentMethod: 'btc', username: 'alice', userId: 'u1', credits: 1000, amount: 1250, status: 'completed' },
      { id: 'c2', txHash: 'h2', paymentMethod: 'eth', username: null, userId: 'u2', credits: 50, amount: 500, status: 'processing' },
      { id: 'x', txHash: 'h5', paymentMethod: 'stripe', credits: 1, amount: 1, status: 'completed' },
    ],
    BTC_TX: [{ txHash: 'h1', direction: 'inbound', amount: 0.0123456, amountUSD: null, created_at: '2024-01-02T00:00:00.000Z' }],
    ETH_TX: [
      { txHash: 'h2', direction: 'inbound', amount: 1, amountUSD: 20.5, created_at: '2024-01-03T00:00:00.000Z' },
      { txHash: 'h3', amount: 2, created_at: '2024-01-01T00:00:00.000Z' },
    ],
    LTC_TX: [],
  };
  await withApp(seed, async ({ call }) => {
    const all = await call('GET', '/review/crypto');
    assert.equal(all.status, 200);
    assert.deepEqual(all.json.rows.map((r) => r.txHash), ['h2', 'h1', 'h3']);
    assert.deepEqual(all.json.counts, { total: 3, pending: 1, completed: 1, noPurchase: 1 });
    const byHash = Object.fromEntries(all.json.rows.map((r) => [r.txHash, r]));
    assert.equal(byHash.h1.amountUSD, 12.5);
    assert.equal(byHash.h2.amountUSD, 20.5);
    assert.equal(byHash.h2.username, 'u2');
    assert.equal(byHash.h3.status, 'no_purchase');
    assert.equal(byHash.h3.direction, '—');
    assert.equal(byHash.h3.amountUSD, null);

    const eth = await call('GET', '/review/crypto?chain=eth&status=processing');
    assert.deepEqual(eth.json.rows.map((r) => r.txHash), ['h2']);
    assert.deepEqual(eth.json.filters, { chain: 'ETH', status: 'processing' });
  });
});

test('crypto GET: a failing chain table is skipped', async () => {
  const seed = { CreditPurchases: [], BTC_TX: [{ txHash: 'h1', created_at: '2024-01-02T00:00:00.000Z' }] };
  await withApp(seed, async ({ db, call }) => {
    db.failures.push({ table: 'ETH_TX', op: 'select', error: new Error('missing') });
    const res = await call('GET', '/review/crypto');
    assert.equal(res.status, 200);
    assert.equal(res.json.rows.length, 1);
  });
});

// ═════════════ Redeem requests ═════════════

const redeemSeed = (overrides = {}) => ({
  redeemCredits: [{ id: 'r1', userId: 'u1', credits: 3000, amountUSD: 30, chain: 'btc', walletAddress: 'bc1q', status: 'pending', ...overrides }],
  userData: baseUsers(),
  walletTransactions: [],
  notifications: [],
});

test('redeem: invalid action 400, unknown request 404', async () => {
  await withApp(redeemSeed(), async ({ db, call }) => {
    const bad = await call('POST', '/review/redeem/r1/approve');
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.json, { ok: false, error: 'Invalid action' });
    assert.deepEqual(db.log, []);

    const missing = await call('POST', '/review/redeem/zzz/complete');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.json, { ok: false, error: 'Redeem request not found' });
    assert.ok(ops(db).includes('rollback'));
    assert.deepEqual(writes(db), []);
  });
});

test('redeem: complete marks completed and notifies with success priority, credits untouched', async () => {
  await withApp(redeemSeed(), async ({ db, call }) => {
    const res = await call('POST', '/review/redeem/r1/complete');
    assert.deepEqual(res.json, { ok: true });
    assert.equal(db.tables.redeemCredits[0].status, 'completed');
    assert.equal(credits(db, 'u1'), 100);
    const [, userId, type, title, message, priority, category] = db.pool[0].params;
    assert.deepEqual([userId, type, title, message, priority, category], [
      'u1', 'redeem_update', 'Redeem request updated', 'Your redeem request is now marked as completed.', 'success', 'moderation',
    ]);
  });
});

test('redeem: processing marks processing and notifies with info priority', async () => {
  await withApp(redeemSeed(), async ({ db, call }) => {
    await call('POST', '/review/redeem/r1/processing');
    assert.equal(db.tables.redeemCredits[0].status, 'processing');
    assert.equal(db.pool[0].params[5], 'info');
    assert.match(db.pool[0].params[4], /marked as processing/);
  });
});

test('redeem: reject refunds the credits, writes an admin_adjustment ledger row and notifies', async () => {
  await withApp(redeemSeed(), async ({ db, call }) => {
    const res = await call('POST', '/review/redeem/r1/reject');
    assert.deepEqual(res.json, { ok: true });
    assert.equal(db.tables.redeemCredits[0].status, 'failed');
    assert.equal(credits(db, 'u1'), 3100);
    const { id, ...wallet } = db.tables.walletTransactions[0];
    assert.match(id, UUID);
    assert.deepEqual(wallet, {
      userId: 'u1',
      type: 'admin_adjustment',
      amount: 3000,
      balanceAfter: 3100,
      description: 'Redeem request rejected — credits returned (BTC)',
    });
    const [, userId, type, title, message, priority, category] = db.pool[0].params;
    assert.deepEqual([userId, type, title, message, priority, category], [
      'u1', 'redeem_failed', 'Redeem request rejected', `${(3000).toLocaleString()} credits were returned to your account because the payout request was rejected.`, 'warning', 'moderation',
    ]);
    const order = ops(db);
    assert.ok(order.indexOf('commit') < order.indexOf('pool.query'));
  });
});

test('redeem: completed payouts cannot be rejected', async () => {
  await withApp(redeemSeed({ status: 'completed' }), async ({ db, call }) => {
    const res = await call('POST', '/review/redeem/r1/reject');
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, { ok: false, error: 'Completed payouts cannot be rejected from this screen' });
    assert.deepEqual(writes(db), []);
    assert.equal(credits(db, 'u1'), 100);
  });
});

test('redeem: reject without a user id refunds nothing and sends no notification', async () => {
  await withApp(redeemSeed({ userId: null }), async ({ db, call }) => {
    const res = await call('POST', '/review/redeem/r1/reject');
    assert.equal(res.status, 200);
    assert.equal(db.tables.redeemCredits[0].status, 'failed');
    assert.equal(writes(db).length, 1);
    assert.equal(db.pool.length, 0);
  });
});

test('redeem: refund failure rolls the status change back', async () => {
  await withApp(redeemSeed(), async ({ db, call }) => {
    db.failures.push({ table: 'userData', op: 'increment', error: new Error('refund failed') });
    const res = await call('POST', '/review/redeem/r1/reject');
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { ok: false, error: 'refund failed' });
    assert.equal(db.tables.redeemCredits[0].status, 'pending');
    assert.equal(credits(db, 'u1'), 100);
  });
});

test('redeems GET: lists requests with counts and status filter', async () => {
  const seed = {
    redeemCredits: [
      { id: 'a', status: 'pending' }, { id: 'b', status: 'processing' }, { id: 'c', status: 'completed' }, { id: 'd', status: 'failed' },
    ],
  };
  await withApp(seed, async ({ call }) => {
    const res = await call('GET', '/review/redeems');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.counts, { total: 4, pending: 1, processing: 1, completed: 1 });
    assert.equal(res.json.redeems.length, 4);
    const filtered = await call('GET', '/review/redeems?status=pending');
    assert.deepEqual(filtered.json.redeems.map((r) => r.id), ['a']);
    assert.deepEqual(filtered.json.filters, { status: 'pending' });
  });
});

// ═════════════ Stripe GET ═════════════

test('stripe GET: payments link to purchases and counts are computed', async () => {
  const seed = {
    stripeTransactions: [
      { id: 1, stripePaymentIntentId: 'pi_1', status: 'succeeded', amount: 1999, currency: 'USD', net: 1900 },
      { id: 2, stripePaymentIntentId: 'pi_2', status: 'processing', amount: 500, currency: 'USD', net: null },
      { id: 3, stripePaymentIntentId: null, status: 'canceled', amount: 100, currency: 'USD' },
    ],
    CreditPurchases: [{ id: 'p1', stripePaymentIntentId: 'pi_1', status: 'completed' }],
    subscriptions: [
      { id: 1, stripe_subscription_id: 's1', status: 'active' },
      { id: 2, stripe_subscription_id: 's2', status: 'canceling' },
      { id: 3, stripe_subscription_id: 's3', status: 'trialing' },
    ],
  };
  await withApp(seed, async ({ call }) => {
    const res = await call('GET', '/review/stripe');
    assert.equal(res.status, 200);
    assert.equal(res.json.stripeTableExists, true);
    assert.equal(res.json.stripeConfigured, false);
    assert.deepEqual(res.json.paymentCounts, { total: 3, pending: 1, approved: 1, rejected: 1 });
    assert.deepEqual(res.json.subscriptionCounts, { total: 3, active: 1, trialing: 1, canceled: 1 });
    assert.deepEqual(res.json.payments.find((p) => p.id === 1).linkedPurchase, { id: 'p1', status: 'completed' });
    assert.equal(res.json.payments.find((p) => p.id === 2).linkedPurchase, null);

    const filtered = await call('GET', '/review/stripe?paymentStatus=succeeded&subscriptionStatus=active');
    assert.deepEqual(filtered.json.payments.map((p) => p.id), [1]);
    assert.deepEqual(filtered.json.subscriptions.map((s) => s.id), [1]);
  });
});

test('stripe GET: works when the Stripe tracking table does not exist', async () => {
  await withApp({ subscriptions: [] }, async ({ call }) => {
    const res = await call('GET', '/review/stripe');
    assert.equal(res.status, 200);
    assert.equal(res.json.stripeTableExists, false);
    assert.deepEqual(res.json.payments, []);
    assert.equal(res.json.paymentCounts.total, 0);
  });
});

test('GET endpoints report database errors as 500 JSON', async () => {
  await withApp({ CreditPurchases: [] }, async ({ db, call }) => {
    db.failures.push({ table: 'CreditPurchases', op: 'select', error: new Error('db down') });
    const res = await call('GET', '/review/purchases');
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { error: 'db down' });
  });
});
