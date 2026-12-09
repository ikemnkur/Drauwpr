import { Badge, type Tone } from '../ui'

const TONES: Record<string, Tone> = {
  approved: 'good',
  active: 'good',
  boosted: 'good',
  pending: 'warn',
  hold: 'warn',
  resubmission_requested: 'warn',
  submitted: 'warn',
  open: 'warn',
  reviewed: 'accent',
  actioned: 'accent',
  rejected: 'bad',
  hidden: 'bad',
  removed: 'bad',
  expired: 'bad',
}

/** Status / reason chip using the colours of the legacy review pages. */
export function ReviewStatus({ status }: { status: string | null | undefined }) {
  const value = String(status ?? '') || 'unknown'
  return <Badge tone={TONES[value] ?? 'neutral'}>{value}</Badge>
}
