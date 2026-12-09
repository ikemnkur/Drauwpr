const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const register = require('../src/routes/review');

const FIXTURE_DIR = path.join(__dirname, '.review-fixtures');
const NOW = '__NOW__';

const VERIFICATION_COLUMNS = [
  'verificationFacePath', 'verificationIdPath', 'verificationDocsStatus',
  'verificationDocsNotes', 'verificationDocsReviewedAt', 'verificationDocsReviewedBy',
];

/**
 * Hand-rolled chainable knex fake. Every executed query is recorded in `calls`
 * ({ table, kind: select|first|update|del, ops, data }); `respond(call)` decides what it returns.
 */
function createFakeKnex({ respond = () => undefined, missingColumns = false } = {}) {
  const calls = [];
  const raws = [];
  const state = { respond };

  const defaults = (call) => {
    if (call.kind === 'update' || call.kind === 'del') return 1;
    if (call.kind === 'first') return undefined;
    if (call.table === 'information_schema.COLUMNS') {
      if (missingColumns) return [];
      const inOp = call.ops.find((o) => o.method === 'whereIn');
      return inOp ? inOp.args[1].map((COLUMN_NAME) => ({ COLUMN_NAME })) : [];
    }
    return [];
  };

  function makeBuilder(table) {
    const ops = [];
    const builder = {};
    const chain = (method) => (...args) => {
      const recorded = args.map((a) => {
        if (typeof a !== 'function') return a;
        const nested = makeBuilder(table);
        a.call(nested, nested);
        return { nested: nested.__ops };
      });
      ops.push({ method, args: recorded });
      return builder;
    };
    [
      'select', 'where', 'andWhere', 'orWhere', 'whereIn', 'whereNot', 'whereNotNull', 'whereRaw',
      'orWhereNotNull', 'orderBy', 'orderByRaw', 'limit', 'offset', 'leftJoin', 'count', 'groupBy',
    ].forEach((m) => { builder[m] = chain(m); });
    builder.modify = (fn) => { fn(builder); return builder; };
    builder.__ops = ops;

    const run = (kind, data) => {
      const call = { table, kind, ops: [...ops], data };
      calls.push(call);
      const custom = state.respond(call);
      return Promise.resolve(custom !== undefined ? custom : defaults(call));
    };
    builder.first = () => run('first');
    builder.update = (data) => run('update', data);
    builder.del = () => run('del');
    builder.then = (resolve, reject) => run('select').then(resolve, reject);
    return builder;
  }

  const knex = (table) => makeBuilder(table);
  knex.fn = { now: () => NOW };
  knex.raw = async (sql, params) => {
    raws.push({ sql, params });
    if (/information_schema\.COLUMNS/.test(sql)) {
      return [missingColumns ? [] : VERIFICATION_COLUMNS.map((COLUMN_NAME) => ({ COLUMN_NAME }))];
    }
    return [[]];
  };
  return { knex, calls, raws, state };
}

async function setup(opts = {}) {
  const db = createFakeKnex(opts);
  const app = express();
  app.use(express.json());
  const router = express.Router();
  register(router, { knex: db.knex, pool: {}, config: {}, dbName: 'test', stripe: null });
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
  return { ...db, server, call };
}

const writes = (db, table) => db.calls.filter((c) => c.table === table && ['update', 'del'].includes(c.kind));
const selects = (db, table) => db.calls.filter((c) => c.table === table && c.kind !== 'update' && c.kind !== 'del');
const op = (call, method) => call.ops.filter((o) => o.method === method).map((o) => o.args);

// ── verification actions ───────────────────────────────────

test('verification: rejects unknown actions before touching userData', async () => {
  const db = await setup();
  try {
    for (const action of ['delete', 'APPROVE', 'constructor']) {
      const r = await db.call('POST', `/review/verification/u1/${action}`, {});
      assert.equal(r.status, 400);
      assert.deepEqual(r.json, { ok: false, error: 'Invalid action' });
    }
    assert.equal(db.calls.filter((c) => c.table === 'userData').length, 0);
  } finally {
    db.server.close();
  }
});

