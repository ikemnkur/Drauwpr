import { useState } from 'react'
import { Modal } from '../Modal'
import { Button } from '../ui'

/** Replaces the legacy "Notification title" / "Notification message" prompts on the account page. */
export function CustomNotificationDialog({ onSubmit, onClose }: { onSubmit: (title: string, message: string) => Promise<boolean>; onClose: () => void }) {
  const [title, setTitle] = useState('Account update')
  const [message, setMessage] = useState('Your account was updated by an admin.')
  const [busy, setBusy] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      if (await onSubmit(title, message)) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Send custom notification" onClose={busy ? () => undefined : onClose}>
      <form onSubmit={submit} className="grid gap-3 text-sm">
        <label className="grid gap-1">
          Notification title
          <input value={title} onChange={(e) => setTitle(e.target.value)} required disabled={busy} />
        </label>
        <label className="grid gap-1">
          Notification message
          <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} required disabled={busy} />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" busy={busy} disabled={!title.trim() || !message.trim()}>
            Send
          </Button>
        </div>
      </form>
    </Modal>
  )
}
