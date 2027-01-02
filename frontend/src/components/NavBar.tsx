import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { SyncStatusIndicator } from './OfflineBanner'
import type { PlaceHold } from '../hooks/usePlaceHold'
import { useDueCount } from '../hooks/useDueCount'
import { useWaitingCount } from '../services/waiting-accounts'
import type { AuthUser } from '../types'
import './NavBar.css'

const PLACES = [
  {
    label: 'Today',
    to: '/',
    paths: [],
    icon: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
  },
  {
    label: 'Practice',
    to: '/practice',
    paths: ['/practice', '/ngn', '/exam', '/voice'],
    icon: 'M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5zM15 5l4 4',
  },
  {
    label: 'Study',
    to: '/library',
    paths: ['/library', '/guides', '/plan'],
    icon: 'M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14',
  },
  {
    label: 'Review',
    to: '/review',
    paths: ['/review'],
    icon: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5',
  },
  { label: 'Progress', to: '/progress', paths: ['/progress'], icon: 'M5 20v-8M12 20V4M19 20v-5' },
] as const

const HELD_TITLES: Record<PlaceHold, string> = {
  'exam-in-progress': 'Practice exam',
  'case-in-progress': 'Case study',
}

function Icon({ path, size = 22 }: { path: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

function Brand() {
  return (
    <>
      <span className="nav-logo">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </span>
      <span className="nav-name">NCLEX Trainer</span>
    </>
  )
}

interface NavBarProps {
  user: AuthUser
  /** The address counts as this one: "/" with a practice link is Practice. */
  current: string
  /** Set during an exam or case, when the bar is only the logo and Leave. */
  held: PlaceHold | null
  /** The logo or Leave was pressed during an exam or case. */
  onAsk: (to: 'today' | 'start') => void
  onLogout: () => void
}

export function NavBar({ user, current, held, onAsk, onLogout }: NavBarProps) {
  const due = useDueCount(current)

  return (
    <nav className={`main-nav${held ? ' holding' : ''}`} aria-label="Main">
      {held ? (
        <button type="button" className="nav-brand" aria-label="NCLEX Trainer, home" onClick={() => onAsk('today')}>
          <Brand />
        </button>
      ) : (
        <Link to="/" className="nav-brand" aria-label="NCLEX Trainer, home">
          <Brand />
        </Link>
      )}
      {held && <span className="nav-held-title">{HELD_TITLES[held]}</span>}
      {!held && (
        <ul className="nav-places">
          {PLACES.map(({ label, to, paths, icon }) => {
            const active = to === '/'
              ? current === '/'
              : paths.some((path) => current === path || current.startsWith(`${path}/`))
            const count = label === 'Review' && due > 0 ? due : 0
            return (
              <li key={label}>
                <Link
                  to={to}
                  className={active ? 'nav-place active' : 'nav-place'}
                  aria-current={active ? 'page' : undefined}
                  aria-label={count ? `${label}, ${count} due` : undefined}
                >
                  <span className="nav-icon">
                    <Icon path={icon} />
                  </span>
                  {label}
                  {count > 0 && <span className="nav-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <div className="nav-end">
        <SyncStatusIndicator held={!!held} />
        {held ? (
          <button type="button" className="nav-leave" onClick={() => onAsk('start')}>Leave</button>
        ) : (
          <AccountMenu user={user} current={current} onLogout={onLogout} />
        )}
      </div>
    </nav>
  )
}

function AccountMenu({ user, current, onLogout }: { user: AuthUser; current: string; onLogout: () => void }) {
  const waiting = useWaitingCount(user.role === 'ADMIN', current)
  const waitingWords = waiting ? `, ${waiting} waiting for approval` : ''
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const location = useLocation()
  const name = user.displayName || user.email

  // The key changes on Back, and on a link to the current page too. A link in the menu goes
  // with it, so focus returns to the button.
  // A layout effect, as a plain one can first run after an early click and close the menu again.
  useLayoutEffect(() => {
    if (rootRef.current?.querySelector('.account-menu')?.contains(document.activeElement)) buttonRef.current?.focus()
    setOpen(false)
  }, [location.key])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    // Not click: iOS sends none to the document for a tap on plain content.
    const onPointerDown = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  return (
    <div
      ref={rootRef}
      className="account"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="account-button"
        aria-label={`Account: ${name}${waitingWords}`}
        aria-expanded={open}
        aria-controls="account-menu"
        onClick={() => setOpen(!open)}
      >
        {name.charAt(0).toUpperCase()}
        {waiting > 0 && <span className="account-count" aria-hidden="true">{waiting > 99 ? '99+' : waiting}</span>}
      </button>
      {open && (
        <div id="account-menu" className="account-menu">
          <div className="account-who">
            {user.displayName && <strong>{user.displayName}</strong>}
            <span>{user.email}</span>
          </div>
          <Link to="/settings" aria-current={location.pathname === '/settings' ? 'page' : undefined}>
            <Icon size={21} path="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 9a3 3 0 1 0 .01 0" />
            Settings
          </Link>
          {user.role === 'ADMIN' && (
            <Link
              to="/admin"
              aria-current={location.pathname.startsWith('/admin') ? 'page' : undefined}
              aria-label={waiting ? `Admin${waitingWords}` : undefined}
            >
              <Icon size={21} path="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z" />
              Admin
              {waiting > 0 && <span className="menu-count" aria-hidden="true">{waiting > 99 ? '99+' : waiting}</span>}
            </Link>
          )}
          <button type="button" onClick={onLogout}>
            <Icon size={21} path="M10 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M15 8l4 4-4 4M19 12H9" />
            Log out
          </button>
        </div>
      )}
    </div>
  )
}
