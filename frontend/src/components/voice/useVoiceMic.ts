/**
 * The mic as a conversation uses it: whether it is meant to be open, and the words not yet sent,
 * which outlast the browser's recognitions.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSpeechRecognition } from '../../hooks/useSpeechRecognition'
import { joinWords } from './send-rules'

const RESTART_DELAY_MS = 250
/** A recognition that ends sooner than this ended at once. This many running, and it is given up. */
const AT_ONCE_MS = 1000
const AT_ONCE_LIMIT = 3
/** The longest a send waits for words the browser has not settled on. */
const FINAL_WAIT_MS = 1000

/** State that timers and recognition events can read as it is now. */
export function useRefState<T>(initial: T) {
  const [value, setValue] = useState(initial)
  const ref = useRef(value)
  const set = useCallback((next: T) => {
    ref.current = next
    setValue(next)
  }, [])
  return [value, ref, set] as const
}

/** `onLost` is called when the browser closes the mic and it cannot be opened again. */
export function useVoiceMic(onLost: () => void) {
  const {
    transcript, interim, error, isSupported, endCount,
    startListening, stopListening, cancelListening, resetTranscript,
  } = useSpeechRecognition()
  const [on, onRef, setOn] = useRefState(false)
  // Words not part of the current recognition: typed, edited, or heard before it.
  const [kept, keptRef, setKept] = useRefState('')
  const [flushing, setFlushing] = useState(false)
  const latest = useRef({ transcript, interim, error, endCount, onLost })
  useLayoutEffect(() => {
    latest.current = { transcript, interim, error, endCount, onLost }
  })
  // The box as a question was sent, and whether the mic has heard anything since.
  const markRef = useRef({ before: '', heard: false })
  /** When the last word was heard; null where nothing may send by itself. */
  const lastWordAt = useRef<number | null>(null)
  // Before any words, until when a mic the browser closes is reopened.
  const untilRef = useRef(0)
  const startedRef = useRef(0)
  const atOnceRef = useRef(0)
  const flushRef = useRef<{ done: () => void; ends: number } | null>(null)

  const words = useCallback(() => joinWords(keptRef.current, latest.current.transcript), [keptRef])

  const dropTranscript = useCallback(() => {
    resetTranscript()
    latest.current.transcript = ''
  }, [resetTranscript])

  /** Keeps what was heard, ahead of whatever is heard next. */
  const fold = useCallback(() => {
    if (latest.current.transcript.trim()) markRef.current.heard = true
    setKept(words())
    dropTranscript()
  }, [setKept, words, dropTranscript])

  const cancelFlush = useCallback(() => {
    flushRef.current = null
    setFlushing(false)
  }, [])

  const lose = useCallback(() => {
    setOn(false)
    lastWordAt.current = null
    latest.current.onLost()
  }, [setOn])

  const start = useCallback(() => {
    startedRef.current = Date.now()
    // Only an explicit false: nothing will report the end of a recognition that never started.
    if ((startListening() as boolean | void) === false) lose()
    else setOn(true)
  }, [startListening, lose, setOn])

  /** Opens the mic. Words already there stay, and the new ones join them. */
  const open = useCallback((until: number) => {
    cancelFlush()
    fold()
    untilRef.current = until
    atOnceRef.current = 0
    start()
  }, [cancelFlush, fold, start])

  /** The student turned it off: words on their way may still arrive. */
  const off = useCallback(() => {
    cancelFlush()
    setOn(false)
    lastWordAt.current = null
    stopListening()
  }, [cancelFlush, setOn, stopListening])

  /** Closed at once. The words stay. */
  const shut = useCallback(() => {
    cancelFlush()
    setOn(false)
    lastWordAt.current = null
    cancelListening()
    fold()
  }, [cancelFlush, setOn, cancelListening, fold])

  const clear = useCallback(() => {
    dropTranscript()
    setKept('')
    lastWordAt.current = null
    markRef.current.heard = false
  }, [dropTranscript, setKept])

  /** The box was edited. */
  const edit = useCallback((value: string) => {
    shut()
    // Heard words that are fixed by hand are still heard words.
    const { heard } = markRef.current
    clear()
    setKept(value)
    markRef.current.heard = heard
  }, [shut, clear, setKept])

  /** Closes the mic and hands over the words. */
  const take = useCallback(() => {
    const taken = words()
    shut()
    clear()
    return taken
  }, [words, shut, clear])

  /** Words heard some other way; their wait counts from now. */
  const add = useCallback((heard: string) => {
    setKept(joinWords(words(), heard))
    dropTranscript()
    lastWordAt.current = Date.now()
    markRef.current.heard = true
  }, [setKept, words, dropTranscript])

  /** From here on, what the mic hears is new. */
  const mark = useCallback(() => {
    markRef.current = { before: words().trim(), heard: false }
  }, [words])

  /** Whether words heard since `mark` are still there. Typed and kept words never count. */
  const newWords = useCallback(() => {
    const text = words().trim()
    const since = markRef.current
    // Revised to nothing, or cleared: what was heard is gone.
    if (!text || text === since.before) {
      since.heard = false
      return false
    }
    return since.heard || !!latest.current.transcript.trim()
  }, [words])

  const countFromNow = useCallback(() => {
    lastWordAt.current = Date.now()
  }, [])

  /** Runs `done` once the words are final: at once, unless the last result is still a guess. */
  const flush = useCallback((done: () => void) => {
    if (flushRef.current) return
    if (!onRef.current || !latest.current.interim) {
      done()
      return
    }
    flushRef.current = { done, ends: latest.current.endCount }
    setFlushing(true)
    stopListening()
  }, [onRef, stopListening])

  useEffect(() => {
    const waiting = flushRef.current
    if (!flushing || !waiting) return
    const finish = () => {
      if (flushRef.current !== waiting) return
      cancelFlush()
      waiting.done()
    }
    if (!interim || endCount !== waiting.ends) {
      finish()
      return
    }
    const timer = setTimeout(finish, FINAL_WAIT_MS)
    return () => clearTimeout(timer)
  }, [flushing, interim, endCount, cancelFlush])

  useEffect(() => {
    // Read as it is now: the words may have been sent by an effect that ran just before this one.
    if (!transcript.trim() || !latest.current.transcript.trim()) return
    lastWordAt.current = Date.now()
    atOnceRef.current = 0
    markRef.current.heard = true
  }, [transcript])

  useEffect(() => {
    if (error && onRef.current) lose()
  }, [error, onRef, lose])

  // The browser closes the mic by itself now and then.
  useEffect(() => {
    if (!endCount || !onRef.current || latest.current.error || flushRef.current) return
    atOnceRef.current = Date.now() - startedRef.current < AT_ONCE_MS ? atOnceRef.current + 1 : 0
    if (!words().trim() && Date.now() >= untilRef.current) return
    if (atOnceRef.current >= AT_ONCE_LIMIT) {
      lose()
      return
    }
    const started = startedRef.current
    const timer = setTimeout(() => {
      if (!onRef.current || startedRef.current !== started) return
      fold()
      start()
    }, RESTART_DELAY_MS)
    return () => clearTimeout(timer)
  }, [endCount, onRef, words, lose, fold, start])

  return {
    on, onRef, flushing, transcript, error, isSupported, lastWordAt,
    /** What the box shows. */
    text: joinWords(kept, transcript),
    words, open, off, shut, clear, edit, take, add, mark, newWords, countFromNow, flush,
  }
}
