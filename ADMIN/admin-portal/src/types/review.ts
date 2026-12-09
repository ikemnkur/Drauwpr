export interface ActionResult {
  ok: boolean
  status?: string
  message?: string
}

// ── verifications ──

export interface VerificationAssets {
  facePath: string
  idPath: string
}

export interface VerificationSubmission {
  id: string
  username: string | null
  email: string | null
  firstName: string | null
  lastName: string | null
  phoneNumber: string | null
  birthDate: string | null
  credits: number | string | null
  accountPlan: string | null
  createdAt: string | null
  updatedAt: string | null
  verification: string | null
  verificationFacePath: string | null
  verificationIdPath: string | null
  verificationDocsStatus: string
  verificationDocsNotes: string | null
  verificationDocsReviewedAt: string | null
  verificationDocsReviewedBy: string | null
  assets: VerificationAssets
}

export interface VerificationsResponse {
  status: string
  assetBase: string
  submissions: VerificationSubmission[]
}

export type VerificationAction = 'approve' | 'resubmit' | 'reject'

// ── promos ──

export interface PromoSubmission {
  id: string
  userId: string | null
  username: string | null
  email: string | null
  contactEmail: string | null
  submissionType: string | null
  mediaType: string | null
  title: string | null
  description: string | null
  targetPostId: string | null
  mediaUrl: string | null
  assetPath: string | null
  budgetCredits: number | string | null
  status: string | null
  created_at: string | null
}

export interface PromosResponse {
  status: string
  assetBase: string
  counts: { total: number; pending: number; approved: number; rejected: number; hold: number }
  rows: PromoSubmission[]
}

export type PromoAction = 'approve' | 'hold' | 'reject'

// ── posts ──

export interface PostListItem {
  id: string
  title: string | null
  status: string | null
  fileType: string | null
  created_at: string | null
  updated_at: string | null
  isPublic: number | boolean | null
  views: number | string | null
  creatorId: string | null
  creatorName: string | null
  creatorBanned: number | boolean | null
  postFlagCount: number | string | null
  creatorOpenFlagCount: number | string | null
}

export interface PostFlag {
  id: string
  postId: string
  userId: string
  reason: string
  description: string | null
  created_at: string | null
  postTitle?: string | null
  creatorId?: string | null
  creatorName?: string | null
  flaggedByName: string | null
}

export interface UserFlag {
  id: string
  userId: string
  flaggedBy: string
  reason: string
  description: string | null
  status: string
  moderatorNote: string | null
  created_at: string | null
  targetUsername?: string | null
  targetBanned?: number | boolean | null
  flaggedByName: string | null
}

export type PostSortKey = 'created_at' | 'updated_at' | 'title' | 'views' | 'status'

export interface PostsResponse {
  posts: PostListItem[]
  total: number
  page: number
  limit: number
  totalPages: number
  filters: { status: string; type: string; search: string; sort: PostSortKey; dir: 'asc' | 'desc' }
  counts: { totalPosts: number; pendingPosts: number; hiddenOrRemoved: number; postFlags: number; openUserFlags: number }
  postFlags: PostFlag[]
  userFlags: UserFlag[]
}

export interface PostDetailData {
  id: string
  creatorId: string | null
  title: string | null
  description: string | null
  fileType: string | null
  fileSize: number | string | null
  filePath: string | null
  originalFileName: string | null
  mimeType: string | null
  thumbnailUrl: string | null
  trailerUrl: string | null
  link: string | null
  mature: number | boolean | null
  tags: string | null
  totalDownloads: number | string | null
  totalRevenue: number | string | null
  avgRating: number | string | null
  reviewCount: number | string | null
  likeCount: number | string | null
  dislikeCount: number | string | null
  status: string | null
  isPublic: number | boolean | null
  created_at: string | null
  updated_at: string | null
  views: number | string | null
  mediaDuration?: string | number | null
  creatorName: string | null
  creatorEmail: string | null
  creatorBanned: number | boolean | null
}

export interface PostDetailResponse {
  post: PostDetailData
  postFlags: PostFlag[]
  creatorFlags: UserFlag[]
  assetBase: string
}

export type PostAction = 'approve' | 'reject' | 'remove'
export type PostFlagAction = 'remove_post' | 'dismiss'
export type UserFlagStatus = 'reviewed' | 'actioned' | 'dismissed'

export const POST_STATUSES = ['draft', 'pending', 'active', 'dropped', 'expired', 'removed', 'hidden', 'boosted'] as const
