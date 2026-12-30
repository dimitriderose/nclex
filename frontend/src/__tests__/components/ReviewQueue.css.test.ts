// @vitest-environment node
import { describe, it, expect } from 'vitest'

interface Fs {
  readFileSync(file: URL, encoding: 'utf8'): string
}

// The project has no Node types, so TypeScript must not see the module name
const nodeFs: string = 'node:fs'
const fs = (await import(/* @vite-ignore */ nodeFs)) as Fs
const css = fs.readFileSync(new URL('../../components/ReviewQueue.css', import.meta.url), 'utf8')

describe('ReviewQueue.css', () => {
  // jsdom runs no animations, so the rule itself is checked.
  it('ignores taps on Next for half a second, without changing how it looks', () => {
    expect(css).toMatch(/\.review-next button \{\s*animation: review-ignore-taps 0\.5s;\s*\}/)
    expect(css).toMatch(/@keyframes review-ignore-taps \{\s*from,\s*99% \{\s*pointer-events: none;\s*\}\s*\}/)
  })
})
