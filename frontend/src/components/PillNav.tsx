import { Link, useLocation } from 'react-router-dom'
import './PillNav.css'

export type Pill = {
  label: string
  /** Shown after the label, e.g. "Questions 3". */
  count?: number
} & (
  | { to: string; /** Defaults to whether `to` is the page open. */ active?: boolean }
  | { to?: undefined; onClick: () => void; active: boolean }
)

/** A row of pills: links to sibling pages, or buttons that switch what is shown. */
export function PillNav({ label, pills }: { /** Names the row for screen readers. */ label: string; pills: Pill[] }) {
  const { pathname } = useLocation()
  const links = pills.every((pill) => pill.to !== undefined)
  const Row = links ? 'nav' : 'div'

  return (
    <Row className="pill-nav" role={links ? undefined : 'group'} aria-label={label}>
      {pills.map((pill) => {
        const content = (
          <>
            {pill.label}
            {pill.count !== undefined && <>{' '}<span className="pill-count">{pill.count}</span></>}
          </>
        )
        if (pill.to !== undefined) {
          const active = pill.active ?? pathname === pill.to
          return (
            <Link key={pill.label} to={pill.to} className={active ? 'pill active' : 'pill'} aria-current={active ? 'page' : undefined}>
              {content}
            </Link>
          )
        }
        return (
          <button key={pill.label} type="button" className={pill.active ? 'pill active' : 'pill'} aria-pressed={pill.active} onClick={pill.onClick}>
            {content}
          </button>
        )
      })}
    </Row>
  )
}