test('verification: unknown user is a 404 and nothing is written', async () => {
  const db = await setup({ respond: (c) => (c.table === 'userData' && c.kind === 'first' ? undefined : undefined) });
  try {
    const r = await db.call('POST', '/review/verification/missing/approve', { notes: 'x' });
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { ok: false, error: 'User not found' });
    assert.equal(writes(db, 'userData').length, 0);
    assert.deepEqual(op(selects(db, 'userData')[0], 'where'), [['id', 'missing']]);
  } finally {
    db.server.close();
  }
});

test('verification: approve keeps an already verified user verified, otherwise moves to pending', async () => {
  for (const [current, expected] of [['true', 'true'], ['docs', 'pending'], [null, 'pending'], ['pending', 'pending']]) {
    const db = await setup({ respond: (c) => (c.table === 'userData' && c.kind === 'first' ? { id: 'u1', verification: current } : undefined) });
    try {
      const r = await db.call('POST', '/review/verification/u1/approve', { notes: '  looks good  ' });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, { ok: true, status: 'approved', message: 'Documents approved.' });
      const [w] = writes(db, 'userData');
      assert.deepEqual(op(w, 'where'), [['id', 'u1']]);
      assert.deepEqual(w.data, {
        verificationDocsNotes: 'looks good',
        verificationDocsReviewedAt: NOW,
        verificationDocsReviewedBy: 'admin',
        verificationDocsStatus: 'approved',
        verification: expected,
      });
    } finally {
      db.server.close();
    }
  }
});

test('verification: reject and resubmit set docs state, blank notes become null', async () => {
  const cases = [
    ['reject', 'rejected', 'Submission rejected.'],
    ['resubmit', 'resubmission_requested', 'Resubmission requested.'],
  ];
  for (const [action, status, message] of cases) {
    const db = await setup({ respond: (c) => (c.table === 'userData' && c.kind === 'first' ? { id: 'u1', verification: 'true' } : undefined) });
    try {
      const r = await db.call('POST', `/review/verification/u1/${action}`, { notes: '   ' });
      assert.deepEqual(r.json, { ok: true, status, message });
      const [w] = writes(db, 'userData');
      assert.deepEqual(w.data, {
        verificationDocsNotes: null,
        verificationDocsReviewedAt: NOW,
        verificationDocsReviewedBy: 'admin',
        verificationDocsStatus: status,
        verification: 'docs',
      });
    } finally {
      db.server.close();
    }
  }
});

test('verification: bootstraps missing userData columns once', async () => {
  const db = await setup({ missingColumns: true, respond: (c) => (c.table === 'userData' && c.kind === 'first' ? { id: 'u1' } : undefined) });
  try {
    await db.call('POST', '/review/verification/u1/reject', {});
    await db.call('POST', '/review/verification/u1/reject', {});
    const alters = db.raws.filter((r) => /^ALTER TABLE userData/.test(r.sql));
    assert.equal(alters.length, 1);
    for (const column of VERIFICATION_COLUMNS) assert.match(alters[0].sql, new RegExp(`ADD COLUMN ${column}`));
  } finally {
    db.server.close();
  }
});

test('verification: database failures surface as 500 with the legacy body shape', async () => {
  const db = await setup({ respond: (c) => { if (c.kind === 'first') throw new Error('db down'); return undefined; } });
  try {
    const r = await db.call('POST', '/review/verification/u1/approve', {});
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { ok: false, error: 'db down' });
  } finally {
    db.server.close();
  }
});

// ── promo actions ──────────────────────────────────────────

test('promos: only approve / hold / reject are accepted', async () => {
  const db = await setup();
  try {
    for (const action of ['pending', 'approved', 'constructor', 'toString']) {
      const r = await db.call('POST', `/review/promos/p1/${action}`, {});
      assert.equal(r.status, 400);
      assert.deepEqual(r.json, { ok: false, error: 'Invalid action' });
    }
    assert.equal(writes(db, 'promoSubmissions').length, 0);
  } finally {
    db.server.close();
  }
});

