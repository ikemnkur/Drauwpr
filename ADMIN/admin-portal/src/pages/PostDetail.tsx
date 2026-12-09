import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { api } from '../lib/api'
import { formatDateTime, formatNumber } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import { ConfirmDialog } from '../components/Modal'
import { BanUserModal } from '../components/review/BanUserModal'
import { PostFlagsTable, UserFlagsTable } from '../components/review/FlagTables'
import { ReviewStatus } from '../components/review/ReviewStatus'
import { resolveAssetUrl, tagsToText } from '../components/review/assets'
import { Badge, Button, Card, LoadState, PageTitle } from '../components/ui'
import { POST_STATUSES, type ActionResult, type PostAction, type PostDetailData, type PostDetailResponse } from '../types/review'

const maybe = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value))

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line py-2 text-sm last:border-b-0">
      <span className="text-ink-2">{label}</span>
      <span className="min-w-0 break-words text-right">{children}</span>
    </div>
  )
}

function OpenLink({ href }: { href: string | null }) {
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
      Open
    </a>
  ) : (
    <>—</>
  )
}

function EditPostForm({ post, onSaved }: { post: PostDetailData; onSaved: () => void }) {
  const hasDuration = 'mediaDuration' in post
  const [form, setForm] = useState({
    title: post.title ?? '',
    description: post.description ?? '',
    tags: tagsToText(post.tags),
    status: post.status ?? 'draft',
    isPublic: Number(post.isPublic || 0) ? '1' : '0',
    mature: Number(post.mature || 0) ? '1' : '0',
    mediaDuration: String(post.mediaDuration ?? ''),
    link: post.link ?? '',
    thumbnailUrl: post.thumbnailUrl ?? '',
    trailerUrl: post.trailerUrl ?? '',
  })
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: event.target.value }))

  const [save, busy] = useAction(() => {
    const { mediaDuration, ...rest } = form
    return api.post<ActionResult>(`/review/post/${encodeURIComponent(post.id)}/update`, hasDuration ? { ...rest, mediaDuration } : rest)
  }, 'Post attributes saved.')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (await save()) onSaved()
  }

  return (
    <form onSubmit={submit} className="grid gap-3">
      <label className="text-sm">
        Title
        <input className="mt-1 w-full" value={form.title} onChange={set('title')} placeholder="Title" />
      </label>
      <label className="text-sm">
        Description
        <textarea className="mt-1 w-full" rows={5} value={form.description} onChange={set('description')} placeholder="Description" />
      </label>
      <label className="text-sm">
        Tags (comma separated)
        <input className="mt-1 w-full" value={form.tags} onChange={set('tags')} placeholder="Tags (comma separated)" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm">
          Status
          <select className="mt-1 w-full" value={form.status} onChange={set('status')}>
            {POST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Visibility
          <select className="mt-1 w-full" value={form.isPublic} onChange={set('isPublic')}>
            <option value="1">Public</option>
            <option value="0">Private</option>
          </select>
        </label>
      </div>
      <div className={`grid gap-3 ${hasDuration ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <label className="text-sm">
          Maturity
          <select className="mt-1 w-full" value={form.mature} onChange={set('mature')}>
            <option value="0">Not Mature</option>
            <option value="1">Mature</option>
          </select>
        </label>
        {hasDuration && (
          <label className="text-sm">
            Media duration
            <input className="mt-1 w-full" value={form.mediaDuration} onChange={set('mediaDuration')} placeholder="Media duration" />
          </label>
        )}
      </div>
      <label className="text-sm">
        External link (optional)
        <input className="mt-1 w-full" value={form.link} onChange={set('link')} placeholder="External link (optional)" />
      </label>
      <label className="text-sm">
        Thumbnail URL
        <input className="mt-1 w-full" value={form.thumbnailUrl} onChange={set('thumbnailUrl')} placeholder="Thumbnail URL" />
      </label>
      <label className="text-sm">
        Trailer URL
        <input className="mt-1 w-full" value={form.trailerUrl} onChange={set('trailerUrl')} placeholder="Trailer URL" />
      </label>
      <div>
        <Button type="submit" busy={busy}>
          Save Changes
        </Button>
      </div>
    </form>
  )
}

export default function PostDetail() {
  const { id = '' } = useParams()
  const state = useApi<PostDetailResponse>(`/review/posts/${encodeURIComponent(id)}`)
  const [confirming, setConfirming] = useState<PostAction | null>(null)
  const [banning, setBanning] = useState(false)

  const [runPost] = useAction(
    (action: PostAction) => api.post<ActionResult>(`/review/post/${encodeURIComponent(id)}/${action}`, {}),
    'Post updated.',
  )
  const [ban] = useAction(
    (creatorId: string, reason: string, durationDays: string) =>
      api.post(`/moderation/user/${encodeURIComponent(creatorId)}/ban`, { reason, durationDays }),
    'Creator banned.',
  )

  return (
    <LoadState state={state}>
      {({ post, postFlags, creatorFlags, assetBase }) => {
        const fileSizeMb = post.fileSize ? `${(Number(post.fileSize) / (1024 * 1024)).toFixed(2)} MB` : '—'
        const fileUrl = resolveAssetUrl(post.filePath, assetBase)
        return (
          <>
            <PageTitle
              actions={
                <>
                  <ReviewStatus status={post.status || 'unknown'} />
                  {post.creatorBanned ? <Badge tone="bad">Creator is banned</Badge> : null}
                </>
              }
            >
              <Link to="/review/posts" aria-label="Back to moderation queue" className="mr-3 inline-block align-middle text-ink-2 hover:text-ink">
                <ArrowLeft className="h-5 w-5" />
              </Link>
              {post.title || 'Untitled Post'}
            </PageTitle>

            <Card>
              <div className="flex flex-wrap items-center gap-2">
                <strong className="mr-2 text-sm">Quick Actions:</strong>
                <Button onClick={() => setConfirming('approve')}>Approve</Button>
                <Button variant="outline" onClick={() => setConfirming('reject')}>
                  Reject
                </Button>
                <Button variant="danger" onClick={() => setConfirming('remove')}>
                  Remove
                </Button>
                <Button variant="danger" disabled={!post.creatorId} onClick={() => setBanning(true)}>
                  Ban Creator
                </Button>
              </div>
            </Card>

            <div className="grid gap-5 lg:grid-cols-2">
              <div>
                <Card title="Post Details">
                  <DetailRow label="Post ID">
                    <code className="text-xs text-accent">{post.id}</code>
                  </DetailRow>
                  <DetailRow label="Creator">
                    {post.creatorName || post.creatorId || 'Unknown'} <span className="text-xs text-ink-2">({post.creatorEmail || '—'})</span>
                  </DetailRow>
                  <DetailRow label="Type">{maybe(post.fileType)}</DetailRow>
                  <DetailRow label="Status">{maybe(post.status)}</DetailRow>
                  <DetailRow label="Visibility">{post.isPublic ? 'Public' : 'Private'}</DetailRow>
                  <DetailRow label="Mature">{Number(post.mature || 0) ? 'Yes' : 'No'}</DetailRow>
                  <DetailRow label="Views">{formatNumber(post.views ?? 0)}</DetailRow>
                  <DetailRow label="Created">{formatDateTime(post.created_at)}</DetailRow>
                  <DetailRow label="Updated">{formatDateTime(post.updated_at)}</DetailRow>
                </Card>

                <Card title="Stats">
                  <DetailRow label="Downloads">{formatNumber(post.totalDownloads ?? 0)}</DetailRow>
                  <DetailRow label="Revenue">{formatNumber(post.totalRevenue ?? 0)}</DetailRow>
                  <DetailRow label="Avg Rating">{post.avgRating != null ? Number(post.avgRating).toFixed(2) : '—'}</DetailRow>
                  <DetailRow label="Reviews">{formatNumber(post.reviewCount ?? 0)}</DetailRow>
                  <DetailRow label="Likes / Dislikes">
                    {formatNumber(post.likeCount ?? 0)} / {formatNumber(post.dislikeCount ?? 0)}
                  </DetailRow>
                </Card>
              </div>

              <div>
                <Card title="Edit Post Attributes">
                  <EditPostForm key={`${post.id}:${String(post.updated_at)}`} post={post} onSaved={state.reload} />
                </Card>

                <Card title="Media Paths">
                  <DetailRow label="File Path">
                    <code className="break-all text-xs text-ink-2">{post.filePath || '—'}</code>
                    {fileUrl && (
                      <>
                        {' '}
                        <OpenLink href={fileUrl} />
                      </>
                    )}
                  </DetailRow>
                  <DetailRow label="Original Name">{maybe(post.originalFileName)}</DetailRow>
                  <DetailRow label="MIME">{maybe(post.mimeType)}</DetailRow>
                  <DetailRow label="File Size">{fileSizeMb}</DetailRow>
                  <DetailRow label="Thumbnail">
                    <OpenLink href={resolveAssetUrl(post.thumbnailUrl, assetBase)} />
                  </DetailRow>
                  <DetailRow label="Trailer">
                    <OpenLink href={resolveAssetUrl(post.trailerUrl, assetBase)} />
                  </DetailRow>
                </Card>
              </div>
            </div>

            <Card title={`Post Flags (${postFlags.length})`}>
              <PostFlagsTable flags={postFlags} showPost={false} onChanged={state.reload} />
            </Card>

            <Card title={`Creator User Flags (${creatorFlags.length})`}>
              <UserFlagsTable flags={creatorFlags} showTarget={false} onChanged={state.reload} />
            </Card>

            {confirming && (
              <ConfirmDialog
                title={`Proceed with ${confirming} for this post?`}
                message={post.title || post.id}
                confirmLabel={confirming.charAt(0).toUpperCase() + confirming.slice(1)}
                danger={confirming === 'remove'}
                onConfirm={async () => {
                  if (await runPost(confirming)) state.reload()
                }}
                onClose={() => setConfirming(null)}
              />
            )}
            {banning && post.creatorId && (
              <BanUserModal
                title="Ban creator"
                defaultReason="Banned from post moderation review"
                onConfirm={async (reason, durationDays) => {
                  if (await ban(post.creatorId as string, reason, durationDays)) state.reload()
                }}
                onClose={() => setBanning(false)}
              />
            )}
          </>
        )
      }}
    </LoadState>
  )
}
