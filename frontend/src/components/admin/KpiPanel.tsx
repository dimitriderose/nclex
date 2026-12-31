import { useEffect, useRef, useState, type ReactNode } from 'react'
import { adminApi } from '../../services/admin-api'
import { logger } from '../../services/logger'
import { Bars, share } from './Bars'
import { humanize, stepLabel } from './labels'
import type { KpiDto } from '../../types/admin'

const REFRESH_MS = 60_000

const QUESTION_TYPES: Record<string, string> = {
  mc: 'Multiple choice',
  sata: 'Select all that apply',
  dosage: 'Dosage calculation',
  pharmacology: 'Pharmacology',
  ngn: 'NGN case studies',
}

interface Loaded {
  kpis: KpiDto
  at: Date
}

/** Refreshes while the tab is in view, keeping the old figures until new ones arrive. */
function useKpis() {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)

  useEffect(() => {
    let current = true
    const load = () => {
      // A slow answer must not be overtaken by the next request.
      if (busy.current) return
      busy.current = true
      adminApi.getKpis()
        .then((kpis: KpiDto) => {
          if (!current) return
          setLoaded({ kpis, at: new Date() })
          setFailed(false)
        })
        .catch((err) => {
          logger.error('Failed to load KPIs', { error: String(err) })
          if (current) setFailed(true)
        })
        .finally(() => { busy.current = false })
    }
    let timer: ReturnType<typeof setInterval> | undefined
    const follow = () => {
      clearInterval(timer)
      if (document.visibilityState === 'hidden') return
      load()
      timer = setInterval(load, REFRESH_MS)
    }
    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      current = false
      // The next run of this effect has its own request to make.
      busy.current = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', follow)
    }
  }, [])

  return { loaded, failed }
}

interface Tile {
  label: string
  value: ReactNode
  note?: ReactNode
  warn?: boolean
}

// An older server leaves newer figures out, and so do their tiles.
function Tiles({ tiles }: { tiles: (Tile | false)[] }) {
  return (
    <div className="kpi-grid">
      {tiles.map((tile) => tile && tile.value !== undefined && (
        <div key={tile.label} className={`kpi-card${tile.warn ? ' kpi-warn' : ''}`}>
          <div className="kpi-value">{tile.value}</div>
          <div className="kpi-label">{tile.label}</div>
          {tile.note && <div className="kpi-note">{tile.note}</div>}
        </div>
      ))}
    </div>
  )
}

function Chart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="kpi-chart">
      <h4>{title}</h4>
      {children}
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="kpi-group" aria-label={title}>
      <h3 className="admin-section-title">{title}</h3>
      {children}
    </section>
  )
}

const money = (value?: number) =>
  value === undefined ? undefined : `$${value.toFixed(value > 0 && value < 0.01 ? 4 : 2)}`

function HourChart({ hours }: { hours: { hour: string; count: number }[] }) {
  const largest = Math.max(1, ...hours.map((h) => h.count))
  const time = (hour: string) => new Date(hour).toLocaleTimeString([], { hour: 'numeric' })
  const busy = hours.filter((h) => h.count > 0)
  return (
    <>
      <div className="hour-chart" aria-hidden="true">
        {hours.map((h) => (
          <span key={h.hour} className="hour-slot" title={`${time(h.hour)}: ${h.count}`}>
            <span className="hour-bar" style={{ height: `${(h.count / largest) * 100}%` }} />
          </span>
        ))}
      </div>
      {hours.length > 0 && (
        <div className="hour-axis" aria-hidden="true">
          <span>{time(hours[0].hour)}</span>
          <span>Most in an hour: {Math.max(0, ...hours.map((h) => h.count))}</span>
          <span>{time(hours[hours.length - 1].hour)}</span>
        </div>
      )}
      {busy.length === 0 ? <p className="stat-empty">No rate limit hits in the last 24 hours.</p> : (
        <details>
          <summary>Hits by hour</summary>
          <ul className="stat-list">
            {busy.map((h) => <li key={h.hour}>{time(h.hour)}: {h.count}</li>)}
          </ul>
        </details>
      )}
    </>
  )
}

