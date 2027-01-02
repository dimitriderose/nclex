import { Routes, Route, Navigate, useLocation, useMatch, useNavigate, useSearchParams } from 'react-router-dom'
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import { api } from './services/api'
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
  isLogoutPending,
  onSessionEnded,
  onSetupRequired,
  resendPendingLogout,
  watchForLoginChange,
} from './services/session'
import { clearSavedLogin, loadSavedLogin, saveLogin } from './services/saved-login'
import { isSignedInAs, syncQueue } from './services/sync-queue'
import { emailPrefix, initialPracticeType } from './services/form-helpers'
import { onReconnect } from './services/connection'
import { hasNoAnswer, isUnreachable } from './services/unreachable'
import type { SetupProgress } from './services/content-setup'
import type { AccountDeletion, AuthUser } from './types'
import { OfflineBanner } from './components/OfflineBanner'
import { ErrorBoundary } from './components/ErrorBoundary'
import { NavBar } from './components/NavBar'
import { AskFirst } from './components/AskFirst'
import { PrivacyNotice } from './components/PrivacyNotice'
import { PRIVACY_CHANGE } from './data/privacy-change'
import { useHeldPlace, type PlaceHold } from './hooks/usePlaceHold'
import { useLeaveGuard } from './hooks/useLeaveGuard'
import { CreatePasskeyPrompt } from './components/CreatePasskeyPrompt'
import { LoginPage } from './pages/LoginPage'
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
import { TwoFactorSetupPage } from './pages/TwoFactorSetupPage'
import { ExamPage } from './pages/ExamPage'
import { LibraryPage } from './pages/LibraryPage'
import { GuidesPage } from './pages/GuidesPage'
import { GuidePage } from './pages/GuidePage'
import { SettingsPage } from './pages/SettingsPage'
import { ForgotPasswordPage } from './pages/ForgotPasswordPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'
import { CancelDeletionPage } from './pages/CancelDeletionPage'
import { AccountDeletedPage } from './pages/AccountDeletedPage'
import { PrivacyPage } from './pages/PrivacyPage'

// How long startup waits for the server before opening with the saved login.
const STARTUP_WAIT_MS = 5_000
const RECHECK_MS = 30_000

// Something to set up before the server lets this student use the app.
const isGated = (user: AuthUser) => !!(user.mustChangePassword || user.twoFactorSetupRequired)

// While gated, the login is not saved: offline, nothing could be set up, and the app must not
// open around it.
function rememberLogin(user: AuthUser): void {
  if (isGated(user)) clearSavedLogin()
  else saveLogin(user)
}

