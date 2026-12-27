const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;

/** In-memory login throttle keyed by IP + email. Good enough for a single admin process. */
function createLoginLimiter({ max = MAX_ATTEMPTS, windowMs = WINDOW_MS, now = () => Date.now() } = {}) {
  const hits = new Map();
  const live = (key) => (hits.get(key) || []).filter((t) => now() - t < windowMs);
  return {
    isBlocked(key) {
      return live(key).length >= max;
    },
    recordFailure(key) {
      hits.set(key, [...live(key), now()]);
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

/**
 * Admin authentication.
 *
 * Admins are normal Drauwper accounts (same email/password, optional 2FA) that also have an active
 * `admin` row in the archiveStaff table. Data access is injected so the logic is testable:
 *   users.findByEmail(email) -> { id, username, email, passwordHash, isBanned, twoFactorEnabled, twoFactorSecret } | null
 *   users.findById(id)       -> { id, username, email, isBanned } | null
 *   staff.getAdminRole(id)   -> true when the user is an active admin
 *   verifyTotp(secret, code) -> boolean
 */
function createAuth({ users, staff, secret, expiresIn = '8h', verifyTotp, limiter = createLoginLimiter() }) {
  if (!secret) throw new Error('Admin JWT secret is not configured (set ADMIN_JWT_SECRET or JWT_SECRET)');

  const sign = (user) => jwt.sign({ id: user.id, username: user.username, scope: 'admin-portal' }, secret, { expiresIn });

  async function authenticate(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return { status: 401, message: 'No token provided' };

    let payload;
    try {
      payload = jwt.verify(token, secret);
    } catch {
      return { status: 401, message: 'Invalid or expired token' };
    }
    if (payload.scope !== 'admin-portal') return { status: 401, message: 'Invalid token' };

    // Re-check on every request so deactivating an admin takes effect immediately.
    const user = await users.findById(payload.id);
    if (!user || user.isBanned) return { status: 401, message: 'Account unavailable' };
    if (!(await staff.getAdminRole(user.id))) return { status: 403, message: 'Admin access required' };
    return { user };
  }

  const requireAdmin = async (req, res, next) => {
    try {
      const result = await authenticate(req);
      if (result.status) return res.status(result.status).json({ error: result.message, message: result.message });
      req.admin = result.user;
      next();
    } catch (error) {
      console.error('[admin-auth]', error);
      res.status(500).json({ error: 'Authentication failed' });
    }
  };

  const login = async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const code = req.body?.code ? String(req.body.code).trim() : '';
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

    const key = `${req.ip}|${email}`;
    if (limiter.isBlocked(key)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });

    try {
      const user = await users.findByEmail(email);
      // Same response for every failure so the endpoint can't be used to discover which emails are admins.
      const reject = () => {
        limiter.recordFailure(key);
        return res.status(401).json({ error: 'Invalid credentials' });
      };
      if (!user || !user.passwordHash || user.isBanned) return reject();
      if (!(await bcrypt.compare(password, user.passwordHash))) return reject();
      if (!(await staff.getAdminRole(user.id))) return reject();

      if (user.twoFactorEnabled) {
        if (!code) return res.json({ requiresTOTP: true });
        if (!verifyTotp(user.twoFactorSecret, code)) return reject();
      }

      limiter.reset(key);
      res.json({ success: true, token: sign(user), user: { id: user.id, username: user.username, email: user.email } });
    } catch (error) {
      console.error('[admin-auth] login failed', error);
      res.status(500).json({ error: 'Login failed' });
    }
  };

  const me = (req, res) => res.json({ user: { id: req.admin.id, username: req.admin.username, email: req.admin.email } });

  return { login, me, requireAdmin, sign };
}

/** knex-backed data access used by the real server. */
function createKnexStores(knex) {
  return {
    users: {
      findByEmail: (email) =>
        knex('userData')
          .whereRaw('LOWER(email) = ?', [email])
          .first('id', 'username', 'email', 'passwordHash', 'isBanned', 'twoFactorEnabled', 'twoFactorSecret'),
      findById: (id) => knex('userData').where({ id }).first('id', 'username', 'email', 'isBanned'),
    },
    staff: {
      getAdminRole: async (id) =>
        Boolean(await knex('archiveStaff').where({ userId: id, role: 'admin', active: 1 }).first('userId')),
    },
  };
}

module.exports = { createAuth, createKnexStores, createLoginLimiter };