test('promos: writes the mapped status and trimmed note', async () => {
  const db = await setup();
  try {
    for (const [action, status] of [['approve', 'approved'], ['hold', 'hold'], ['reject', 'rejected']]) {
      const r = await db.call('POST', `/review/promos/p1/${action}`, { adminNotes: '  needs work ' });
      assert.deepEqual(r.json, { ok: true, status });
    }
    const w = writes(db, 'promoSubmissions');
    assert.equal(w.length, 3);
    assert.deepEqual(w[0].data, { status: 'approved', adminNotes: 'needs work', updated_at: NOW });
    assert.deepEqual(w[1].data.status, 'hold');
    assert.deepEqual(w[2].data.status, 'rejected');
    assert.deepEqual(op(w[0], 'where'), [['id', 'p1']]);
  } finally {
    db.server.close();
  }
});

test('promos: blank / missing notes are stored as null and unknown ids are 404', async () => {
  const db = await setup({ respond: (c) => (c.kind === 'update' ? 0 : undefined) });
  try {
    const r = await db.call('POST', '/review/promos/nope/approve', {});
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { ok: false, error: 'Submission not found' });
    assert.equal(writes(db, 'promoSubmissions')[0].data.adminNotes, null);
  } finally {
    db.server.close();
  }
});

test('promos: creates promoSubmissions and adds missing columns once', async () => {
  const db = await setup({ missingColumns: true });
  try {
    await db.call('POST', '/review/promos/p1/approve', {});
    await db.call('POST', '/review/promos/p1/hold', {});
    assert.equal(db.raws.filter((r) => /CREATE TABLE IF NOT EXISTS promoSubmissions/.test(r.sql)).length, 1);
    const alters = db.raws.filter((r) => /^ALTER TABLE promoSubmissions/.test(r.sql));
    assert.equal(alters.length, 1);
    assert.match(alters[0].sql, /ADD COLUMN billedClicks INT DEFAULT 0/);
    assert.match(alters[0].sql, /ADD COLUMN tags TINYTEXT/);
  } finally {
    db.server.close();
  }
});

// ── post actions ───────────────────────────────────────────

const validUpdate = {
  title: '  New title ',
  description: ' desc ',
  tags: 'a, b ,, c',
  status: 'hidden',
  isPublic: '1',
  mature: '0',
  mediaDuration: ' 3:20 ',
  link: ' https://example.test ',
  thumbnailUrl: ' https://example.test/t.png ',
  trailerUrl: '',
};

test('post update: exact write with normalised values', async () => {
  const db = await setup();
  try {
    const r = await db.call('POST', '/review/post/p1/update', validUpdate);
    assert.deepEqual(r, { status: 200, json: { ok: true } });
    const [w] = writes(db, 'posts');
    assert.deepEqual(op(w, 'where'), [['id', 'p1']]);
    assert.deepEqual(w.data, {
      title: 'New title',
      description: 'desc',
      tags: JSON.stringify(['a', 'b', 'c']),
      status: 'hidden',
      isPublic: 1,
      mature: 0,
      mediaDuration: '3:20',
      link: 'https://example.test',
      thumbnailUrl: 'https://example.test/t.png',
      trailerUrl: null,
      updated_at: NOW,
    });
  } finally {
    db.server.close();
  }
});

