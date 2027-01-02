import { useCallback, useEffect, useRef, useState } from 'react'
import { readerLog } from '../reader/readerLogger'
import { bestLocalVoice, isOnline, voiceForSpeech } from '../services/speech-voices'

const SPEED_STEPS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0] as const

interface AudioReaderState {
  isPlaying: boolean
  isPaused: boolean
  currentSentence: number
  totalSentences: number
  speed: number
  voices: SpeechSynthesisVoice[]
  selectedVoiceURI: string | null
  isAvailable: boolean
}

export interface SpokenSentence {
  text: string
  /** Its place among the sentences of its section, and how many those are. */
  index: number
  total: number
  /** Brings it on screen. `skipped` when the student moved to it. */
  show?: (skipped: boolean) => void
}

export interface Reading {
  /** The sentences of the section it starts in, and the one to start with. */
  first: SpokenSentence[]
  start: number
  /** The next section's sentences, or none at the end. */
  next: () => SpokenSentence[]
}

const NOTICE_MS = 6000

function defaultVoiceURI(available: SpeechSynthesisVoice[]): string | null {
  const voice =
    voiceForSpeech() ??
    available.find((v) => v.default) ??
    available.find((v) => v.lang.startsWith('en')) ??
    available[0]
  return voice?.voiceURI ?? null
}

