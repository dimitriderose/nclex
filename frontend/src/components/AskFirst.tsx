import { useEffect, useId, useRef } from 'react'
import { useDialogKeys } from '../hooks/useDialogKeys'
import './AskFirst.css'

interface AskFirstProps {
  title: string
  body: string
  onStay: () => void
  onLeave: () => void
}

/** Asks before something is left. Staying is the easy choice: it has focus, and Escape picks it. */
export function AskFirst({ title, body, onStay, onLeave }: AskFirstProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const stayRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  useDialogKeys(dialogRef, false, onStay)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    stayRef.current?.focus()
    return () => { if (opener?.isConnected) opener.focus() }
  }, [])

  return (
    <div className="ask-first">
      <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}>
        <h2 id={`${id}-title`}>{title}</h2>
        <p id={`${id}-body`}>{body}</p>
        <div className="ask-first-actions">
          <button ref={stayRef} type="button" className="ask-stay" onClick={onStay}>Stay</button>
          <button type="button" className="ask-leave" onClick={onLeave}>Leave</button>
        </div>
      </div>
    </div>
  )
}
