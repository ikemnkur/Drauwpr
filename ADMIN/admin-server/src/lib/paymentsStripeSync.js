// Port of runStripeSyncNow() from server/server-admin.js. Pulls recent payment intents and balance
// transactions from Stripe and upserts them into stripeTransactions.

const UPSERT_SQL = `INSERT INTO stripeTransactions (
          stripeObjectType, stripeBalanceTransactionId, stripePaymentIntentId, stripeChargeId,
          stripeCheckoutSessionId, stripeCustomerId, stripeInvoiceId, stripeSubscriptionId,
          stripeSourceId, stripeSourceType, status, amount, amountReceived, fee, net, currency,
          paymentMethodTypes, description, receiptEmail, customerEmail, customerName,
          livemode, metadata, rawPayload, stripeCreatedAt, availableOn, syncedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          stripeObjectType = VALUES(stripeObjectType),
          stripeChargeId = VALUES(stripeChargeId),
          stripeCheckoutSessionId = VALUES(stripeCheckoutSessionId),
          stripeCustomerId = VALUES(stripeCustomerId),
          stripeInvoiceId = VALUES(stripeInvoiceId),
          stripeSubscriptionId = VALUES(stripeSubscriptionId),
          stripeSourceId = VALUES(stripeSourceId),
          stripeSourceType = VALUES(stripeSourceType),
          status = VALUES(status),
          amount = VALUES(amount),
          amountReceived = VALUES(amountReceived),
          fee = VALUES(fee),
          net = VALUES(net),
          currency = VALUES(currency),
          paymentMethodTypes = VALUES(paymentMethodTypes),
          description = VALUES(description),
          receiptEmail = VALUES(receiptEmail),
          customerEmail = VALUES(customerEmail),
          customerName = VALUES(customerName),
          livemode = VALUES(livemode),
          metadata = VALUES(metadata),
          rawPayload = VALUES(rawPayload),
          stripeCreatedAt = VALUES(stripeCreatedAt),
          availableOn = VALUES(availableOn),
          syncedAt = VALUES(syncedAt),
          updated_at = CURRENT_TIMESTAMP`;

// Positional order of the placeholders in UPSERT_SQL.
const COLUMNS = [
  'stripeObjectType', 'stripeBalanceTransactionId', 'stripePaymentIntentId', 'stripeChargeId',
  'stripeCheckoutSessionId', 'stripeCustomerId', 'stripeInvoiceId', 'stripeSubscriptionId',
  'stripeSourceId', 'stripeSourceType', 'status', 'amount', 'amountReceived', 'fee', 'net', 'currency',
  'paymentMethodTypes', 'description', 'receiptEmail', 'customerEmail', 'customerName',
  'livemode', 'metadata', 'rawPayload', 'stripeCreatedAt', 'availableOn', 'syncedAt',
];

const sqlDate = (date) => date.toISOString().slice(0, 19).replace('T', ' ');
const fromUnix = (seconds) => sqlDate(new Date(seconds * 1000));