test('post update: validates status and coerces flags / blanks', async () => {
  const db = await setup();
  try {
    for (const status of ['', 'banned', undefined, 'ACTIVE']) {
      const r = await db.call('POST', '/review/post/p1/update', { ...validUpdate, status });
      assert.equal(r.status, 400);
      assert.deepEqual(r.json, { ok: false, error: 'Invalid post status' });
    }
    assert.equal(writes(db, 'posts').length, 0);

    for (const status of ['draft', 'pending', 'active', 'dropped', 'expired', 'removed', 'hidden', 'boosted']) {
      assert.equal((await db.call('POST', '/review/post/p1/update', { status })).status, 200);
    }
    const last = writes(db, 'posts').at(-1).data;
    assert.deepEqual(last, {
      title: null, description: null, tags: null, status: 'boosted', isPublic: 0, mature: 0,
      link: null, thumbnailUrl: null, trailerUrl: null, updated_at: NOW,
    }, 'mediaDuration is only written when the client sends it');

    await db.call('POST', '/review/post/p1/update', { status: 'active', mediaDuration: '  ' });
    assert.equal(writes(db, 'posts').at(-1).data.mediaDuration, null, 'an explicit blank clears it, like the legacy form');

    await db.call('POST', '/review/post/p1/update', { status: 'active', isPublic: 'abc', mature: 2 });
    const coerced = writes(db, 'posts').at(-1).data;
    assert.equal(coerced.isPublic, 0, 'NaN is falsy');
    assert.equal(coerced.mature, 1);
  } finally {
    db.server.close();
  }
});

test('post update: tag normalisation (JSON arrays, bad JSON, empty)', async () => {
  const db = await setup();
  try {
    const tagsFor = async (tags) => {
      await db.call('POST', '/review/post/p1/update', { status: 'active', tags });
      return writes(db, 'posts').at(-1).data.tags;
    };
    assert.equal(await tagsFor('["x"," y ",""]'), '["x","y"]');
    assert.equal(await tagsFor('[not json'), '[not json');
    assert.equal(await tagsFor('{"a":1}'), '["{\\"a\\":1}"]');
    assert.equal(await tagsFor('   '), null);
    assert.equal(await tagsFor(undefined), null);
    assert.equal(await tagsFor('solo'), '["solo"]');
  } finally {
    db.server.close();
  }
});

test('post update: 404 when no row matches', async () => {
  const db = await setup({ respond: (c) => (c.kind === 'update' ? 0 : undefined) });
  try {
    const r = await db.call('POST', '/review/post/zzz/update', validUpdate);
    assert.deepEqual(r, { status: 404, json: { ok: false, error: 'Post not found' } });
  } finally {
    db.server.close();
  }
});

test('post approve / reject / remove apply the legacy status guards', async () => {
  const db = await setup();
  try {
    assert.deepEqual((await db.call('POST', '/review/post/p1/approve', {})).json, { ok: true });
    assert.deepEqual((await db.call('POST', '/review/post/p1/reject', {})).json, { ok: true });
    assert.deepEqual((await db.call('POST', '/review/post/p1/remove', {})).json, { ok: true });
    const [approve, reject, remove] = writes(db, 'posts');

    assert.deepEqual(op(approve, 'whereIn'), [['status', ['pending', 'draft', 'hidden']]]);
    assert.deepEqual(approve.data, { status: 'active', updated_at: NOW });

    assert.deepEqual(op(reject, 'whereIn'), [['status', ['pending', 'active', 'boosted']]]);
    assert.deepEqual(reject.data, { status: 'hidden', updated_at: NOW });

    assert.deepEqual(op(remove, 'whereNot'), [['status', 'removed']]);
    assert.deepEqual(remove.data, { status: 'removed', isPublic: 0, updated_at: NOW });
    for (const w of [approve, reject, remove]) assert.deepEqual(op(w, 'where'), [['id', 'p1']]);
  } finally {
    db.server.close();
  }
});

test('post approve / reject / remove return their 404 messages', async () => {
  const db = await setup({ respond: (c) => (c.kind === 'update' ? 0 : undefined) });
  try {
    assert.deepEqual(await db.call('POST', '/review/post/p1/approve', {}), { status: 404, json: { ok: false, error: 'Post not found or cannot be approved' } });
    assert.deepEqual(await db.call('POST', '/review/post/p1/reject', {}), { status: 404, json: { ok: false, error: 'Post not found or cannot be rejected' } });
    assert.deepEqual(await db.call('POST', '/review/post/p1/remove', {}), { status: 404, json: { ok: false, error: 'Post not found or already removed' } });
  } finally {
    db.server.close();
  }
});

