// Shared helpers for the payments routes. Ported from server/server-admin.js
// (createNotif, ensure*Table, safeInsertWalletTransaction) with the module-level knex/pool injected.

const crypto = require('crypto');

async function ensureSubscriptionsTable(knex) {
  await knex.raw(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id VARCHAR(10) NOT NULL,
        username VARCHAR(50) DEFAULT NULL,
        stripe_subscription_id VARCHAR(255) NOT NULL,
        stripe_customer_id VARCHAR(255) DEFAULT NULL,
        plan_id VARCHAR(50) DEFAULT NULL,
        plan_name VARCHAR(100) DEFAULT NULL,
        status VARCHAR(50) NOT NULL DEFAULT 'active',
        current_period_start TIMESTAMP NULL DEFAULT NULL,
        current_period_end TIMESTAMP NULL DEFAULT NULL,
        cancel_at_period_end TINYINT(1) DEFAULT 0,
        canceled_at TIMESTAMP NULL DEFAULT NULL,
        trial_start TIMESTAMP NULL DEFAULT NULL,
        trial_end TIMESTAMP NULL DEFAULT NULL,
        created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_stripe_subscription_id (stripe_subscription_id),
        KEY idx_sub_user_id (user_id),
        KEY idx_sub_status (status)
      ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
    `);
}

async function ensureRedeemCreditsTable(knex) {
  await knex.raw(`
      CREATE TABLE IF NOT EXISTS redeemCredits (
        id VARCHAR(36) NOT NULL,
        username VARCHAR(50) DEFAULT NULL,
        userId VARCHAR(10) DEFAULT NULL,
        credits INT NOT NULL DEFAULT 0,
        amountUSD DECIMAL(10,2) NOT NULL DEFAULT 0,
        chain VARCHAR(10) NOT NULL,
        walletAddress VARCHAR(255) NOT NULL,
        status VARCHAR(50) NOT NULL DEFAULT 'pending',
        date BIGINT DEFAULT NULL,
        time VARCHAR(100) DEFAULT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_redeem_status (status),
        KEY idx_redeem_user (userId),
        KEY idx_redeem_username (username)
      ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
    `);
}

const ALLOWED_CATEGORIES = new Set([
  'post_released',
  'goal_reached',
  'contribution_received',
  'contribution_refunded',
  'credit_purchase',
  'download_available',
  'review_received',
  'account',
  'moderation',
  'system',
]);

async function createNotif(ctx, {
  userId,
  type,
  title,
  message = '',
  priority = 'info',
  category = 'system',
  relatedpostId = null,
  actionUrl = null,
}) {
  if (!userId || !title) return;

  const safePriority = ['success', 'info', 'warning', 'error'].includes(String(priority || '').toLowerCase())
    ? String(priority).toLowerCase()
    : 'info';

  const rawCategory = String(category || '').trim().toLowerCase();
  const safeCategory = ALLOWED_CATEGORIES.has(rawCategory)
    ? rawCategory
    : rawCategory.includes('account')
      ? 'account'
      : rawCategory.includes('moderation') || rawCategory.includes('redeem') || rawCategory.includes('subscription')
        ? 'moderation'
        : rawCategory.includes('credit') || rawCategory.includes('purchase')
          ? 'credit_purchase'
          : 'system';

  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
  const createdAt = new Date().toISOString().slice(0, 19).replace('T', ' ');

  if (ctx.pool?.query) {
    await ctx.pool.query(
      `INSERT IGNORE INTO notifications (id, userId, type, title, message, priority, category, relatedpostId, actionUrl, isRead, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [id, userId, type || 'admin_message', title, message, safePriority, safeCategory, relatedpostId, actionUrl, createdAt],
    );
    return;
  }

  await ctx.knex('notifications').insert({
    id,
    userId,
    type: type || 'admin_message',
    title,
    message,
    priority: safePriority,
    category: safeCategory,
    relatedpostId,
    actionUrl,
    isRead: 0,
    createdAt,
  });
}

const WALLET_FALLBACK_TYPES = {
  credit_purchase: 'purchase',
  contributor_reward: 'bonus',
  contribution_refund: 'bonus',
  download_payment: 'contribution',
  creator_earning: 'bonus',
  creator_payout: 'admin_adjustment',
};

async function safeInsertWalletTransaction(db, tx) {
  try {
    await db('walletTransactions').insert(tx);
  } catch (error) {
    const isTypeError = error?.code === 'WARN_DATA_TRUNCATED'
      && /column 'type'/i.test(error?.sqlMessage || error?.message || '');
    const fallbackType = WALLET_FALLBACK_TYPES[tx?.type];

    if (!isTypeError || !fallbackType) {
      console.error('walletTransactions insert error:', error.message || error);
      return;
    }

    await db('walletTransactions').insert({ ...tx, type: fallbackType });
  }
}

module.exports = {
  ensureSubscriptionsTable,
  ensureRedeemCreditsTable,
  createNotif,
  safeInsertWalletTransaction,
};
