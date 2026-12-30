import type { ReactNode } from 'react'
import './Fold.css'

interface Props {
  title: string
  /** Shown in the closed row. */
  line?: ReactNode
  className?: string
  children: ReactNode
}

/** A section of a page that starts closed. */
export function Fold({ title, line, className = '', children }: Props) {
  return (
    <details className={`fold ${className}`}>
      <summary>
        <h3>{title}</h3>
        {line && <span className="fold-line">{line}</span>}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  )
}
