import { useState } from 'react'
import { Modal } from '../Modal'
import { Button } from '../ui'

/** Replaces the legacy "Ban reason" / "Ban duration in days" prompts. `onSubmit` resolves true on success. */
export function BanDialog({
  title,
  defaultReason,
  onSubmit,
  onClose,
}: {
  title: string
  defaultReason: string
  onSubmit: (reason: string, durationDays: string) => Promise<boolean>
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const [durationDays, setDurationDays] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      if (await onSubmit(reason, durationDays)) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={busy ? () => undefined : onClose}>
      <form onSubmit={submit} className="grid gap-3 text-sm">
        <label className="grid gap-1">
          Ban reason
          <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={defaultReason} disabled={busy} autoFocus />
        </label>
        <label className="grid gap-1">
          Ban duration in days (blank = permanent)
          <input type="number" min={1} step={1} value={durationDays} onChange={(e) => setDurationDays(e.target.value)} disabled={busy} />
        </label>
        <p className="text-xs text-ink-2">The user is notified of the suspension. A blank reason uses “{defaultReason}”.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" busy={busy}>
            Ban user
          </Button>
        </div>
      </form>
    </Modal>
  )
}
