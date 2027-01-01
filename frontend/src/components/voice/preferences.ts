/** Voice's choices, kept on this device. Storage that is full or blocked leaves the defaults. */
import type { Pause } from './send-rules'
import type { AnswerLength } from './VoiceSettings'

const ANSWER_LENGTH = 'voice-answer-length'
const AUTO_SEND = 'voice-auto-send'
const PAUSE = 'voice-pause'
const TALKED = 'voice-talked'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // The choice lasts while Voice is open.
  }
}

export const savedAnswerLength = (): AnswerLength => (read(ANSWER_LENGTH) === 'full' ? 'full' : 'short')
export const saveAnswerLength = (value: AnswerLength) => write(ANSWER_LENGTH, value)

export const savedAutoSend = () => read(AUTO_SEND) !== 'off'
export const saveAutoSend = (on: boolean) => write(AUTO_SEND, on ? 'on' : 'off')

export const savedPause = (): Pause => (read(PAUSE) === 'longer' ? 'longer' : 'normal')
export const savePause = (value: Pause) => write(PAUSE, value)

/** Whether a conversation was ever started here: the first-time line goes after it. */
export const hasTalked = () => read(TALKED) === 'yes'
export const noteTalked = () => write(TALKED, 'yes')
