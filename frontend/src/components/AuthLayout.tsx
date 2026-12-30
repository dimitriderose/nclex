import type { ReactNode } from 'react'
import './Account.css'
import './AuthLayout.css'

/** The signed-out screens: the logo over one narrow column. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="auth-logo" aria-hidden="true">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <h1>NCLEX Trainer</h1>
        </div>
        {children}
      </div>
    </div>
  )
}
