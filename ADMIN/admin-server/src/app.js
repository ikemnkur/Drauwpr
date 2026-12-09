const fs = require('fs');
const path = require('path');
const cors = require('cors');
const express = require('express');
const { authenticator } = require('otplib');
const { createAuth, createKnexStores } = require('./auth');
const registerRoutes = require('./routes');

const PORTAL_DIST = path.resolve(__dirname, '../../admin-portal/dist');

/**
 * Builds the admin API app. Everything under /api/admin requires an authenticated admin.
 *
 * `deps` is injectable for tests: { knex, auth, stripe }.
 * Route modules receive the shared context: { knex, config, dbName, stripe }.
 */
function createApp(config, deps = {}) {
  const knex = deps.knex || require('../../server/config/knex');
  const stripe = deps.stripe !== undefined
    ? deps.stripe
    : process.env.STRIPE_SECRET_KEY
      ? require('stripe')(process.env.STRIPE_SECRET_KEY.trim())
      : null;

  const auth = deps.auth || createAuth({
    ...createKnexStores(knex),
    secret: config.jwtSecret,
    expiresIn: config.jwtExpiresIn,
    verifyTotp: (secret, code) => {
      try {
        return authenticator.verify({ token: code, secret });
      } catch {
        return false;
      }
    },
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.corsOrigins.includes(origin)) return callback(null, true);
      callback(null, false);
    },
    allowedHeaders: ['Content-Type', 'Authorization'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'admin-server' }));
  app.post('/api/auth/login', auth.login);
  app.get('/api/auth/me', auth.requireAdmin, auth.me);

  const admin = express.Router();
  admin.use(auth.requireAdmin);
  // mysql2-style adapter for shared helpers (e.g. billing/budget) that expect `pool.query(sql, params) -> [rows]`.
  const pool = { query: (sql, params) => knex.raw(sql, params) };
  registerRoutes(admin, { knex, pool, config, dbName: config.dbName, stripe });
  app.use('/api/admin', admin);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Route not found' }));

  // Serve the built React portal from the same process when it exists (single-deploy setups).
  if (config.serveStatic && fs.existsSync(path.join(PORTAL_DIST, 'index.html'))) {
    app.use(express.static(PORTAL_DIST));
    app.get('/{*splat}', (_req, res) => res.sendFile(path.join(PORTAL_DIST, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => {
    console.error('[admin-server]', error);
    if (res.headersSent) return;
    res.status(error.status || 500).json({ error: error.status && error.status < 500 ? error.message : 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
