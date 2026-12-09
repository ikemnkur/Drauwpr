import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { formatDateTime, formatNumber } from '../lib/format'
import { useAction, useApi } from '../lib/hooks'
import { Button, Card, EmptyState, KeyValue, LoadState, PageTitle, Tabs } from '../components/ui'
import { ReviewStatus } from '../components/review/ReviewStatus'
import { ZoomImage } from '../components/review/ZoomImage'
import { resolveAssetUrl } from '../components/review/assets'
import type { ActionResult, VerificationAction, VerificationSubmission, VerificationsResponse } from '../types/review'

const FILTERS = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'resubmission_requested', label: 'Needs Re-upload' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
]

const dash = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value))

function SubmissionCard({
  submission,
  index,
  assetBase,
  onReviewed,
}: {
  submission: VerificationSubmission
  index: number
  assetBase: string
  onReviewed: () => void
}) {
  const [notes, setNotes] = useState(submission.verificationDocsNotes ?? '')
  const [review, busy] = useAction(
    (action: VerificationAction) => api.post<ActionResult>(`/review/verification/${encodeURIComponent(submission.id)}/${action}`, { notes }),
    (result) => result.message || 'Saved',
  )

  const act = async (action: VerificationAction) => {
    if (await review(action)) onReviewed()
  }

  const label = submission.username || submission.email || 'user'
  const fullName = [submission.firstName, submission.lastName].filter(Boolean).join(' ').trim() || '—'

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-accent-2">Submission {index + 1}</h3>
          <div className="text-xl font-bold">{submission.username || 'Unknown user'}</div>
          <div className="text-sm text-ink-2">{dash(submission.email)}</div>
        </div>
        <div className="text-right">
          <div className="mb-1">
            <ReviewStatus status={submission.verificationDocsStatus} />
          </div>
          <div className="text-sm text-ink-2">Overall verification: {dash(submission.verification)}</div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-card border border-line bg-surface-2 p-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-accent-2">Profile Data</h4>
          <KeyValue
            items={[
              { label: 'Username', value: dash(submission.username) },
              { label: 'Name', value: fullName },
              { label: 'Email', value: dash(submission.email) },
              { label: 'Phone', value: dash(submission.phoneNumber) },
              { label: 'Birth Date', value: dash(submission.birthDate) },
            ]}
          />
        </div>
        <div className="rounded-card border border-line bg-surface-2 p-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-accent-2">Account</h4>
          <KeyValue
            items={[
              { label: 'User ID', value: dash(submission.id) },
              { label: 'Plan', value: submission.accountPlan || 'free' },
              { label: 'Credits', value: formatNumber(submission.credits ?? 0) },
              { label: 'Joined', value: formatDateTime(submission.createdAt) },
              { label: 'Updated', value: formatDateTime(submission.updatedAt) },
            ]}
          />
        </div>
        <div className="rounded-card border border-line bg-surface-2 p-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-accent-2">Review State</h4>
          <KeyValue
            items={[
              { label: 'Docs Status', value: submission.verificationDocsStatus || 'pending' },
              { label: 'Reviewed By', value: dash(submission.verificationDocsReviewedBy) },
              { label: 'Reviewed At', value: formatDateTime(submission.verificationDocsReviewedAt) },
            ]}
          />
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <ZoomImage title="Face Photo" src={resolveAssetUrl(submission.assets.facePath, assetBase)} alt={`Face photo for ${label}`} />
        <ZoomImage title="ID Photo" src={resolveAssetUrl(submission.assets.idPath, assetBase)} alt={`ID photo for ${label}`} />
      </div>

      <div className="mt-4 rounded-card border border-line bg-surface-2 p-4">
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-accent-2">Moderator Actions</h4>
        <textarea
          aria-label={`Review notes for ${label}`}
          rows={4}
          className="w-full resize-y"
          placeholder="Leave review notes for this submission…"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button busy={busy} onClick={() => act('approve')}>
            ✅ Approve Docs
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => act('resubmit')}>
            🔄 Request Re-upload
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => act('reject')}>
            ⛔ Reject
          </Button>
        </div>
      </div>
    </Card>
  )
}

export default function Verifications() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') || 'pending'
  const state = useApi<VerificationsResponse>('/review/verifications', { status })

  return (
    <>
      <PageTitle>🪪 ID & Photo Review</PageTitle>
      <Tabs tabs={FILTERS} value={status} onChange={(value) => setParams(value === 'pending' ? {} : { status: value })} />
      <LoadState state={state}>
        {(data) =>
          data.submissions.length === 0 ? (
            <EmptyState>No ID or face-photo uploads are waiting for review.</EmptyState>
          ) : (
            <>
              {data.submissions.map((submission, index) => (
                <SubmissionCard
                  key={`${submission.id}:${submission.verificationDocsStatus}:${submission.verificationDocsNotes ?? ''}`}
                  submission={submission}
                  index={index}
                  assetBase={data.assetBase}
                  onReviewed={state.reload}
                />
              ))}
            </>
          )
        }
      </LoadState>
    </>
  )
}
