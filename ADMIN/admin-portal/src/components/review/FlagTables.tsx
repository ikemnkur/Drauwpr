import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { useAction } from '../../lib/hooks'
import type { ActionResult, PostFlag, PostFlagAction, UserFlag, UserFlagStatus } from '../../types/review'
import { ConfirmDialog } from '../Modal'
import { Button, DataTable, type Column } from '../ui'
import { BanUserModal } from './BanUserModal'
import { ReviewStatus } from './ReviewStatus'

const shortId = (id: string) => `${String(id || '').slice(0, 10)}…`

export function PostFlagsTable({
  flags,
  showPost,
  onChanged,
}: {
  flags: PostFlag[]
  /** The queue lists flags across posts; the single-post page already is the post. */
  showPost: boolean
  onChanged: () => void
}) {
  const [pending, setPending] = useState<{ flag: PostFlag; action: PostFlagAction } | null>(null)
  const [run] = useAction(
    (flagId: string, action: PostFlagAction) => api.post<ActionResult>(`/review/post-flag/${encodeURIComponent(flagId)}/${action}`, {}),
    'Post flag updated.',
  )

  const columns: Column<PostFlag>[] = [
    { key: 'id', header: 'Flag ID', render: (f) => <span className="font-mono text-xs">{shortId(f.id)}</span> },
    ...(showPost
      ? [
          {
            key: 'post',
            header: 'Post',
            render: (f: PostFlag) => (
              <>
                <Link to={`/review/posts/${encodeURIComponent(f.postId)}`} className="text-accent hover:underline">
                  {f.postTitle || f.postId}
                </Link>
                <div className="text-xs text-ink-2">Creator: {f.creatorName || f.creatorId || 'Unknown'}</div>
              </>
            ),
          },
        ]
      : []),
    { key: 'by', header: 'Flagged By', render: (f) => f.flaggedByName || f.userId || 'Unknown' },
    { key: 'reason', header: 'Reason', render: (f) => <ReviewStatus status={f.reason} /> },
    { key: 'desc', header: 'Description', className: 'max-w-xs whitespace-pre-wrap', render: (f) => f.description || '—' },
    { key: 'created', header: 'Created', className: 'whitespace-nowrap text-xs text-ink-2', render: (f) => formatDateTime(f.created_at) },
    {
      key: 'actions',
      header: 'Actions',
      render: (f) => (
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" size="sm" onClick={() => setPending({ flag: f, action: 'remove_post' })}>
            Remove Post
          </Button>
          <Button variant="outline" size="sm" onClick={() => setPending({ flag: f, action: 'dismiss' })}>
            Dismiss
          </Button>
        </div>
      ),
    },
  ]

  return (
    <>
      <DataTable columns={columns} rows={flags} rowKey={(f) => f.id} empty="No post flags found." />
      {pending && (
        <ConfirmDialog
          title={pending.action === 'remove_post' ? 'Remove flagged post?' : 'Dismiss post flag?'}
          message={
            pending.action === 'remove_post'
              ? 'The post will be marked removed and made private, and this flag will be cleared.'
              : 'This flag will be cleared and the post left unchanged.'
          }
          confirmLabel={pending.action === 'remove_post' ? 'Remove post' : 'Dismiss'}
          danger={pending.action === 'remove_post'}
          onConfirm={async () => {
            const result = await run(pending.flag.id, pending.action)
            if (result) onChanged()
          }}
          onClose={() => setPending(null)}
        />
      )}
    </>
  )
}

function UserFlagActions({ flag, allowBan, onChanged }: { flag: UserFlag; allowBan: boolean; onChanged: () => void }) {
  const [note, setNote] = useState(flag.moderatorNote ?? '')
  const [banning, setBanning] = useState(false)
  const [setStatus, busy] = useAction(
    (status: UserFlagStatus, moderatorNote: string) =>
      api.post<ActionResult>(`/review/user-flag/${encodeURIComponent(flag.id)}/${status}`, { moderatorNote }),
    'User flag updated.',
  )
  const [ban] = useAction(async (reason: string, durationDays: string) => {
    await api.post(`/moderation/user/${encodeURIComponent(flag.userId)}/ban`, { reason, durationDays })
    return api.post<ActionResult>(`/review/user-flag/${encodeURIComponent(flag.id)}/actioned`, {
      moderatorNote: 'User banned from moderation queue.',
    })
  }, 'User banned and flag marked actioned.')

  const update = async (status: UserFlagStatus) => {
    if (await setStatus(status, note.trim())) onChanged()
  }

  return (
    <div className="min-w-52">
      <textarea
        aria-label={`Moderator note for flag ${shortId(flag.id)}`}
        rows={2}
        className="w-full resize-y"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => update('reviewed')}>
          Review
        </Button>
        <Button size="sm" disabled={busy} onClick={() => update('actioned')}>
          Actioned
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => update('dismissed')}>
          Dismiss
        </Button>
        {allowBan && (
          <Button variant="danger" size="sm" disabled={busy} onClick={() => setBanning(true)}>
            Ban User
          </Button>
        )}
      </div>
      {banning && (
        <BanUserModal
          title="Ban user"
          defaultReason="Banned due to repeated user flags"
          onConfirm={async (reason, durationDays) => {
            const result = await ban(reason, durationDays)
            if (result) onChanged()
          }}
          onClose={() => setBanning(false)}
        />
      )}
    </div>
  )
}

export function UserFlagsTable({
  flags,
  showTarget,
  onChanged,
}: {
  flags: UserFlag[]
  /** The queue shows who each flag is against; on a post page they all target the creator. */
  showTarget: boolean
  onChanged: () => void
}) {
  const columns: Column<UserFlag>[] = [
    { key: 'id', header: 'Flag ID', render: (f) => <span className="font-mono text-xs">{shortId(f.id)}</span> },
    ...(showTarget
      ? [
          {
            key: 'user',
            header: 'User',
            render: (f: UserFlag) => (
              <>
                {f.targetUsername || f.userId || 'Unknown'}
                {f.targetBanned ? <div className="text-xs text-bad">Banned</div> : null}
              </>
            ),
          },
        ]
      : []),
    { key: 'by', header: 'Flagged By', render: (f) => f.flaggedByName || f.flaggedBy || 'Unknown' },
    { key: 'reason', header: 'Reason', render: (f) => <ReviewStatus status={f.reason} /> },
    { key: 'status', header: 'Status', render: (f) => <ReviewStatus status={f.status} /> },
    { key: 'desc', header: 'Description', className: 'max-w-xs whitespace-pre-wrap', render: (f) => f.description || '—' },
    {
      key: 'actions',
      header: 'Actions',
      render: (f) => <UserFlagActions key={`${f.id}:${f.status}:${f.moderatorNote ?? ''}`} flag={f} allowBan={showTarget} onChanged={onChanged} />,
    },
  ]

  return <DataTable columns={columns} rows={flags} rowKey={(f) => f.id} empty="No user flags found." />
}
