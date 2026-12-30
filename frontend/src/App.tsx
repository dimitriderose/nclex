import { Routes, Route, Navigate, Link, useLocation, useSearchParams } from 'react-router-dom'
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import { api, ApiError } from './services/api'
import { contentSetup } from './services/content-setup'
import { logger } from './services/logger'
import {
  clearPlannedProgress,
  clearUserStudyData,
  getStudyDataUser,
  onOtherStudentSignIn,
  SAVED_LOGIN_KEY,
  setStudyDataUser,
} from './services/user-study-data'
import {
  endSession,
  onPasswordChangeRequired,
  onSessionEnded,
  resendPendingLogout,
  watchForLoginChange,
} from './services/session'
import { clearSavedLogin, loadSavedLogin, saveLogin } from './services/saved-login'
import { isSignedInAs, syncQueue } from './services/sync-queue'
import { emailPrefix, initialPracticeType } from './services/form-helpers'
import {
  hasUsedPasskey,
  isPasskeyCancelled,
  isPasskeySupported,
  shouldOfferPasskey,
  signInWithPasskey,
} from './services/passkeys'
import type { SetupProgress } from './services/content-setup'
import type { AccountDeletion, AuthUser } from './types'
import { OfflineBanner, SyncStatusIndicator } from './components/OfflineBanner'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useIsPlaceHeld } from './hooks/usePlaceHold'
import { AddPasskeyPrompt } from './components/AddPasskeyPrompt'
import { PracticePage } from './pages/PracticePage'
import { TodayPage } from './pages/TodayPage'
import { StudyPlanPage } from './pages/StudyPlanPage'
import { NGNCasePage } from './pages/NGNCasePage'
import { ReviewPage } from './pages/ReviewPage'
import { ProgressPage } from './pages/ProgressPage'
import { VoicePage } from './pages/VoicePage'
import { AdminDashboard } from './pages/AdminDashboard'
import { AdminViewPage } from './pages/AdminViewPage'
import { NewPasswordPage } from './pages/NewPasswordPage'
import { ExamPage } from './pages/ExamPage'
import { LibraryPage } from './pages/LibraryPage'
import { GuidesPage } from './pages/GuidesPage'
import { GuidePage } from './pages/GuidePage'
import { SettingsPage } from './pages/SettingsPage'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { CancelDeletionPage } from './pages/CancelDeletionPage'
import { AccountDeletedPage } from './pages/AccountDeletedPage'

// How long startup waits for the server before opening with the saved login.
const STARTUP_WAIT_MS = 5_000
const RECHECK_MS = 30_000
const PASSKEY_OFFLINE = 'Passkey login requires internet. Please connect to sign in.'
const PASSKEY_FAILED = 'Could not sign in with that passkey.'

function isUnreachable(err: unknown): boolean {
  const { name, status = 0 } = (err ?? {}) as { name?: string; status?: number }
  // Not JSON: a Wi-Fi sign-in page answered instead of the server.
  return err instanceof TypeError || err instanceof SyntaxError || name === 'AbortError' || status >= 500
}

// With a temporary password, the login is not saved: offline, nothing could be changed, and
// the app must not open around the change.
function rememberLogin(user: AuthUser): void {
  if (user.mustChangePassword) clearSavedLogin()
  else saveLogin(user)
}

