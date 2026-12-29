// @vitest-environment node
/** The image downloads what books.sha256 lists: it must match the repository and the library page. */
import { describe, it, expect } from 'vitest'
import manifestText from '../../../books.sha256?raw'
import pageSource from '../../pages/LibraryPage.tsx?raw'

interface Fs {
  readdirSync(dir: URL): string[]
  statSync(file: URL): { size: number }
  readFileSync(file: URL, encoding: 'utf8'): string
}

// The project has no Node types, so TypeScript must not see the module name
const nodeFs: string = 'node:fs'
const fs = (await import(/* @vite-ignore */ nodeFs)) as Fs

const booksDir = new URL('../../../../docs/books/', import.meta.url)

const manifest = new Map(
  manifestText.trim().split('\n').map((line) => {
    const [sha, path] = line.trim().split(/\s+/)
    return [path, sha] as const
  })
)

describe('books.sha256', () => {
  const inRepo = ['epubs', 'pdfs']
    .flatMap((dir) => fs.readdirSync(new URL(`${dir}/`, booksDir)).map((name) => `${dir}/${name}`))
    .sort()

  it('lists exactly the books in docs/books', () => {
    expect([...manifest.keys()].sort()).toEqual(inRepo)
  })

  it('lists exactly the books the library page links to', () => {
    const linked = [...pageSource.matchAll(/(epub|pdf)File: '([^']+)'/g)]
      .map(([, type, name]) => `${type}s/${name}`)
      .sort()
    expect(linked).toEqual([...manifest.keys()].sort())
  })

  it.each(inRepo)('has the checksum of %s', (path) => {
    expect(manifest.get(path)).toMatch(/^[0-9a-f]{64}$/)
    // With LFS pulled the file is the book itself, too large to hash here
    const file = new URL(path, booksDir)
    if (fs.statSync(file).size > 1024) return
    expect(fs.readFileSync(file, 'utf8')).toContain(`oid sha256:${manifest.get(path)}\n`)
  })
})
