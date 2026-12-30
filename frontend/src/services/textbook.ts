import { api } from './api'

/** One section of a textbook. */
export interface TextbookChapter {
  bookKey: string
  bookTitle: string
  title: string
  /** The section's file in the book. */
  href: string
}

export interface ChapterQuery {
  topic?: string
  subtopic?: string | null
  text?: string
  source?: string
  limit?: number
}

// The only shape of file name a section URL is built from.
export const CHAPTER_HREF = /^[\w.-]+\.xhtml$/

const MAX_TEXT = 6000

export function chapterUrl({ bookKey, href }: Pick<TextbookChapter, 'bookKey' | 'href'>): string {
  return `/library?${new URLSearchParams({ book: bookKey, chapter: href })}`
}

// Answers for the page's life. Holding the promise also joins requests made at once.
const answers = new Map<string, Promise<TextbookChapter[]>>()

export async function findChapters(query: ChapterQuery): Promise<TextbookChapter[]> {
  const request = { ...query, text: query.text?.slice(0, MAX_TEXT) }
  const key = JSON.stringify(request)
  let answer = answers.get(key)
  if (!answer) {
    answer = api.findTextbookChapters(request)
    answers.set(key, answer)
    answer.catch(() => answers.delete(key))
  }
  return answer
}