function App() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [setupProgress, setSetupProgress] = useState<SetupProgress | null>(null)
  const [setupDone, setSetupDone] = useState(false)
  const [deletion, setDeletion] = useState<AccountDeletion | null>(null)
  const [sessionEnded, setSessionEnded] = useState(false)

  // Opened with the saved login, which the server has yet to confirm.
  const [unconfirmed, setUnconfirmed] = useState(false)

  // The password just signed in with, while a passkey is offered. Held in memory only.
  const [passkeyOffer, setPasskeyOffer] = useState<string | null>(null)

  // Changes to the profile made since sign-in, here or in another tab. An answer from the
  // server may have been sent before them.
  const profileChanges = useRef<Partial<AuthUser>>({})

  // The study data's student is set before the next render: the effects of signed-in
  // components run before App's own.
  const changeUser = useCallback((next: AuthUser | null, freshSignIn = false) => {
    setStudyDataUser(next?.userId ?? null, freshSignIn)
    profileChanges.current = {}
    setPasskeyOffer(null)
    setUser(next)
    setUnconfirmed(false)
  }, [])

  // Only while signed in, so a late 401 after a logout says nothing. A layout effect, as a
  // session that ends between the first paint and a plain effect would go unnoticed.
  useLayoutEffect(() => {
    if (!user) return
    const unsubscribe = onSessionEnded(() => {
      clearSavedLogin(user.userId)
      changeUser(null)
      setSessionEnded(true)
    })
    const unwatch = onOtherStudentSignIn(endSession)
    // An admin reset the password while this student was signed in.
    const unrequire = onPasswordChangeRequired(() => {
      clearSavedLogin(user.userId)
      setPasskeyOffer(null)
      setUser((current) => current && { ...current, mustChangePassword: true })
    })
    return () => {
      unsubscribe()
      unwatch()
      unrequire()
    }
  }, [user, changeUser])

  useEffect(() => {
    window.addEventListener('online', resendPendingLogout)
    return () => window.removeEventListener('online', resendPendingLogout)
  }, [])

  // A change made in Settings. Ignored if that student has signed out meanwhile.
  const updateUser = useCallback((userId: string, changes: Partial<AuthUser>) => {
    setUser((current) => {
      if (current?.userId !== userId) return current
      profileChanges.current = { ...profileChanges.current, ...changes }
      const next = { ...current, ...changes }
      saveLogin(next)
      return next
    })
  }, [])

  // The server has confirmed the login the app was opened with.
  const confirmLogin = useCallback((confirmed: AuthUser) => {
    // The saved copy may be out of date, e.g. after a change on another device. An updater,
    // so that it runs after any change still waiting to be applied.
    setUser(() => {
      const next = { ...confirmed, ...profileChanges.current }
      rememberLogin(next)
      return next
    })
    setUnconfirmed(false)
    // The browser may have been online all along, with no event to start a sync.
    if (!confirmed.mustChangePassword) syncQueue.flush().catch(() => {})
  }, [])

  // Another tab of this student saved a change. Signing in and out is not decided here, and
  // nothing is saved back: the tabs would keep answering each other.
  useEffect(() => {
    if (!user) return
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SAVED_LOGIN_KEY) return
      const saved = loadSavedLogin()
      if (saved?.userId !== user.userId) return
      const { email, displayName, questionMode } = saved
      const changes: Partial<AuthUser> = {
        email,
        ...(displayName !== undefined && { displayName }),
        ...(questionMode && { questionMode }),
      }
      setUser((current) => {
        if (current?.userId !== saved.userId) return current
        profileChanges.current = { ...profileChanges.current, ...changes }
        return { ...current, ...changes }
      })
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [user])

  useEffect(() => {
    // Set once the app has opened, so that only a definite late answer still counts.
    let opened = false
    let unmounted = false
    // Set when the timer opened the app with the saved login, before the server answered.
    let early: { userId: string; loginChanged: () => boolean } | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const open = () => {
      opened = true
      clearTimeout(timer)
      setLoading(false)
    }
    // Read again each time, as another tab may have logged out meanwhile.
    const openSaved = () => {
      const saved = loadSavedLogin()
      if (saved) {
        changeUser(saved)
        setUnconfirmed(true)
      }
      open()
      return saved
    }
    const applyLate = (data: Record<string, unknown>) => {
      if (!early || unmounted || early.loginChanged() || getStudyDataUser() !== early.userId) return
      if (data.authenticated && data.userId === early.userId) confirmLogin(data as unknown as AuthUser)
      else if (data.authenticated || !data.renewable) endSession()
    }
    if (loadSavedLogin()) {
      if (!navigator.onLine) {
        openSaved()
        return
      }
      timer = setTimeout(() => {
        const saved = openSaved()
        if (saved) early = { userId: saved.userId, loginChanged: watchForLoginChange() }
      }, STARTUP_WAIT_MS)
    }
    api.getMe()
      .then((data) => {
        if (opened) return applyLate(data)
        if (data.authenticated) {
          changeUser(data as unknown as AuthUser)
          rememberLogin(data as unknown as AuthUser)
        } else if (data.renewable) {
          // The login could not be renewed because the server could not be reached.
          openSaved()
          return
        } else {
          clearSavedLogin()
        }
        open()
      })
      .catch((err) => {
        if (opened) return
        if (isUnreachable(err)) openSaved()
        else open()
      })
    return () => {
      opened = true
      unmounted = true
      clearTimeout(timer)
    }
  }, [changeUser, confirmLogin])

  // isSignedInAs ends the session itself if someone else or nobody is signed in.
  useEffect(() => {
    if (!user || !unconfirmed) return
    let stopped = false
    const recheck = async () => {
      const confirmed = await isSignedInAs(user.userId)
      if (confirmed && !stopped) confirmLogin(confirmed)
    }
    const timer = setInterval(() => { if (navigator.onLine) recheck() }, RECHECK_MS)
    window.addEventListener('online', recheck)
    return () => {
      stopped = true
      clearInterval(timer)
      window.removeEventListener('online', recheck)
    }
  }, [user, unconfirmed, confirmLogin])

  // Run content setup after login
  useEffect(() => {
    if (user && !user.mustChangePassword && !setupDone && !unconfirmed) {
      if (contentSetup.needsSetup()) {
        const finish = () => {
          setSetupDone(true)
          setSetupProgress(null)
        }
        contentSetup.runFullSetup((progress) => {
          setSetupProgress(progress)
          if (progress.phase === 'complete') finish()
        })?.catch((err) => {
          // Full or blocked storage. The app still works, and the next start tries again.
          logger.warn('Content setup failed', { error: String(err) })
          finish()
        })
      } else {
        setSetupDone(true)
      }
    }
  }, [user, setupDone, unconfirmed])

  const logOut = () => {
    // A failed logout is sent again when back online, or at the next start.
    api.logout().catch(() => {})
    clearPlannedProgress()
    clearSavedLogin()
    changeUser(null)
  }

  if (loading) {
    return <div className="loading">Loading...</div>
  }

  const mustChangePassword = !!user?.mustChangePassword

  return (
    <ErrorBoundary>
      <div className="app">
        {/* The banner sends what is queued, which waits for the new password. */}
        {!mustChangePassword && <OfflineBanner />}
        {/* Replaces the routes: with no user, /settings would redirect straight to /login. */}
        {deletion ? (
          <AccountDeletedPage deletion={deletion} onDone={() => setDeletion(null)} />
        ) : user && !mustChangePassword && passkeyOffer !== null ? (
          // In place of the routes, so that Back cannot bring up the login form.
          <AddPasskeyPrompt password={passkeyOffer} onDone={() => setPasskeyOffer(null)} />
        ) : (
          // One set of routes with or without a temporary password, so that a page opened
          // from an emailed link is not remounted when that changes.
          <Routes>
            {!mustChangePassword && (
              <Route
                path="/login"
                element={
                  user ? <Navigate to="/" /> : (
                    <LoginPage
                      sessionEnded={sessionEnded}
                      onLogin={(signedIn, offerPassword) => {
                        setSessionEnded(false)
                        changeUser(signedIn, true)
                        // After changeUser, which clears any earlier offer.
                        // Not for a temporary password, which is about to be replaced.
                        setPasskeyOffer(signedIn.mustChangePassword ? null : offerPassword ?? null)
                        rememberLogin(signedIn)
                      }}
                    />
                  )
                }
              />
            )}
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage onReset={() => { clearSavedLogin(); changeUser(null); setSessionEnded(false) }} />} />
            <Route path="/cancel-deletion" element={<CancelDeletionPage />} />
            <Route
              path="/*"
              element={
                user?.mustChangePassword ? (
                  <NewPasswordPage
                    email={user.email}
                    onChanged={() => updateUser(user.userId, { mustChangePassword: false })}
                    onLogout={logOut}
                  />
                ) : user ? (
                  <AuthenticatedApp
                    user={user}
                    onUserChanged={(changes) => updateUser(user.userId, changes)}
                    onLogout={logOut}
                    onAccountDeleted={(result) => {
                      clearUserStudyData(user.userId)
                      clearSavedLogin()
                      setDeletion(result)
                      changeUser(null)
                      setSessionEnded(false)
                    }}
                    setupProgress={setupProgress}
                    setupDone={setupDone}
                  />
                ) : (
                  <Navigate to="/login" />
                )
              }
            />
          </Routes>
        )}
      </div>
    </ErrorBoundary>
  )
}

