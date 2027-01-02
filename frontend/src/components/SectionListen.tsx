import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { unlockDeviceVoice } from '../hooks/useSpeechRecognition'
import { minutesToRead, piecesOf, sectionPlayer, sectionSentences, type SectionPlayer } from '../reader/sectionPlayer'
import type { Sentence } from '../reader/bookReading'
import { examApi } from '../services/exam-api'
import { loadNaturalVoices, within } from '../services/natural-voice'
import { readingEnded, startReading } from '../services/one-voice'
import { Icon } from './voice/icons'
import { useWakeLock } from '../hooks/useWakeLock'
import './SectionListen.css'

const SPEEDS = [0.75, 1, 1.25, 1.5]
const HIGHLIGHT = 'section-listen'
/** Where the browser can't highlight a range, the sentence's paragraph is marked instead. */
const MARKED = 'listening-block'
/** Longer than this, and reading goes on: the server still refuses the natural voice in an exam. */
const EXAM_WAIT_MS = 3000
const EXAM_OFF = 'Off during your exam.'
const FAILED = "This can't be read aloud right now."
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']

const examInProgress = () =>
  examApi.getCurrentExam().then((exam) => !!exam && !exam.expired, () => false)

/** For a tap, which must not be left waiting. */
const examNow = () => within(EXAM_WAIT_MS, examInProgress()).catch(() => false)

const articleIn = (scroller: HTMLElement | null) => scroller?.querySelector('.chapter-content') ?? null

function unmark() {
  globalThis.CSS?.highlights?.delete(HIGHLIGHT)
  document.querySelectorAll(`.${MARKED}`).forEach((el) => el.classList.remove(MARKED))
}

/** Highlights the sentence, without changing the text, and gives back where it is. */
function mark(sentence: Sentence): Range {
  unmark()
  const range = sentence.range()
  const start = range.startContainer
  // A table that stands for itself is scrolled to, not coloured.
  if (start instanceof Text) {
    if (globalThis.CSS?.highlights && window.Highlight) CSS.highlights.set(HIGHLIGHT, new Highlight(range))
    else start.parentElement?.closest('p, li, h1, h2, h3, h4, h5, h6, dd, dt, div, blockquote')?.classList.add(MARKED)
  }
  return range
}

function keepInView(scroller: HTMLElement, range: Range) {
  const at = range.getBoundingClientRect?.()
  if (!at) return
  const view = scroller.getBoundingClientRect()
  if (at.top >= view.top + 8 && at.bottom <= view.bottom - 24) return
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  scroller.scrollTo?.({ top: scroller.scrollTop + at.top - view.top - view.height * 0.25, behavior: still ? 'auto' : 'smooth' })
}

interface SectionListenProps {
  /** The section's text, or null while there is none. */
  html: string | null
  scrollRef: RefObject<HTMLDivElement>
  /** The scrolling text, between the Listen button and the player. */
  children: ReactNode
}