export function KpiPanel({ onOpenReports }: { onOpenReports: () => void }) {
  const { loaded, failed } = useKpis()

  if (!loaded) {
    return failed
      ? <div className="admin-error" role="alert">Failed to load KPIs</div>
      : <div className="kpi-loading" role="status">Loading KPIs...</div>
  }

  return (
    <div className="kpis">
      <p className="kpi-updated" role="status">
        {failed ? 'Could not refresh. Showing figures from' : 'Last updated'} {loaded.at.toLocaleTimeString()}
      </p>
      <Students kpis={loaded.kpis} />
      <Content kpis={loaded.kpis} />
      <Claude kpis={loaded.kpis} />
      <Quality kpis={loaded.kpis} onOpenReports={onOpenReports} />
    </div>
  )
}

function Students({ kpis }: { kpis: KpiDto }) {
  const { retention, streaks, readinessBands } = kpis
  const scored = readinessBands?.reduce((sum, b) => sum + b.count, 0) ?? 0
  return (
    <Group title="Students">
      <Tiles tiles={[
        { label: 'Total Users', value: kpis.totalUsers },
        { label: 'Active Today', value: kpis.activeUsersToday },
        { label: 'Active This Week', value: kpis.activeUsersThisWeek },
        { label: 'Active This Month', value: kpis.activeUsersThisMonth },
        { label: 'Signups This Week', value: kpis.signupsThisWeek },
        { label: 'Signups This Month', value: kpis.signupsThisMonth },
        !!retention && {
          label: 'Came Back Within a Week',
          value: share(retention.returned, retention.cohort),
          // An older server sends no limit.
          note: retention.withinDays
            ? `Of students who registered 7 to ${retention.withinDays} days ago`
            : 'Of students who registered 7 or more days ago',
        },
        { label: 'Avg Readiness', value: kpis.avgReadinessScore > 0 ? kpis.avgReadinessScore.toFixed(1) : 'Not yet' },
      ]} />
      <div className="kpi-charts">
        {streaks && (
          <Chart title="Current streaks">
            <Bars
              empty="No users yet."
              bars={([
                ['No streak', streaks.none],
                ['1 to 3 days', streaks.days1to3],
                ['4 to 7 days', streaks.days4to7],
                ['Over 7 days', streaks.over7],
              ] as const).map(([label, value]) => ({
                label, value, total: streaks.none + streaks.days1to3 + streaks.days4to7 + streaks.over7,
              }))}
            />
          </Chart>
        )}
        {readinessBands && (
          <Chart title="Readiness bands">
            <Bars
              empty="No readiness scores yet."
              bars={readinessBands.map((b) => ({ label: b.band, value: b.count, total: scored }))}
            />
          </Chart>
        )}
      </div>
    </Group>
  )
}

