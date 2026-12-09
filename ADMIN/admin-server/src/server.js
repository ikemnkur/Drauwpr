const { loadConfig } = require('./env');

const config = loadConfig();

if (!config.jwtSecret) {
  console.error('Admin server cannot start: set ADMIN_JWT_SECRET (or JWT_SECRET) in admin-server/.env or server/.env');
  process.exit(1);
}

// Required after env is loaded: the shared knex config reads DB_* from process.env.
const { createApp } = require('./app');
const knex = require('../../server/config/knex');

const app = createApp(config, { knex });

const server = app.listen(config.port, config.host, async () => {
  try {
    await knex.raw('SELECT 1');
    console.log(`Admin server listening on http://${config.host}:${config.port} (DB ${config.dbName})`);
  } catch (error) {
    console.error('Admin server started but the database is unreachable:', error.message);
  }
});

const shutdown = () => {
  server.close(() => knex.destroy().finally(() => process.exit(0)));
  setTimeout(() => process.exit(1), 5000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
