import { useState } from 'react'
import { Modal } from '../Modal'
import { Button } from '../ui'

/** Ban prompt (reason + optional duration in days, blank = permanent) used from the post moderation pages. */
export function BanUserModal({
  title,
  defaultReason,
  onConfirm,
  onClose,
}: {
  title: string
  defaultReason: string
  onConfirm: (reason: string, durationDays: string) => Promise<unknown> | unknown
  onClose: () => void
}) {
  const [reason, setReason] = useState(defaultReason)
  const [durationDays, setDurationDays] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    try {
      await onConfirm(reason.trim(), durationDays.trim())
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={busy ? () => undefined : onClose}>
      <label className="mb-3 block text-sm">
        Ban reason
        <input className="mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} />
      </label>
      <label className="mb-4 block text-sm">
        Ban duration days (blank = permanent)
        <input
          className="mt-1 w-full"
          type="number"
          min={1}
          inputMode="numeric"
          value={durationDays}
          onChange={(e) => setDurationDays(e.target.value)}
          disabled={busy}
        />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="danger" busy={busy} onClick={submit}>
          Ban user
        </Button>
      </div>
    </Modal>
  )
}