function App() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [setupProgress, setSetupProgress] = useState<SetupProgress | null>(null)
  const [setupDone, setSetupDone] = useState(false)
  const [deletion, setDeletion] = useState<AccountDeletion | null>(null)
  const [sessionEnded, setSessionEnded] = useState(false)
  // Started with no saved login to fall back on, and no server.
  const [serverDown, setServerDown] = useState(false)
  const onPrivacyPage = useMatch('/privacy') !== null

  // Opened with the saved login, which the server has yet to confirm.
  const [unconfirmed, setUnconfirmed] = useState(false)

  // The password just signed in with, while a passkey is offered. Held in memory only, and
  // empty once used, while the offer says how it went.
  const [passkeyOffer, setPasskeyOffer] = useState<string | null>(null)

  // The password just typed, for setting up two-factor sign-in. Held in memory only.
  const [setupPassword, setSetupPassword] = useState<string | null>(null)

  // Changes to the profile made since sign-in, here or in another tab. An answer from the
  // server may have been sent before them.
  const profileChanges = useRef<Partial<AuthUser>>({})

  // The study data's student is set before the next render: the effects of signed-in
  // components run before App's own.
  const changeUser = useCallback((next: AuthUser | null, freshSignIn = false) => {
    setStudyDataUser(next?.userId ?? null, freshSignIn)
    profileChanges.current = {}
    setPasskeyOffer(null)
    setSetupPassword(null)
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
    // An admin reset the password or two-factor sign-in while this student was signed in.
    const unrequire = onSetupRequired((gate) => {
      clearSavedLogin(user.userId)
      setPasskeyOffer(null)
      setUser((current) => current && { ...current, ...gate })
    })
    return () => {
      unsubscribe()
      unwatch()
      unrequire()
    }
  }, [user, changeUser])

  useEffect(() => onReconnect(resendPendingLogout, { sends: true }), [])

  // A change made in Settings. Ignored if that student has signed out meanwhile.
  const updateUser = useCallback((userId: string, changes: Partial<AuthUser>) => {
    setUser((current) => {
      if (current?.userId !== userId) return current
      profileChanges.current = { ...profileChanges.current, ...changes }
      const next = { ...current, ...changes }
      rememberLogin(next)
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
    if (!isGated(confirmed)) syncQueue.flush().catch(() => {})
  }, [])

  // Another tab of this student saved a change. Signing in and out is not decided here, and
  // nothing is saved back: the tabs would keep answering each other.
  useEffect(() => {
    if (!user) return
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SAVED_LOGIN_KEY) return
      const saved = loadSavedLogin()
      if (saved?.userId !== user.userId) return
      const { email, displayName, questionMode, privacyNoticeDate } = saved
      const changes: Partial<AuthUser> = {
        email,
        ...(displayName !== undefined && { displayName }),
        ...(questionMode && { questionMode }),
        ...(privacyNoticeDate && { privacyNoticeDate }),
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
          if (!openSaved()) setServerDown(true)
          return
        } else {
          clearSavedLogin()
          // A logout is still waiting to reach the server.
          if (isLogoutPending()) setServerDown(true)
        }
        open()
      })
      .catch((err) => {
        if (opened) return
        if (!isUnreachable(err)) open()
        else if (!openSaved() && hasNoAnswer(err)) setServerDown(true)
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
    const unwatch = onReconnect(recheck)
    return () => {
      stopped = true
      clearInterval(timer)
      unwatch()
    }
  }, [user, unconfirmed, confirmLogin])

  // Run content setup after login
  useEffect(() => {
    if (user && !isGated(user) && !setupDone && !unconfirmed) {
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

  // Ahead of the gates below: it needs neither the server nor a login.
  if (onPrivacyPage) {
    return (
      <ErrorBoundary>
        <div className="app"><PrivacyPage /></div>
      </ErrorBoundary>
    )
  }

  if (loading) {
    return <div className="loading">Loading...</div>
  }

  const gated = !!user && isGated(user)

  return (
    <ErrorBoundary>
      <div className="app">
        {/* The banner sends what is queued, which waits until nothing is left to set up. */}
        {!gated && <OfflineBanner />}
        {/* Replaces the routes: with no user, /settings would redirect straight to /login. */}
        {deletion ? (
          <AccountDeletedPage deletion={deletion} onDone={() => setDeletion(null)} />
        ) : user && !gated && passkeyOffer !== null ? (
          // In place of the routes, so that Back cannot bring up the login form.
          <CreatePasskeyPrompt
            password={passkeyOffer}
            onPasswordUsed={() => setPasskeyOffer('')}
            onDone={() => setPasskeyOffer(null)}
          />
        ) : (
          // One set of routes with or without something to set up, so that a page opened
          // from an emailed link is not remounted when that changes.
          <Routes>
            {!gated && (
              <Route
                path="/login"
                element={
                  user ? <Navigate to="/" /> : (
                    <LoginPage
                      sessionEnded={sessionEnded}
                      serverDown={serverDown}
                      onAttempt={() => setServerDown(false)}
                      onLogin={(signedIn, offerPassword) => {
                        setSessionEnded(false)
                        changeUser(signedIn, true)
                        // After changeUser, which clears any earlier offer.
                        // Not for a temporary password, which is about to be replaced.
                        setPasskeyOffer(isGated(signedIn) ? null : offerPassword ?? null)
                        setSetupPassword(signedIn.twoFactorSetupRequired ? offerPassword ?? null : null)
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
                    onChanged={(password) => {
                      // Kept only if two-factor setup is next.
                      if (user.twoFactorSetupRequired) setSetupPassword(password)
                      updateUser(user.userId, { mustChangePassword: false })
                    }}
                    onLogout={logOut}
                  />
                ) : user?.twoFactorSetupRequired ? (
                  <TwoFactorSetupPage
                    key={user.userId}
                    userId={user.userId}
                    email={user.email}
                    password={setupPassword}
                    onDone={() => {
                      setSetupPassword(null)
                      updateUser(user.userId, { twoFactorSetupRequired: false })
                    }}
                    onOtherStudent={(other) => {
                      changeUser(other, true)
                      rememberLogin(other)
                    }}
                    onLeave={logOut}
                  />
                ) : user ? (
                  <AuthenticatedApp
                    user={user}
                    unconfirmed={unconfirmed}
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
  unconfirmed,
  onUserChanged,
  onLogout,
  onAccountDeleted,
  setupProgress,
  setupDone,
}: {
  user: AuthUser
  unconfirmed: boolean
  onUserChanged: (changes: Partial<AuthUser>) => void
  onLogout: () => void
  onAccountDeleted: (deletion: AccountDeletion) => void
  setupProgress: SetupProgress | null
  setupDone: boolean
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const isAdmin = user.role === 'ADMIN'

  // Decided once, as the app opens or the student signs in, so the Practice link still works.
  const [startOnCases, setStartOnCases] = useState(
    () => user.questionMode === 'NGN' && location.pathname === '/' && !practiceLink(location.search).isLink
  )
  useEffect(() => {
    if (location.pathname !== '/') setStartOnCases(false)
  }, [location.pathname])

  // "/" with a practice link is Practice, not Today.
  const current = location.pathname === '/' && practiceLink(location.search).isLink ? '/practice' : location.pathname

  // A case study or exam is under way, so leaving it asks first.
  const held = useHeldPlace()
  const [asking, setAsking] = useState<LeaveFor | null>(null)
  const leave = useLeaveGuard(held !== null, (steps) => setAsking({ steps }))
  // Goes up on leaving, so that the exam and case pages start afresh.
  const [left, setLeft] = useState(0)

  useEffect(() => {
    // Phones keep the start screen's scroll position otherwise.
    if (held) document.documentElement.scrollTop = 0
    else setAsking(null)
  }, [held])

  const confirmLeave = (to: LeaveFor) => {
    setAsking(null)
    const start = held === 'exam-in-progress' ? '/exam' : '/ngn'
    leave(() => {
      setLeft((n) => n + 1)
      if (to === 'today') navigate('/')
      else if (to === 'start') navigate(start, { replace: true })
      // Back. With nothing to go back to in the app, Today.
      else if ((window.history.state?.idx ?? 0) + to.steps >= 0) window.history.go(to.steps)
      else navigate('/', { replace: true })
    })
  }

  return (
    <>
      <NavBar user={user} current={current} held={held} onAsk={setAsking} onLogout={onLogout} />
      {held && asking !== null && (
        <AskFirst {...LEAVE_WORDS[held]} onStay={() => setAsking(null)} onLeave={() => confirmLeave(asking)} />
      )}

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
          <Route path="/ngn" element={<NGNCasePage key={left} />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/progress" element={<ProgressPage />} />
          <Route path="/voice" element={<VoicePage />} />
          <Route path="/exam" element={<ExamPage key={left} />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/guides" element={<GuidesPage />} />
          <Route path="/guides/:guideId" element={<GuidePage />} />
          <Route path="/settings" element={<SettingsPage user={user} onUserChanged={onUserChanged} onAccountDeleted={onAccountDeleted} />} />
          {isAdmin && <Route path="/admin" element={<AdminDashboard userId={user.userId} />} />}
          {isAdmin && <Route path="/admin/view/:userId" element={<AdminViewPage />} />}
        </Routes>
      </main>

      {/* After the pages, whose effects then run first. */}
      {PRIVACY_CHANGE && (
        <PrivacyNotice
          change={PRIVACY_CHANGE}
          user={user}
          // Online, the server's answer may show that it was closed on another device.
          wait={(!!setupProgress && !setupDone) || (unconfirmed && navigator.onLine)}
          unconfirmed={unconfirmed}
          onRecorded={(privacyNoticeDate) => onUserChanged({ privacyNoticeDate })}
        />
      )}
    </>
  )
}

/** Where a student who leaves an exam or case is heading; `steps` is from the Back button. */
type LeaveFor = 'today' | 'start' | { steps: number }

const LEAVE_WORDS: Record<PlaceHold, { title: string; body: string }> = {
  'exam-in-progress': { title: 'Leave the exam?', body: 'Your answers are saved, but the clock keeps running.' },
  'case-in-progress': { title: 'Leave this case study?', body: 'Your answers in it will be lost.' },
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
      handsFree={location.state?.handsFree}
    />
  )
}

export default App
