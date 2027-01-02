/**
 * Reads one textbook section aloud, in the natural voice where it can and else the device's.
 * Audio is asked for a little ahead, not for the whole section: the speech service makes one
 * piece at a time, and each student has an hourly limit.
 */
import { MAX_NATURAL_CHUNK, splitSpeech } from '../hooks/useSpeechRecognition'
import {
  deviceCanSpeak, fetchSpeech, loadNaturalVoices, naturalVoiceForSpeech, PIECE_WAIT_MS,
  ReadingOffError, restNaturalVoice, within,
} from '../services/natural-voice'
import { bestLocalVoice, isOnline, voiceForSpeech } from '../services/speech-voices'
import { sentencesIn, type Sentence } from './bookReading'
import { readerLog } from './readerLogger'

export const TABLE_NOTE = "There's a table here. It's on your screen."
const AHEAD = 2
/** For the first sound, as the speech service can be slow after being idle. */
const FIRST_WAIT_MS = 10_000
const WORDS_PER_MINUTE = 160

/** Footnote marks and reference lists are left out by sentencesIn itself. */
export const sectionSentences = (article: Element) =>
  sentencesIn(article, {
    skip: 'figcaption, .wp-caption-text, .interactive-content',
    instead: { selector: '.chapter-table, table', text: TABLE_NOTE },
  })

export const minutesToRead = (sentences: Sentence[]) =>
  Math.max(1, Math.round(sentences.reduce((sum, { text }) => sum + text.split(' ').length, 0) / WORDS_PER_MINUTE))

export interface Piece {
  text: string
  sentence: number
}

/** Long sentences are said in parts, as the natural voice takes longer the longer the text is. */
export const piecesOf = (sentences: Sentence[]): Piece[] =>
  sentences.flatMap(({ text }, sentence) =>
    // The table note is two sentences, said as one.
    (text.length <= MAX_NATURAL_CHUNK ? [text] : splitSpeech(text, MAX_NATURAL_CHUNK))
      // A cut can leave punctuation by itself, which there is nothing to say for.
      .filter((part) => /[\p{L}\p{N}]/u.test(part))
      .map((part) => ({ text: part, sentence })))

export interface PlayerEvents {
  /** The sentence now being said. `moved` when the student asked for it. */
  sentence: (index: number, moved: boolean) => void
  playing: (playing: boolean) => void
  /** Waiting for the first sound. */
  preparing: (waiting: boolean) => void
  /** Over: read to the end, or stopped, or nothing could say it. */
  ended: (why: 'done' | 'failed' | 'exam') => void
}

interface Fetched {
  audio: Promise<Blob>
  request: AbortController
  done: boolean
}

/** A moment of silence, played from the tap so that the browser lets sound follow. */
function silence(): Blob {
  const bytes = new Uint8Array(46)
  const view = new DataView(bytes.buffer)
  const tag = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  tag(0, 'RIFF'); view.setUint32(4, 38, true); tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 8000, true); view.setUint32(28, 16000, true); view.setUint16(32, 2, true)
  view.setUint16(34, 16, true); tag(36, 'data'); view.setUint32(40, 2, true)
  return new Blob([bytes], { type: 'audio/wav' })
}

