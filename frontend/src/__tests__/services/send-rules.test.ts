import { describe, it, expect } from 'vitest'
import { barStatus, joinWords, sendDelay } from '../../components/voice/send-rules'
import type { BarState } from '../../components/voice/send-rules'

describe('how long before words send', () => {
  it('is 2 seconds, or 6 with Longer', () => {
    expect(sendDelay('what is digoxin', 'normal', false)).toBe(2000)
    expect(sendDelay('what is digoxin', 'longer', false)).toBe(6000)
  })

  it.each(['and', 'or', 'but', 'because', 'the', 'a', 'an', 'of', 'between', 'with', 'to', 'um', 'uh'])(
    'is 6 seconds after "%s"',
    (word) => {
      expect(sendDelay(`what is it ${word}`, 'normal', false)).toBe(6000)
      expect(sendDelay(`What is it ${word.toUpperCase()},`, 'normal', false)).toBe(6000)
    },
  )

  it('goes by whole words only', () => {
    expect(sendDelay('the island', 'normal', false)).toBe(2000)
    expect(sendDelay('is it sodium 140', 'normal', false)).toBe(2000)
  })

  it('is always 2 seconds for a command', () => {
    expect(sendDelay('b', 'longer', true)).toBe(2000)
    expect(sendDelay('a', 'normal', true)).toBe(2000)
  })
})

it('joins new words after the old, leaving them as typed until then', () => {
  expect(joinWords('half ', '')).toBe('half ')
  expect(joinWords('', ' new')).toBe(' new')
  expect(joinWords('old ', ' new')).toBe('old new')
})

describe('the status line', () => {
  const base: BarState = {
    supported: true, conversation: true, speaking: false, thinking: false, micOn: true, interrupting: false,
    hasWords: false, auto: true, quiet: false, firstTime: false,
  }
  it.each<[string, Partial<BarState>]>([
    ['Listening...', {}],
    ["Listening... press Send when you're done", { auto: false }],
    ['Thinking. Keep talking to add more.', { thinking: true }],
    ['Thinking. Keep talking to add more.', { thinking: true, auto: false }],
    ["Listening... press Send when you're done", { thinking: true, auto: false, hasWords: true }],
    ['Speaking. Talk to interrupt.', { speaking: true, interrupting: true }],
    ['Speaking. Tap the mic to interrupt.', { speaking: true, micOn: false }],
    ["Mic is off. Your words won't send by themselves.", { micOn: false }],
    ['It was quiet, so the mic is off.', { conversation: false, quiet: true }],
    ['Tap Start talking once, then just talk.', { conversation: false, firstTime: true }],
    ['', { conversation: false }],
    ['Thinking.', { conversation: false, thinking: true }],
    ['Speaking.', { conversation: false, speaking: true }],
    ['Speaking.', { supported: false, speaking: true }],
    ['', { supported: false, firstTime: true }],
  ])('reads %j', (text, state) => {
    expect(barStatus({ ...base, ...state })).toBe(text)
  })
})
