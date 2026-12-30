import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../services/api'
import { chapterUrl, type TextbookSearch } from '../services/textbook'

const DEBOUNCE_MS = 300
const MIN_CHARS = 2
const MAX_CHARS = 100
// The most the server returns.
const MAX_RESULTS = 20

type Answer =
  | ({ query: string } & TextbookSearch)
  | { query: string; error: string }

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
  if (count === 0) return `Nothing found for "${query}". Try fewer words.`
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

/** One search box over all the books. The search is kept in ?q=, so that Back returns to it. */
export function LibrarySearch() {
  const [params, setParams] = useSearchParams()
  const asked = params.get('q') ?? ''
  // What is in the box, until it is put in the URL.
  const [typed, setTyped] = useState({ over: asked, text: asked })
  const text = typed.over === asked ? typed.text : asked
  const query = asked.trim()
  const searching = query.length >= MIN_CHARS
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [attempt, setAttempt] = useState(0)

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
      () => {
        const error = navigator.onLine ? "The search didn't work." : 'Search needs a connection.'
        if (wanted) setAnswer({ query, error })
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

  function submit(event: FormEvent) {
    event.preventDefault()
    if (text !== asked) ask(text)
    else if (answer && 'error' in answer) retry()
  }

  const current = searching && answer?.query === query ? answer : null
  // The last results stay up while the next ones are on the way.
  const shown = searching && answer && 'results' in answer && !(current && 'error' in current) ? answer : null
  let status = ''
  if (searching && !current) status = 'Searching…'
  else if (current && 'results' in current) status = countText(current.results.length, query)

  return (
    <div className="library-search">
      <form role="search" onSubmit={submit}>
        <label htmlFor="library-q">Search all six books</label>
        <input
          id="library-q"
          type="search"
          value={text}
          maxLength={MAX_CHARS}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(e) => setTyped({ over: asked, text: e.target.value })}
        />
      </form>
      <p className="library-search-status" role="status">
        {shown?.correctedTo && <Correction to={shown.correctedTo} notFound={shown.notFound} />}
        {status}
      </p>
      {current && 'error' in current && (
        <div className="library-search-error">
          <p role="alert">{current.error}</p>
          <button type="button" onClick={retry}>Retry</button>
        </div>
      )}
      {shown && shown.results.length > 0 && (
        <ul className="library-results" aria-label="Search results">
          {shown.results.map((result) => (
            <li key={`${result.bookKey}/${result.href}`}>
              <Link className="library-result" to={chapterUrl({ ...result, search: asked })}>
                <h3>{result.title}</h3>
                <span className="library-result-book">{result.bookTitle}</span>
                <Snippet text={result.snippet} matches={result.matches} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