export function sectionPlayer(pieces: Piece[], events: PlayerEvents, firstSpeed: number) {
  // An audio element, as it keeps the voice's pitch at other speeds.
  const audio = new Audio()
  const cache = new Map<number, Fetched>()
  let url = ''
  let natural: string | undefined
  let device: SpeechSynthesisVoice | undefined
  // Held so that it is not garbage collected before its events fire.
  let utterance: SpeechSynthesisUtterance | null = null
  let speed = firstSpeed
  let current = 0
  // Changes whenever what is sounding is no longer wanted.
  let token = 0
  let playing = true
  /** The piece the audio element holds, which can be paused and carried on. */
  let loaded = -1
  let started = false
  let over = false
  /** Whether the voice has been chosen. */
  let ready = false

  const load = (blob: Blob) => {
    if (url) URL.revokeObjectURL(url)
    url = URL.createObjectURL(blob)
    audio.src = url
  }

  const setPlaying = (value: boolean) => {
    playing = value
    events.playing(value)
  }

  const hush = () => {
    token++
    audio.onended = audio.onerror = audio.onpause = null
    audio.pause()
    const synth = window.speechSynthesis
    if (utterance && synth && (synth.speaking || synth.pending || synth.paused)) synth.cancel()
    utterance = null
    loaded = -1
  }

  const finish = (why: 'done' | 'failed' | 'exam') => {
    if (over) return
    over = true
    hush()
    cache.forEach((piece) => piece.request.abort())
    cache.clear()
    if (url) URL.revokeObjectURL(url)
    events.ended(why)
  }

  const fetched = (index: number): Fetched => {
    let piece = cache.get(index)
    if (piece) return piece
    const request = new AbortController()
    const made: Fetched = {
      request,
      done: false,
      audio: fetchSpeech(pieces[index].text, natural!, request.signal, true)
        .then((data) => new Blob([data], { type: 'audio/mpeg' })),
    }
    cache.set(index, made)
    made.audio.then(
      () => { made.done = true },
      () => { if (cache.get(index) === made) cache.delete(index) },
    )
    piece = made
    return piece
  }

  /** Gets the next pieces, one after another. */
  const fetchAhead = async (from: number, mine: number) => {
    for (let i = from + 1; i <= from + AHEAD && i < pieces.length; i++) {
      if (mine !== token) return
      try {
        await fetched(i).audio
      } catch {
        // Seen to when it is wanted.
        return
      }
    }
  }

  /** Nothing heard yet, so "Getting ready" shows: waits longer, and asks again if refused. */
  const firstAudio = (index: number, mine: number) =>
    within(FIRST_WAIT_MS, fetched(index).audio.catch((error) => {
      // No longer wanted (given up, paused, skipped), or off for an exam.
      if (mine !== token || error instanceof ReadingOffError) throw error
      return fetched(index).audio
    }))

  const sounding = () => {
    started = true
    events.preparing(false)
  }

  const speakOnDevice = (index: number) => {
    if (over) return
    const synth = window.speechSynthesis
    if (!synth || !deviceCanSpeak()) return finish('failed')
    const mine = token
    const said = new SpeechSynthesisUtterance(pieces[index].text)
    if (device) said.voice = device
    said.lang = device?.lang ?? 'en-US'
    said.rate = speed
    said.onstart = () => { if (mine === token) sounding() }
    said.onend = () => { if (mine === token) void play(index + 1) }
    said.onerror = (event) => {
      if (mine !== token) return
      // Cancelled by something else on the page.
      if (event.error === 'canceled' || event.error === 'interrupted') {
        hush()
        setPlaying(false)
        return
      }
      // An online voice fails without a connection: read on with one on the device.
      const fallback = device && isOnline(device) ? bestLocalVoice() : undefined
      if (!fallback) return finish('failed')
      device = fallback
      void play(index)
    }
    utterance = said
    synth.speak(said)
    sounding()
  }

  const giveUpNatural = (index: number, error: unknown) => {
    if (error instanceof ReadingOffError) return finish('exam')
    readerLog.warn('listen.natural_failed', { error: String(error) })
    restNaturalVoice()
    natural = undefined
    device = voiceForSpeech()
    cache.forEach((piece) => piece.request.abort())
    cache.clear()
    hush()
    if (playing) speakOnDevice(index)
  }

  /** Starts, or carries on, what the audio element holds. */
  const sound = async (index: number) => {
    const mine = token
    const unwanted = () => mine !== token || over || !playing
    try {
      await audio.play()
    } catch (error) {
      // A pause, a skip or closing rejects a play() that hasn't started yet.
      if (unwanted()) return
      if ((error as Error).name !== 'AbortError') return giveUpNatural(index, error)
      // Paused by something other than the student.
      if (audio.paused) {
        events.preparing(false)
        setPlaying(false)
      }
      return
    }
    if (unwanted()) return
    // Paused by the system, such as for a phone call.
    audio.onpause = () => {
      if (mine === token && audio.paused && !audio.ended) setPlaying(false)
    }
    sounding()
    void fetchAhead(index, mine)
  }

  const play = async (index: number, moved = false) => {
    if (over) return
    hush()
    if (index >= pieces.length) return finish('done')
    const mine = token
    current = index
    setPlaying(true)
    events.sentence(pieces[index].sentence, moved)
    if (!natural) return speakOnDevice(index)
    // What was asked for and is no longer near is given up.
    cache.forEach((piece, i) => {
      if (piece.done || (i >= index && i <= index + AHEAD)) return
      piece.request.abort()
      cache.delete(i)
    })
    // A skip from a pause can get here before anything has sounded.
    if (!started) events.preparing(true)
    try {
      const blob = await (started ? within(PIECE_WAIT_MS, fetched(index).audio) : firstAudio(index, mine))
      if (mine !== token) return
      load(blob)
      audio.preservesPitch = true
      audio.defaultPlaybackRate = audio.playbackRate = speed
      audio.onended = () => void play(index + 1)
      audio.onerror = () => giveUpNatural(index, 'audio error')
      loaded = index
      await sound(index)
    } catch (error) {
      if (mine === token) giveUpNatural(index, error)
    }
  }

  const firstPiece = (sentence: number) => pieces.findIndex((piece) => piece.sentence === sentence)

  return {
    /** Call from the tap itself. */
    unlock() {
      load(silence())
      void audio.play()?.catch(() => {})
    },
    async start() {
      events.preparing(true)
      await loadNaturalVoices()
      if (over) return
      natural = naturalVoiceForSpeech()
      device = voiceForSpeech()
      ready = true
      // Paused while getting ready.
      if (playing) void play(0, true)
    },
    pause() {
      if (loaded >= 0) {
        audio.onpause = null
        audio.pause()
      } else hush()
      // Until a voice is chosen it is still getting ready, and nothing can be skipped.
      if (!started && ready) events.preparing(false)
      setPlaying(false)
    },
    resume() {
      if (!started) events.preparing(true)
      if (!ready) return setPlaying(true)
      if (loaded !== current) return void play(current, true)
      setPlaying(true)
      events.sentence(pieces[current].sentence, true)
      void sound(current)
    },
    /** One sentence on or back. */
    skip(by: 1 | -1) {
      if (!ready) return
      const sentence = Math.max(0, pieces[current].sentence + by)
      const index = firstPiece(sentence)
      void play(index < 0 ? pieces.length : index, true)
    },
    setSpeed(value: number) {
      speed = value
      audio.defaultPlaybackRate = audio.playbackRate = value
      // A device voice takes a new speed only from the start of what it says.
      if (playing && utterance) void play(current)
    },
    stop() {
      finish('done')
    },
  }
}

export type SectionPlayer = ReturnType<typeof sectionPlayer>
