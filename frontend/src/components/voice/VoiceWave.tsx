import { useEffect, useState } from 'react'
import './VoiceWave.css'

export type WaveState = 'listening' | 'thinking' | 'speaking'

const FRAME_MS = 80
// A moment of each that looks like it, for when motion is not wanted.
const STILL: Record<WaveState, number> = { listening: 0.55, thinking: 1.15, speaking: 0.14 }

const mix = (from: number[], to: number[], k: number) =>
  `rgb(${from.map((v, i) => Math.round(v + (to[i] - v) * k)).join(',')})`

/**
 * The bars at `t` seconds. Listening is uneven, like speech coming in. Speaking is wider and rolls
 * out from the middle. Thinking is a low ripple, left to right. Repeats every 2 seconds.
 */
function bars(state: WaveState, t: number, dark: boolean) {
  const n = state === 'speaking' ? 31 : 19
  const w = Math.PI * t
  const S = Math.sin
  return Array.from({ length: n }, (_, i) => {
    const x = (i - (n - 1) / 2) / ((n - 1) / 2)
    const a = Math.abs(x)
    const env = Math.cos((a * Math.PI) / 2 * 0.92)
    const height = state === 'thinking' ? 5 + 7 * Math.max(0, S(w - i * 0.42)) ** 2
      : state === 'speaking' ? 6 + 38 * env ** 0.6 * (0.66 + 0.34 * S(3 * w - a * 5))
        : 6 + 37 * env ** 0.8 * Math.min(1, 0.5 + 0.32 * S(3 * w + i * 2.3) + 0.26 * S(4 * w - i * 1.25)
          + 0.12 * S(5 * w + i * 0.7))
    // On a dark screen the pale ones are in the middle.
    const color = dark
      ? mix([147, 197, 253], [59, 103, 190], a ** 1.3)
      : mix(state === 'thinking' ? [96, 140, 240] : [29, 78, 216], [147, 197, 253], a ** 1.3)
    return { height: `${height.toFixed(1)}px`, background: color }
  })
}

const stillWanted = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Decoration only: the status line and the mic button say the same in words and shape. */
export function VoiceWave({ state, dark = false }: { state: WaveState; dark?: boolean }) {
  const [t, setT] = useState<number | null>(null)
  useEffect(() => {
    setT(null)
    if (stillWanted()) return
    const from = Date.now()
    const timer = setInterval(() => setT((Date.now() - from) / 1000), FRAME_MS)
    return () => clearInterval(timer)
  }, [state])

  return (
    <div className="voice-wave" data-state={state} aria-hidden="true">
      {bars(state, t ?? STILL[state], dark).map((style, i) => <i key={i} style={style} />)}
    </div>
  )
}
