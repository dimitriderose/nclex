import { CHAPTER_HREF } from '../../services/textbook'
import type { TextbookChapter } from '../../services/textbook'

export interface Suggestion {
  kind: 'PRACTICE' | 'VIDEO' | 'CHAPTER'
  title: string
  detail: string
  url: string
  /** For CHAPTER only. */
  chapter?: TextbookChapter
}

export interface Message {
  role: 'user' | 'assistant'
  content: string
  source?: string
  suggestions?: Suggestion[]
  /** On a reply saying that no answer came: the words to send again. */
  failed?: {
    asked: Message
    /** Whether there are saved questions to offer. */
    practice: boolean
  }
}

// One leading slash only; browsers read a backslash as a slash and drop tabs and newlines.
const IN_APP_PATH = /^\/(?!\/)[^\\\s]*$/

function isChapter(value: unknown): value is TextbookChapter {
  const { bookKey, bookTitle, title, href } = (value ?? {}) as Partial<Record<keyof TextbookChapter, unknown>>
  return typeof bookKey === 'string' && typeof bookTitle === 'string' && typeof title === 'string'
    && typeof href === 'string' && CHAPTER_HREF.test(href)
}

/** The suggestions safe to open. An older server sends none. */
export function toSuggestions(value: unknown): Suggestion[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Suggestion => {
    const { kind, title, detail, url, chapter } = (item ?? {}) as Partial<Record<keyof Suggestion, unknown>>
    if (typeof title !== 'string' || !title || typeof detail !== 'string' || typeof url !== 'string') return false
    if (kind === 'VIDEO') return url.startsWith('https://www.youtube.com/')
    if (kind === 'CHAPTER') return isChapter(chapter)
    return kind === 'PRACTICE' && IN_APP_PATH.test(url)
  })
}
