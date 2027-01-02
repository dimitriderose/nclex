import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { OPENRN_BOOKS } from '../data/books'
import { useReaderPreferences } from '../hooks/useReaderPreferences'
import { sanitizeBookHtml } from '../reader/epubParser'
import { readerLog } from '../reader/readerLogger'
import { CHAPTER_HREF, chapterUrl } from '../services/textbook'
import { SectionListen } from './SectionListen'
import '../styles/ReaderTheme.css'
import './ChapterReader.css'

const UNAVAILABLE = "This chapter isn't available right now."
const OFFLINE = 'Connect to the internet to read this chapter.'

type Loaded =
  | { url: string; status: 'ready'; html: string; title: string }
  | { url: string; status: 'unavailable' | 'offline' }

// Points pictures at the unpacked files, and lets a wide table scroll by itself.
function prepare(html: string, base: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const el of doc.querySelectorAll('img, video[src], source[src]')) {
    const src = el.getAttribute('src') ?? ''
    if (/^https?:/i.test(src)) {
      // The content security policy blocks other sites' pictures, so they would show broken.
      el.remove()
      continue
    }
    if (src && !src.startsWith('data:')) el.setAttribute('src', base + src)
    if (el.tagName === 'IMG') el.setAttribute('loading', 'lazy')
  }
  for (const table of doc.querySelectorAll('table')) {
    const scroller = doc.createElement('div')
    scroller.className = 'chapter-table'
    table.replaceWith(scroller)
    scroller.append(table)
  }
  return doc.body.innerHTML
}

async function load(url: string, base: string): Promise<Loaded> {
  try {
    const response = await fetch(url)
    // A server with an SPA fallback answers a missing file with index.html
    if (response.status === 404 || response.headers.get('content-type')?.includes('text/html')) {
      return { url, status: 'unavailable' }
    }
    if (!response.ok) return { url, status: 'offline' }
    const doc = new DOMParser().parseFromString(await response.text(), 'application/xhtml+xml')
    const body = doc.querySelector('body')
    if (!body) return { url, status: 'unavailable' }
    const title = body.querySelector('h1')?.textContent?.trim() ?? ''
    return { url, status: 'ready', html: prepare(sanitizeBookHtml(body.innerHTML), base), title }
  } catch (err) {
    readerLog.warn('chapter.load_failed', { url, error: String(err) })
    return { url, status: 'offline' }
  }
}

interface ChapterReaderProps {
  bookKey: string
  href: string
  /** Shown until the section has loaded. */
  title?: string
  /** A link in the text leads to another section of the book. */
  onOpen: (href: string) => void
  /** A control at the end of the header line. */
  action?: ReactNode
  /** The Library search the section was opened from, kept in the link to the whole book. */
  search?: string
}

export function ChapterReader({ bookKey, href, title, onOpen, action, search }: ChapterReaderProps) {
  const prefs = useReaderPreferences()
  const book = OPENRN_BOOKS.find((b) => b.key === bookKey)
  const base = `/books/chapters/${bookKey}/`
  const url = book && CHAPTER_HREF.test(href) ? base + href : null

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [attempt, setAttempt] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  // The place to go to in the section a link is opening.
  const anchorRef = useRef('')
  // An answer for the section shown before is not an answer for this one.
  const current = loaded?.url === url ? loaded : null

  useEffect(() => {
    if (!url) return
    let wanted = true
    load(url, base).then((result) => {
      if (wanted) setLoaded(result)
    })
    return () => {
      wanted = false
    }
  }, [url, base, attempt])

  // Scrolls only the text, never the screen behind it.
  function scrollToAnchor(id: string) {
    const scroller = scrollRef.current
    const target = id ? scroller?.querySelector(`[id="${CSS.escape(id)}"]`) : null
    if (scroller && target) {
      scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8
    }
  }

  useEffect(() => {
    if (!scrollRef.current) return
    scrollRef.current.scrollTop = 0
    if (current?.status !== 'ready') return
    scrollToAnchor(anchorRef.current)
    anchorRef.current = ''
  }, [current])

  function handleClick(e: MouseEvent) {
    const link = (e.target as Element).closest('a')
    const target = link?.getAttribute('href')
    // Links to other sites already open in a new tab.
    if (!target || /^(https?|mailto):/i.test(target)) return
    e.preventDefault()
    const [file, anchor = ''] = target.split('#')
    if (!file || file === href) {
      scrollToAnchor(anchor)
    } else if (CHAPTER_HREF.test(file)) {
      anchorRef.current = anchor
      onOpen(file)
    }
  }

  const sectionTitle = (current?.status === 'ready' && current.title) || title
  const status = url ? current?.status : 'unavailable'

  return (
    <div className="chapter-reader" data-reader-theme={prefs.theme}>
      <div className="chapter-header">
        <p className="chapter-heading">
          {book?.title}
          {sectionTitle ? ` · ${sectionTitle}` : ''}
        </p>
        {action}
      </div>
      <SectionListen html={current?.status === 'ready' ? current.html : null} scrollRef={scrollRef}>
        <div className="chapter-scroll" ref={scrollRef} tabIndex={0}>
          {!status && <p className="chapter-status" role="status">Loading&hellip;</p>}
          {status === 'unavailable' && <p className="chapter-status" role="alert">{UNAVAILABLE}</p>}
          {status === 'offline' && (
            <div className="chapter-status">
              <p role="alert">{OFFLINE}</p>
              <button
                type="button"
                onClick={() => {
                  setLoaded(null)
                  setAttempt((n) => n + 1)
                }}
              >
                Retry
              </button>
            </div>
          )}
          {current?.status === 'ready' && (
            <article
              className="chapter-content"
              style={{ fontSize: prefs.fontSize, lineHeight: prefs.lineHeight, fontFamily: prefs.fontFamily }}
              onClick={handleClick}
              dangerouslySetInnerHTML={{ __html: current.html }}
            />
          )}
          {url && book && (
            <footer className="chapter-footer">
              <span>
                OpenRN, <a href={book.licence.url} target="_blank" rel="noopener noreferrer">{book.licence.name}</a>
                {book.licence.noncommercial && ', not for commercial use'}
              </span>
              <Link to={`${chapterUrl({ bookKey, href, search })}&whole=1`}>Open the whole book here</Link>
            </footer>
          )}
        </div>
      </SectionListen>
    </div>
  )
}
