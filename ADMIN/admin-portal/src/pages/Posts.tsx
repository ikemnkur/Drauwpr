import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { formatDate, formatNumber } from '../lib/format'
import { useApi } from '../lib/hooks'
import { PostFlagsTable, UserFlagsTable } from '../components/review/FlagTables'
import { ReviewStatus } from '../components/review/ReviewStatus'
import { Button, Card, DataTable, LoadState, PageTitle, Pagination, StatCard, Tabs, type Column } from '../components/ui'
import type { PostListItem, PostSortKey, PostsResponse } from '../types/review'

const STATUS_TABS = ['', 'pending', 'active', 'draft', 'dropped', 'expired', 'hidden', 'removed', 'boosted'].map((value) => ({
  value,
  label: value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : 'All',
}))
const TYPES = ['', 'image', 'video', 'audio', 'file', 'document', 'other']
const SORT_KEYS: PostSortKey[] = ['created_at', 'updated_at', 'title', 'views', 'status']

export default function Posts() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const type = params.get('type') ?? ''
  const search = params.get('search') ?? ''
  const rawSort = params.get('sort') ?? ''
  const sort: PostSortKey = SORT_KEYS.includes(rawSort as PostSortKey) ? (rawSort as PostSortKey) : 'created_at'
  const dir = params.get('dir') === 'asc' ? 'asc' : 'desc'
  const page = Math.max(parseInt(params.get('page') ?? '1', 10) || 1, 1)
  const [searchText, setSearchText] = useState(search)

  const state = useApi<PostsResponse>('/review/posts', { status, type, search, sort, dir, page })

  const update = (changes: Record<string, string | number>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value === '' || value === undefined) next.delete(key)
      else next.set(key, String(value))
    }
    setParams(next)
  }

  const applySearch = (event: FormEvent) => {
    event.preventDefault()
    update({ search: searchText.trim(), page: 1 })
  }

  const sortHeader = (key: PostSortKey, label: string) => (
    <button
      type="button"
      className="font-semibold uppercase tracking-wide hover:text-ink"
      aria-label={`Sort by ${label}`}
      onClick={() => update({ sort: key, dir: sort === key && dir === 'desc' ? 'asc' : 'desc', page: 1 })}
    >
      {label}
      {sort === key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}
    </button>
  )

  const columns: Column<PostListItem>[] = [
    {
      key: 'id',
      header: 'ID',
      render: (p) => (
        <Link to={`/review/posts/${encodeURIComponent(p.id)}`} className="font-mono text-xs text-accent hover:underline">
          {String(p.id || '').slice(0, 10)}…
        </Link>
      ),
    },
    {
      key: 'post',
      header: sortHeader('title', 'Post'),
      render: (p) => (
        <>
          <Link to={`/review/posts/${encodeURIComponent(p.id)}`} className="font-semibold hover:underline">
            {p.title || 'Untitled post'}
          </Link>
          <div className="mt-0.5 text-xs text-ink-2">{p.fileType || 'unknown type'}</div>
        </>
      ),
    },
    {
      key: 'creator',
      header: 'Creator',
      render: (p) => (
        <>
          {p.creatorName || p.creatorId || 'Unknown'}
          {p.creatorBanned ? <div className="text-xs text-bad">Banned</div> : null}
        </>
      ),
    },
    { key: 'status', header: sortHeader('status', 'Status'), render: (p) => <ReviewStatus status={p.status || 'unknown'} /> },
    { key: 'views', header: sortHeader('views', 'Views'), render: (p) => formatNumber(p.views ?? 0) },
    { key: 'flags', header: 'Post Flags', render: (p) => formatNumber(p.postFlagCount ?? 0) },
    { key: 'uflags', header: 'User Flags', render: (p) => formatNumber(p.creatorOpenFlagCount ?? 0) },
    { key: 'created', header: sortHeader('created_at', 'Created'), className: 'whitespace-nowrap text-xs text-ink-2', render: (p) => formatDate(p.created_at) },
    { key: 'vis', header: 'Visibility', render: (p) => (p.isPublic ? 'Public' : 'Private') },
  ]

  return (
    <>
      <PageTitle>🛡️ Post Moderation</PageTitle>
      <LoadState state={state}>
        {(data) => (
          <>
            <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Total Posts" value={formatNumber(data.counts.totalPosts)} />
              <StatCard label="Pending Posts" value={formatNumber(data.counts.pendingPosts)} tone="warn" />
              <StatCard label="Post Flags" value={formatNumber(data.counts.postFlags)} />
              <StatCard label="Open User Flags" value={formatNumber(data.counts.openUserFlags)} tone="bad" />
            </div>

            <Card title="Posts Queue">
              <Tabs tabs={STATUS_TABS} value={status} onChange={(value) => update({ status: value, page: 1 })} />
              <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="File type filter">
                {TYPES.map((value) => (
                  <Button
                    key={value || 'all'}
                    size="sm"
                    variant={type === value ? 'primary' : 'outline'}
                    aria-pressed={type === value}
                    onClick={() => update({ type: value, page: 1 })}
                  >
                    {value ? `${value.charAt(0).toUpperCase()}${value.slice(1)}` : 'All Types'}
                  </Button>
                ))}
              </div>
              <form className="mb-3 flex flex-wrap items-center gap-2" onSubmit={applySearch} role="search">
                <input
                  aria-label="Search posts"
                  className="min-w-60 flex-1"
                  placeholder="Search post ID, title, creator"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
                <Button type="submit">Search</Button>
                {search && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSearchText('')
                      update({ search: '', page: 1 })
                    }}
                  >
                    Clear
                  </Button>
                )}
              </form>
              <DataTable columns={columns} rows={data.posts} rowKey={(p) => p.id} empty="No posts found for this filter." />
              <Pagination total={data.total} limit={data.limit} offset={(data.page - 1) * data.limit} onChange={(offset) => update({ page: Math.floor(offset / data.limit) + 1 })} />
            </Card>

            <Card title="Recent Post Flags">
              <PostFlagsTable flags={data.postFlags} showPost onChanged={state.reload} />
            </Card>

            <Card title="User Flag Queue">
              <UserFlagsTable flags={data.userFlags} showTarget onChanged={state.reload} />
            </Card>
          </>
        )}
      </LoadState>
    </>
  )
}
