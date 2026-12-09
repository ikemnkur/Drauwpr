import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BanDialog } from '../components/moderation/BanDialog'
import { CustomNotificationDialog } from '../components/moderation/CustomNotificationDialog'
import { FlagDialog } from '../components/moderation/FlagDialog'
import { moderationApi } from '../components/moderation/api'
import { ConfirmDialog } from '../components/Modal'
import { Button, Card, DataTable, LoadState, PageTitle, StatusBadge, type Column } from '../components/ui'
import { formatDate, formatDateTime, formatNumber, toDate } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import {
  ACCOUNT_PLANS,
  type AccountFlag,
  type AccountLookup,
  type AccountPost,
  type AccountPromo,
  type AccountUser,
  type WalletTransaction,
} from '../types/moderation'

const SOCIAL_KEYS = ['website', 'twitter', 'instagram', 'youtube', 'tiktok', 'discord'] as const

const shortId = (id: string | null | undefined) => (
  <span className="font-mono text-xs" title={String(id ?? '')}>
    {String(id ?? '').slice(0, 10)}…
  </span>
)

const isHttpUrl = (value: string) => /^https?:\/\//i.test(value.trim())

/** datetime-local wants local wall-clock time, not UTC. */
function toLocalInput(value: string | null): string {
  const date = toDate(value)
  if (!date) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export default function Accounts() {
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const state = useApi<AccountLookup>('/moderation/accounts', { q })

  return (
    <>
      <PageTitle>👤 Account Moderation</PageTitle>

      <Card title="Lookup User">
        <LookupForm key={q} initial={q} onLookup={(value) => setParams(value ? { q: value } : {})} />
      </Card>

      {!q ? (
        <Card>
          <p className="text-sm text-ink-2">Search for a user to review account data, post history, sponsorships, and moderation actions.</p>
        </Card>
      ) : (
        <LoadState state={state}>
          {(data) =>
            data.user ? (
              <AccountDetails data={data} user={data.user} reload={state.reload} />
            ) : (
              <Card className="border-bad">
                <h3 className="mb-1 font-semibold text-bad">No user found</h3>
                <p className="text-sm">No account matched “{data.query}”.</p>
              </Card>
            )
          }
        </LoadState>
      )}
    </>
  )
}

function LookupForm({ initial, onLookup }: { initial: string; onLookup: (value: string) => void }) {
  const [lookup, setLookup] = useState(initial)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onLookup(lookup.trim())
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <input
        aria-label="Username, user id, or email"
        className="min-w-72 flex-1"
        placeholder="username, user id, or email"
        value={lookup}
        onChange={(e) => setLookup(e.target.value)}
      />
      <Button type="submit">Lookup</Button>
    </form>
  )
}

