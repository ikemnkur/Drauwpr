// Payments pages: credit purchases, Stripe reference data, crypto ledger and redeem requests.
// Ported from server/server-admin.js (/review/purchases, /review/stripe, /review/crypto, /review/redeems
// and their /api/review/... action endpoints).

const crypto = require('crypto');
const { runStripeSyncNow } = require('../lib/paymentsStripeSync');
const {
  ensureSubscriptionsTable,
  ensureRedeemCreditsTable,
  createNotif,
  safeInsertWalletTransaction,
} = require('../lib/paymentsHelpers');

const CRYPTO_METHODS = ['btc', 'eth', 'ltc', 'sol'];
const CHAINS = ['BTC', 'ETH', 'LTC', 'SOL'];
const CHAIN_TABLES = { BTC: 'BTC_TX', ETH: 'ETH_TX', LTC: 'LTC_TX', SOL: 'SOL_TX' };

// Columns shown on the Stripe page. rawPayload/metadata are deliberately not returned (large, unused by the UI).
const STRIPE_PAYMENT_COLUMNS = [
  'id', 'stripeObjectType', 'stripeBalanceTransactionId', 'stripePaymentIntentId', 'stripeChargeId',
  'stripeSourceId', 'stripeSourceType', 'status', 'amount', 'currency', 'net', 'customerEmail',
  'receiptEmail', 'stripeCreatedAt', 'created_at', 'updated_at',
];

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const errorMessage = (err) => err?.message || String(err);

async function safeRollback(trx) {
  try {
    await trx.rollback();
  } catch {
    // transaction already finished
  }
}