test('post actions report database errors as 500', async () => {
  const db = await setup({ respond: (c) => { if (c.kind === 'update') throw new Error('boom'); return undefined; } });
  try {
    for (const action of ['update', 'approve', 'reject', 'remove']) {
      const r = await db.call('POST', `/review/post/p1/${action}`, { status: 'active' });
      assert.deepEqual(r, { status: 500, json: { ok: false, error: 'boom' } });
    }
  } finally {
    db.server.close();
  }
});

// ── flag actions ───────────────────────────────────────────

test('post flag: validates action and flag existence', async () => {
  const db = await setup();
  try {
    assert.deepEqual(await db.call('POST', '/review/post-flag/f1/ban', {}), { status: 400, json: { ok: false, error: 'Invalid post flag action' } });
    assert.equal(db.calls.filter((c) => c.table === 'postFlags').length, 0);
    assert.deepEqual(await db.call('POST', '/review/post-flag/f1/dismiss', {}), { status: 404, json: { ok: false, error: 'Post flag not found' } });
    assert.equal(writes(db, 'postFlags').length + writes(db, 'posts').length, 0);
  } finally {
    db.server.close();
  }
});

test('post flag: dismiss only deletes the flag', async () => {
  const db = await setup({ respond: (c) => (c.table === 'postFlags' && c.kind === 'first' ? { id: 'f1', postId: 'p9' } : undefined) });
  try {
    assert.deepEqual((await db.call('POST', '/review/post-flag/f1/dismiss', { moderatorNote: 'ignored' })).json, { ok: true });
    assert.equal(writes(db, 'posts').length, 0);
    const [del] = writes(db, 'postFlags');
    assert.equal(del.kind, 'del');
    assert.deepEqual(op(del, 'where'), [['id', 'f1']]);
  } finally {
    db.server.close();
  }
});

test('post flag: remove_post removes the flagged post then deletes the flag (action is case-insensitive)', async () => {
  const db = await setup({ respond: (c) => (c.table === 'postFlags' && c.kind === 'first' ? { id: 'f1', postId: 'p9' } : undefined) });
  try {
    assert.deepEqual((await db.call('POST', '/review/post-flag/f1/REMOVE_POST', {})).json, { ok: true });
    const order = db.calls.filter((c) => ['update', 'del'].includes(c.kind)).map((c) => `${c.table}:${c.kind}`);
    assert.deepEqual(order, ['posts:update', 'postFlags:del']);
    const [post] = writes(db, 'posts');
    assert.deepEqual(op(post, 'where'), [['id', 'p9']]);
    assert.deepEqual(post.data, { status: 'removed', isPublic: 0, updated_at: NOW });
  } finally {
    db.server.close();
  }
});

test('post flag: bootstraps flag tables', async () => {
  const db = await setup();
  try {
    await db.call('POST', '/review/post-flag/f1/dismiss', {});
    assert.ok(db.raws.some((r) => /CREATE TABLE IF NOT EXISTS postFlags/.test(r.sql)));
    assert.ok(db.raws.some((r) => /CREATE TABLE IF NOT EXISTS userFlags/.test(r.sql)));
  } finally {
    db.server.close();
  }
});

