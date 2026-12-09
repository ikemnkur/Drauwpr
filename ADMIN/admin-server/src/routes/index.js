/**
 * Route registry. Each module exports `function register(router, ctx)` and adds its endpoints to
 * `router`, which is mounted at /api/admin behind the admin auth middleware.
 *
 *   ctx = { knex, pool, config, dbName, stripe }
 *   pool.query(sql, params) -> [rows]   (mysql2-style adapter over knex, for shared billing helpers)
 */
const modules = [
  require('./core'),
  require('./moderation'),
  require('./review'),
  require('./payments'),
];

module.exports = function registerRoutes(router, ctx) {
  for (const register of modules) register(router, ctx);
};
