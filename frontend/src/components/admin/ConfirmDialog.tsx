import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

interface Props {
  title: string
  children: ReactNode
  confirmLabel: string
  /** Asks for an optional note, handed to `onConfirm`. */
  noteLabel?: string
  onConfirm: (note: string) => void
  onClose: () => void
}

/** Asks before an admin action. Cancel is the filled button and has focus, so it is the easy choice. */
export function ConfirmDialog({ title, children, confirmLabel, noteLabel, onConfirm, onClose }: Props) {
  const [note, setNote] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    dialogRef.current?.showModal()
    cancelRef.current?.focus()
  }, [])

  // Closing before acting puts focus back on the button that asked.
  const close = () => dialogRef.current?.close()

  return (
    <dialog
      ref={dialogRef}
      className="correct-dialog confirm-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onClose={onClose}
    >
      <h3 id={`${id}-title`}>{title}</h3>
      <p id={`${id}-body`}>{children}</p>
      {noteLabel && (
        <label>
          {noteLabel}
          <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} />
        </label>
      )}
      <div className="confirm-actions">
        <button ref={cancelRef} type="button" className="adm-btn filled" onClick={close}>Cancel</button>
        <button type="button" className="adm-btn red" onClick={() => { close(); onConfirm(note) }}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