export function useAudioReader() {
  const [state, setState] = useState<AudioReaderState>({
    isPlaying: false,
    isPaused: false,
    currentSentence: 0,
    totalSentences: 0,
    speed: 1.0,
    voices: [],
    selectedVoiceURI: null,
    isAvailable: typeof window !== 'undefined' && 'speechSynthesis' in window,
  })
  // Why nothing is being read, shown for a few seconds.
  const [notice, setNotice] = useState<string | null>(null)

  // Refs to hold mutable state that the speech callbacks close over
  const sentencesRef = useRef<SpokenSentence[]>([])
  const nextSectionRef = useRef<Reading['next']>(() => [])
  // Changes on every speak and cancel: some browsers fire onend for a cancelled utterance.
  const tokenRef = useRef(0)
  // Held so that it is not garbage collected before its events fire.
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null)
  const currentIndexRef = useRef(0)
  const speedRef = useRef(1.0)
  const voiceURIRef = useRef<string | null>(null)
  // Until the student picks here, the default follows the voices as they load.
  const pickedRef = useRef(false)
  // From the first sentence until finished or stopped, pauses included.
  const inPlaybackRef = useRef(false)
  // The device voice that took over after an online one failed, for the rest of the playback.
  const fallbackURIRef = useRef<string | null>(null)
  const playingRef = useRef(false)
  const speedIndexRef = useRef(1) // index into SPEED_STEPS, default 1.0

  // Keep refs in sync with state
  useEffect(() => {
    speedRef.current = state.speed
  }, [state.speed])

  useEffect(() => {
    voiceURIRef.current = state.selectedVoiceURI
  }, [state.selectedVoiceURI])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(null), NOTICE_MS)
    return () => clearTimeout(timeout)
  }, [notice])

  const cancel = useCallback(() => {
    tokenRef.current++
    speechSynthesis.cancel()
  }, [])

  /** Makes way for another utterance. Some engines drop a speak() that follows cancel(). */
  const interrupt = useCallback(() => {
    const { speaking, pending, paused } = speechSynthesis
    if (speaking || pending || paused) cancel()
    else tokenRef.current++
  }, [cancel])

  // --- Voice loading ---
  const loadVoices = useCallback(() => {
    if (!state.isAvailable) return
    const available = speechSynthesis.getVoices()
    if (available.length === 0) return

    // A playback keeps its voice; the next Play applies the new default.
    const keep = pickedRef.current || inPlaybackRef.current
    setState((prev) => ({
      ...prev,
      voices: available,
      selectedVoiceURI: keep ? prev.selectedVoiceURI : defaultVoiceURI(available),
    }))
  }, [state.isAvailable])

  useEffect(() => {
    if (!state.isAvailable) return

    loadVoices()
    speechSynthesis.addEventListener('voiceschanged', loadVoices)

    // Warn if voices haven't loaded after 3 seconds
    const voiceTimeout = setTimeout(() => {
      const voices = speechSynthesis.getVoices()
      if (voices.length === 0) {
        readerLog.warn('audio.no_voices', { message: 'No voices loaded after 3 seconds' })
      }
    }, 3000)

    return () => {
      clearTimeout(voiceTimeout)
      speechSynthesis.removeEventListener('voiceschanged', loadVoices)
      playingRef.current = false
      cancel()
    }
  }, [state.isAvailable, loadVoices, cancel])

  // --- Core speak function ---
  /** Loads sections until there is a sentence at `index`, if the book has one. */
  const loadTo = useCallback((index: number) => {
    while (index >= sentencesRef.current.length) {
      const more = nextSectionRef.current()
      if (more.length === 0) break
      sentencesRef.current = sentencesRef.current.concat(more)
    }
  }, [])

  const speakSentence = useCallback(
    (index: number, skipped = false, finished = false) => {
      if (!state.isAvailable) return
      // After the end of an utterance there is nothing to cancel.
      if (finished) tokenRef.current++
      else interrupt()
      loadTo(index)
      const sentence = sentencesRef.current[index]
      if (!sentence) {
        // Finished all sentences
        playingRef.current = false
        inPlaybackRef.current = false
        currentIndexRef.current = 0
        setState((prev) => ({
          ...prev,
          isPlaying: false,
          isPaused: false,
          currentSentence: 0,
        }))
        readerLog.info('audio.finished')
        return
      }

      currentIndexRef.current = index
      inPlaybackRef.current = true
      playingRef.current = true
      setState((prev) => ({
        ...prev,
        isPlaying: true,
        isPaused: false,
        currentSentence: sentence.index,
        totalSentences: sentence.total,
      }))
      sentence.show?.(skipped)

      const utterance = new SpeechSynthesisUtterance(sentence.text)
      utterance.rate = speedRef.current
      utterance.pitch = 1.0

      // Resolve voice
      const voices = speechSynthesis.getVoices()
      const uri = fallbackURIRef.current ?? voiceURIRef.current
      if (uri) {
        const voice = voices.find((v) => v.voiceURI === uri) ?? null
        if (voice) utterance.voice = voice
      }

      const token = tokenRef.current
      utterance.onend = () => {
        if (token === tokenRef.current) {
          speakSentence(index + 1, false, true)
        }
      }

      utterance.onerror = (e) => {
        if (token !== tokenRef.current) return
        if (e.error !== 'canceled' && e.error !== 'interrupted') {
          readerLog.error('audio.speech_error', e.error, {
            sentence: index,
          })
          // An online voice fails without a connection: read on with one on the device.
          const fallback = utterance.voice && isOnline(utterance.voice) ? bestLocalVoice() : undefined
          if (fallback) {
            fallbackURIRef.current = fallback.voiceURI
            speakSentence(index)
            return
          }
          playingRef.current = false
          inPlaybackRef.current = false
          currentIndexRef.current = 0
          setState((prev) => ({
            ...prev,
            isPlaying: false,
            isPaused: false,
            currentSentence: 0,
            totalSentences: 0,
          }))
          setNotice('Read-aloud stopped because the voice failed.')
        }
      }

      utteranceRef.current = utterance
      speechSynthesis.speak(utterance)
    },
    [state.isAvailable, interrupt, loadTo]
  )

  // --- Public methods ---

  /** `open` gives what to read, or null if there is nothing. */
  const play = useCallback(
    (open: () => Reading | null) => {
      if (!state.isAvailable) return

      // Cancel any stale speech state before starting fresh
      interrupt()
      playingRef.current = false
      setNotice(null)

      // Check if voices are available before attempting to play
      const availableVoices = speechSynthesis.getVoices()
      if (availableVoices.length === 0) {
        readerLog.warn('audio.no_voices', { message: 'No speech synthesis voices available' })
        setNotice('This browser has no voice to read with.')
        return
      }

      const reading = open()
      if (!reading) {
        readerLog.warn('audio.no_content')
        setNotice('There is no text to read from this page on.')
        return
      }

      if (!pickedRef.current) {
        const uri = defaultVoiceURI(availableVoices)
        voiceURIRef.current = uri
        setState((prev) => ({ ...prev, selectedVoiceURI: uri }))
      }
      fallbackURIRef.current = null

      sentencesRef.current = reading.first
      nextSectionRef.current = reading.next

      readerLog.info('audio.play', { sentences: reading.first.length })
      speakSentence(reading.start)
    },
    [state.isAvailable, interrupt, speakSentence]
  )

  // Cancels instead of speechSynthesis.pause(), which Android treats as cancel.
  const pause = useCallback(() => {
    if (!state.isAvailable) return
    cancel()
    playingRef.current = false
    setState((prev) => ({ ...prev, isPlaying: false, isPaused: true }))
    readerLog.info('audio.pause')
  }, [state.isAvailable, cancel])

  const resume = useCallback(() => {
    if (!state.isAvailable) return
    speakSentence(currentIndexRef.current)
    readerLog.info('audio.resume')
  }, [state.isAvailable, speakSentence])

  const stop = useCallback(() => {
    setNotice(null)
    if (!state.isAvailable) return
    cancel()
    playingRef.current = false
    inPlaybackRef.current = false
    currentIndexRef.current = 0
    sentencesRef.current = []
    nextSectionRef.current = () => []
    setState((prev) => ({
      ...prev,
      isPlaying: false,
      isPaused: false,
      currentSentence: 0,
      totalSentences: 0,
    }))
    readerLog.info('audio.stop')
  }, [state.isAvailable, cancel])

  const skipForward = useCallback(() => {
    if (!state.isAvailable || sentencesRef.current.length === 0) return
    loadTo(currentIndexRef.current + 1)
    speakSentence(Math.min(currentIndexRef.current + 1, sentencesRef.current.length - 1), true)
  }, [state.isAvailable, loadTo, speakSentence])

  const skipBackward = useCallback(() => {
    if (!state.isAvailable || sentencesRef.current.length === 0) return
    speakSentence(Math.max(currentIndexRef.current - 1, 0), true)
  }, [state.isAvailable, speakSentence])

  const cycleSpeed = useCallback(() => {
    speedIndexRef.current =
      (speedIndexRef.current + 1) % SPEED_STEPS.length
    const newSpeed = SPEED_STEPS[speedIndexRef.current]
    speedRef.current = newSpeed
    setState((prev) => ({ ...prev, speed: newSpeed }))

    // If currently playing, restart the current sentence at the new speed
    if (playingRef.current) {
      speakSentence(currentIndexRef.current)
    }

    readerLog.info('audio.speed_change', { speed: newSpeed })
  }, [speakSentence])

  const setVoice = useCallback(
    (voiceURI: string) => {
      pickedRef.current = true
      fallbackURIRef.current = null
      voiceURIRef.current = voiceURI
      setState((prev) => ({ ...prev, selectedVoiceURI: voiceURI }))

      // If currently playing, restart current sentence with new voice
      if (playingRef.current) {
        speakSentence(currentIndexRef.current)
      }

      readerLog.info('audio.voice_change', { voiceURI })
    },
    [speakSentence]
  )

  return {
    ...state,
    notice,
    play,
    pause,
    resume,
    stop,
    skipForward,
    skipBackward,
    cycleSpeed,
    setVoice,
  }
}

export type AudioReaderAPI = ReturnType<typeof useAudioReader>
