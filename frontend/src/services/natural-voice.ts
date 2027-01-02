/**
 * The natural voices this app's own server can speak in (speech/), and playing what it sends.
 * Text goes to that server only.
 */
import { audioContext } from './beep'
import { apiFetch, withTimeout } from './session'
import { englishVoices, savedVoiceURI, voiceForSpeech } from './speech-voices'

export interface NaturalVoice {
  id: string
  name: string
  description?: string
}

const PREFIX = 'natural:'
const RETRY_AFTER_MS = 60_000
const LIST_TIMEOUT_MS = 5000
/** Longer than this wait for a piece, and the device voice says it instead. */
export const PIECE_WAIT_MS = 4000
const RESUME_TIMEOUT_MS = 500
const END_GRACE_MS = 3000

let voices: NaturalVoice[] = []
let loading: Promise<void> | null = null
/** 0 until the list has been asked for. */
let askAgainAt = 0
/** Until then, after a failure, the device voice is used. */
let restUntil = 0
const listeners = new Set<() => void>()
/** How many speeches in a natural voice are under way. */
let speaking = 0
const speakingListeners = new Set<() => void>()

/** Whether a natural voice is what is being heard. */
export const naturalSpeaking = () => speaking > 0

export function onNaturalSpeaking(listener: () => void): () => void {
  speakingListeners.add(listener)
  return () => {
    speakingListeners.delete(listener)
  }
}

function countSpeaking(change: number): void {
  speaking += change
  speakingListeners.forEach((listener) => listener())
}

/** How a natural voice is saved, apart from the browser's own voices. */
export const naturalVoiceURI = (id: string) => PREFIX + id

export const naturalVoices = () => voices

export const naturalVoicesLoading = () => loading

export function onNaturalVoices(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

async function fetchVoices(): Promise<void> {
  try {
    const list = await withTimeout(LIST_TIMEOUT_MS, async (signal) => {
      const res = await apiFetch('/api/voice/voices', { credentials: 'include', signal })
      return res.ok ? (await res.json()).voices : []
    })
    if (!Array.isArray(list) || list.length === 0) return
    voices = list
    listeners.forEach((listener) => listener())
  } catch {
    // Asked again later.
  }
}

/** Asks once; after an empty answer or none, again no sooner than a minute later. */
export function loadNaturalVoices(): Promise<void> {
  if (voices.length > 0 || Date.now() < askAgainAt) return loading ?? Promise.resolve()
  askAgainAt = Date.now() + RETRY_AFTER_MS
  loading = fetchVoices().finally(() => {
    loading = null
  })
  return loading
}

export function retryNaturalVoices(): void {
  if (askAgainAt > 0) void loadNaturalVoices()
}

/** The student's natural voice, picked or by default; none if they picked one of the browser's. */
export function selectedNaturalVoice(): string | undefined {
  const saved = savedVoiceURI()
  if (saved && !saved.startsWith(PREFIX) && window.speechSynthesis) {
    const device = englishVoices()
    // Not loaded yet, or still there.
    if (device.length === 0 || device.some((voice) => voice.voiceURI === saved)) return undefined
  }
  return (voices.find(({ id }) => naturalVoiceURI(id) === saved) ?? voices[0])?.id
}

/** Whether the browser can speak without an online voice the student did not pick. */
export function deviceCanSpeak(): boolean {
  return !!window.speechSynthesis && (!!voiceForSpeech() || englishVoices().length === 0)
}

/** Call after a failure, so that the next things said don't wait to fail too. */
export function restNaturalVoice(): void {
  restUntil = Date.now() + RETRY_AFTER_MS
}

export function wakeNaturalVoice(): void {
  restUntil = 0
}

/**
 * The natural voice to speak in now, which needs a connection. None for a while after a
 * failure, unless nothing else can speak.
 */
export function naturalVoiceForSpeech(): string | undefined {
  if (!navigator.onLine || (Date.now() < restUntil && deviceCanSpeak())) return undefined
  return selectedNaturalVoice()
}

export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** The server refuses to read a textbook aloud while an exam is in progress. */
export class ReadingOffError extends Error {}

/** The MP3 of a piece of text. `reading` says that it is from a textbook. */
export async function fetchSpeech(text: string, voice: string, signal: AbortSignal, reading?: boolean): Promise<ArrayBuffer> {
  const res = await apiFetch('/api/voice/speak', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice, reading }),
    signal,
  })
  if (reading && res.status === 409) throw new ReadingOffError()
  if (!res.ok) throw new Error(`Speech failed: ${res.status}`)
  return res.arrayBuffer()
}

async function fetchPiece(text: string, voice: string, signal: AbortSignal): Promise<AudioBuffer> {
  const data = await fetchSpeech(text, voice, signal)
  // Older Safari takes callbacks rather than returning a promise.
  return new Promise((resolve, reject) => {
    void audioContext().decodeAudioData(data, resolve, reject)
  })
}

async function play(buffer: AudioBuffer, signal: AbortSignal): Promise<void> {
  const context = audioContext()
  const running = () => context.state === 'running'
  if (!running()) {
    // Stays unanswered where audio was never unlocked by a tap.
    await within(RESUME_TIMEOUT_MS, context.resume())
    if (!running()) throw new Error('Audio is off')
  }
  if (signal.aborted) return
  const source = context.createBufferSource()
  source.buffer = buffer
  source.connect(context.destination)
  const stop = () => source.stop()
  signal.addEventListener('abort', stop)
  try {
    // A source that is interrupted may never report that it ended.
    await within(buffer.duration * 1000 + END_GRACE_MS, new Promise<void>((resolve) => {
      source.onended = () => resolve()
      source.start()
    }))
  } finally {
    signal.removeEventListener('abort', stop)
    source.stop()
  }
}

/**
 * Says the pieces in order, getting each while the one before it plays. Rejects at the first
 * that can't be said; `onPiece` has then been given its index. Aborting stops the sound at once.
 */
export async function sayNaturally(
  pieces: string[],
  voice: string,
  signal: AbortSignal,
  onPiece: (index: number) => void
): Promise<void> {
  const request = new AbortController()
  let counted = false
  const quietened = () => {
    if (!counted) return
    counted = false
    countSpeaking(-1)
  }
  const cancel = () => {
    request.abort()
    quietened()
  }
  signal.addEventListener('abort', cancel)
  const get = (i: number) => {
    const piece = fetchPiece(pieces[i], voice, request.signal)
    // Fetched ahead, so it may fail before anyone waits for it.
    piece.catch(() => {})
    return piece
  }
  try {
    let next = get(0)
    for (let i = 0; i < pieces.length && !signal.aborted; i++) {
      onPiece(i)
      // Timed from when the piece is wanted: it is fetched while the one before it plays.
      const buffer = await within(PIECE_WAIT_MS, next)
      if (signal.aborted) return
      if (i + 1 < pieces.length) next = get(i + 1)
      if (!counted) {
        counted = true
        countSpeaking(1)
      }
      await play(buffer, signal)
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    request.abort()
    quietened()
  }
}
