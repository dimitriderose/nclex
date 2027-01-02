import { describe, it, expect, vi } from 'vitest'
import { bookReading, sentencesIn, type Pages } from '../../reader/bookReading'

const book = (html: string) => Object.assign(document.createElement('div'), { innerHTML: html })
const texts = (html: string) => sentencesIn(book(html)).map((s) => s.text)

/**
 * A book with no layout: data-page says which page an element starts on, and "2-3" that its text
 * runs over onto the next one.
 */
function reader(html: string, onScreen: number) {
  const content = book(html)
  let page = onScreen
  const flipTo = vi.fn((to: number) => { page = to })
  const pages: Pages = {
    getPage: () => page,
    pagesOf: (range) => {
      const at = range.startContainer.parentElement!.closest('[data-page]')?.getAttribute('data-page')
      if (!at) return null
      const [first, last = first] = at.split('-').map(Number)
      return [first, last]
    },
    pageOf: (el) => Number(el.getAttribute('data-page')),
    flipTo,
  }
  const turnTo = (to: number) => { page = to }
  return { content, pages, flipTo, turnTo, open: () => bookReading(content, pages) }
}

const section = (page: number, body: string) => `<div class="epub-chapter" data-page="${page}">${body}</div>`
const p = (page: number | string, text: string) => `<p data-page="${page}">${text}</p>`
const html =
  section(0, p(0, 'Cover.')) +
  section(1, p(1, 'Before.') + p('1-2', 'Carried over.') + p(2, 'On two.') + p(3, 'On three.')) +
  section(4, '<img>') +
  section(5, p(5, 'Next section.'))

describe('sentencesIn', () => {
  it('keeps decimals whole', () => {
    expect(texts('<p>Give 2.5 mg now. Then stop.</p>')).toEqual(['Give 2.5 mg now.', 'Then stop.'])
  })

  it('splits after a closing quote or bracket', () => {
    expect(texts('<p>He said "no." (See below.) Done</p>')).toEqual(['He said "no."', '(See below.)', 'Done'])
  })

  it('does not run one block into the next', () => {
    expect(texts('<h1>Delegation</h1><ul><li>Right task</li><li>Right person</li></ul>Loose<br>text'))
      .toEqual(['Delegation', 'Right task', 'Right person', 'Loose', 'text'])
  })

  it('leaves out footnotes and what is not prose', () => {
    expect(texts(
      '<p>Guidelines.<sup><a class="footnote"><sup class="footnote">[1]</sup></a></sup> They apply.</p>' +
      '<div class="footnotes"><div>https://example.org</div></div><style>.x{}</style><script>evil()</script><p>•</p>',
    )).toEqual(['Guidelines.', 'They apply.'])
  })

  it('marks where each sentence is, across elements, without changing the book', () => {
    const root = book('<p>One <strong>two.</strong>\n  Three <em>four</em>.</p>')
    const before = root.innerHTML
    const found = sentencesIn(root)
    expect(found.map((s) => s.range().toString())).toEqual(['One two.', 'Three four.'])
    expect(root.innerHTML).toBe(before)
  })
})

describe('sentence positions', () => {
  it('survive highlights being put on and taken off', () => {
    const root = book('<p>Alpha beta.<sup class="footnote">[1]</sup> Gamma delta.</p><p>Last one.</p>')
    const found = sentencesIn(root)
    const said = () => found.map((s) => s.range().toString())
    const expected = ['Alpha beta.', 'Gamma delta.', 'Last one.']
    expect(said()).toEqual(expected)

    // As useHighlights does it: split the text node and wrap the middle.
    const node = root.querySelector('p')!.lastChild as Text
    const middle = node.splitText(3)
    middle.splitText(5)
    const mark = document.createElement('mark')
    middle.replaceWith(mark)
    mark.append(middle)
    expect(said()).toEqual(expected)

    mark.replaceWith(...mark.childNodes)
    root.normalize()
    expect(said()).toEqual(expected)
  })
})

