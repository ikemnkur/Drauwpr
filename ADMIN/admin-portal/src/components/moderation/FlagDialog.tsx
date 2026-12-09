import { useState } from 'react'
import { Modal } from '../Modal'
import { Button } from '../ui'
import { FLAG_REASONS } from '../../types/moderation'

/** Replaces the legacy "Flag reason" / "Flag description" prompts. */
export function FlagDialog({ onSubmit, onClose }: { onSubmit: (reason: string, description: string) => Promise<boolean>; onClose: () => void }) {
  const [reason, setReason] = useState<string>('other')
  const [description, setDescription] = useState('Flagged by admin review')
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      if (await onSubmit(reason, description)) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Manual flag + notify" onClose={busy ? () => undefined : onClose}>
      <form onSubmit={submit} className="grid gap-3 text-sm">
        <label className="grid gap-1">
          Flag reason
          <select value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy}>
            {FLAG_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          Flag description
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} required disabled={busy} />
        </label>
        <p className="text-xs text-ink-2">The flag is recorded as actioned and the user is notified.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" busy={busy} disabled={!description.trim()}>
            Flag user
          </Button>
        </div>
      </form>
    </Modal>
  )
}
