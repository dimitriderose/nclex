import {
  CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { addDays, dayTime, daysBetween, formatDay, SHORT_DATE } from '../services/dates'
import { BANDS, bandFor } from './readiness-bands'

const TEXT = '#334155'

interface Props {
  points: { date: string; score: number }[]
  start: string
  end: string
  examDate: string | null
}

// Zone names sit right of the plot, where the line can't run through them.
function ZoneName({ viewBox, name }: { viewBox?: { x: number; y: number; width: number; height: number }; name: string }) {
  if (!viewBox) return null
  return (
    <text x={viewBox.x + viewBox.width + 6} y={viewBox.y + viewBox.height / 2} dy="0.35em" fontSize={11} fill={TEXT}>
      {name}
    </text>
  )
}

export function TrendTooltip({ active, payload }: { active?: boolean; payload?: { payload: { time: number; score: number } }[] }) {
  if (!active || !payload?.length) return null
  const { time, score } = payload[0].payload
  return (
    <div className="trend-tooltip">
      <div>{formatDay(time, SHORT_DATE)}</div>
      <strong>{Math.floor(score)}%</strong> {bandFor(score)}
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

  return (
    <ResponsiveContainer width="100%" height={260}>
      <LineChart data={data} margin={{ top: 20, right: 68, bottom: 0, left: 0 }}>
        {Object.entries(BANDS).map(([name, band]) => (
          <ReferenceArea
            key={name}
            y1={band.min}
            y2={band.max}
            fill={band.tint}
            fillOpacity={1}
            label={<ZoneName name={name} />}
          />
        ))}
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
          dot={{ r: 5, fill: '#2563eb', stroke: '#fff', strokeWidth: 2 }}
          activeDot={{ r: 6 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}
