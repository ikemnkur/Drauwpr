import { formatUsd, toDate } from '../../lib/format'

export function num(value: number | string | null | undefined): number {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? n : 0
}

/** Dollar amounts (CreditPurchases.amountPaid, redeem amountUSD, crypto amountUSD). */
export function dollars(value: number | string | null | undefined): string {
  return formatUsd(num(value))
}

/** Stripe minor units (cents) -> "$12.34". Falls back to "CODE 12.34" for unknown currency codes. */
export function formatMinor(cents: number | string | null | undefined, currency?: string | null): string {
  const value = num(cents) / 100
  const code = String(currency || 'USD').toUpperCase()
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(value)
  } catch {
    return `${code} ${value.toFixed(2)}`
  }
}

export function upper(value: string | null | undefined): string {
  return String(value ?? '').toUpperCase()
}

export function short(value: string | null | undefined, length: number): string {
  const text = String(value ?? '')
  return text.length > length ? text.slice(0, length) : text
}

/** BIGINT epoch columns can arrive as numeric strings; turn them into numbers so Date parsing works. */
export function normalizeDate(value: string | number | null | undefined): string | number | null {
  if (value === null || value === undefined || value === '') return null
  return typeof value === 'string' && /^\d{10,}$/.test(value) ? Number(value) : value
}

/** Timestamp in ms for sorting; accepts ISO/MySQL strings, epoch numbers and numeric strings. */
export function timeOf(value: string | number | null | undefined): number {
  return toDate(normalizeDate(value))?.getTime() ?? 0
}

export type SortDirection = 'asc' | 'desc'

export function compare(a: string | number, b: string | number, direction: SortDirection): number {
  if (a === b) return 0
  const result = a > b ? 1 : -1
  return direction === 'asc' ? result : -result
}

export function includesTerm(term: string, ...fields: (string | number | null | undefined)[]): boolean {
  const needle = term.trim().toLowerCase()
  if (!needle) return true
  return fields.some((field) => String(field ?? '').toLowerCase().includes(needle))
}

export const EXPLORERS: Record<string, string> = {
  BTC: 'https://mempool.space/tx/',
  ETH: 'https://etherscan.io/tx/',
  LTC: 'https://blockchair.com/litecoin/transaction/',
  SOL: 'https://solscan.io/tx/',
}

export const CHAIN_COLORS: Record<string, string> = {
  BTC: '#f7931a',
  ETH: '#627eea',
  LTC: '#b8b8b8',
  SOL: '#9945ff',
}

export function explorerUrl(chain: string, txHash: string | null | undefined): string | null {
  const base = EXPLORERS[chain]
  return base && txHash ? `${base}${encodeURIComponent(txHash)}` : null
}
