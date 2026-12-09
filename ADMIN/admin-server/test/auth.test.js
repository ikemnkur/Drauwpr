const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcrypt');
const { createApp } = require('../src/app');
const { createAuth, createLoginLimiter } = require('../src/auth');

const SECRET = 'test-secret';
const config = { corsOrigins: ['http://localhost:5178'], jwtSecret: SECRET, jwtExpiresIn: '1h', dbName: 'test', serveStatic: false };

async function setup({ limiterMax = 10 } = {}) {
  const hash = await bcrypt.hash('correct-horse', 4);
  const db = {
    users: {
      admin: { id: 'a1', username: 'boss', email: 'boss@example.test', passwordHash: hash, isBanned: 0, twoFactorEnabled: 0 },
      plain: { id: 'u1', username: 'user', email: 'user@example.test', passwordHash: hash, isBanned: 0, twoFactorEnabled: 0 },
      banned: { id: 'b1', username: 'banned', email: 'banned@example.test', passwordHash: hash, isBanned: 1, twoFactorEnabled: 0 },
      totp: { id: 't1', username: 'totp', email: 'totp@example.test', passwordHash: hash, isBanned: 0, twoFactorEnabled: 1, twoFactorSecret: 'SECRET' },
    },
    admins: new Set(['a1', 'b1', 't1']),
  };
  const auth = createAuth({
    users: {
      findByEmail: async (email) => Object.values(db.users).find((u) => u.email === email) || null,
      findById: async (id) => Object.values(db.users).find((u) => u.id === id) || null,
    },
    staff: { getAdminRole: async (id) => db.admins.has(id) },
    secret: SECRET,
    verifyTotp: (secret, code) => secret === 'SECRET' && code === '123456',
    limiter: createLoginLimiter({ max: limiterMax }),
  });
  const app = createApp(config, { knex: {}, auth, stripe: null });
  const server = await new Promise((resolve) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => resolve(s)); });
  const call = async (method, route, { body, token, origin } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(origin ? { Origin: origin } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, json: await response.json().catch(() => null), headers: response.headers };
  };
  return { db, auth, server, call };
}

const login = (call, email, password = 'correct-horse', extra = {}) => call('POST', '/api/auth/login', { body: { email, password, ...extra } });

test('health is public and rejects unknown API routes with JSON', async () => {
  const { server, call } = await setup();
  try {
    assert.deepEqual((await call('GET', '/api/health')).json, { ok: true, service: 'admin-server' });
    const unknown = await call('GET', '/api/nope');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error, 'Route not found');
  } finally {
    server.close();
  }
});

test('only active admin staff can sign in', async () => {
  const { call, server } = await setup();
  try {
    assert.equal((await call('POST', '/api/auth/login', { body: {} })).status, 400);
    assert.equal((await login(call, 'boss@example.test', 'wrong')).status, 401);
    assert.equal((await login(call, 'nobody@example.test')).status, 401);
    assert.equal((await login(call, 'user@example.test')).status, 401, 'non-staff accounts are rejected');
    assert.equal((await login(call, 'banned@example.test')).status, 401, 'banned accounts are rejected');

    const ok = await login(call, 'BOSS@example.test');
    assert.equal(ok.status, 200);
    assert.equal(ok.json.user.username, 'boss');
    assert.ok(ok.json.token);
    assert.equal(ok.json.user.passwordHash, undefined);
  } finally {
    server.close();
  }
});

test('failures give the same response so admins cannot be enumerated', async () => {
  const { call, server } = await setup();
  try {
    const wrongPassword = await login(call, 'boss@example.test', 'wrong');
    const notStaff = await login(call, 'user@example.test');
    const unknown = await login(call, 'nobody@example.test');
    assert.deepEqual(wrongPassword.json, notStaff.json);
    assert.deepEqual(notStaff.json, unknown.json);
  } finally {
    server.close();
  }
});

test('tokens gate /api/admin and are re-checked on every request', async () => {
  const { call, server, db } = await setup();
  try {
    assert.equal((await call('GET', '/api/admin/anything')).status, 401);
    assert.equal((await call('GET', '/api/admin/anything', { token: 'garbage' })).status, 401);
    assert.equal((await call('GET', '/api/auth/me')).status, 401);

    const { json } = await login(call, 'boss@example.test');
    const me = await call('GET', '/api/auth/me', { token: json.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.id, 'a1');
    assert.equal((await call('GET', '/api/admin/anything', { token: json.token })).status, 404, 'authenticated requests reach the router');

    db.admins.delete('a1');
    const revoked = await call('GET', '/api/auth/me', { token: json.token });
    assert.equal(revoked.status, 403);

    db.admins.add('a1');
    db.users.admin.isBanned = 1;
    assert.equal((await call('GET', '/api/auth/me', { token: json.token })).status, 401);
  } finally {
    server.close();
  }
});

test('a normal user token is not accepted as an admin token', async () => {
  const { call, server } = await setup();
  try {
    const jwt = require('jsonwebtoken');
    const userToken = jwt.sign({ id: 'a1', username: 'boss' }, SECRET);
    assert.equal((await call('GET', '/api/auth/me', { token: userToken })).status, 401);
    const wrongSecret = jwt.sign({ id: 'a1', scope: 'admin-portal' }, 'other-secret');
    assert.equal((await call('GET', '/api/auth/me', { token: wrongSecret })).status, 401);
  } finally {
    server.close();
  }
});

test('two-factor accounts must supply a valid code', async () => {
  const { call, server } = await setup();
  try {
    const first = await login(call, 'totp@example.test');
    assert.deepEqual(first.json, { requiresTOTP: true });
    assert.equal((await login(call, 'totp@example.test', 'correct-horse', { code: '000000' })).status, 401);
    const ok = await login(call, 'totp@example.test', 'correct-horse', { code: '123456' });
    assert.equal(ok.status, 200);
    assert.ok(ok.json.token);
  } finally {
    server.close();
  }
});

test('repeated failures are rate limited per email', async () => {
  const { call, server } = await setup({ limiterMax: 3 });
  try {
    for (let i = 0; i < 3; i += 1) assert.equal((await login(call, 'boss@example.test', 'wrong')).status, 401);
    assert.equal((await login(call, 'boss@example.test')).status, 429, 'even the right password is blocked while throttled');
    assert.equal((await login(call, 'other@example.test', 'wrong')).status, 401, 'other emails are unaffected');
  } finally {
    server.close();
  }
});

test('CORS only allows configured origins', async () => {
  const { call, server } = await setup();
  try {
    const allowed = await call('GET', '/api/health', { origin: 'http://localhost:5178' });
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5178');
    const denied = await call('GET', '/api/health', { origin: 'https://evil.example' });
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    assert.equal(allowed.headers.get('cache-control'), 'no-store');
  } finally {
    server.close();
  }
});

test('createAuth refuses to start without a secret', () => {
  assert.throws(() => createAuth({ users: {}, staff: {}, secret: null }), /secret is not configured/);
});