function Content({ kpis }: { kpis: KpiDto }) {
  const { questionTypes, weakestStep, weakestTopics, caseCompletion, mostReportedDrugs, mostFlaggedTopics } = kpis
  const last = kpis.lastCacheRefresh
  const answeredTypes = questionTypes?.reduce((sum, t) => sum + t.count, 0) ?? 0
  return (
    <Group title="Content">
      <Tiles tiles={[
        { label: 'Questions Today', value: kpis.questionsAnsweredToday },
        { label: 'Questions Answered', value: kpis.totalQuestionsAnswered },
        { label: 'Questions Written Today', value: kpis.questionsWrittenToday },
        !!caseCompletion && {
          label: 'Built-in Case Studies Finished',
          value: share(caseCompletion.finished, caseCompletion.started),
        },
        !!weakestStep && {
          label: 'Weakest Judgment Step',
          value: stepLabel(weakestStep.name),
          note: `${share(Math.round(weakestStep.correct * 10) / 10, weakestStep.total)} right`,
        },
        last !== undefined && {
          label: 'Last Cache Refresh',
          value: last ? new Date(last.at).toLocaleDateString() : 'Never',
          note: last && `${last.refreshed} refreshed, ${last.failed} failed`,
          warn: !!last && last.failed > 0,
        },
      ]} />
      <div className="kpi-charts">
        {questionTypes && (
          <Chart title="Question types answered">
            <Bars
              empty="No answers yet."
              bars={questionTypes.map((t) => ({
                label: QUESTION_TYPES[t.type] ?? humanize(t.type), value: t.count, total: answeredTypes,
              }))}
            />
          </Chart>
        )}
        {weakestTopics && (
          <Chart title="Weakest topics">
            <Bars
              empty="Not enough answers yet."
              bars={weakestTopics.map((t) => ({
                label: t.name, value: t.correct, total: t.total,
                text: `${share(Math.round(t.correct * 10) / 10, t.total)} right`,
              }))}
            />
          </Chart>
        )}
        {mostReportedDrugs && (
          <Chart title="Most reported drugs">
            <Bars empty="No reports name a drug." bars={mostReportedDrugs.map((d) => ({ label: d.name, value: d.count }))} />
          </Chart>
        )}
        {mostFlaggedTopics && (
          <Chart title="Most flagged topics">
            <Bars empty="Nothing flagged yet." bars={mostFlaggedTopics.map((t) => ({ label: t.name, value: t.count }))} />
          </Chart>
        )}
      </div>
    </Group>
  )
}

function Claude({ kpis }: { kpis: KpiDto }) {
  const estimated = kpis.claudeCallsWithoutTokens ?? 0
  return (
    <Group title="Claude and costs">
      <Tiles tiles={[
        { label: 'Claude Calls Today', value: kpis.claudeApiCallsToday },
        { label: 'Claude Calls This Week', value: kpis.claudeCallsThisWeek },
        { label: 'Claude Calls This Month', value: kpis.claudeCallsThisMonth },
        { label: 'Estimated Cost Today', value: money(kpis.claudeCostToday) },
        { label: 'Estimated Cost This Week', value: money(kpis.claudeCostThisWeek) },
        { label: 'Estimated Cost This Month', value: money(kpis.claudeCostThisMonth) },
        { label: 'Rate Limits Today', value: kpis.rateLimitHitsToday, warn: kpis.rateLimitHitsToday > 0 },
      ]} />
      {estimated > 0 && (
        <p className="stat-empty">
          {estimated === 1 ? '1 call' : `${estimated} calls`} in the last 30 days had no token count, so the cost is
          estimated from an average.
        </p>
      )}
      {kpis.rateLimitHitsByHour && (
        <div className="kpi-charts">
          <Chart title="Rate limit hits, last 24 hours">
            <HourChart hours={kpis.rateLimitHitsByHour} />
          </Chart>
        </div>
      )}
    </Group>
  )
}

function Quality({ kpis, onOpenReports }: { kpis: KpiDto; onOpenReports: () => void }) {
  const count = (label: string, value: number) => ({ label, value, warn: value > 0 })
  return (
    <Group title="Quality checks">
      <Tiles tiles={[
        count('Errors Today', kpis.errorCountToday),
        count('Client Errors Today', kpis.clientErrorsToday),
        count('Auth Failures Today', kpis.authFailuresToday),
        count('External Svc Errors', kpis.externalServiceErrorsToday),
        kpis.unreviewedReports !== undefined && {
          label: 'Unreviewed Reports',
          value: (
            <button type="button" className="kpi-link" onClick={onOpenReports}
              aria-label={`${kpis.unreviewedReports} unreviewed reports. Open the Reports tab`}>
              {kpis.unreviewedReports}
            </button>
          ),
          warn: kpis.unreviewedReports > 0,
        },
      ]} />
      {kpis.stepReportRates && (
        <div className="kpi-charts">
          <Chart title="Answers reported as wrong, by judgment step">
            <Bars
              empty="No answers yet."
              bars={kpis.stepReportRates.map((r) => ({
                label: stepLabel(r.step), value: r.reports, total: r.answers,
                text: `${share(r.reports, r.answers)} reported`,
              }))}
            />
          </Chart>
        </div>
      )}
    </Group>
  )
}