async function runStripeSyncNow({ knex, stripe }, limit = 100) {
  if (!stripe) throw new Error('Stripe secret key is not configured');

  await knex('stripeTransactions')
    .where('stripeObjectType', 'payment_intent')
    .update({ stripeChargeId: null })
    .catch(() => {});

  const listLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 100);
  const paymentIntents = await stripe.paymentIntents.list({
    limit: listLimit,
    expand: ['data.customer', 'data.latest_charge'],
  });

  const balanceTransactions = await stripe.balanceTransactions.list({
    limit: listLimit,
    expand: ['data.source'],
  });

  let inserted = 0;
  let updated = 0;

  for (const pi of paymentIntents.data || []) {
    const customer = pi?.customer && typeof pi.customer === 'object' ? pi.customer : null;
    const charge = pi?.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
    const billing = charge?.billing_details || {};
    const metadata = pi?.metadata || {};
    const record = {
      stripeObjectType: 'payment_intent',
      stripeBalanceTransactionId: null,
      stripePaymentIntentId: pi.id,
      stripeChargeId: null,
      stripeCheckoutSessionId: metadata.checkout_session_id || metadata.checkoutSessionId || metadata.session_id || null,
      stripeCustomerId: customer?.id || (typeof pi.customer === 'string' ? pi.customer : null),
      stripeInvoiceId: typeof pi.invoice === 'string' ? pi.invoice : pi.invoice?.id || null,
      stripeSubscriptionId: metadata.subscription_id || metadata.stripe_subscription_id || metadata.subscriptionId || null,
      stripeSourceId: pi.id,
      stripeSourceType: 'payment_intent',
      status: pi.status || 'unknown',
      amount: Number(pi.amount || 0),
      amountReceived: Number(pi.amount_received || 0),
      fee: 0,
      net: Number(pi.amount_received || pi.amount || 0),
      currency: String(pi.currency || 'USD').toUpperCase(),
      paymentMethodTypes: JSON.stringify(pi.payment_method_types || []),
      description: pi.description || null,
      receiptEmail: pi.receipt_email || null,
      customerEmail: customer?.email || billing.email || null,
      customerName: customer?.name || billing.name || null,
      livemode: pi.livemode ? 1 : 0,
      metadata: JSON.stringify(metadata),
      rawPayload: JSON.stringify(pi),
      stripeCreatedAt: pi.created ? fromUnix(pi.created) : null,
      availableOn: null,
      syncedAt: sqlDate(new Date()),
    };

    const existing = await knex('stripeTransactions').where('stripePaymentIntentId', pi.id).first();
    await knex.raw(UPSERT_SQL, COLUMNS.map((column) => record[column]));
    if (existing) updated += 1; else inserted += 1;
  }

  for (const tx of balanceTransactions.data || []) {
    const source = tx?.source && typeof tx.source === 'object' ? tx.source : null;
    const billing = source?.billing_details || {};
    const sourceMetadata = source?.metadata || {};
    const record = {
      stripeObjectType: 'balance_transaction',
      stripeBalanceTransactionId: tx.id,
      stripePaymentIntentId: null,
      stripeChargeId: source?.object === 'charge' ? source.id : null,
      stripeCheckoutSessionId: sourceMetadata.checkout_session_id || sourceMetadata.checkoutSessionId || sourceMetadata.session_id || null,
      stripeCustomerId: source?.customer || null,
      stripeInvoiceId: source?.invoice || null,
      stripeSubscriptionId: sourceMetadata.subscription_id || sourceMetadata.stripe_subscription_id || sourceMetadata.subscriptionId || source?.subscription || null,
      stripeSourceId: typeof tx.source === 'string' ? tx.source : source?.id || null,
      stripeSourceType: source?.object || tx.type || null,
      status: source?.status || tx.type || 'unknown',
      amount: Number(tx.amount || 0),
      amountReceived: Number(tx.amount || 0),
      fee: Number(tx.fee || 0),
      net: Number(tx.net || 0),
      currency: String(tx.currency || 'USD').toUpperCase(),
      paymentMethodTypes: JSON.stringify(source?.payment_method_details?.type ? [source.payment_method_details.type] : []),
      description: source?.description || tx.description || null,
      receiptEmail: source?.receipt_email || null,
      customerEmail: billing.email || source?.customer_details?.email || null,
      customerName: billing.name || source?.customer_details?.name || null,
      livemode: tx.livemode ? 1 : 0,
      metadata: JSON.stringify(sourceMetadata),
      rawPayload: JSON.stringify(tx),
      stripeCreatedAt: tx.created ? fromUnix(tx.created) : null,
      availableOn: tx.available_on ? fromUnix(tx.available_on) : null,
      syncedAt: sqlDate(new Date()),
    };

    const existing = await knex('stripeTransactions').where('stripeBalanceTransactionId', tx.id).first();
    await knex.raw(UPSERT_SQL, COLUMNS.map((column) => record[column]));
    if (existing) updated += 1; else inserted += 1;
  }

  return {
    inserted,
    updated,
    paymentIntentsScanned: (paymentIntents.data || []).length,
    balanceTransactionsScanned: (balanceTransactions.data || []).length,
    scanned: (paymentIntents.data || []).length + (balanceTransactions.data || []).length,
  };
}

module.exports = { runStripeSyncNow, UPSERT_SQL, COLUMNS };
