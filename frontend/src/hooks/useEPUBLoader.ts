import { useCallback, useEffect, useRef, useState } from 'react'
import { parseEpub, type ParsedEpub } from '../reader/epubParser'
import { readerLog } from '../reader/readerLogger'

const WORDS_PER_MINUTE = 238
const MAX_BYTES = 200 * 1024 * 1024
/** The least time between two renders of the download's progress. */
export const PROGRESS_INTERVAL_MS = 200

export type BookFailure = 'offline' | 'stopped' | 'other'

export const BOOK_ERRORS: Record<BookFailure, string> = {
  offline: "You're offline. Connect to the internet to read this book.",
  stopped: 'The download stopped. Check your connection.',
  other: "This book couldn't be loaded.",
}

export interface BookProgress {
  phase: 'downloading' | 'opening'
  /** Bytes so far, or null where the browser cannot tell. */
  received: number | null
  /** The whole size, or null if unknown. */
  total: number | null
}

const STARTING: BookProgress = { phase: 'downloading', received: null, total: null }

/** The connection failed, as opposed to the book or the server. */
class ConnectionError extends Error {}

function estimateReadingTime(text: string): string {
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length
  const minutes = Math.ceil(wordCount / WORDS_PER_MINUTE)
  if (minutes < 1) return '~1 min read'
  return `~${minutes} min read`
}

function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]*>/g, ' ')
}

function checkSize(size: number) {
  if (size > MAX_BYTES) {
    readerLog.error('book.too_large', new Error('File too large'), { size })
    throw new Error('This book is too large to open (max 200 MB)')
  }
}

const connection = (err: unknown) =>
  err instanceof DOMException && err.name === 'AbortError' ? err : new ConnectionError(String(err))

/** Reads the book a piece at a time, into one buffer of the expected size where there is one. */
async function download(
  response: Response,
  expectedBytes: number | undefined,
  signal: AbortSignal,
  onProgress: (received: number | null, total: number | null) => void,
): Promise<{ buffer: ArrayBuffer; short: boolean }> {
  // Content-Length counts the bytes sent, which is not the book's size if they were compressed.
  const encoding = response.headers.get('content-encoding')
  const length = Number(response.headers.get('content-length')) || 0
  const declared = encoding && encoding !== 'identity' ? 0 : length
  checkSize(length)
  const total = declared || expectedBytes || 0
  const incomplete = (size: number) => {
    if (size < declared) throw new ConnectionError(`Got ${size} of ${declared} bytes`)
    // Nothing declared: only opening the book can tell whether the rest is missing.
    return !declared && size < (expectedBytes ?? 0)
  }

  onProgress(response.body ? 0 : null, total || null)
  if (!response.body) {
    const buffer = await response.arrayBuffer().catch((err) => { throw connection(err) })
    checkSize(buffer.byteLength)
    return { buffer, short: incomplete(buffer.byteLength) }
  }

  const reader = response.body.getReader()
  let whole = total ? new Uint8Array(total) : null
  const pieces: Uint8Array[] = []
  let received = 0
  let shownAt = Date.now()
  for (;;) {
    const { done, value } = await reader.read().catch((err) => { throw connection(err) })
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    if (done) break
    checkSize(received + value.length)
    if (whole && received + value.length > whole.length) {
      // Bigger than expected: keep what there is and collect the rest.
      pieces.push(whole.subarray(0, received))
      whole = null
    }
    if (whole) whole.set(value, received)
    else pieces.push(value)
    received += value.length
    if (Date.now() - shownAt >= PROGRESS_INTERVAL_MS) {
      shownAt = Date.now()
      onProgress(received, total >= received ? total : null)
    }
  }

  const short = incomplete(received)
  if (whole) {
    return { buffer: received === whole.length ? whole.buffer : whole.buffer.slice(0, received), short }
  }
  const joined = new Uint8Array(received)
  let at = 0
  for (const piece of pieces) {
    joined.set(piece, at)
    at += piece.length
  }
  return { buffer: joined.buffer, short }
}

export interface UseEPUBLoaderResult {
  html: string
  loading: boolean
  progress: BookProgress
  error: string | null
  failure: BookFailure | null
  readingTime: string | undefined
  handleRetry: () => void
}

export function useEPUBLoader(epubUrl: string, contentKey: string, expectedBytes?: number): UseEPUBLoaderResult {
  const [book, setBook] = useState<ParsedEpub | null>(null)
  // A parsed book not yet rendered, in case the reader closes first.
  const unshownRef = useRef<ParsedEpub | null>(null)
  const [loading, setLoading] = useState(true)
  const [progress, setProgress] = useState<BookProgress>(STARTING)
  const [failure, setFailure] = useState<BookFailure | null>(null)
  const [readingTime, setReadingTime] = useState<string | undefined>(undefined)
  const [retryCount, setRetryCount] = useState(0)

  const loadEpub = useCallback(
    async (signal: AbortSignal) => {
      setBook(null)
      setLoading(true)
      setFailure(null)
      setProgress({ ...STARTING, total: expectedBytes ?? null })

      try {
        const response = await fetch(epubUrl, { signal }).catch((err) => { throw connection(err) })
        // A server with an SPA fallback answers a missing book with index.html
        const isHtml = response.headers.get('content-type')?.includes('text/html')
        if (response.status === 404 || isHtml) {
          readerLog.error('book.not_available', new Error('HTTP ' + response.status), { epubUrl })
          throw new Error('Book not available')
        }
        if (!response.ok) {
          readerLog.error('book.fetch_failed', new Error('HTTP ' + response.status), { epubUrl })
          throw new Error(`Failed to fetch EPUB (${response.status})`)
        }
        const { buffer, short } = await download(response, expectedBytes, signal, (received, total) =>
          setProgress({ phase: 'downloading', received, total }),
        )
        setProgress({ phase: 'opening', received: null, total: null })
        const result = await parseEpub(buffer, signal).catch((err) => {
          throw short ? new ConnectionError(String(err)) : err
        })
        if (signal.aborted) {
          result.release()
          return
        }

        unshownRef.current = result
        setBook(result)
        readerLog.info('book.opened', { contentKey, title: result.title })
        setReadingTime(estimateReadingTime(stripHtmlTags(result.html)))
      } catch (err: unknown) {
        if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
        readerLog.error('book.load_failed', err, { epubUrl, contentKey })
        if (err instanceof ConnectionError) setFailure(navigator.onLine ? 'stopped' : 'offline')
        else setFailure('other')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    },
    [epubUrl, contentKey, expectedBytes],
  )

  // A book's image URLs are revoked only after the render that takes it off screen.
  useEffect(() => {
    if (!book) return
    unshownRef.current = null
    return book.release
  }, [book])
  useEffect(() => () => unshownRef.current?.release(), [])

  useEffect(() => {
    const controller = new AbortController()
    loadEpub(controller.signal)
    return () => controller.abort()
  }, [loadEpub, retryCount])

  const handleRetry = useCallback(() => {
    setRetryCount((c) => {
      readerLog.info('book.retry', { retryCount: c + 1 })
      return c + 1
    })
  }, [])

  const error = failure && BOOK_ERRORS[failure]
  return { html: book?.html ?? '', loading, progress, error, failure, readingTime, handleRetry }
}