function AccountDetails({ data, user, reload }: { data: AccountLookup; user: AccountUser; reload: () => void }) {
  const [flagOpen, setFlagOpen] = useState(false)
  const [banOpen, setBanOpen] = useState(false)
  const [unbanOpen, setUnbanOpen] = useState(false)
  const [notifyOpen, setNotifyOpen] = useState(false)

  const [flagAccount] = useAction(moderationApi.flagAccount, 'User flagged and notified.')
  const [banUser] = useAction(moderationApi.banUser, 'User banned and notified.')
  const [unbanUser] = useAction(moderationApi.unbanUser, 'User unbanned and notified.')
  const [sendNotification] = useAction(moderationApi.sendNotification, 'Notification sent.')

  const socials = SOCIAL_KEYS.map((key) => ({ key, value: user.socialLinks[key] })).filter((entry) => entry.value)
  const banned = Number(user.isBanned || 0) !== 0

  const postColumns: Column<AccountPost>[] = [
    {
      key: 'id',
      header: 'ID',
      render: (p) => (
        <Link className="text-accent hover:underline" to={`/review/posts/${encodeURIComponent(p.id)}`}>
          {shortId(p.id)}
        </Link>
      ),
    },
    { key: 'title', header: 'Title', render: (p) => p.title || 'Untitled post' },
    { key: 'status', header: 'Status', render: (p) => <StatusBadge status={p.status} /> },
    { key: 'type', header: 'Type', render: (p) => p.fileType || '—' },
    { key: 'views', header: 'Views', render: (p) => formatNumber(p.views ?? 0) },
    { key: 'created', header: 'Created', render: (p) => <span className="text-xs text-ink-2">{formatDate(p.created_at)}</span> },
  ]

  const promoColumns: Column<AccountPromo>[] = [
    { key: 'id', header: 'ID', render: (p) => shortId(p.id) },
    { key: 'title', header: 'Title', render: (p) => p.title || 'Untitled' },
    { key: 'type', header: 'Type', render: (p) => p.submissionType || '—' },
    { key: 'target', header: 'Target Post', render: (p) => p.targetPostId || '—' },
    { key: 'budget', header: 'Budget', render: (p) => formatNumber(p.budgetCredits ?? 0) },
    { key: 'status', header: 'Status', render: (p) => <StatusBadge status={p.status} /> },
    { key: 'created', header: 'Created', render: (p) => <span className="text-xs text-ink-2">{formatDate(p.created_at)}</span> },
  ]

  const flagColumns: Column<AccountFlag>[] = [
    { key: 'id', header: 'Flag ID', render: (f) => shortId(f.id) },
    { key: 'by', header: 'Flagged By', render: (f) => f.flaggedByName || f.flaggedBy || 'Unknown' },
    { key: 'reason', header: 'Reason', render: (f) => <StatusBadge status={f.reason} /> },
    { key: 'status', header: 'Status', render: (f) => <StatusBadge status={f.status} /> },
    { key: 'description', header: 'Description', className: 'max-w-sm whitespace-pre-wrap', render: (f) => f.description || '—' },
    { key: 'created', header: 'Created', render: (f) => <span className="text-xs text-ink-2">{formatDate(f.created_at)}</span> },
  ]

  const walletColumns: Column<WalletTransaction>[] = [
    { key: 'id', header: 'TX ID', render: (w) => shortId(w.id) },
    { key: 'type', header: 'Type', render: (w) => w.type || 'unknown' },
    { key: 'amount', header: 'Amount', render: (w) => formatNumber(w.amount ?? 0) },
    { key: 'balance', header: 'Balance After', render: (w) => formatNumber(w.balanceAfter ?? 0) },
    { key: 'description', header: 'Description', className: 'max-w-md whitespace-pre-wrap', render: (w) => w.description || '—' },
    { key: 'created', header: 'Created', render: (w) => <span className="text-xs text-ink-2">{formatDate(w.created_at)}</span> },
  ]

  return (
    <>
      <div className="grid gap-5 xl:grid-cols-2">
        <Card title="Account Data">
          <div className="flex items-start gap-3">
            {user.profilePicture && (
              <img
                src={user.profilePicture}
                alt="Profile"
                referrerPolicy="no-referrer"
                className="h-[72px] w-[72px] rounded-full border border-line bg-surface-2 object-cover"
                onError={(e) => (e.currentTarget.style.display = 'none')}
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="text-lg font-bold">{user.username || 'Unknown'}</div>
              <div className="text-sm text-ink-2">{user.email || '—'}</div>
              <div className="mt-1 font-mono text-xs text-ink-2">ID: {user.id}</div>
            </div>
          </div>
          {user.bannerUrl && (
            <img
              src={user.bannerUrl}
              alt="Banner"
              referrerPolicy="no-referrer"
              className="mt-3 max-h-36 w-full rounded-lg border border-line object-cover"
              onError={(e) => (e.currentTarget.style.display = 'none')}
            />
          )}
          <div className="mt-3 whitespace-pre-wrap text-sm">{user.bio || 'No bio'}</div>
          <div className="mt-3 grid gap-1 text-sm">
            {socials.length === 0 && <span className="text-xs text-ink-2">No social links</span>}
            {socials.map(({ key, value }) => (
              <div key={key}>
                <span className="capitalize text-ink-2">{key}:</span>{' '}
                {isHttpUrl(String(value)) ? (
                  <a className="text-accent hover:underline" href={String(value)} target="_blank" rel="noopener noreferrer">
                    {String(value)}
                  </a>
                ) : (
                  <span>{String(value)}</span>
                )}
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-1.5 border-t border-line pt-3 text-sm">
            <div>
              <span className="text-ink-2">Credits:</span> <strong>{formatNumber(user.credits ?? 0)}</strong>
            </div>
            <div>
              <span className="text-ink-2">Plan:</span> <strong>{user.accountPlan || 'free'}</strong>
            </div>
            <div>
              <span className="text-ink-2">Plan Expiry:</span> {formatDate(user.planExpiry)}
            </div>
            <div>
              <span className="text-ink-2">Creator Rating:</span> <strong>{user.creatorRating != null ? String(user.creatorRating) : '—'}</strong>
            </div>
            <div>
              <span className="text-ink-2">Banned:</span>{' '}
              {banned ? <strong className="text-bad">Yes</strong> : <strong className="text-good">No</strong>}
            </div>
            {user.banReason && (
              <div>
                <span className="text-ink-2">Ban reason:</span> {user.banReason}
              </div>
            )}
            {banned && (
              <div className="text-xs text-ink-2">
                Banned {formatDateTime(user.banDate)} · {user.banDuration ? `${user.banDuration} days` : 'Permanent'}
              </div>
            )}
          </div>
        </Card>

        <Card title="Admin Actions">
          <AccountUpdateForm key={`${user.id}|${user.accountPlan}|${user.planExpiry}|${user.creatorRating}`} user={user} reload={reload} />
          <div className="mt-3 grid gap-2 border-t border-line pt-3">
            <Button variant="outline" onClick={() => setFlagOpen(true)}>
              Manual Flag + Notify
            </Button>
            <Button variant="danger" onClick={() => setBanOpen(true)}>
              Set Ban + Notify
            </Button>
            <Button variant="outline" onClick={() => setUnbanOpen(true)}>
              Lift Ban + Notify
            </Button>
            <Button variant="outline" onClick={() => setNotifyOpen(true)}>
              Send Custom Notification
            </Button>
          </div>
        </Card>
      </div>

      <Card title={`Posts History (${data.posts.length})`}>
        <DataTable columns={postColumns} rows={data.posts} rowKey={(p) => p.id} empty="No posts found." />
      </Card>
      <Card title={`Ads Campaigns / Sponsorships (${data.promos.length})`}>
        <DataTable columns={promoColumns} rows={data.promos} rowKey={(p) => p.id} empty="No campaigns found." />
      </Card>
      <Card title={`User Flags (${data.userFlags.length})`}>
        <DataTable columns={flagColumns} rows={data.userFlags} rowKey={(f) => f.id} empty="No user flags." />
      </Card>
      <Card title={`Recent Wallet Transactions (${data.walletTransactions.length})`}>
        <DataTable columns={walletColumns} rows={data.walletTransactions} rowKey={(w) => w.id} empty="No wallet transactions found." />
      </Card>

      {flagOpen && (
        <FlagDialog
          onClose={() => setFlagOpen(false)}
          onSubmit={async (reason, description) => {
            const result = await flagAccount(user.id, reason, description)
            if (result) reload()
            return Boolean(result)
          }}
        />
      )}
      {banOpen && (
        <BanDialog
          title={`Ban ${user.username || user.id}`}
          defaultReason="Banned by account moderation"
          onClose={() => setBanOpen(false)}
          onSubmit={async (reason, durationDays) => {
            const result = await banUser(user.id, reason, durationDays)
            if (result) reload()
            return Boolean(result)
          }}
        />
      )}
      {unbanOpen && (
        <ConfirmDialog
          title="Lift ban"
          message={`Lift the ban on ${user.username || user.id}? They will be notified.`}
          confirmLabel="Lift ban"
          onClose={() => setUnbanOpen(false)}
          onConfirm={async () => {
            if (await unbanUser(user.id)) reload()
          }}
        />
      )}
      {notifyOpen && (
        <CustomNotificationDialog
          onClose={() => setNotifyOpen(false)}
          onSubmit={async (title, message) =>
            Boolean(await sendNotification({ target: user.id, title, message, priority: 'info', category: 'account', actionUrl: '/account' }))
          }
        />
      )}
    </>
  )
}

function AccountUpdateForm({ user, reload }: { user: AccountUser; reload: () => void }) {
  const initialExpiry = toLocalInput(user.planExpiry)
  const [credits, setCredits] = useState('')
  const [plan, setPlan] = useState(user.accountPlan || 'free')
  const [expiry, setExpiry] = useState(initialExpiry)
  const [rating, setRating] = useState(user.creatorRating != null ? String(user.creatorRating) : '')

  const [save, saving] = useAction(moderationApi.updateAccount, 'Account updated and user notified.')

  const plans: string[] = [...ACCOUNT_PLANS]
  if (!plans.includes(plan)) plans.push(plan)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const body: Record<string, string | boolean> = { setCredits: credits, accountPlan: plan, creatorRating: rating, notify: true }
    // Only send the expiry when edited so an untouched value isn't rewritten with minute precision.
    if (expiry !== initialExpiry) body.planExpiry = expiry ? new Date(expiry).toISOString() : ''
    if (await save(user.id, body)) {
      setCredits('')
      reload()
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 text-sm">
      <input type="number" min={0} aria-label="Set credits (absolute)" placeholder="Set credits (absolute)" value={credits} onChange={(e) => setCredits(e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <select aria-label="Account plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
          {plans.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <input type="datetime-local" aria-label="Plan expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
      </div>
      <input type="number" min={0} max={100} step={0.01} aria-label="Creator rating" placeholder="Creator rating" value={rating} onChange={(e) => setRating(e.target.value)} />
      <Button type="submit" busy={saving}>
        Save Account Updates
      </Button>
    </form>
  )
}
