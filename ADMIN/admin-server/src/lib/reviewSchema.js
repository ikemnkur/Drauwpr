/**
 * Idempotent schema bootstraps used by the review pages (ported from the legacy server-admin.js).
 * Each runs once per knex instance (a failed run is retried on the next request).
 */

const memo = new WeakMap();

function once(name, fn) {
  return (knex) => {
    let entries = memo.get(knex);
    if (!entries) {
      entries = new Map();
      memo.set(knex, entries);
    }
    if (!entries.has(name)) {
      const promise = Promise.resolve()
        .then(() => fn(knex))
        .catch((err) => {
          entries.delete(name);
          throw err;
        });
      entries.set(name, promise);
    }
    return entries.get(name);
  };
}

const ensureVerificationReviewColumns = once('verification', async (knex) => {
  const [cols] = await knex.raw(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'userData'
       AND COLUMN_NAME IN (
         'verificationFacePath',
         'verificationIdPath',
         'verificationDocsStatus',
         'verificationDocsNotes',
         'verificationDocsReviewedAt',
         'verificationDocsReviewedBy'
       )`
  );

  const existing = new Set((cols || []).map((col) => col.COLUMN_NAME));
  const alters = [];

  if (!existing.has('verificationFacePath')) alters.push('ADD COLUMN verificationFacePath VARCHAR(255) DEFAULT NULL');
  if (!existing.has('verificationIdPath')) alters.push('ADD COLUMN verificationIdPath VARCHAR(255) DEFAULT NULL');
  if (!existing.has('verificationDocsStatus')) alters.push('ADD COLUMN verificationDocsStatus VARCHAR(32) DEFAULT NULL');
  if (!existing.has('verificationDocsNotes')) alters.push('ADD COLUMN verificationDocsNotes TEXT DEFAULT NULL');
  if (!existing.has('verificationDocsReviewedAt')) alters.push('ADD COLUMN verificationDocsReviewedAt DATETIME DEFAULT NULL');
  if (!existing.has('verificationDocsReviewedBy')) alters.push('ADD COLUMN verificationDocsReviewedBy VARCHAR(100) DEFAULT NULL');

  if (alters.length > 0) {
    await knex.raw(`ALTER TABLE userData ${alters.join(', ')}`);
  }
});

const PROMO_EXTRA_COLUMNS = {
  clicks: 'INT DEFAULT 0',
  dislikes: 'INT DEFAULT 0',
  likes: 'INT DEFAULT 0',
  neutrals: 'INT DEFAULT 0',
  impressions: 'INT DEFAULT 0',
  billedImpressions: 'INT DEFAULT 0',
  billedClicks: 'INT DEFAULT 0',
  tags: 'TINYTEXT',
};

const ensurePromoSubmissionsTable = once('promos', async (knex) => {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS promoSubmissions (
      id VARCHAR(36) NOT NULL,
      userId VARCHAR(10) NOT NULL,
      username VARCHAR(50) DEFAULT NULL,
      email VARCHAR(100) DEFAULT NULL,
      contactEmail VARCHAR(100) DEFAULT NULL,
      submissionType VARCHAR(40) NOT NULL,
      mediaType VARCHAR(40) NOT NULL,
      title VARCHAR(150) NOT NULL,
      description TEXT,
      targetPostId VARCHAR(255) DEFAULT NULL,
      mediaUrl TEXT,
      ctaText VARCHAR(255) DEFAULT NULL,
      budgetCredits DECIMAL(10,2) DEFAULT 0,
      assetPath VARCHAR(255) DEFAULT NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'pending',
      adminNotes TEXT,
      clicks INT DEFAULT 0,
      dislikes INT DEFAULT 0,
      likes INT DEFAULT 0,
      neutrals INT DEFAULT 0,
      impressions INT DEFAULT 0,
      billedImpressions INT DEFAULT 0,
      billedClicks INT DEFAULT 0,
      tags TINYTEXT,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_promo_status (status),
      KEY idx_promo_user (userId)
    ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  `);

  const cols = await knex('information_schema.COLUMNS')
    .select('COLUMN_NAME')
    .whereRaw('TABLE_SCHEMA = DATABASE()')
    .andWhere('TABLE_NAME', 'promoSubmissions')
    .whereIn('COLUMN_NAME', Object.keys(PROMO_EXTRA_COLUMNS));

  const existing = new Set((cols || []).map((c) => c.COLUMN_NAME));
  const alters = Object.entries(PROMO_EXTRA_COLUMNS)
    .filter(([name]) => !existing.has(name))
    .map(([name, type]) => `ADD COLUMN ${name} ${type}`);
  if (alters.length > 0) {
    await knex.raw(`ALTER TABLE promoSubmissions ${alters.join(', ')}`);
  }
});

const ensurePostModerationTables = once('postModeration', async (knex) => {
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS postFlags (
      id VARCHAR(36) NOT NULL,
      postId VARCHAR(36) NOT NULL,
      userId VARCHAR(10) NOT NULL,
      reason ENUM('spam','scam','explicit','abuse','plagiarism','impersonation') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      description TEXT,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_post_flag_user (postId, userId),
      KEY idx_post_flags_post (postId),
      KEY idx_post_flags_user (userId),
      KEY idx_post_flags_reason (reason)
    ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  `);

  await knex.raw(`
    CREATE TABLE IF NOT EXISTS userFlags (
      id VARCHAR(36) NOT NULL,
      userId VARCHAR(10) NOT NULL,
      flaggedBy VARCHAR(10) NOT NULL,
      reason ENUM('spam','scam','abuse','harassment','hate','impersonation','explicit','other') NOT NULL,
      description TEXT NOT NULL,
      moderatorNote TEXT,
      status ENUM('open','reviewed','actioned','dismissed') NOT NULL DEFAULT 'open',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_user_flags_user (userId),
      KEY idx_user_flags_flagged_by (flaggedBy),
      KEY idx_user_flags_reason (reason),
      KEY idx_user_flags_status (status)
    ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
  `);
});

module.exports = { ensureVerificationReviewColumns, ensurePromoSubmissionsTable, ensurePostModerationTables };
