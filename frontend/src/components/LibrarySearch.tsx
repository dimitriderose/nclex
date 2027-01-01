import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { api } from '../services/api'
import { connectionLoss } from '../services/connection'
import { chapterUrl, type TextbookSearch } from '../services/textbook'
import { StudyIcon } from './StudyIcons'
import './LibrarySearch.css'

const DEBOUNCE_MS = 300
const MIN_CHARS = 2
const MAX_CHARS = 100
// The most the server returns.
const MAX_RESULTS = 20
const OFFLINE = 'Search needs a connection.'
const SERVER_DOWN = "Can't reach the server. Search will work when it's back."

type Answer =
  | ({ query: string } & TextbookSearch)
  | { query: string; error: string; lost: boolean }

// Split on words as the server does, so that "beta-1" stays one.
const WORDS = /((?:alpha|beta)-\d+|[\p{L}\p{N}]+)/iu

function Snippet({ text, matches }: { text: string; matches: string[] }) {
  const wanted = new Set(matches.map((word) => word.toLowerCase()))
  return (
    <p className="library-result-snippet">
      {text.split(WORDS).map((part, i) => (wanted.has(part.toLowerCase()) ? <mark key={i}>{part}</mark> : part))}
    </p>
  )
}

function countText(count: number, query: string) {
  if (count === 0) {
    return (
      <span className="library-search-empty">
        <span className="library-search-icon"><StudyIcon name="search" size={32} /></span>
        <strong>Nothing found for "{query}".</strong>{' '}
        <span>Try fewer words.</span>
      </span>
    )
  }
  if (count >= MAX_RESULTS) return `${MAX_RESULTS} best matches`
  return `${count} ${count === 1 ? 'section' : 'sections'} found`
}

// Says whenever other words than those typed were searched for.
function Correction({ to, notFound }: { to: string; notFound: string[] }) {
  return (
    <span className="library-search-correction">
      Showing results for "<strong>{to}</strong>". The books don't have {notFound.map((word) => `"${word}"`).join(' or ')}.{' '}
    </span>
  )
}

/**
 * One search box over all the books. The search is kept in ?q=, so that Back returns to it.
 * The children, the books, make way for the results.
 */
export function LibrarySearch({ children }: { children?: ReactNode }) {
  const [params, setParams] = useSearchParams()
  const asked = params.get('q') ?? ''
  // What is in the box, until it is put in the URL.
  const [typed, setTyped] = useState({ over: asked, text: asked })
  const text = typed.over === asked ? typed.text : asked
  const query = asked.trim()
  const searching = query.length >= MIN_CHARS
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [attempt, setAttempt] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  function ask(q: string) {
    setTyped({ over: q, text: q })
    setParams(q ? { q } : {}, { replace: true })
  }

  useEffect(() => {
    if (text === asked) return
    // Emptying the box brings the books back at once.
    const timer = setTimeout(() => ask(text), text ? DEBOUNCE_MS : 0)
    return () => clearTimeout(timer)
  })

  useEffect(() => {
    if (!searching) return
    // An answer to an older query is dropped.
    let wanted = true
    api.searchTextbooks(query).then(
      (found) => {
        if (wanted) setAnswer({ query, ...found })
      },
      (err) => {
        const loss = navigator.onLine ? connectionLoss(err) : 'offline'
        const error = loss === 'offline' ? OFFLINE : loss ? SERVER_DOWN : "The search didn't work."
        if (wanted) setAnswer({ query, error, lost: !!loss })
      },
    )
    return () => {
      wanted = false
    }
  }, [query, searching, attempt])

  function retry() {
    setAnswer(null)
    setAttempt((n) => n + 1)
  }

  function clear() {
    ask('')
    input.current?.focus()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (text !== asked) ask(text)
    else if (answer && 'error' in answer) retry()
  }

  const current = searching && answer?.query === query ? answer : null
  useReloadOnReconnect(current && 'error' in current && current.lost, retry)
  // The last results stay up while the next ones are on the way.
  const shown = searching && answer && 'results' in answer && !(current && 'error' in current) ? answer : null
  let status: ReactNode = ''
  if (searching && !current) status = 'Searching…'
  else if (current && 'results' in current) status = countText(current.results.length, query)

  return (
    <div className="library-search">
      <form role="search" onSubmit={submit}>
        <label className="sr-only" htmlFor="library-q">Search all eight books</label>
        <StudyIcon name="search" />
        <input
          ref={input}
          id="library-q"
          placeholder="Search all eight books"
          type="search"
          value={text}
          maxLength={MAX_CHARS}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => setTyped({ over: asked, text: e.target.value })}
        />
        {text && (
          <button type="button" className="library-search-clear" aria-label="Clear search" onClick={clear}>
            <StudyIcon name="close" size={19} />
          </button>
        )}
      </form>
      <p className="library-search-status" role="status">
        {shown?.correctedTo && <Correction to={shown.correctedTo} notFound={shown.notFound} />}
        {status}
      </p>
      {current && 'error' in current && (
        <div className="library-search-error">
          <span className="library-search-icon">
            <StudyIcon name={current.lost ? 'offline' : 'search'} size={32} />
          </span>
          <p role="alert">{current.error}</p>
          <button type="button" onClick={retry}>Retry</button>
        </div>
      )}
      {shown && shown.results.length > 0 && (
        <ul className="library-results" aria-label="Search results">
          {shown.results.map((result) => (
            <li key={`${result.bookKey}/${result.href}`}>
              <Link className="library-result" to={chapterUrl({ ...result, search: asked })}>
                <div className="library-result-head">
                  <div>
                    <h3>{result.title}</h3>
                    <span className="library-result-book">{result.bookTitle}</span>
                  </div>
                  <StudyIcon name="right" size={19} />
                </div>
                <Snippet text={result.snippet} matches={result.matches} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!searching && children}
    </div>
  )
}
