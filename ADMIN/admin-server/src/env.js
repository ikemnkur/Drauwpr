const path = require('path');
const dotenv = require('dotenv');

// admin-server/.env wins, then the main server's .env (shared DB credentials, JWT secret, Stripe key).
// dotenv never overrides values that are already set, so load order is priority order.
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../server/.env') });

function adminJwtSecret() {
  if (process.env.ADMIN_JWT_SECRET) return process.env.ADMIN_JWT_SECRET;
  // Derived so admin tokens can never be replayed as normal user tokens on the main server.
  if (process.env.JWT_SECRET) return `${process.env.JWT_SECRET}:admin-portal`;
  return null;
}

function loadConfig() {
  const origins = (process.env.ADMIN_CORS_ORIGINS || 'http://localhost:5178,http://127.0.0.1:5178')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    port: Number(process.env.ADMIN_PORT) || 4100,
    host: process.env.ADMIN_HOST || '127.0.0.1',
    jwtSecret: adminJwtSecret(),
    jwtExpiresIn: process.env.ADMIN_JWT_EXPIRES_IN || '8h',
    corsOrigins: origins,
    dbName: process.env.DB_NAME || 'Aggreg8r',
    logFilePath: process.env.ADMIN_LOG_FILE || null,
    serveStatic: process.env.ADMIN_SERVE_STATIC !== 'false',
  };
}

module.exports = { loadConfig };
