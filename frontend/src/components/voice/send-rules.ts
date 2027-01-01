/** When Voice sends by itself, and what its bar says. Pure, so that each rule can be read and tested. */

export type Pause = 'normal' | 'longer'

const PAUSE_MS: Record<Pause, number> = { normal: 2000, longer: 6000 }
const UNFINISHED_MS = 6000
/** After "Wait" in hands-free. */
export const WAIT_SEND_MS = 10_000
/** Outside hands-free, this long with nothing new closes the mic. */
export const QUIET_MS = 30_000

// A sentence that stops on one of these is a thinking pause, not the end.
const UNFINISHED = /(?:^|\s)(?:and|or|but|because|the|a|an|of|between|with|to|um|uh)$/

/** How long after the last new word. A command is short and whole, so it never waits longer. */
export function sendDelay(words: string, pause: Pause, isCommand: boolean): number {
  if (isCommand) return PAUSE_MS.normal
  const end = words.toLowerCase().replace(/[^a-z0-9]+$/, '')
  return UNFINISHED.test(end) ? UNFINISHED_MS : PAUSE_MS[pause]
}

/** Puts newly heard words after those already in the box, which is left alone until there are any. */
export function joinWords(before: string, after: string): string {
  if (!after) return before
  if (!before) return after
  return `${before.trimEnd()} ${after.trimStart()}`
}

export interface BarState {
  supported: boolean
  conversation: boolean
  speaking: boolean
  thinking: boolean
  micOn: boolean
  /** The mic is listening for the student to talk over Voice. */
  interrupting: boolean
  hasWords: boolean
  /** Whether words send by themselves. */
  auto: boolean
  /** The conversation has just ended for lack of words. */
  quiet: boolean
  /** No conversation has been started on this device. */
  firstTime: boolean
}

/** The status line. The words are never part of it, so that a screen reader does not repeat them. */
export function barStatus(s: BarState): string {
  if (s.speaking) {
    if (s.interrupting) return 'Speaking. Talk to interrupt.'
    return s.conversation && s.supported ? 'Speaking. Tap the mic to interrupt.' : 'Speaking.'
  }
  if (!s.conversation || !s.supported) {
    if (s.thinking) return 'Thinking.'
    if (s.quiet) return 'It was quiet, so the mic is off.'
    return s.firstTime && s.supported ? 'Tap Start talking once, then just talk.' : ''
  }
  if (!s.micOn) return "Mic is off. Your words won't send by themselves."
  // Words that wait for Send are not being thought about.
  if (s.thinking && (s.auto || !s.hasWords)) return 'Thinking. Keep talking to add more.'
  return listeningText(s.auto)
}

export const listeningText = (auto: boolean) => (auto ? 'Listening...' : "Listening... press Send when you're done")
