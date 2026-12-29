import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { addDays, dayTime, daysBetween, formatDay, SHORT_DATE } from '../services/dates'

const TEXT = '#334155'
// With more points than this, a dot on each one hides the line.
const MAX_DOTS = 14
const DOT = { r: 5, fill: '#2563eb', stroke: '#fff', strokeWidth: 2 }

interface Props {
  points: { date: string; score: number }[]
  start: string
  end: string
  examDate: string | null
}

export function TrendTooltip({ active, payload }: { active?: boolean; payload?: { payload: { time: number; score: number } }[] }) {
  if (!active || !payload?.length) return null
  const { time, score } = payload[0].payload
  return (
    <div className="trend-tooltip">
      <div>{formatDay(time, SHORT_DATE)}</div>
      <strong>{Math.floor(score)}%</strong>
    </div>
  )
}

export default function ReadinessTrendChart({ points, start, end, examDate }: Props) {
  // A single day would leave the axis no width.
  const from = start === end ? addDays(start, -1) : start
  const to = start === end ? addDays(end, 1) : end
  const span = daysBetween(from, to)
  const ticks = [...new Set([0, Math.round(span / 2), span])].map((n) => dayTime(addDays(from, n)))
  const data = points.map((p) => ({ time: dayTime(p.date), score: p.score }))

  const lastDot = ({ key, cx, cy, index }: { key: string; cx: number; cy: number; index: number }) =>
    index === data.length - 1 ? <circle key={key} {...DOT} cx={cx} cy={cy} /> : <g key={key} />

  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 20, right: 20, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="#64748b" strokeOpacity={0.2} strokeWidth={1} />
        <XAxis
          dataKey="time"
          type="number"
          domain={[dayTime(from), dayTime(to)]}
          ticks={ticks}
          interval={0}
          tickFormatter={(time: number) =>
            formatDay(time, span > 365 ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' })
          }
          tick={{ fontSize: 11, fill: TEXT }}
        />
        <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} width={32} tick={{ fontSize: 11, fill: TEXT }} />
        {examDate && (
          <ReferenceLine
            x={dayTime(examDate)}
            stroke={TEXT}
            strokeDasharray="4 4"
            label={{ value: 'Exam', position: 'top', fontSize: 11, fill: TEXT }}
          />
        )}
        <Tooltip content={<TrendTooltip />} cursor={{ stroke: '#64748b', strokeWidth: 1 }} isAnimationActive={false} />
        <Line
          dataKey="score"
          stroke="#2563eb"
          strokeWidth={2}
          dot={data.length <= MAX_DOTS ? DOT : lastDot}
          activeDot={{ r: 6 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}
