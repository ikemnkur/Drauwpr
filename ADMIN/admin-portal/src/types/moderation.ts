export type ReportStatus = 'pending' | 'reviewed' | 'resolved' | 'dismissed'

export interface ModerationReport {
  id: number
  reporterId: string
  reporterUsername: string | null
  targetType: string
  targetId: string
  targetUsername: string | null
  targetEmail: string | null
  targetIsBanned: number | null
  targetBanReason: string | null
  type: string
  description: string | null
  status: ReportStatus
  moderatorNote: string | null
  created_at: string
}

export interface FeedbackItem {
  id: number
  created_at: string
  title: string | null
  message: string | null
  contactInfo: string | null
  username: string | null
  feedbackType: string | null
  targetId: string
  targetUsername: string
}

export interface BannedUser {
  id: string
  username: string | null
  email: string | null
  banReason: string | null
  banDate: string | null
  banDuration: number | null
}

export interface ModerationOverview {
  stats: { openReports: number; feedback: number; bannedUsers: number }
  reports: ModerationReport[]
  feedback: FeedbackItem[]
  bannedUsers: BannedUser[]
}

export interface ActionResult {
  ok: boolean
}

export type NotificationPriority = 'info' | 'success' | 'warning' | 'error'
export type NotificationCategory = 'moderation' | 'account' | 'system'

export interface NotificationPayload {
  target: string
  title: string
  message: string
  priority: NotificationPriority
  category: NotificationCategory
  actionUrl: string
}

export interface SocialLinks {
  website?: string
  twitter?: string
  instagram?: string
  youtube?: string
  tiktok?: string
  discord?: string
}

export interface AccountUser {
  id: string
  username: string | null
  email: string | null
  profilePicture: string | null
  bannerUrl: string | null
  bio: string | null
  credits: number | null
  accountPlan: string | null
  planExpiry: string | null
  creatorRating: number | string | null
  isBanned: number | null
  banReason: string | null
  banDate: string | null
  banDuration: number | null
  socialLinks: SocialLinks
}

export interface AccountPost {
  id: string
  title: string | null
  status: string | null
  fileType: string | null
  views: number | null
  created_at: string
  updated_at: string
}

export interface AccountPromo {
  id: string
  title: string | null
  submissionType: string | null
  targetPostId: string | null
  budgetCredits: number | string | null
  status: string | null
  created_at: string
  updated_at: string
}

export interface AccountFlag {
  id: string
  userId: string
  flaggedBy: string
  flaggedByName: string | null
  reason: string
  description: string | null
  moderatorNote: string | null
  status: string
  created_at: string
}

export interface WalletTransaction {
  id: string
  type: string | null
  amount: number | string | null
  balanceAfter: number | string | null
  description: string | null
  created_at: string
}

export interface AccountLookup {
  query: string
  user: AccountUser | null
  posts: AccountPost[]
  promos: AccountPromo[]
  userFlags: AccountFlag[]
  walletTransactions: WalletTransaction[]
}

export const FLAG_REASONS = ['spam', 'scam', 'abuse', 'harassment', 'hate', 'impersonation', 'explicit', 'other'] as const
export type FlagReason = (typeof FLAG_REASONS)[number]

export const ACCOUNT_PLANS = ['free', 'creator', 'premium', 'standard', 'pro'] as const

export interface AccountUpdatePayload {
  setCredits: string
  accountPlan: string
  planExpiry?: string
  creatorRating: string
  notify: boolean
}