describe('bookReading', () => {
  it('starts with the first sentence on the page, then goes on a section at a time', () => {
    const { open, flipTo } = reader(html, 2)
    const reading = open()!
    expect(reading.first.map((s) => s.text)).toEqual(['Before.', 'Carried over.', 'On two.', 'On three.'])
    expect(reading.start).toBe(1)
    expect(reading.next().map((s) => s.text)).toEqual(['Next section.'])
    expect(reading.next()).toEqual([])
    expect(flipTo).not.toHaveBeenCalled()
  })

  it('starts in the section before when the page begins with its end', () => {
    const reading = reader(html.replace('class="epub-chapter" data-page="4"', 'class="epub-chapter" data-page="3"'), 3).open()!
    expect(reading.first[reading.start].text).toBe('On three.')
  })

  it('goes to the next text when the page has only a picture', () => {
    const { open, flipTo } = reader(html, 4)
    const reading = open()!
    reading.first[reading.start].show!(false)
    expect(reading.first[reading.start].text).toBe('Next section.')
    expect(flipTo).toHaveBeenCalledWith(5, false)
  })

  it('is null when there is nothing from the page on', () => {
    expect(reader(html, 6).open()).toBeNull()
    expect(reader('<p><img></p>', 0).open()).toBeNull()
  })

  it('reads a book that has no section wrappers', () => {
    expect(reader(p(0, 'Only.'), 0).open()!.first).toHaveLength(1)
  })

  it('turns the page for a sentence that starts later, not back for one carried over', () => {
    const { open, flipTo } = reader(html, 2)
    const [, carried, two, three] = open()!.first
    carried.show!(false)
    two.show!(false)
    expect(flipTo).not.toHaveBeenCalled()
    three.show!(false)
    expect(flipTo).toHaveBeenCalledWith(3, false)
  })

  it('leaves a student who turned away alone until the reading reaches their page', () => {
    const { open, flipTo, turnTo } = reader(html, 1)
    const reading = open()!
    const [before, carried, two, three] = reading.first
    before.show!(false)
    turnTo(3)
    carried.show!(false)
    two.show!(false)
    expect(flipTo).not.toHaveBeenCalled()
    three.show!(false)
    reading.next()[0].show!(false)
    expect(flipTo.mock.calls).toEqual([[5, false]])
  })

  it('follows again once the reading passes a page the student turned ahead to', () => {
    const { open, flipTo, turnTo } = reader(html, 1)
    const reading = open()!
    const [before, carried, two, three] = reading.first
    before.show!(false)
    // Nothing starts on page 4, which has only a picture.
    turnTo(4)
    carried.show!(false)
    two.show!(false)
    three.show!(false)
    expect(flipTo).not.toHaveBeenCalled()
    reading.next()[0].show!(false)
    expect(flipTo.mock.calls).toEqual([[5, false]])
  })

  it('stays put when the student turns back, as the reading goes on past', () => {
    const { open, flipTo, turnTo } = reader(html, 2)
    const [, , two, three] = open()!.first
    two.show!(false)
    turnTo(0)
    three.show!(false)
    expect(flipTo).not.toHaveBeenCalled()
  })

  it('takes the student to a sentence they skip to, either way', () => {
    const { open, flipTo, turnTo } = reader(html, 2)
    const [before, , , three] = open()!.first
    turnTo(0)
    three.show!(true)
    before.show!(true)
    expect(flipTo.mock.calls).toEqual([[3, false], [1, false]])
  })

  it('goes back to the sentence after the book is laid out anew', () => {
    const { open, flipTo, turnTo, content } = reader(html, 3)
    const three = open()!.first[3]
    three.show!(false)
    content.style.fontSize = '24px'
    turnTo(6)
    three.show!(false)
    expect(flipTo.mock.calls).toEqual([[3, false]])
  })

  it('keeps following when a turn stops short of the page asked for', () => {
    const { open, flipTo } = reader(html, 2)
    flipTo.mockImplementation(() => {})
    const reading = open()!
    reading.first[3].show!(false)
    reading.next()[0].show!(false)
    expect(flipTo.mock.calls).toEqual([[3, false], [5, false]])
  })

  it('does nothing for a sentence that is not laid out', () => {
    const { open, flipTo, pages } = reader(html, 2)
    const reading = open()!
    pages.pagesOf = () => null
    reading.first[3].show!(false)
    expect(flipTo).not.toHaveBeenCalled()
  })
})
