// Response types for the payments endpoints (/api/admin/review/purchases|stripe|crypto|redeems).
// Units: Stripe `amount`/`net` are minor units (cents); CreditPurchases.`amountPaid`, redeem `amountUSD`
// and crypto `amountUSD` are dollars (MySQL DECIMALs may arrive as strings).

type Num = number | string | null

export interface PurchaseRow {
  id: string
  userId: string | null
  username: string | null
  paymentMethod: string | null
  status: string | null
  credits: Num
  amountPaid: Num
  txHash: string | null
  stripeCheckoutSessionId: string | null
  stripePaymentIntentId: string | null
  created_at: string | null
}

export interface PurchaseCounts {
  total: number
  pending: number
  completed: number
  failed: number
  stripe: number
  crypto: number
}

export interface PurchasesResponse {
  purchases: PurchaseRow[]
  counts: PurchaseCounts
  filters: { status: string; paymentMethod: string }
}

export interface StripePaymentRow {
  id: number
  stripeObjectType: string | null
  stripeBalanceTransactionId: string | null
  stripePaymentIntentId: string | null
  stripeChargeId: string | null
  stripeSourceId: string | null
  status: string | null
  amount: Num
  currency: string | null
  net: Num
  customerEmail: string | null
  receiptEmail: string | null
  stripeCreatedAt: string | null
  created_at: string | null
  linkedPurchase: { id: string; status: string | null } | null
}

export interface SubscriptionRow {
  id: number
  stripe_subscription_id: string | null
  user_id: string | null
  username: string | null
  plan_id: string | null
  plan_name: string | null
  status: string | null
  current_period_end: string | null
}

export interface StripeResponse {
  stripeTableExists: boolean
  stripeConfigured: boolean
  payments: StripePaymentRow[]
  subscriptions: SubscriptionRow[]
  paymentCounts: { total: number; pending: number; approved: number; rejected: number }
  subscriptionCounts: { total: number; active: number; trialing: number; canceled: number }
  filters: { paymentStatus: string; subscriptionStatus: string }
}

export interface StripeSyncResult {
  ok: boolean
  inserted: number
  updated: number
  paymentIntentsScanned: number
  balanceTransactionsScanned: number
  scanned: number
}

export type ChainSymbol = 'BTC' | 'ETH' | 'LTC' | 'SOL'

export interface CryptoRow {
  chain: ChainSymbol
  txHash: string | null
  direction: string
  amountCrypto: Num
  amountUSD: Num
  fromAddress: string | null
  toAddress: string | null
  created_at: string | null
  username: string | null
  credits: Num
  status: string
}

export interface CryptoResponse {
  rows: CryptoRow[]
  counts: { total: number; pending: number; completed: number; noPurchase: number }
  filters: { chain: string; status: string }
}

export interface RedeemRow {
  id: string
  userId: string | null
  username: string | null
  chain: string | null
  credits: Num
  amountUSD: Num
  walletAddress: string | null
  status: string | null
  date: number | string | null
  created_at: string | null
}

export interface RedeemsResponse {
  redeems: RedeemRow[]
  counts: { total: number; pending: number; processing: number; completed: number }
  filters: { status: string }
}

export interface ActionResult {
  ok: boolean
}
