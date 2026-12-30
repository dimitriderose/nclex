// @vitest-environment node
/** jsdom does no layout, so these check that the rules the admin tables rely on are there. */
import { describe, it, expect } from 'vitest'

interface Fs {
  readFileSync(file: URL, encoding: 'utf8'): string
}

// The project has no Node types, so TypeScript must not see the module name
const nodeFs: string = 'node:fs'
const fs = (await import(/* @vite-ignore */ nodeFs)) as Fs

const css = fs.readFileSync(new URL('../../styles/AdminDashboard.css', import.meta.url), 'utf8')

describe('AdminDashboard.css', () => {
  it('wraps long text in the cells that ask for it', () => {
    expect(css).toMatch(/^\.wrap-cell \{\s*overflow-wrap: anywhere;/m)
  })

  it('gives the address the free width while a user panel is open', () => {
    expect(css).toMatch(/\.users-split\.open \.users-table td:first-child \{\s*width: 100%;/)
    expect(css).toMatch(/\.users-split\.open \.users-table th\.num \{\s*white-space: normal;/)
  })
})
