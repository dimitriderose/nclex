// @vitest-environment node
import { describe, it, expect } from 'vitest'

interface Fs {
  readFileSync(file: URL, encoding: 'utf8'): string
}

// The project has no Node types, so TypeScript must not see the module name
const nodeFs: string = 'node:fs'
const fs = (await import(/* @vite-ignore */ nodeFs)) as Fs
const css = fs.readFileSync(new URL('../../components/voice/FlashcardHandsFree.css', import.meta.url), 'utf8')

describe('FlashcardHandsFree.css', () => {
  // jsdom runs no animations, so the rule itself is checked.
  it('ignores taps for half a second on what has just taken another button\'s place', () => {
    expect(css).toMatch(/\.hf-cards > \.hf-grades,\s*\.hf-cards > \.hf-primary \{\s*animation: hf-ignore-taps 0\.5s;\s*\}/)
    expect(css).toMatch(/@keyframes hf-ignore-taps \{\s*from,\s*99% \{\s*pointer-events: none;\s*\}\s*\}/)
  })
})