test('user flag: validates status, 404s and writes status + note', async () => {
  const db = await setup();
  try {
    assert.deepEqual(await db.call('POST', '/review/user-flag/f1/banned', {}), { status: 400, json: { ok: false, error: 'Invalid user flag status' } });
    assert.equal(writes(db, 'userFlags').length, 0);

    for (const status of ['open', 'reviewed', 'actioned', 'dismissed']) {
      assert.deepEqual((await db.call('POST', `/review/user-flag/f1/${status}`, { moderatorNote: ' note ' })).json, { ok: true });
    }
    const w = writes(db, 'userFlags');
    assert.deepEqual(w.map((c) => c.data.status), ['open', 'reviewed', 'actioned', 'dismissed']);
    assert.deepEqual(w[0].data, { status: 'open', moderatorNote: 'note', updated_at: NOW });
    assert.deepEqual(op(w[0], 'where'), [['id', 'f1']]);

    await db.call('POST', '/review/user-flag/f1/ACTIONED', {});
    assert.deepEqual(writes(db, 'userFlags').at(-1).data, { status: 'actioned', moderatorNote: null, updated_at: NOW });
  } finally {
    db.server.close();
  }
});

test('user flag: 404 when the flag does not exist', async () => {
  const db = await setup({ respond: (c) => (c.kind === 'update' ? 0 : undefined) });
  try {
    assert.deepEqual(await db.call('POST', '/review/user-flag/nope/reviewed', {}), { status: 404, json: { ok: false, error: 'User flag not found' } });
  } finally {
    db.server.close();
  }
});

// ── read endpoints ─────────────────────────────────────────

test('GET verifications: default filter is pending, statuses are derived, assets come from stored paths', async () => {
  const rows = [
    { id: 'u1', username: 'a', verification: 'pending', verificationDocsStatus: null, verificationFacePath: '/uploads/verification/a/facePic_1.jpg', verificationIdPath: 'https://cdn.test/id.png' },
    { id: 'u2', username: 'b', verification: 'true', verificationDocsStatus: 'approved', verificationFacePath: '/x', verificationIdPath: '/y' },
    { id: 'u3', username: 'c', verification: 'docs', verificationDocsStatus: null, verificationFacePath: '/x', verificationIdPath: '/y' },
  ];
  const db = await setup({ respond: (c) => (c.table === 'userData' && c.kind === 'select' ? rows : undefined) });
  const previous = process.env.MAIN_SERVER_URL;
  delete process.env.MAIN_SERVER_URL;
  try {
    const pending = await db.call('GET', '/review/verifications');
    assert.equal(pending.status, 200);
    assert.equal(pending.json.status, 'pending');
    assert.equal(pending.json.assetBase, 'http://localhost:4000');
    assert.deepEqual(pending.json.submissions.map((s) => s.id), ['u1']);
    assert.deepEqual(pending.json.submissions[0].assets, { facePath: '/uploads/verification/a/facePic_1.jpg', idPath: 'https://cdn.test/id.png' });

    const submitted = await db.call('GET', '/review/verifications?status=submitted');
    assert.deepEqual(submitted.json.submissions.map((s) => s.id), ['u3']);
    const all = await db.call('GET', '/review/verifications?status=all');
    assert.deepEqual(all.json.submissions.map((s) => s.verificationDocsStatus), ['pending', 'approved', 'submitted']);

    process.env.MAIN_SERVER_URL = 'https://main.example.test///';
    assert.equal((await db.call('GET', '/review/verifications')).json.assetBase, 'https://main.example.test');
  } finally {
    if (previous === undefined) delete process.env.MAIN_SERVER_URL; else process.env.MAIN_SERVER_URL = previous;
    db.server.close();
  }
});

