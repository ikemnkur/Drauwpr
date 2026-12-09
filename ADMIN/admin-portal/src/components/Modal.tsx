import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './ui'

export function Modal({ title, onClose, children, wide = false }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={`max-h-[90vh] w-full overflow-y-auto rounded-card border border-line bg-surface p-5 shadow-2xl ${wide ? 'max-w-3xl' : 'max-w-md'}`}>
        <h2 className="mb-4 text-lg font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  )
}

/**
 * Confirmation dialog for destructive actions. With `reasonLabel` it collects a required reason and
 * passes it to `onConfirm`. The dialog stays open while `onConfirm` runs and closes when it resolves.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  reasonLabel,
  reasonRequired = true,
  onConfirm,
  onClose,
}: {
  title: ReactNode
  message?: ReactNode
  confirmLabel?: string
  danger?: boolean
  reasonLabel?: string
  reasonRequired?: boolean
  onConfirm: (reason: string) => Promise<unknown> | unknown
  onClose: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => field.current?.focus(), [])

  const submit = async () => {
    setBusy(true)
    try {
      await onConfirm(reason.trim())
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={title} onClose={busy ? () => undefined : onClose}>
      {message && <div className="mb-4 text-sm text-ink-2">{message}</div>}
      {reasonLabel && (
        <label className="mb-4 block text-sm">
          {reasonLabel}
          <textarea ref={field} className="mt-1 min-h-20 w-full" value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} />
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} busy={busy} disabled={Boolean(reasonLabel && reasonRequired && !reason.trim())} onClick={submit}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  )
}
