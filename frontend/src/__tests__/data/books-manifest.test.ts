// @vitest-environment node
/** The image downloads what books.sha256 lists: it must match the repository and the library page. */
import { describe, it, expect } from 'vitest'
import manifestText from '../../../books.sha256?raw'
import { OPENRN_BOOKS } from '../../data/books'
import unpackScript from '../../../unpack-books.sh?raw'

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
    const linked = OPENRN_BOOKS.flatMap((b) => [`epubs/${b.epubFile}`, `pdfs/${b.pdfFile}`]).sort()
    expect(linked).toEqual([...manifest.keys()].sort())
  })

  it('unpacks every book under the key the app asks for', () => {
    const cases = [...unpackScript.matchAll(/^\s*([A-Z][\w-]+-)\*\) key=(\w+)/gm)]
    for (const { key, epubFile } of OPENRN_BOOKS) {
      expect(cases.filter(([, prefix]) => epubFile.startsWith(prefix)).map((m) => m[2])).toEqual([key])
    }
  })

  it('keeps a place in a replaced edition from opening a page of the new one', () => {
    const replaced = ['openrn:pharmacology', 'openrn:advancedskills']
    const keys = OPENRN_BOOKS.map((b) => b.contentKey)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.filter((key) => replaced.includes(key))).toEqual([])
  })

  it('has a size for every book, which is the EPUB\'s own', () => {
    for (const { epubFile, epubBytes } of OPENRN_BOOKS) {
      expect(epubBytes).toBeGreaterThan(1_000_000)
      // Without LFS pulled the file is a pointer, which states the size
      const file = new URL(`epubs/${epubFile}`, booksDir)
      const { size } = fs.statSync(file)
      expect(epubBytes).toBe(size > 1024 ? size : Number(/size (\d+)/.exec(fs.readFileSync(file, 'utf8'))![1]))
    }
  })

  it.each(inRepo)('has the checksum of %s', (path) => {
    expect(manifest.get(path)).toMatch(/^[0-9a-f]{64}$/)
    // With LFS pulled the file is the book itself, too large to hash here
    const file = new URL(path, booksDir)
    if (fs.statSync(file).size > 1024) return
    expect(fs.readFileSync(file, 'utf8')).toContain(`oid sha256:${manifest.get(path)}\n`)
  })
})
