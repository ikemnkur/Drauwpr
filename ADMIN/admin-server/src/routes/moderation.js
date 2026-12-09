const crypto = require('crypto');

const NOTIFICATION_CATEGORIES = new Set([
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

const REPORT_STATUSES = ['pending', 'reviewed', 'resolved', 'dismissed'];
const FLAG_REASONS = new Set(['spam', 'scam', 'abuse', 'harassment', 'hate', 'impersonation', 'explicit', 'other']);

const extractFeedbackTarget = (message) => {
  const text = String(message || '');
  const idMatch = text.match(/ID:\s*([A-Za-z0-9_-]+)/i);
  const userMatch = text.match(/Target user:\s*([^\n(]+)/i);
  return {
    targetId: idMatch ? String(idMatch[1]).trim() : '',
    targetUsername: userMatch ? String(userMatch[1]).trim() : '',
  };
};

const parseSocialLinks = (raw) => {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  const text = String(raw).trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // fall through to empty links
  }
  return {};
};

// Only these columns are sent to the portal; never expose the raw userData row (password hash, 2FA secret, ...).
const ACCOUNT_FIELDS = [
  'id', 'username', 'email', 'profilePicture', 'bannerUrl', 'bio', 'credits', 'accountPlan', 'planExpiry',
  'creatorRating', 'isBanned', 'banReason', 'banDate', 'banDuration',
];

module.exports = function register(router, ctx) {
  const { knex, pool } = ctx;

  async function createNotif(poolRef, {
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
    const safeCategory = NOTIFICATION_CATEGORIES.has(rawCategory)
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

    if (poolRef?.query) {
      await poolRef.query(
        `INSERT IGNORE INTO notifications (id, userId, type, title, message, priority, category, relatedpostId, actionUrl, isRead, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [id, userId, type || 'admin_message', title, message, safePriority, safeCategory, relatedpostId, actionUrl, createdAt]
      );
      return;
    }

    await knex('notifications').insert({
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

  async function ensureFeedbackTable() {
    await knex.raw(`
      CREATE TABLE IF NOT EXISTS feedback (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        title VARCHAR(255) DEFAULT NULL,
        message TEXT,
        contactInfo VARCHAR(255) DEFAULT NULL,
        username VARCHAR(255) DEFAULT NULL,
        feedbackType VARCHAR(255) DEFAULT NULL,
        PRIMARY KEY (id)
      ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
    `);
  }

  async function ensureReportsTable() {
    await knex.raw(`
      CREATE TABLE IF NOT EXISTS reports (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        reporterId VARCHAR(10) NOT NULL,
        targetType ENUM('user','post','review','comment') NOT NULL,
        targetId VARCHAR(36) NOT NULL,
        type ENUM('spam','abuse','copyright','fraud','inappropriate','other') NOT NULL,
        description TEXT,
        status ENUM('pending','reviewed','resolved','dismissed') DEFAULT 'pending',
        moderatorNote TEXT,
        resolvedAt DATETIME DEFAULT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_reporterId (reporterId),
        KEY idx_targetType_targetId (targetType, targetId),
        KEY idx_status (status)
      ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_0900_ai_ci
    `);
  }

  async function ensurePromoSubmissionsTable() {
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
      .whereIn('COLUMN_NAME', ['clicks', 'dislikes', 'likes', 'neutrals', 'impressions', 'billedImpressions', 'billedClicks', 'tags']);

    const existing = new Set((cols || []).map((c) => c.COLUMN_NAME));
    const alters = [];
    if (!existing.has('clicks')) alters.push('ADD COLUMN clicks INT DEFAULT 0');
    if (!existing.has('dislikes')) alters.push('ADD COLUMN dislikes INT DEFAULT 0');
    if (!existing.has('likes')) alters.push('ADD COLUMN likes INT DEFAULT 0');
    if (!existing.has('neutrals')) alters.push('ADD COLUMN neutrals INT DEFAULT 0');
    if (!existing.has('impressions')) alters.push('ADD COLUMN impressions INT DEFAULT 0');
    if (!existing.has('billedImpressions')) alters.push('ADD COLUMN billedImpressions INT DEFAULT 0');
    if (!existing.has('billedClicks')) alters.push('ADD COLUMN billedClicks INT DEFAULT 0');
    if (!existing.has('tags')) alters.push('ADD COLUMN tags TINYTEXT');
    if (alters.length > 0) {
      await knex.raw(`ALTER TABLE promoSubmissions ${alters.join(', ')}`);
    }
  }

  async function ensurePostModerationTables() {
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
  }

  // ══════════════════════════════════════════════
  //  Moderation overview
  // ══════════════════════════════════════════════
  router.get('/moderation', async (req, res) => {
    try {
      await Promise.all([ensureFeedbackTable(), ensureReportsTable()]);

      const [reportRowsRaw, feedbackRows, bannedUsers] = await Promise.all([
        knex.raw(`
          SELECT
            r.id,
            r.reporterId,
            reporter.username AS reporterUsername,
            r.targetType,
            r.targetId,
            target.username AS targetUsername,
            target.email AS targetEmail,
            target.isBanned AS targetIsBanned,
            target.banReason AS targetBanReason,
            r.type,
            r.description,
            r.status,
            r.moderatorNote,
            r.created_at
          FROM reports r
          LEFT JOIN userData reporter ON reporter.id = r.reporterId
          LEFT JOIN userData target ON r.targetType = 'user' AND target.id = r.targetId
          ORDER BY FIELD(r.status, 'pending', 'reviewed', 'resolved', 'dismissed'), r.created_at DESC
          LIMIT 100
        `),
        knex('feedback').select('*').orderBy('created_at', 'desc').limit(100),
        knex('userData')
          .select('id', 'username', 'email', 'banReason', 'banDate', 'banDuration')
          .where('isBanned', 1)
          .orderBy('banDate', 'desc')
          .limit(50),
      ]);

      const reports = Array.isArray(reportRowsRaw?.[0]) ? reportRowsRaw[0] : reportRowsRaw?.rows || [];
      const unresolvedReports = reports.filter((row) => ['pending', 'reviewed'].includes(String(row.status))).length;

      const feedback = feedbackRows.map((row) => {
        const extracted = extractFeedbackTarget(row.message);
        return { ...row, targetId: extracted.targetId, targetUsername: extracted.targetUsername };
      });

      res.json({
        stats: { openReports: unresolvedReports, feedback: feedback.length, bannedUsers: bannedUsers.length },
        reports,
        feedback,
        bannedUsers,
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load moderation data', message: err.message || String(err) });
    }
  });

  router.post('/moderation/report/:id/status', async (req, res) => {
    const reportId = Number(req.params.id);
    const status = String(req.body?.status || '').trim().toLowerCase();
    const moderatorNote = String(req.body?.moderatorNote || '').trim();

    if (!Number.isFinite(reportId)) return res.status(400).json({ ok: false, error: 'Invalid report id' });
    if (!REPORT_STATUSES.includes(status)) {
      return res.status(400).json({ ok: false, error: 'Invalid report status' });
    }

    try {
      await ensureReportsTable();
      const existing = await knex('reports').where('id', reportId).first();
      if (!existing) return res.status(404).json({ ok: false, error: 'Report not found' });
      await knex('reports').where('id', reportId).update({
        status,
        moderatorNote,
        resolvedAt: ['resolved', 'dismissed'].includes(status) ? knex.fn.now() : null,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  });

  router.post('/moderation/user/:id/ban', async (req, res) => {
    const userId = String(req.params.id || '').trim();
    const reason = String(req.body?.reason || '').trim() || 'Banned by admin moderation review';
    const sourceReportId = Number(req.body?.sourceReportId || 0);
    const parsedDuration = parseInt(String(req.body?.durationDays || '').trim(), 10);
    const durationDays = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : null;
    if (!userId) return res.status(400).json({ ok: false, error: 'Invalid user id' });

    const trx = await knex.transaction();
    try {
      await ensureReportsTable();
      const user = await trx('userData').where('id', userId).first();
      if (!user) {
        await trx.rollback();
        return res.status(404).json({ ok: false, error: 'User not found' });
      }

      await trx('userData').where('id', userId).update({ isBanned: 1, banReason: reason, banDate: trx.fn.now(), banDuration: durationDays });

      if (Number.isFinite(sourceReportId) && sourceReportId > 0) {
        const report = await trx('reports').where('id', sourceReportId).first();
        if (report) {
          const mergedNote = [String(report.moderatorNote || '').trim(), `Ban action: ${reason}`].filter(Boolean).join('\n');
          await trx('reports').where('id', sourceReportId).update({ status: 'resolved', moderatorNote: mergedNote, resolvedAt: trx.fn.now() });
        }
      }

      await trx.commit();
      await createNotif(pool, {
        userId,
        type: 'account_banned',
        title: 'Account restricted',
        message: durationDays ? `Your account has been suspended for ${durationDays} day(s). Reason: ${reason}` : `Your account has been suspended. Reason: ${reason}`,
        priority: 'error',
        category: 'moderation',
        actionUrl: '/help',
      }).catch((error) => console.warn('Failed to send ban notification:', error.message || error));

      res.json({ ok: true });
    } catch (err) {
      await Promise.resolve(trx.rollback()).catch(() => {});
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  });

  router.post('/moderation/user/:id/unban', async (req, res) => {
    const userId = String(req.params.id || '').trim();
    if (!userId) return res.status(400).json({ ok: false, error: 'Invalid user id' });

    try {
      const user = await knex('userData').where('id', userId).first();
      if (!user) return res.status(404).json({ ok: false, error: 'User not found' });
      await knex('userData').where('id', userId).update({ isBanned: 0, banReason: null, banDate: null, banDuration: null });

      await createNotif(pool, {
        userId,
        type: 'account_restored',
        title: 'Account access restored',
        message: 'An admin removed the restriction on your account.',
        priority: 'success',
        category: 'account',
        actionUrl: '/account',
      }).catch((error) => console.warn('Failed to send unban notification:', error.message || error));

      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  });

  router.post('/moderation/notifications', async (req, res) => {
    const target = String(req.body?.target || '').trim();
    const title = String(req.body?.title || '').trim();
    const message = String(req.body?.message || '').trim();
    const priority = String(req.body?.priority || 'info').trim().toLowerCase();
    const category = String(req.body?.category || 'moderation').trim().toLowerCase();
    const actionUrl = String(req.body?.actionUrl || '').trim() || null;

    if (!target || !title || !message) return res.status(400).json({ ok: false, error: 'Target, title, and message are required' });

    try {
      const user = await knex('userData').where('id', target).orWhere('username', target).first();
      if (!user) return res.status(404).json({ ok: false, error: 'User not found' });

      await createNotif(pool, { userId: user.id, type: 'admin_message', title, message, priority, category, actionUrl });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  });

  router.post('/moderation/feedback/:id/archive', async (req, res) => {
    const feedbackId = Number(req.params.id);
    if (!Number.isFinite(feedbackId)) return res.status(400).json({ ok: false, error: 'Invalid feedback id' });

    try {
      await ensureFeedbackTable();
      await knex('feedback').where('id', feedbackId).del();
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  });

  // ══════════════════════════════════════════════
  //  Account moderation
  // ══════════════════════════════════════════════
  router.get('/moderation/accounts', async (req, res) => {
    try {
      await Promise.all([ensurePostModerationTables(), ensurePromoSubmissionsTable()]);

      const lookup = String(req.query.q || '').trim();
      let user = null;

      if (lookup) {
        user = await knex('userData')
          .where('username', lookup)
          .orWhere('id', lookup)
          .orWhere('email', lookup)
          .first();

        if (!user) {
          user = await knex('userData')
            .where('username', 'like', `%${lookup}%`)
            .orWhere('email', 'like', `%${lookup}%`)
            .first();
        }
      }

      const [posts, promos, userFlags, walletTransactions] = user
        ? await Promise.all([
            knex('posts')
              .select('id', 'title', 'status', 'fileType', 'views', 'created_at', 'updated_at')
              .where('creatorId', user.id)
              .orderBy('created_at', 'desc')
              .limit(100),
            knex('promoSubmissions')
              .select('id', 'title', 'submissionType', 'targetPostId', 'budgetCredits', 'status', 'created_at', 'updated_at')
              .where('userId', user.id)
              .orderBy('created_at', 'desc')
              .limit(100),
            knex('userFlags as uf')
              .leftJoin('userData as f', 'uf.flaggedBy', 'f.id')
              .select('uf.*', 'f.username as flaggedByName')
              .where('uf.userId', user.id)
              .orderByRaw("FIELD(uf.status, 'open', 'reviewed', 'actioned', 'dismissed')")
              .orderBy('uf.created_at', 'desc')
              .limit(100),
            knex('walletTransactions')
              .select('id', 'type', 'amount', 'balanceAfter', 'description', 'created_at')
              .where('userId', user.id)
              .orderBy('created_at', 'desc')
              .limit(50),
          ])
        : [[], [], [], []];

      let account = null;
      if (user) {
        account = {};
        for (const field of ACCOUNT_FIELDS) account[field] = user[field] ?? null;
        account.socialLinks = parseSocialLinks(user.socialLinks);
      }

      res.json({ query: lookup, user: account, posts, promos, userFlags, walletTransactions });
    } catch (err) {
      res.status(500).json({ error: 'Failed to load account data', message: err.message || String(err) });
    }
  });

  router.post('/moderation/account/:id/flag', async (req, res) => {
    try {
      await ensurePostModerationTables();

      const userId = String(req.params.id || '').trim();
      const reason = String(req.body?.reason || '').trim().toLowerCase();
      const description = String(req.body?.description || '').trim();
      const notify = Boolean(req.body?.notify);

      if (!userId) return res.status(400).json({ ok: false, error: 'Invalid user id' });
      if (!description) return res.status(400).json({ ok: false, error: 'Description is required' });

      const safeReason = FLAG_REASONS.has(reason) ? reason : 'other';

      const targetUser = await knex('userData').where('id', userId).first();
      if (!targetUser) return res.status(404).json({ ok: false, error: 'User not found' });

      const row = {
        id: crypto.randomUUID(),
        userId,
        flaggedBy: userId,
        reason: safeReason,
        description,
        moderatorNote: 'Admin manual flag',
        status: 'actioned',
      };

      await knex('userFlags').insert(row);

      if (notify) {
        await createNotif(pool, {
          userId,
          type: 'account_flagged',
          title: 'Account flagged for review',
          message: `An admin flagged your account for ${safeReason}. Note: ${description}`,
          priority: 'warning',
          category: 'moderation',
          actionUrl: '/help',
        }).catch(() => {});
      }

      return res.json({ ok: true, id: row.id, reason: safeReason });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message || 'Failed to create user flag' });
    }
  });

  router.post('/moderation/account/:id/update', async (req, res) => {
    try {
      const userId = String(req.params.id || '').trim();
      if (!userId) return res.status(400).json({ ok: false, error: 'Invalid user id' });

      const user = await knex('userData').where('id', userId).first();
      if (!user) return res.status(404).json({ ok: false, error: 'User not found' });

      const [columnRows] = await knex.raw(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'userData'`
      );
      const userColumns = new Set((columnRows || []).map((row) => row.COLUMN_NAME));

      const updates = {};

      if (req.body?.setCredits !== undefined && req.body?.setCredits !== '') {
        if (!userColumns.has('credits')) {
          return res.status(400).json({ ok: false, error: 'credits column is not available in userData' });
        }
        const credits = Number(req.body.setCredits);
        if (!Number.isFinite(credits) || credits < 0) {
          return res.status(400).json({ ok: false, error: 'Credits must be a non-negative number' });
        }
        updates.credits = Math.floor(credits);
      }

      if (req.body?.accountPlan !== undefined && req.body?.accountPlan !== '') {
        if (!userColumns.has('accountPlan')) {
          return res.status(400).json({ ok: false, error: 'accountPlan column is not available in userData' });
        }
        updates.accountPlan = String(req.body.accountPlan).trim();
      }

      if (req.body?.planExpiry !== undefined) {
        if (!userColumns.has('planExpiry')) {
          return res.status(400).json({ ok: false, error: 'planExpiry column is not available in userData' });
        }
        const raw = String(req.body.planExpiry || '').trim();
        if (!raw) {
          updates.planExpiry = null;
        } else {
          const date = new Date(raw);
          if (Number.isNaN(date.getTime())) {
            return res.status(400).json({ ok: false, error: 'Invalid plan expiry date' });
          }
          updates.planExpiry = date;
        }
      }

      if (req.body?.creatorRating !== undefined && req.body?.creatorRating !== '') {
        if (!userColumns.has('creatorRating')) {
          return res.status(400).json({ ok: false, error: 'creatorRating column is not available in userData' });
        }
        const rating = Number(req.body.creatorRating);
        if (!Number.isFinite(rating) || rating < 0 || rating > 100) {
          return res.status(400).json({ ok: false, error: 'Creator rating must be between 0 and 100' });
        }
        updates.creatorRating = rating;
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ ok: false, error: 'No valid updates provided' });
      }

      await knex('userData').where('id', userId).update(updates);

      if (req.body?.notify) {
        const updateSummary = Object.entries(updates)
          .map(([key, value]) => `${key}: ${value === null ? 'cleared' : String(value)}`)
          .join('; ');

        await createNotif(pool, {
          userId,
          type: 'account_updated',
          title: 'Account updated by admin',
          message: `Your account settings were updated. ${updateSummary}`,
          priority: 'info',
          category: 'account',
          actionUrl: '/account',
        }).catch(() => {});
      }

      return res.json({ ok: true, updates });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message || 'Failed to update account' });
    }
  });
};
