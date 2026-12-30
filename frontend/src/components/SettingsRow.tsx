import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { errorMessage } from '../services/form-helpers'

/** Which setting is open. Only one is at a time, and none can be left while one is saving. */
export function useSettingsRows() {
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The row just closed, whose button takes the focus back.
  const returnTo = useRef<string | null>(null)
  return {
    open,
    busy,
    setBusy,
    returnTo,
    show: (id: string) => {
      returnTo.current = null
      setOpen(id)
    },
    close: (id: string) => {
      returnTo.current = id
      setOpen((current) => (current === id ? null : current))
    },
  }
}

export type SettingsRows = ReturnType<typeof useSettingsRows>

export function useReturnFocus(rows: SettingsRows, id: string, button: RefObject<HTMLButtonElement>) {
  const { open, busy, returnTo } = rows
  useEffect(() => {
    // A disabled button cannot take the focus, so it waits for the save to finish.
    if (open === id || busy || returnTo.current !== id) return
    returnTo.current = null
    button.current?.focus()
  }, [open, busy, returnTo, id, button])
}

/** Runs a save from an open form, which stays open and says why if it fails. */
export function useSave(rows: SettingsRows, problem: (err: unknown) => string) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const save = async (action: () => Promise<void>) => {
    setSaving(true)
    rows.setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(problem(err))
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
  return (
    <div className="set-actions">
      <button type="submit" className="acct-btn" disabled={saving}>{submit}</button>
      <button type="button" className="acct-btn quiet" onClick={onCancel} disabled={saving}>Cancel</button>
    </div>
  )
}

/** A setting's current value with "Change", or its form in the same place. */
export function SettingsRow({ rows, id, label, value, shown, children }: {
  rows: SettingsRows
  id: string
  label: string
  /** The current value, to tell when a saved message no longer describes it. */
  value: string
  shown: ReactNode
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
          aria-label={`Change ${label.toLowerCase()}`}
          disabled={rows.busy}
          onClick={() => {
            setSaved(null)
            rows.show(id)
          }}
        >
          Change
        </button>
      </div>
      {saved && <SavedNote>{saved.message}</SavedNote>}
    </div>
  )
}
