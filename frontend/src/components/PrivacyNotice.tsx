import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { PrivacyChange } from '../data/privacy-change'
import { useDialogKeys } from '../hooks/useDialogKeys'
import { isNoticeWaiting, useIsNoticeWaiting } from '../hooks/useNoticeWait'
import { useHeldPlace } from '../hooks/usePlaceHold'
import { api } from '../services/api'
import { isNoticeDue, noteClosedHere, noticeText, wasClosedHere } from '../services/privacy-notice'
import { isViewingStudent } from '../services/session'
import type { AuthUser } from '../types'
import { PrivacyChangeTitle } from './PrivacyChangeTitle'
import './PrivacyNotice.css'

// The exam's start, results and review screens share its address. An exam being resumed has
// not held the student's place yet.
const NEVER_ON = /^\/(exam|admin\/view)(\/|$)/i
const OWN_CLASS = 'privacy-notice-dialog'
const OTHER_DIALOGS = `dialog[open], [role="dialog"]:not(dialog, .${OWN_CLASS}), [role="alertdialog"]`
const TYPED_IN = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

const isDialogOpen = () => document.querySelector(OTHER_DIALOGS) !== null
const isTyping = () => !!document.activeElement?.matches(TYPED_IN)

interface Props {
  change: PrivacyChange
  user: AuthUser
  /** Something else is in the way: content setup, or a login the server has yet to confirm. */
  wait: boolean
  /** The server has yet to confirm the login, so it can't be told anything. */
  unconfirmed: boolean
  onRecorded: (privacyNoticeDate: string) => void
}

export function PrivacyNotice({ change, user, wait, unconfirmed, onRecorded }: Props) {
  const { pathname } = useLocation()
  const held = useHeldPlace()
  const waiting = useIsNoticeWaiting()
  const busyPage = useBusyPage()
  // Where an exam or case study was, so that the pop-up doesn't cover its results.
  const heldAt = useRef<string | null>(null)
  const [open, setOpen] = useState(false)

  const record = () => {
    // A failure is sent again at a later open.
    api.closePrivacyNotice(change.effectiveOn)
      .then((saved) => onRecorded(saved.privacyNoticeDate))
      .catch(() => {})
  }

  // Closed here earlier, but the server never heard.
  useEffect(() => {
    if (unconfirmed || isViewingStudent() || !wasClosedHere(user.userId, change)) return
    if (user.privacyNoticeDate !== change.effectiveOn) record()
    // Once per open: not again when the answer or anything else changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.userId, unconfirmed])

  // Decided after the page's own effects have run, so it is not drawn over a screen that is
  // about to ask it to wait.
  useEffect(() => {
    if (held) heldAt.current = pathname
    else if (heldAt.current !== pathname) heldAt.current = null
    const allowed =
      !wait && !held && heldAt.current === null && !NEVER_ON.test(pathname) && !isViewingStudent() &&
      !isNoticeWaiting() && !isDialogOpen() && isNoticeDue(user, change)
    // Typing only holds back the opening.
    setOpen((shown) => allowed && (shown || !isTyping()))
  }, [wait, held, waiting, busyPage, pathname, user, change])

  if (!open) return null

  const close = () => {
    noteClosedHere(user.userId, change)
    setOpen(false)
    if (!unconfirmed) record()
  }

  return <NoticeDialog change={change} onClose={close} />
}

/** Whether a dialog or a field is in use. Changes to it are what call for a new decision. */
function useBusyPage(): boolean {
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const look = () => setBusy(isDialogOpen() || isTyping())
    // Between two fields, neither has the focus for a moment.
    const lookSoon = () => {
      clearTimeout(timer)
      timer = setTimeout(look)
    }
    look()
    const observer = new MutationObserver(look)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'role'] })
    document.addEventListener('focusin', lookSoon)
    document.addEventListener('focusout', lookSoon)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('focusin', lookSoon)
      document.removeEventListener('focusout', lookSoon)
    }
  }, [])
  return busy
}

function NoticeDialog({ change, onClose }: { change: PrivacyChange; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const id = useId()
  useDialogKeys(dialogRef, false, onClose)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    // Not a button: a Space or Enter meant for the page would dismiss the notice unread.
    headingRef.current?.focus()
    return () => { if (opener?.isConnected) opener.focus() }
  }, [])

  // Following a link closes it too, so that it is not on top of the next page.
  return (
    <div className="privacy-notice">
      <div ref={dialogRef} className={OWN_CLASS} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`}>
        <h2 ref={headingRef} id={`${id}-title`} tabIndex={-1}><PrivacyChangeTitle change={change} /></h2>
        <p id={`${id}-body`}>{noticeText(change)}</p>
        <div className="privacy-notice-links">
          <Link to="/privacy" className="privacy-notice-policy" onClick={onClose}>Read the privacy policy</Link>
          <div>
            <Link to="/settings" onClick={onClose}>Download my data</Link>
            <Link to="/settings" onClick={onClose}>Delete my account</Link>
          </div>
        </div>
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