function AuthenticatedApp({
  user,
  onUserChanged,
  onLogout,
  onAccountDeleted,
  setupProgress,
  setupDone,
}: {
  user: AuthUser
  onUserChanged: (changes: Partial<AuthUser>) => void
  onLogout: () => void
  onAccountDeleted: (deletion: AccountDeletion) => void
  setupProgress: SetupProgress | null
  setupDone: boolean
}) {
  const location = useLocation()
  const isAdmin = user.role === 'ADMIN'
  // A case study or exam is under way, so a stray tap on the app's name must not leave it.
  const placeHeld = useIsPlaceHeld()
  // Small screens only: the stylesheet shows the links in the bar on wide ones.
  const [menuOpen, setMenuOpen] = useState(false)
  const navRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  // The button that opened the menu, to give focus back to.
  const openerRef = useRef<HTMLButtonElement | null>(null)

  // Decided once, as the app opens or the student signs in, so the Practice link still works.
  const [startOnCases, setStartOnCases] = useState(
    () => user.questionMode === 'NGN' && location.pathname === '/' && !practiceLink(location.search).isLink
  )
  useEffect(() => {
    if (location.pathname !== '/') setStartOnCases(false)
  }, [location.pathname])

  // The key changes on Back, and on a link to the current page too.
  useEffect(() => { setMenuOpen(false) }, [location.key])

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenuOpen(false)
      openerRef.current?.focus()
    }
    // Not click: iOS sends none to the document for a tap on plain content.
    const onPointerDown = (e: Event) => {
      if (!navRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [menuOpen])

  const toggleMenu = (opener: HTMLButtonElement | null) => {
    openerRef.current = opener
    setMenuOpen(!menuOpen)
  }

  // "/" with a practice link is Practice, not Today.
  const current = location.pathname === '/' && practiceLink(location.search).isLink ? '/practice' : location.pathname
  const isActive = (path: string) => current === path || (path !== '/' && current.startsWith(path))
  const linkClass = (base: string, path: string) => `${base}${isActive(path) ? ' active' : ''}`
  const isTab = (path: string) => TABS.some((tab) => tab.path === path)

  const navItems = [
    { path: '/', label: 'Today' },
    { path: '/practice', label: 'Practice' },
    { path: '/plan', label: 'Study Plan' },
    { path: '/ngn', label: 'NGN Cases' },
    { path: '/review', label: 'Review' },
    { path: '/progress', label: 'Progress' },
    { path: '/voice', label: 'Voice' },
    { path: '/exam', label: 'Exam' },
    { path: '/library', label: 'Library' },
    { path: '/guides', label: 'Guides' },
    ...(isAdmin ? [{ path: '/admin', label: 'Admin' }] : []),
  ]
  // The page is one that only the menu links to.
  const inMore = [...navItems.map((item) => item.path), '/settings'].some((path) => !isTab(path) && isActive(path))

  return (
    <>
      <nav
        ref={navRef}
        className={`main-nav${menuOpen ? ' open' : ''}`}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setMenuOpen(false)
        }}
      >
        {placeHeld ? (
          <div className="nav-brand">NCLEX Trainer v5</div>
        ) : (
          <Link to="/" className="nav-brand" aria-label="NCLEX Trainer v5, home">NCLEX Trainer v5</Link>
        )}
        <SyncStatusIndicator />
        <button
          ref={toggleRef}
          type="button"
          className="nav-toggle"
          aria-expanded={menuOpen}
          aria-controls="nav-menu"
          onClick={() => toggleMenu(toggleRef.current)}
        >
          Menu
        </button>
        <div id="nav-menu" className="nav-menu">
          <div className="nav-links">
            {navItems.map((item) => (
              <Link
                key={item.path}
                to={item.path}
                className={linkClass(isTab(item.path) ? 'nav-link in-tabs' : 'nav-link', item.path)}
                aria-current={isActive(item.path) ? 'page' : undefined}
              >
                {item.label}
              </Link>
            ))}
          </div>
          <div className="nav-right">
            <span className="nav-email" title={user.email}>{user.displayName || user.email}</span>
            <Link to="/settings" className={`nav-link${location.pathname === '/settings' ? ' active' : ''}`}>
              Settings
            </Link>
            <button className="nav-logout" onClick={onLogout}>Logout</button>
          </div>
        </div>
        {/* Phones only, where it stands in for the Menu button. Inside the nav, so that the menu stays open for presses here. */}
        <div className="tab-bar">
          {TABS.map(({ path, label, icon }) => (
            <Link key={path} to={path} className={linkClass('tab', path)} aria-current={isActive(path) ? 'page' : undefined}>
              <TabIcon path={icon} />
              {label}
            </Link>
          ))}
          <button
            ref={moreRef}
            type="button"
            className={inMore ? 'tab active' : 'tab'}
            aria-expanded={menuOpen}
            aria-controls="nav-menu"
            onClick={() => toggleMenu(moreRef.current)}
          >
            <TabIcon path="M5 7h14M5 12h14M5 17h14" />
            More
          </button>
        </div>
      </nav>

      {/* Setup progress overlay */}
      {setupProgress && !setupDone && (
        <div className="setup-overlay">
          <div className="setup-card">
            <h3>Setting up content...</h3>
            <p>{setupProgress.message}</p>
            <div className="setup-bar">
              <div
                className="setup-bar-fill"
                style={{ width: `${setupProgress.total > 0 ? (setupProgress.loaded / setupProgress.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        </div>
      )}

      <main className="main-content">
        <Routes>
          <Route path="/" element={startOnCases ? <Navigate to="/ngn" replace /> : <HomeRoute user={user} />} />
          <Route path="/practice" element={<PracticeRoute user={user} />} />
          <Route path="/plan" element={<StudyPlanPage />} />
          <Route path="/ngn" element={<NGNCasePage />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/progress" element={<ProgressPage />} />
          <Route path="/voice" element={<VoicePage />} />
          <Route path="/exam" element={<ExamPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/guides" element={<GuidesPage />} />
          <Route path="/guides/:guideId" element={<GuidePage />} />
          <Route path="/settings" element={<SettingsPage user={user} onUserChanged={onUserChanged} onAccountDeleted={onAccountDeleted} />} />
          {isAdmin && <Route path="/admin" element={<AdminDashboard userId={user.userId} />} />}
          {isAdmin && <Route path="/admin/view/:userId" element={<AdminViewPage />} />}
        </Routes>
      </main>
    </>
  )
}

const TABS = [
  { path: '/', label: 'Today', icon: 'M3 11l9-7 9 7v9H3z' },
  { path: '/practice', label: 'Practice', icon: 'M5 4h14v16H5zM8 9h8M8 13h8' },
  { path: '/review', label: 'Review', icon: 'M4 12a8 8 0 1 0 3-6M4 4v4h4' },
  { path: '/progress', label: 'Progress', icon: 'M5 20V11M12 20V5M19 20v-6' },
]

function TabIcon({ path }: { path: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

/** Today, unless the address asks to practise something. */
function HomeRoute({ user }: { user: AuthUser }) {
  const [params] = useSearchParams()
  if (practiceLink(params).isLink) return <PracticeRoute user={user} />
  return <TodayPage greetingName={user.displayName || emailPrefix(user.email)} />
}

// The study plan and progress page open practice as /?topic=&subtopic=&step=&count=, all optional.
function practiceLink(search: string | URLSearchParams) {
  const params = new URLSearchParams(search)
  const topic = params.get('topic') ?? undefined
  const count = Number(params.get('count'))
  const filter = {
    topic,
    subtopic: params.get('subtopic') ?? undefined,
    step: params.get('step') ?? undefined,
  }
  return {
    planned: topic && count > 0 ? { topic, count } : undefined,
    filter,
    isLink: Object.values(filter).some(Boolean),
  }
}

function PracticeRoute({ user }: { user: AuthUser }) {
  const [params] = useSearchParams()
  const location = useLocation()
  // A suggestion can name the address already open, after the student has picked another topic there.
  const restart = location.state?.suggestion ? location.key : ''
  const { planned, filter, isLink } = practiceLink(params)
  // Practice opened from a link is always multiple choice, whatever the student's default.
  const initialType = initialPracticeType(user.questionMode, isLink)
  return (
    <PracticePage
      key={params.toString() + restart}
      planned={planned}
      filter={filter}
      initialType={initialType}
      greetingName={user.displayName || emailPrefix(user.email)}
      handsFree={!!location.state?.handsFree}
    />
  )
}

function LoginPage({ onLogin, sessionEnded }: {
  /** With `offerPassword`, a passkey is offered next. */
  onLogin: (user: AuthUser, offerPassword?: string) => void
  sessionEnded: boolean
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [isRegister, setIsRegister] = useState(false)
  const [pendingDeletion, setPendingDeletion] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)

  const clearPendingDeletion = () => {
    if (pendingDeletion) {
      setPendingDeletion(false)
      setError('')
    }
  }

  const signIn = async () => {
    if (isRegister) {
      await api.register(email, password)
    } else {
      await api.login(email, password)
    }
    const me = await api.getMe()
    if (me.authenticated) {
      onLogin(me as unknown as AuthUser, shouldOfferPasskey() ? password : undefined)
    }
  }

  const handlePasskey = async () => {
    setError('')
    setPendingDeletion(false)
    if (!navigator.onLine) {
      setError(PASSKEY_OFFLINE)
      return
    }
    setPasskeyBusy(true)
    try {
      await signInWithPasskey()
      const me = await api.getMe()
      if (me.authenticated) onLogin(me as unknown as AuthUser)
    } catch (err: unknown) {
      if (!isPasskeyCancelled(err)) setError(passkeyProblem(err))
    } finally {
      setPasskeyBusy(false)
    }
  }

  const showError = (err: unknown) => {
    if (!(err instanceof Error)) {
      setError('An error occurred')
      return
    }
    const { status, code } = err as ApiError
    setPendingDeletion(code === 'AccountPendingDeletionException')
    // authedFetch words every 401 as "Authentication required", which misleads here.
    setError(status === 401 && !isRegister ? 'Incorrect email or password.' : err.message)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setPendingDeletion(false)
    try {
      await signIn()
    } catch (err: unknown) {
      showError(err)
    }
  }

  const handleCancelDeletion = async () => {
    setCancelling(true)
    try {
      await api.cancelDeletion({ email, password })
    } catch (err: unknown) {
      // Keeps the button, so the student can try again.
      setError(err instanceof Error ? err.message : 'An error occurred')
      setCancelling(false)
      return
    }
    setPendingDeletion(false)
    setError('')
    try {
      await signIn()
    } catch (err: unknown) {
      showError(err)
    } finally {
      setCancelling(false)
    }
  }

  // First where this browser has used one, otherwise below the form.
  const passkeyFirst = hasUsedPasskey()
  const passkeyButton = isPasskeySupported() && (
    <button type="button" className={passkeyFirst ? undefined : 'passkey-secondary'} onClick={handlePasskey} disabled={passkeyBusy}>
      Sign in with passkey
    </button>
  )

  return (
    <div className="login-page">
      <h1>NCLEX Trainer v5</h1>
      {passkeyFirst && passkeyButton}
      <form onSubmit={handleSubmit}>
        <h2>{isRegister ? 'Register' : 'Login'}</h2>
        {sessionEnded && <p role="status">Your session has ended. Please sign in again.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {pendingDeletion && (
          <button type="button" onClick={handleCancelDeletion} disabled={cancelling}>
            Cancel deletion
          </button>
        )}
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); clearPendingDeletion() }}
          required
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); clearPendingDeletion() }}
          required
          minLength={8}
        />
        <button type="submit" disabled={passkeyBusy}>{isRegister ? 'Register' : 'Login'}</button>
        {!isRegister && <Link to="/forgot-password">Forgot password?</Link>}
        <p>
          <button type="button" onClick={() => { setIsRegister(!isRegister); clearPendingDeletion() }}>
            {isRegister ? 'Already have an account? Login' : 'Need an account? Register'}
          </button>
        </p>
      </form>
      {!passkeyFirst && passkeyButton}
    </div>
  )
}

function passkeyProblem(err: unknown): string {
  if (!navigator.onLine) return PASSKEY_OFFLINE
  // A browser error or a lost connection; the server's answers are ApiErrors.
  if (!(err instanceof ApiError)) return `${PASSKEY_FAILED} Please try again or use your password.`
  if (err.status === 401) return PASSKEY_FAILED
  // The "Cancel deletion" button needs a typed email and password, so it is not offered here.
  if (err.code === 'AccountPendingDeletionException') {
    return `${err.message} To cancel the deletion, sign in with your email and password.`
  }
  return err.message
}

export default App