module.exports = function register(router, ctx) {
  const { knex } = ctx;

  const getFailure = (res, err) => res.status(500).json({ error: errorMessage(err) });

  // ══════════════════════════════════════════════
  //  Credit Purchases
  // ══════════════════════════════════════════════

  router.get('/review/purchases', async (req, res) => {
    try {
      const status = String(req.query.status || '');
      const paymentMethod = String(req.query.paymentMethod || '');

      let q = knex('CreditPurchases').select('*');
      if (status) q = q.where('status', status);
      if (paymentMethod) q = q.where('paymentMethod', paymentMethod);
      const purchases = await q.orderBy('created_at', 'desc').limit(100);

      const all = await knex('CreditPurchases').select('status', 'paymentMethod');

      const counts = {
        total: all.length,
        pending: all.filter((r) => String(r.status || '') === 'processing').length,
        completed: all.filter((r) => String(r.status || '') === 'completed').length,
        failed: all.filter((r) => ['failed', 'refunded'].includes(String(r.status || ''))).length,
        stripe: all.filter((r) => String(r.paymentMethod || '') === 'stripe').length,
        crypto: all.filter((r) => CRYPTO_METHODS.includes(String(r.paymentMethod || ''))).length,
      };

      res.json({ purchases, counts, filters: { status, paymentMethod } });
    } catch (err) {
      getFailure(res, err);
    }
  });

  router.post('/review/purchases/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    const statusMap = { approve: 'completed', reject: 'failed', processing: 'processing' };
    if (!has(statusMap, action)) return res.status(400).json({ ok: false, error: 'Invalid action' });

    const trx = await knex.transaction();
    try {
      const purchase = await trx('CreditPurchases').where('id', id).first();
      if (!purchase) {
        await trx.rollback();
        return res.status(404).json({ ok: false, error: 'Purchase not found' });
      }

      // Prevent double-approval of already completed purchases
      if (action === 'approve' && purchase.status === 'completed') {
        await trx.rollback();
        return res.status(400).json({ ok: false, error: 'This purchase has already been approved' });
      }

      await trx('CreditPurchases').where('id', id).update({ status: statusMap[action] });

      let notify = null;

      // If approving, credit the user and create wallet transaction
      if (action === 'approve' && purchase.status !== 'completed' && Number(purchase.credits || 0) > 0 && purchase.userId) {
        await trx('userData').where('id', purchase.userId).increment('credits', Number(purchase.credits || 0));

        const userRow = await trx('userData').select('credits').where('id', purchase.userId).first();

        await trx('walletTransactions').insert({
          id: crypto.randomUUID(),
          userId: purchase.userId,
          type: 'credit_purchase',
          amount: Number(purchase.credits || 0),
          balanceAfter: Number(userRow?.credits || 0),
          relatedPurchaseId: purchase.id,
          description: `Admin approved ${String(purchase.paymentMethod || '').toUpperCase()} payment`,
          created_at: trx.fn.now(),
        }).catch(() => {
          console.warn('[WARN] Could not create wallet transaction for purchase approval');
        });

        notify = {
          userId: purchase.userId,
          type: 'credit_purchase',
          title: 'Payment approved',
          message: `Your ${String(purchase.paymentMethod || '').toUpperCase()} payment for ${Number(purchase.credits || 0).toLocaleString()} credits has been approved.`,
          priority: 'success',
          category: 'buyer',
        };
      } else if (action === 'reject' && purchase.userId) {
        notify = {
          userId: purchase.userId,
          type: 'payment_rejected',
          title: 'Payment rejected',
          message: `Your ${String(purchase.paymentMethod || '').toUpperCase()} payment was rejected during admin review.`,
          priority: 'warning',
          category: 'buyer',
        };
      }

      await trx.commit();

      // Notification is sent after commit and never fails the request
      if (notify) {
        await knex('notifications').insert({
          id: crypto.randomUUID(),
          userId: notify.userId,
          type: notify.type,
          title: notify.title,
          message: notify.message,
          priority: notify.priority,
          category: notify.category,
          createdAt: knex.fn.now(),
        }).catch((err) => {
          console.warn('[WARN] Could not create notification:', err.message);
        });
      }

      res.json({ ok: true });
    } catch (err) {
      await safeRollback(trx);
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });

  // ══════════════════════════════════════════════
  //  Stripe — payments + subscriptions
  // ══════════════════════════════════════════════

  router.get('/review/stripe', async (req, res) => {
    try {
      await ensureSubscriptionsTable(knex);
      const stripeTableExists = await knex.schema.hasTable('stripeTransactions');
      const paymentStatus = String(req.query.paymentStatus || '');
      const subscriptionStatus = String(req.query.subscriptionStatus || '');

      let payments = [];
      if (stripeTableExists) {
        let q = knex('stripeTransactions').select(STRIPE_PAYMENT_COLUMNS);
        if (paymentStatus) q = q.where('status', paymentStatus);
        payments = await q.orderBy([{ column: 'stripeCreatedAt', order: 'desc' }, { column: 'updated_at', order: 'desc' }]).limit(75);
      }

      let sq = knex('subscriptions').select('*');
      if (subscriptionStatus) sq = sq.where('status', subscriptionStatus);
      const subscriptions = await sq.orderBy([{ column: 'updated_at', order: 'desc' }, { column: 'created_at', order: 'desc' }]).limit(75);

      const linkedIds = payments.map((p) => p.stripePaymentIntentId).filter(Boolean);
      const linkedPurchases = linkedIds.length
        ? await knex('CreditPurchases').select('id', 'status', 'stripePaymentIntentId').whereIn('stripePaymentIntentId', linkedIds)
        : [];
      const purchaseMap = new Map(linkedPurchases.map((row) => [row.stripePaymentIntentId, row]));

      const paymentStatuses = stripeTableExists ? await knex('stripeTransactions').select('status') : [];
      const subscriptionStatuses = await knex('subscriptions').select('status');

      const paymentCounts = {
        total: paymentStatuses.length,
        pending: paymentStatuses.filter((r) => ['processing', 'pending', 'requires_action'].includes(String(r.status || ''))).length,
        approved: paymentStatuses.filter((r) => ['succeeded', 'completed'].includes(String(r.status || ''))).length,
        rejected: paymentStatuses.filter((r) => ['failed', 'canceled', 'refunded'].includes(String(r.status || ''))).length,
      };

      const subscriptionCounts = {
        total: subscriptionStatuses.length,
        active: subscriptionStatuses.filter((r) => String(r.status || '') === 'active').length,
        trialing: subscriptionStatuses.filter((r) => String(r.status || '') === 'trialing').length,
        canceled: subscriptionStatuses.filter((r) => ['canceled', 'canceling'].includes(String(r.status || ''))).length,
      };

      res.json({
        stripeTableExists,
        stripeConfigured: Boolean(ctx.stripe),
        payments: payments.map((row) => {
          const linked = purchaseMap.get(row.stripePaymentIntentId);
          return { ...row, linkedPurchase: linked ? { id: linked.id, status: linked.status } : null };
        }),
        subscriptions,
        paymentCounts,
        subscriptionCounts,
        filters: { paymentStatus, subscriptionStatus },
      });
    } catch (err) {
      getFailure(res, err);
    }
  });

  router.post('/review/stripe/sync', async (req, res) => {
    try {
      const result = await runStripeSyncNow(ctx, 100);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });

  router.post('/review/stripe/payment/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    const statusMap = { approve: 'succeeded', reject: 'canceled', processing: 'processing' };
    const purchaseStatusMap = { approve: 'completed', reject: 'failed', processing: 'processing' };
    if (!has(statusMap, action)) return res.status(400).json({ ok: false, error: 'Invalid action' });

    const trx = await knex.transaction();
    try {
      const payment = await trx('stripeTransactions')
        .where('stripePaymentIntentId', id)
        .orWhere('stripeBalanceTransactionId', id)
        .orWhere('stripeChargeId', id)
        .orWhere('stripeSourceId', id)
        .first();
      if (!payment) {
        await trx.rollback();
        return res.status(404).json({ ok: false, error: 'Stripe payment not found' });
      }

      const purchase = await trx('CreditPurchases')
        .where('stripePaymentIntentId', payment.stripePaymentIntentId || id)
        .orWhere('stripeChargeId', payment.stripeChargeId || id)
        .first();
      if (action === 'reject' && purchase?.status === 'completed') {
        await trx.rollback();
        return res.status(400).json({ ok: false, error: 'Completed Stripe purchases should not be rejected from this screen' });
      }

      await trx('stripeTransactions').where('id', payment.id).update({ status: statusMap[action], syncedAt: trx.fn.now() });

      let notify = null;
      if (purchase) {
        await trx('CreditPurchases').where('id', purchase.id).update({ status: purchaseStatusMap[action] });

        if (action === 'approve' && purchase.status !== 'completed' && Number(purchase.credits || 0) > 0 && purchase.userId) {
          await trx('userData').where('id', purchase.userId).increment('credits', Number(purchase.credits || 0));
          const userRow = await trx('userData').select('credits').where('id', purchase.userId).first();
          await safeInsertWalletTransaction(trx, {
            id: crypto.randomUUID(),
            userId: purchase.userId,
            type: 'credit_purchase',
            amount: Number(purchase.credits || 0),
            balanceAfter: Number(userRow?.credits || 0),
            relatedPurchaseId: purchase.id,
            description: 'Admin approved Stripe payment',
          });
          notify = {
            userId: purchase.userId,
            type: 'credit_purchase',
            title: 'Stripe payment approved',
            message: `Your Stripe payment for ${Number(purchase.credits || 0).toLocaleString()} credits has been approved.`,
            priority: 'success',
            category: 'credit_purchase',
          };
        } else if (action === 'reject' && purchase.userId) {
          notify = {
            userId: purchase.userId,
            type: 'payment_rejected',
            title: 'Stripe payment rejected',
            message: 'Your Stripe payment was marked as rejected by an admin review.',
            priority: 'warning',
            category: 'credit_purchase',
          };
        }
      }

      await trx.commit();
      if (notify) await createNotif(ctx, notify);
      res.json({ ok: true });
    } catch (err) {
      await safeRollback(trx);
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });

  router.post('/review/stripe/subscription/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    const statusMap = { approve: 'active', reject: 'canceled', processing: 'incomplete' };
    if (!has(statusMap, action)) return res.status(400).json({ ok: false, error: 'Invalid action' });

    try {
      await ensureSubscriptionsTable(knex);
      const existing = await knex('subscriptions').where('stripe_subscription_id', id).first();
      if (!existing) return res.status(404).json({ ok: false, error: 'Subscription not found' });

      await knex('subscriptions').where('stripe_subscription_id', id).update({
        status: statusMap[action],
        cancel_at_period_end: action === 'reject' ? 1 : 0,
        canceled_at: action === 'reject' ? knex.fn.now() : null,
        updated_at: knex.fn.now(),
      });

      if (existing.user_id) {
        await createNotif(ctx, {
          userId: existing.user_id,
          type: 'subscription_update',
          title: 'Subscription status updated',
          message: `Your subscription is now marked as ${statusMap[action]}.`,
          priority: action === 'reject' ? 'warning' : 'info',
          category: 'subscription',
        });
      }

      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });

  // ══════════════════════════════════════════════
  //  Crypto — combined chains
  // ══════════════════════════════════════════════

  router.get('/review/crypto', async (req, res) => {
    try {
      const filterChain = String(req.query.chain || '').toUpperCase();
      const filterStatus = String(req.query.status || '');

      // Pull all rows from each TX table, then left-join CreditPurchases by txHash in JS
      const cpAll = await knex('CreditPurchases')
        .whereIn('paymentMethod', CRYPTO_METHODS)
        .select('txHash', 'username', 'userId', 'credits', 'amount', 'amountPaid', 'status');
      const cpByHash = {};
      for (const cp of cpAll) cpByHash[String(cp.txHash || '')] = cp;

      const allRows = [];
      for (const sym of CHAINS) {
        if (filterChain && filterChain !== sym) continue;
        const table = CHAIN_TABLES[sym];
        try {
          const txRows = await knex(table).select('*').orderBy('created_at', 'desc').limit(500);
          for (const tx of txRows) {
            const cp = cpByHash[String(tx.txHash || '')] || {};
            const status = cp.status || 'no_purchase';
            if (filterStatus && status !== filterStatus) continue;
            allRows.push({
              chain: sym,
              txHash: tx.txHash || null,
              direction: tx.direction || '—',
              amountCrypto: tx.amount ?? null,
              // tx.amountUSD is dollars; CreditPurchases.amount is cents
              amountUSD: tx.amountUSD ?? (cp.amount != null ? cp.amount / 100 : null),
              fromAddress: tx.fromAddress || null,
              toAddress: tx.toAddress || null,
              created_at: tx.created_at || null,
              username: cp.username || cp.userId || null,
              credits: cp.credits ?? null,
              status,
            });
          }
        } catch (chainErr) {
          console.warn(`admin /review/crypto: ${sym} query failed:`, chainErr.message);
        }
      }

      allRows.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      const rows = allRows.slice(0, 200);

      const counts = {
        total: allRows.length,
        pending: allRows.filter((r) => r.status === 'processing').length,
        completed: allRows.filter((r) => r.status === 'completed').length,
        noPurchase: allRows.filter((r) => r.status === 'no_purchase').length,
      };

      res.json({ rows, counts, filters: { chain: filterChain, status: filterStatus } });
    } catch (err) {
      getFailure(res, err);
    }
  });

  router.post('/review/crypto/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    const statusMap = { approve: 'completed', reject: 'failed', processing: 'processing' };
    if (!has(statusMap, action)) return res.status(400).json({ ok: false, error: 'Invalid action' });

    const trx = await knex.transaction();
    try {
      const purchase = await trx('CreditPurchases')
        .where('id', id)
        .whereIn('paymentMethod', CRYPTO_METHODS)
        .first();

      if (!purchase) {
        await trx.rollback();
        return res.status(404).json({ ok: false, error: 'Crypto purchase not found' });
      }

      if (action === 'reject' && purchase.status === 'completed') {
        await trx.rollback();
        return res.status(400).json({ ok: false, error: 'Completed crypto purchases cannot be rejected without a separate refund flow' });
      }

      await trx('CreditPurchases').where('id', id).update({ status: statusMap[action] });

      let notify = null;
      if (action === 'approve' && purchase.status !== 'completed' && purchase.userId) {
        await trx('userData').where('id', purchase.userId).increment('credits', Number(purchase.credits || 0));
        const userRow = await trx('userData').select('credits').where('id', purchase.userId).first();
        await safeInsertWalletTransaction(trx, {
          id: crypto.randomUUID(),
          userId: purchase.userId,
          type: 'credit_purchase',
          amount: Number(purchase.credits || 0),
          balanceAfter: Number(userRow?.credits || 0),
          relatedPurchaseId: purchase.id,
          description: `Admin approved crypto purchase (${String(purchase.paymentMethod || '').toUpperCase()})`,
        });
        notify = {
          userId: purchase.userId,
          type: 'credit_purchase',
          title: 'Crypto payment approved',
          message: `Your ${String(purchase.paymentMethod || '').toUpperCase()} payment for ${Number(purchase.credits || 0).toLocaleString()} credits has been approved.`,
          priority: 'success',
          category: 'credit_purchase',
        };
      } else if (action === 'reject' && purchase.userId) {
        notify = {
          userId: purchase.userId,
          type: 'payment_rejected',
          title: 'Crypto payment rejected',
          message: `Your ${String(purchase.paymentMethod || '').toUpperCase()} payment was rejected during admin review.`,
          priority: 'warning',
          category: 'credit_purchase',
        };
      }

      await trx.commit();
      if (notify) await createNotif(ctx, notify);
      res.json({ ok: true });
    } catch (err) {
      await safeRollback(trx);
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });

  // ══════════════════════════════════════════════
  //  Redeem requests
  // ══════════════════════════════════════════════

  router.get('/review/redeems', async (req, res) => {
    try {
      await ensureRedeemCreditsTable(knex);
      const status = String(req.query.status || '');
      let q = knex('redeemCredits').select('*');
      if (status) q = q.where('status', status);
      const redeems = await q.orderBy([{ column: 'updated_at', order: 'desc' }, { column: 'created_at', order: 'desc' }]).limit(100);
      const all = await knex('redeemCredits').select('status');

      const counts = {
        total: all.length,
        pending: all.filter((r) => String(r.status || '') === 'pending').length,
        processing: all.filter((r) => String(r.status || '') === 'processing').length,
        completed: all.filter((r) => String(r.status || '') === 'completed').length,
      };

      res.json({ redeems, counts, filters: { status } });
    } catch (err) {
      getFailure(res, err);
    }
  });

  router.post('/review/redeem/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    const statusMap = { processing: 'processing', complete: 'completed', reject: 'failed' };
    if (!has(statusMap, action)) return res.status(400).json({ ok: false, error: 'Invalid action' });

    const trx = await knex.transaction();
    try {
      await ensureRedeemCreditsTable(knex);
      const redeem = await trx('redeemCredits').where('id', id).first();
      if (!redeem) {
        await trx.rollback();
        return res.status(404).json({ ok: false, error: 'Redeem request not found' });
      }

      if (action === 'reject' && redeem.status === 'completed') {
        await trx.rollback();
        return res.status(400).json({ ok: false, error: 'Completed payouts cannot be rejected from this screen' });
      }

      await trx('redeemCredits').where('id', id).update({ status: statusMap[action] });

      let notify = null;
      if (action === 'reject' && redeem.userId) {
        await trx('userData').where('id', redeem.userId).increment('credits', Number(redeem.credits || 0));
        const userRow = await trx('userData').select('credits').where('id', redeem.userId).first();
        await safeInsertWalletTransaction(trx, {
          id: crypto.randomUUID(),
          userId: redeem.userId,
          type: 'admin_adjustment',
          amount: Number(redeem.credits || 0),
          balanceAfter: Number(userRow?.credits || 0),
          description: `Redeem request rejected — credits returned (${String(redeem.chain || '').toUpperCase()})`,
        });
        notify = {
          userId: redeem.userId,
          type: 'redeem_failed',
          title: 'Redeem request rejected',
          message: `${Number(redeem.credits || 0).toLocaleString()} credits were returned to your account because the payout request was rejected.`,
          priority: 'warning',
          category: 'redeem',
        };
      } else if (redeem.userId) {
        notify = {
          userId: redeem.userId,
          type: 'redeem_update',
          title: 'Redeem request updated',
          message: `Your redeem request is now marked as ${statusMap[action]}.`,
          priority: action === 'complete' ? 'success' : 'info',
          category: 'redeem',
        };
      }

      await trx.commit();
      if (notify) await createNotif(ctx, notify);
      res.json({ ok: true });
    } catch (err) {
      await safeRollback(trx);
      res.status(500).json({ ok: false, error: errorMessage(err) });
    }
  });
};