export function SectionListen({ html, scrollRef, children }: SectionListenProps) {
  const [minutes, setMinutes] = useState(0)
  const [examOn, setExamOn] = useState(false)
  const [active, setActive] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [at, setAt] = useState({ sentence: 0, total: 1 })
  const [speed, setSpeed] = useState(1)
  const [failed, setFailed] = useState(false)
  const playerRef = useRef<SectionPlayer | null>(null)
  const followRef = useRef(true)
  // Changes with each tap on the player, so that only the last one counts.
  const tapRef = useRef(0)
  const listenRef = useRef<HTMLButtonElement>(null)
  const mainRef = useRef<HTMLButtonElement>(null)
  const wasActive = useRef(false)

  useWakeLock(playing)

  const stop = useCallback(() => playerRef.current?.stop(), [])

  useEffect(() => {
    const article = articleIn(scrollRef.current)
    const sentences = html && article ? sectionSentences(article) : []
    setMinutes(sentences.length ? minutesToRead(sentences) : 0)
    setFailed(false)
    if (!sentences.length) return
    let wanted = true
    void loadNaturalVoices()
    void examInProgress().then((on) => {
      if (wanted) setExamOn(on)
    })
    return () => {
      wanted = false
      stop()
    }
  }, [html, scrollRef, stop])

  // The exam may be over by the time the student comes back.
  useEffect(() => {
    if (!examOn) return
    let wanted = true
    const check = () => {
      if (document.visibilityState === 'hidden') return
      void examInProgress().then((on) => {
        if (wanted) setExamOn(on)
      })
    }
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      wanted = false
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [examOn])

  // The student scrolling away stops the text from following the voice.
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const away = () => { followRef.current = false }
    const key = (e: KeyboardEvent) => { if (SCROLL_KEYS.includes(e.key)) away() }
    // On the scroller itself, which is where its scrollbar is.
    const drag = (e: Event) => { if (e.target === scroller) away() }
    // A link within the text goes somewhere else in it.
    const follow = (e: Event) => {
      const href = (e.target as Element).closest('a')?.getAttribute('href')
      if (href && !/^(https?|mailto):/i.test(href)) away()
    }
    scroller.addEventListener('click', follow)
    scroller.addEventListener('wheel', away, { passive: true })
    scroller.addEventListener('touchmove', away, { passive: true })
    scroller.addEventListener('keydown', key)
    scroller.addEventListener('pointerdown', drag)
    return () => {
      scroller.removeEventListener('click', follow)
      scroller.removeEventListener('wheel', away)
      scroller.removeEventListener('touchmove', away)
      scroller.removeEventListener('keydown', key)
      scroller.removeEventListener('pointerdown', drag)
    }
  }, [scrollRef])

  // Focus follows from Listen to the player and back, as each takes the other's place.
  useEffect(() => {
    if (active) mainRef.current?.focus({ preventScroll: true })
    else if (wasActive.current && document.activeElement === document.body) listenRef.current?.focus({ preventScroll: true })
    wasActive.current = active
  }, [active])

  async function listen() {
    const article = articleIn(scrollRef.current)
    if (!article) return
    const sentences = sectionSentences(article)
    const player = sectionPlayer(piecesOf(sentences), {
      sentence: (index, moved) => {
        setAt({ sentence: index, total: sentences.length })
        if (moved) followRef.current = true
        const range = mark(sentences[index])
        if (followRef.current && scrollRef.current) keepInView(scrollRef.current, range)
      },
      playing: setPlaying,
      preparing: setPreparing,
      ended: (why) => {
        if (playerRef.current !== player) return
        playerRef.current = null
        readingEnded(player.stop)
        unmark()
        setActive(false)
        setPlaying(false)
        setPreparing(false)
        setFailed(why === 'failed')
        if (why === 'exam') setExamOn(true)
      },
    }, speed)
    startReading(player.stop)
    playerRef.current = player
    setFailed(false)
    setActive(true)
    setPlaying(true)
    setPreparing(true)
    // Both need the tap itself.
    player.unlock()
    unlockDeviceVoice()
    // Asked again: an exam may have begun since the section was opened.
    const exam = await examNow()
    if (playerRef.current !== player) return
    if (exam) {
      setExamOn(true)
      player.stop()
    } else await player.start()
  }

  /** Carries on from a pause, unless an exam has begun meanwhile. */
  async function carryOn(act: (player: SectionPlayer) => void) {
    const player = playerRef.current
    if (!player) return
    const tap = ++tapRef.current
    startReading(player.stop)
    setPlaying(true)
    const exam = await examNow()
    if (playerRef.current !== player || tap !== tapRef.current) return
    if (exam) {
      setExamOn(true)
      player.stop()
    } else act(player)
  }

  function toggle() {
    if (!playing) return void carryOn((player) => player.resume())
    tapRef.current++
    playerRef.current?.pause()
  }

  function skip(by: 1 | -1) {
    if (playing) playerRef.current?.skip(by)
    else void carryOn((player) => player.skip(by))
  }

  function nextSpeed() {
    const value = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
    setSpeed(value)
    playerRef.current?.setSpeed(value)
  }

  const done = Math.round(((at.sentence + 1) / at.total) * 100)

  return (
    <>
      {!active && minutes > 0 && (
        <div className="listen-row">
          <button
            type="button"
            className="listen-start"
            ref={listenRef}
            disabled={examOn}
            aria-describedby="listen-note"
            onClick={() => void listen()}
          >
            <Icon name="headphones" size={20} />
            Listen
          </button>
          <span id="listen-note">{examOn ? EXAM_OFF : `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`}</span>
          {failed && <span role="alert">{FAILED}</span>}
        </div>
      )}
      {children}
      {active && (
        <div className="listen-player" role="group" aria-label="Reading aloud">
          <div
            className="listen-progress"
            role="progressbar"
            aria-label="Read so far"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={preparing ? 0 : done}
          >
            <i style={{ width: `${preparing ? 0 : done}%` }} />
          </div>
          <p className="listen-status" role="status">{preparing ? 'Getting ready' : ''}</p>
          <div className="listen-controls">
            <button type="button" className="listen-speed" aria-label={`Speed ${speed}. Change speed`} onClick={nextSpeed}>
              {speed}×
            </button>
            <button type="button" aria-label="Back one sentence" disabled={preparing} onClick={() => skip(-1)}>
              <Step d="M18 6l-8 6 8 6zM6 6v12" />
            </button>
            <button type="button" className="listen-main" ref={mainRef} aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>
              <Step size={28} d={playing ? 'M9 6v12M15 6v12' : 'M8 5l11 7-11 7z'} />
            </button>
            <button type="button" aria-label="Forward one sentence" disabled={preparing} onClick={() => skip(1)}>
              <Step d="M6 6l8 6-8 6zM18 6v12" />
            </button>
          </div>
        </div>
      )}
    </>
  )
}

function Step({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}
