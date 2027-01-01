/**
 * Listens while Voice speaks, so that the student can talk over it. Speech recognition hears the
 * speakers too, so it is run on a mic track with echo cancellation, which only desktop Chromium 135
 * or later can do. It has not been tried with a real microphone.
 */

const MIN_CHROMIUM = 135
/** Words of its own that stop Voice. */
const WORDS_TO_STOP = 2
/** This many of Voice's words in a row mean the cancelling is not working. */
const ECHO_RUN = 3
const AT_ONCE_MS = 1000
const AT_ONCE_LIMIT = 3

interface Recognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onstart: (() => void) | null
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(track: MediaStreamTrack): void
  abort(): void
}

interface UserAgentData {
  mobile?: boolean
  platform?: string
  brands?: { brand: string; version: string }[]
}

// For the rest of the visit, once Voice has heard itself.
let heardItself = false

const recognitionCtor = () => {
  const w = window as unknown as Record<'SpeechRecognition' | 'webkitSpeechRecognition', (new () => Recognition) | undefined>
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

export function canInterrupt(): boolean {
  if (heardItself) return false
  const ua = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData
  if (!ua || ua.mobile !== false || ua.platform === 'Android' || /android/i.test(navigator.userAgent)) return false
  const recent = ua.brands?.some((b) => b.brand === 'Chromium' && Number(b.version) >= MIN_CHROMIUM)
  return !!recent && !!navigator.mediaDevices?.getUserMedia && !!recognitionCtor()
}

/** For tests: a visit starts over. */
export function resetInterrupt(): void {
  heardItself = false
}

const toWords = (text: string) =>
  text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9.]+|\.(?!\d)/g, ' ').trim().split(' ').filter(Boolean)

/**
 * What was heard while `spoken` was being said. `echo`: Voice heard itself. `words`: the student
 * is talking, and these begin what they are saying. Neither: too little to act on.
 */
export function judgeHeard(
  heard: string, spoken: string, isCommand: (words: string) => boolean,
  isChoice: (words: string) => boolean = () => false, saying = ''
): { echo: boolean; words?: string; ignored?: boolean } {
  const said = ` ${toWords(spoken).join(' ')} `
  const raw = heard.trim().split(/\s+/)
  const plain = raw.map((word) => toWords(word).join(' '))
  const all = plain.filter(Boolean)
  const inSpoken = (words: string[]) => said.includes(` ${words.join(' ')} `)
  // A whole command never counts as an echo. Where Voice says it too, it is taken as the student's
  // only if it picks an answer, which is read back and not submitted, and is not being read now.
  if (all.length > 0 && isCommand(heard.trim())) {
    const now = ` ${toWords(saying || spoken).join(' ')} `
    const theirs = !inSpoken(all) || (isChoice(heard.trim()) && !now.includes(` ${all.join(' ')} `))
    return theirs ? { echo: false, words: heard.trim() } : { echo: false, ignored: true }
  }
  const own = all.filter((word) => !inSpoken([word]))
  const run = all.some((_, i) => i + ECHO_RUN <= all.length && inSpoken(all.slice(i, i + ECHO_RUN)))
  if (run || (all.length >= WORDS_TO_STOP && inSpoken(all))) return { echo: true }
  if (own.length < WORDS_TO_STOP) return { echo: false }
  // From the first word that is not Voice's: words they share may follow it.
  return { echo: false, words: raw.slice(plain.findIndex((word) => word && !inSpoken([word]))).join(' ') }
}

interface Options {
  /** What Voice is saying. */
  spoken: string
  isCommand: (words: string) => boolean
  /** Whether a command only picks an answer. */
  isChoice?: (words: string) => boolean
  /** The part of `spoken` being read just now; empty where not known. */
  saying?: () => string
  /** Whether the student can now be heard over Voice. */
  onListening: (listening: boolean) => void
  /** They spoke: stop Voice, and start their question with `words`. */
  onInterrupt: (words: string) => void
}

async function microphone(): Promise<MediaStream> {
  // Never a prompt from here: only where the mic has already been allowed.
  const permission = await navigator.permissions.query({ name: 'microphone' as PermissionName })
  if (permission.state !== 'granted') throw new Error('The mic is not allowed')
  try {
    // "all" cancels what this computer plays, not only a call's other side. Not every browser has it.
    const all = { echoCancellation: { exact: 'all' } } as unknown as MediaTrackConstraints
    return await navigator.mediaDevices.getUserMedia({ audio: all })
  } catch (e) {
    // Only where "all" is not understood. A refusal is not asked about again.
    const name = (e as Error).name
    if (name !== 'OverconstrainedError' && name !== 'TypeError') throw e
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } })
  }
}

/** Returns what stops it and lets the mic go. Any failure just stops it: tapping the mic still works. */
export function listenForInterrupt({
  spoken, isCommand, isChoice, saying, onListening, onInterrupt,
}: Options): () => void {
  let stream: MediaStream | null = null
  let recognition: Recognition | null = null
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    try {
      recognition?.abort()
    } catch {
      // Already over.
    }
    stream?.getTracks().forEach((track) => track.stop())
    onListening(false)
  }

  const judge = (heard: string) => judgeHeard(heard, spoken, isCommand, isChoice, saying?.())

  const listen = (track: MediaStreamTrack) => {
    const Ctor = recognitionCtor()!
    let startedAt = 0
    let atOnce = 0
    const run = () => {
      const r = new Ctor()
      recognition = r
      // How many words at the start were a command that may have been Voice's: not the student's.
      let dropped = 0
      r.continuous = true
      r.interimResults = true
      r.lang = 'en-US'
      r.onstart = () => {
        if (!stopped) onListening(true)
      }
      r.onresult = (event) => {
        if (stopped) return
        const all = Array.from(event.results, (result) => result[0].transcript).join(' ').trim().split(/\s+/)
        const { echo, words, ignored } = judge(all.slice(dropped).join(' '))
        // Voice hearing itself is told from all of it, dropped words included.
        if (echo || (dropped > 0 && judge(all.join(' ')).echo)) {
          heardItself = true
          stop()
        } else if (words) {
          stop()
          onInterrupt(words)
        } else if (ignored) {
          dropped = all.length
        }
      }
      r.onerror = (event) => {
        if (event.error !== 'no-speech') stop()
      }
      r.onend = () => {
        if (stopped) return
        atOnce = Date.now() - startedAt < AT_ONCE_MS ? atOnce + 1 : 0
        if (atOnce >= AT_ONCE_LIMIT) stop()
        else run()
      }
      startedAt = Date.now()
      try {
        r.start(track)
      } catch {
        stop()
      }
    }
    run()
  }

  microphone().then((got) => {
    stream = got
    const track = got.getAudioTracks()[0]
    const cancelling: unknown = track?.getSettings().echoCancellation
    // "remote-only" leaves this computer's own sound in.
    if (stopped || (cancelling !== true && cancelling !== 'all')) {
      got.getTracks().forEach((t) => t.stop())
      stopped = true
      return
    }
    listen(track)
  }).catch(stop)

  return stop
}
