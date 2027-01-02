/**
 * What the reader reads aloud: the book from the page on screen on, a section at a time, turning
 * the pages as it goes. It only reads the book's DOM, which highlights store XPaths into.
 */
import type { Reading, SpokenSentence } from '../hooks/useAudioReader'
import { SENTENCE } from './sentences'

/** Footnote marks and reference lists are not read. A mark would also hide the stop before it. */
const SKIP = 'script, style, noscript, svg, .footnote, .footnotes, .return-footnote'
const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|CAPTION|DD|DIV|DL|DT|FIGCAPTION|FIGURE|FOOTER|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|UL)$/

export interface Sentence {
  text: string
  /** Where the sentence is now: highlighting splits and joins the text nodes it is in. */
  range: () => Range
}

/** The text nodes of `root` and where each starts in its textContent. */
function textNodes(root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const found: { node: Text; start: number; length: number }[] = []
  let start = 0
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (node.length > 0) found.push({ node, start, length: node.length })
    start += node.length
  }
  return found
}

/**
 * Finds the character at an offset into `root.textContent`, which highlighting leaves alone. The
 * nodes are listed again only if the one listed there has changed.
 */
function characterFinder(root: Element) {
  let list = textNodes(root)
  const entry = (at: number) => {
    let low = 0
    let high = list.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (list[middle].start <= at) low = middle
      else high = middle - 1
    }
    return list[low]
  }
  return (at: number): [Text, number] => {
    let found = entry(at)
    if (!root.contains(found.node) || found.node.length !== found.length) {
      list = textNodes(root)
      found = entry(at)
    }
    return [found.node, at - found.start]
  }
}

export interface SentenceOptions {
  /** More elements that are not read. */
  skip?: string
  /** Elements that are not read either, and what is said in place of each. */
  instead?: { selector: string; text: string }
}

/** The sentences under `root`. None runs from one block into the next. */
export function sentencesIn(root: Element, { skip, instead }: SentenceOptions = {}): Sentence[] {
  const found: Sentence[] = []
  const find = characterFinder(root)
  let parts: { text: string; start: number }[] = []
  let length = 0 // Of root.textContent so far.

  const endBlock = () => {
    const block = parts.map((part) => part.text).join('')
    let i = 0
    let before = 0 // Characters in the parts ahead of parts[i].
    const offset = (at: number) => {
      while (at >= before + parts[i].text.length) before += parts[i++].text.length
      return parts[i].start + at - before
    }
    for (const match of block.matchAll(SENTENCE)) {
      const text = match[0].replace(/\s+/g, ' ').trim()
      if (!/[\p{L}\p{N}]/u.test(text)) continue
      const first = offset(match.index)
      const last = offset(match.index + match[0].trimEnd().length - 1)
      found.push({
        text,
        range: () => {
          const range = document.createRange()
          range.setStart(...find(first))
          const [node, at] = find(last)
          range.setEnd(node, at + 1)
          return range
        },
      })
    }
    parts = []
  }

  const walk = (parent: Node) => {
    parent.childNodes.forEach((child) => {
      if (child instanceof Text) {
        if (child.length > 0) parts.push({ text: child.data, start: length })
        length += child.length
      } else if (child instanceof Element) {
        const replaced = !!instead && child.matches(instead.selector)
        if (replaced || child.matches(SKIP) || (!!skip && child.matches(skip))) {
          if (replaced) {
            endBlock()
            found.push({
              text: instead.text,
              range: () => {
                const range = document.createRange()
                range.selectNode(child)
                return range
              },
            })
          }
          length += child.textContent!.length
          return
        }
        const isBlock = BLOCK.test(child.tagName)
        if (isBlock) endBlock()
        walk(child)
        if (isBlock) endBlock()
      }
    })
  }

  walk(root)
  endBlock()
  return found
}

export interface Pages {
  /** The page on screen. */
  getPage: () => number
  /** The pages a range starts and ends on, or null if none of it is laid out. */
  pagesOf: (range: Range) => [number, number] | null
  pageOf: (el: HTMLElement) => number
  flipTo: (page: number, animate?: boolean) => void
}

/** Null if there is nothing to read from the page on screen on. */
export function bookReading(content: HTMLElement, pages: Pages): Reading | null {
  const chapters = Array.from(content.querySelectorAll<HTMLElement>(':scope > .epub-chapter'))
  const sections = chapters.length > 0 ? chapters : [content]
  const page = pages.getPage()

  // The page's first words can be the end of a section that began on an earlier page.
  let section = sections.length - 1
  while (section > 0 && pages.pageOf(sections[section]) >= page) section--

  // The pages turn with the reading until the student turns away from it. They turn with it
  // again once it gets to the page they are on, or passes it.
  let following = true
  let shown = page
  let read = page // The page the last sentence started on.
  // A resize or another font size moves everything to other pages.
  const layout = () => [content.style.columnWidth, content.style.height, content.style.fontSize,
    content.style.lineHeight, content.style.fontFamily].join()
  let laidOut = layout()

  const show = (range: Range, skipped: boolean) => {
    const at = pages.pagesOf(range)
    if (!at) return
    const now = pages.getPage()
    const moved = layout() !== laidOut
    laidOut = layout()
    if (skipped || at[0] === now) following = true
    else if (!moved) {
      if (now !== shown) following = false
      // Nothing may start on their page: a picture, or the end of a long sentence.
      if (read < now && at[0] > now) following = true
    }
    read = at[0]
    shown = now
    if (following && (at[0] > now || ((moved || skipped) && at[0] !== now))) {
      pages.flipTo(at[0], false)
      // Not at[0], which flipTo may have clamped.
      shown = pages.getPage()
    }
  }

  const spoken = (sentences: Sentence[]): SpokenSentence[] =>
    sentences.map(({ text, range }, index) => ({
      text,
      index,
      total: sentences.length,
      show: (skipped) => show(range(), skipped),
    }))

  for (; section < sections.length; section++) {
    const sentences = sentencesIn(sections[section])
    const start = sentences.findIndex(({ range }) => (pages.pagesOf(range())?.[1] ?? -1) >= page)
    if (start < 0) continue
    return {
      first: spoken(sentences),
      start,
      next: () => {
        while (++section < sections.length) {
          const more = sentencesIn(sections[section])
          if (more.length > 0) return spoken(more)
        }
        return []
      },
    }
  }
  return null
}