test('GET verifications: falls back to uploaded files on disk without leaving uploads/verification', async () => {
  fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(FIXTURE_DIR, 'verification', 'alice'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE_DIR, 'verification', 'alice', 'facePic_abc.jpg'), 'x');
  fs.writeFileSync(path.join(FIXTURE_DIR, 'verification', 'alice', 'idPhoto_abc.png'), 'x');
  fs.mkdirSync(path.join(FIXTURE_DIR, 'secret'), { recursive: true });
  fs.writeFileSync(path.join(FIXTURE_DIR, 'secret', 'facePic_leak.jpg'), 'x');

  const rows = [
    { id: 'u1', username: 'alice', verification: 'pending' },
    { id: 'u2', username: '../secret', verification: 'pending' },
    { id: 'u3', username: 'ghost', verification: 'pending', verificationFacePath: '/stored/face.jpg' },
  ];
  const db = await setup({ respond: (c) => (c.table === 'userData' && c.kind === 'select' ? rows : undefined) });
  const previous = process.env.MAIN_SERVER_UPLOADS_DIR;
  process.env.MAIN_SERVER_UPLOADS_DIR = FIXTURE_DIR;
  try {
    const { json } = await db.call('GET', '/review/verifications');
    assert.deepEqual(json.submissions[0].assets, {
      facePath: '/uploads/verification/alice/facePic_abc.jpg',
      idPath: '/uploads/verification/alice/idPhoto_abc.png',
    });
    assert.deepEqual(json.submissions[1].assets, { facePath: '', idPath: '' });
    assert.deepEqual(json.submissions[2].assets, { facePath: '/stored/face.jpg', idPath: '' });
  } finally {
    if (previous === undefined) delete process.env.MAIN_SERVER_UPLOADS_DIR; else process.env.MAIN_SERVER_UPLOADS_DIR = previous;
    fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
    db.server.close();
  }
});

test('GET promos: filters by status, counts every status, caps at 100', async () => {
  const db = await setup({
    respond: (c) => {
      if (c.table !== 'promoSubmissions') return undefined;
      if (op(c, 'groupBy').length) {
        return [{ status: 'pending', n: 3 }, { status: 'approved', n: '2' }, { status: 'rejected', n: 1 }, { status: 'hold', n: 4 }, { status: null, n: 1 }];
      }
      return [{ id: 'p1', status: 'approved' }];
    },
  });
  try {
    const r = await db.call('GET', '/review/promos?status=approved');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.counts, { total: 11, pending: 3, approved: 2, rejected: 1, hold: 4 });
    assert.equal(r.json.status, 'approved');
    assert.deepEqual(r.json.rows, [{ id: 'p1', status: 'approved' }]);
    const list = selects(db, 'promoSubmissions').find((c) => op(c, 'limit').length);
    assert.deepEqual(op(list, 'where'), [['status', 'approved']]);
    assert.deepEqual(op(list, 'limit'), [[100]]);
    assert.deepEqual(op(list, 'orderBy'), [['created_at', 'desc']]);

    await db.call('GET', '/review/promos?status=all');
    const all = selects(db, 'promoSubmissions').filter((c) => op(c, 'limit').length).at(-1);
    assert.deepEqual(op(all, 'where'), []);
    await db.call('GET', '/review/promos');
    const def = selects(db, 'promoSubmissions').filter((c) => op(c, 'limit').length).at(-1);
    assert.deepEqual(op(def, 'where'), [['status', 'pending']]);
  } finally {
    db.server.close();
  }
});

function postsResponder({ total = 60 } = {}) {
  return (c) => {
    if (c.table === 'posts' && c.kind === 'select') {
      if (op(c, 'groupBy').length) return [{ status: 'pending', n: 5 }, { status: 'hidden', n: 2 }, { status: 'removed', n: 1 }, { status: 'active', n: 10 }];
      if (op(c, 'count').length) return [{ total }];
      return [{ id: 'p1', title: 'T' }];
    }
    if (c.table === 'postFlags as pf') return [{ id: 'f1' }, { id: 'f2' }];
    if (c.table === 'userFlags as uf') return [{ id: 'u1', status: 'open' }, { id: 'u2', status: 'reviewed' }, { id: 'u3', status: 'dismissed' }];
    return undefined;
  };
}

