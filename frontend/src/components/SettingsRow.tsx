import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useConnection } from '../hooks/useConnection'
import { useProblem } from '../hooks/useProblem'
import { errorMessage } from '../services/form-helpers'

/** Which setting is open. Only one is at a time, and none can be left while one is saving. */
export function useSettingsRows() {
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Whatever needs the server can't be used meanwhile.
  const away = useConnection() !== 'online'
  // The row just closed, whose button takes the focus back.
  const returnTo = useRef<string | null>(null)
  // What was typed and not saved, by row, kept for the visit. Never a password.
  const drafts = useRef(new Map<string, string>())
  return {
    open,
    busy,
    away,
    setBusy,
    returnTo,
    drafts,
    show: (id: string) => {
      returnTo.current = null
      setOpen(id)
    },
    // Saved or cancelled, so its draft goes too. Opening another row keeps it.
    close: (id: string) => {
      drafts.current.delete(id)
      returnTo.current = id
      setOpen((current) => (current === id ? null : current))
    },
  }
}

export type SettingsRows = ReturnType<typeof useSettingsRows>

/** A field that shows what was typed here before, if the row was left without saving or cancelling. */
export function useDraft(rows: SettingsRows, id: string, saved: string) {
  const { drafts } = rows
  const [value, setValue] = useState(() => drafts.current.get(id) ?? saved)
  const type = (next: string) => {
    setValue(next)
    if (next === saved) drafts.current.delete(id)
    else drafts.current.set(id, next)
  }
  // The last one follows a change to the saved value, which is not something typed.
  return [value, type, setValue] as const
}

export function useReturnFocus(rows: SettingsRows, id: string, button: RefObject<HTMLButtonElement>) {
  const { open, returnTo } = rows
  const busy = rows.busy || rows.away
  useEffect(() => {
    // A disabled button cannot take the focus, so it waits for the save to finish.
    if (open === id || busy || returnTo.current !== id) return
    returnTo.current = null
    // Unless something else has taken it in the meantime.
    if (!document.activeElement || document.activeElement === document.body) button.current?.focus()
  }, [open, busy, returnTo, id, button])
}

/** Runs a save from an open form, which stays open and says why if it fails. */
export function useSave(rows: SettingsRows, problem: (err: unknown) => string) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useProblem()
  const save = async (action: () => Promise<void>) => {
    setSaving(true)
    rows.setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(problem(err), err)
    } finally {
      setSaving(false)
      rows.setBusy(false)
    }
  }
  return { saving, error, setError, save }
}

export const orElse = (fallback: string) => (err: unknown) => errorMessage(err, fallback)

export function SavedNote({ children }: { children: ReactNode }) {
  return (
    <p className="set-saved" role="status">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 13l4 4L19 7" />
      </svg>
      <span>{children}</span>
    </p>
  )
}

export function FormActions({ submit, saving, onCancel }: { submit: string; saving: boolean; onCancel: () => void }) {
  const away = useConnection() !== 'online'
  return (
    <div className="set-actions">
      <button type="submit" className="acct-btn" disabled={saving || away}>{submit}</button>
      <button type="button" className="acct-btn quiet" onClick={onCancel} disabled={saving}>Cancel</button>
    </div>
  )
}

/** A setting's current value with "Change", or its form in the same place. */
export function SettingsRow({ rows, id, label, value, shown, action, children }: {
  rows: SettingsRows
  id: string
  label: string
  /** The current value, to tell when a saved message no longer describes it. */
  value: string
  shown: ReactNode
  /** The button's words, where "Change" would not say enough. */
  action?: string
  /** The form. `done` closes it and says `message` at the row. */
  children: (done: (value: string, message: ReactNode) => void, cancel: () => void) => ReactNode
}) {
  const [saved, setSaved] = useState<{ value: string; message: ReactNode } | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  useReturnFocus(rows, id, button)

  // The value can change from outside: a late answer from the server, or another tab.
  const [shownFor, setShownFor] = useState(value)
  if (value !== shownFor) {
    setShownFor(value)
    if (saved && value !== saved.value) setSaved(null)
  }

  if (rows.open === id) {
    return (
      <div className="set-open">
        <h4>{label}</h4>
        {children(
          (next, message) => {
            setSaved({ value: next, message })
            rows.close(id)
          },
          () => rows.close(id),
        )}
      </div>
    )
  }

  return (
    <div className="set-item">
      <div className="set-row">
        <div className="set-value">
          <span>{label}</span>
          <strong>{shown}</strong>
        </div>
        <button
          type="button"
          className="acct-link"
          ref={button}
          aria-label={action ? undefined : `Change ${label.toLowerCase()}`}
          disabled={rows.busy || rows.away}
          onClick={() => {
            setSaved(null)
            rows.show(id)
          }}
        >
          {action ?? 'Change'}
        </button>
      </div>
      {saved && <SavedNote>{saved.message}</SavedNote>}
    </div>
  )
}