test('GET posts: pagination, filters, whitelisted sort and counts', async () => {
  const db = await setup({ respond: postsResponder({ total: 60 }) });
  try {
    const r = await db.call('GET', '/review/posts?status=pending&type=image&search=cat&sort=views&dir=ASC&limit=20&page=2');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.filters, { status: 'pending', type: 'image', search: 'cat', sort: 'views', dir: 'asc' });
    assert.deepEqual([r.json.total, r.json.page, r.json.limit, r.json.totalPages], [60, 2, 20, 3]);
    assert.deepEqual(r.json.counts, { totalPosts: 18, pendingPosts: 5, hiddenOrRemoved: 3, postFlags: 2, openUserFlags: 2 });
    assert.deepEqual(r.json.posts, [{ id: 'p1', title: 'T' }]);
    assert.equal(r.json.postFlags.length, 2);
    assert.equal(r.json.userFlags.length, 3);

    const list = selects(db, 'posts').find((c) => op(c, 'select').length && !op(c, 'groupBy').length);
    assert.deepEqual(op(list, 'orderBy'), [['posts.views', 'asc']]);
    assert.deepEqual(op(list, 'limit'), [[20]]);
    assert.deepEqual(op(list, 'offset'), [[20]]);
    const wheres = op(list, 'where');
    assert.deepEqual(wheres[0], ['posts.status', 'pending']);
    assert.deepEqual(wheres[1], ['posts.fileType', 'image']);
    assert.equal(wheres.length, 3, 'status, type and the nested search group');
  } finally {
    db.server.close();
  }
});

test('GET posts: defaults, clamps and rejects unknown sort columns', async () => {
  const db = await setup({ respond: postsResponder({ total: 7 }) });
  try {
    const d = await db.call('GET', '/review/posts?sort=password;drop&limit=1&page=99');
    assert.deepEqual(d.json.filters, { status: '', type: '', search: '', sort: 'created_at', dir: 'desc' });
    assert.deepEqual([d.json.limit, d.json.page, d.json.totalPages], [5, 2, 2], 'limit floors at 5, page clamps to last');

    const big = await db.call('GET', '/review/posts?limit=5000&page=-3');
    assert.deepEqual([big.json.limit, big.json.page], [100, 1]);

    const list = selects(db, 'posts').filter((c) => op(c, 'select').length && !op(c, 'groupBy').length).at(-1);
    assert.deepEqual(op(list, 'orderBy'), [['posts.created_at', 'desc']]);
    assert.deepEqual(op(list, 'offset'), [[0]]);
  } finally {
    db.server.close();
  }
});

test('GET posts/:id: 404 for unknown posts, flags and creator flags for known ones', async () => {
  let post;
  const db = await setup({
    respond: (c) => {
      if (c.table === 'posts as p' && c.kind === 'first') return post;
      if (c.table === 'postFlags as pf') return [{ id: 'f1', reason: 'spam' }];
      if (c.table === 'userFlags as uf') return [{ id: 'uf1', status: 'open' }];
      return undefined;
    },
  });
  try {
    const missing = await db.call('GET', '/review/posts/nope');
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, 'Post not found');

    post = { id: 'p1', creatorId: 'u9', title: 'T', status: 'pending' };
    const r = await db.call('GET', '/review/posts/p1');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.post, post);
    assert.deepEqual(r.json.postFlags, [{ id: 'f1', reason: 'spam' }]);
    assert.deepEqual(r.json.creatorFlags, [{ id: 'uf1', status: 'open' }]);
    assert.equal(r.json.assetBase.startsWith('http'), true);
    const creator = selects(db, 'userFlags as uf')[0];
    assert.deepEqual(op(creator, 'where'), [['uf.userId', 'u9']]);
    assert.deepEqual(op(selects(db, 'postFlags as pf')[0], 'where'), [['pf.postId', 'p1']]);
    assert.equal(writes(db, 'posts as p').length, 0);
  } finally {
    db.server.close();
  }
});

test('GET endpoints report database errors as 500', async () => {
  const db = await setup({ respond: (c) => { if (c.table === 'posts') throw new Error('nope'); return undefined; } });
  try {
    const r = await db.call('GET', '/review/posts');
    assert.equal(r.status, 500);
    assert.equal(r.json.error, 'nope');
  } finally {
    db.server.close();
  }
});
