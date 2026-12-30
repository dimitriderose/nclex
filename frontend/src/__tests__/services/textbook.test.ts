import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import { api } from '../../services/api'
import { chapterUrl, findChapters } from '../../services/textbook'

const chapter = { bookKey: 'pharmacology', bookTitle: 'Nursing Pharmacology', title: '6.7 Cardiac Glycosides', href: 'c.xhtml' }

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

function answer(reply: () => Response) {
  const bodies: Record<string, unknown>[] = []
  server.use(
    http.post('/api/textbook/chapters', async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>)
      return reply()
    })
  )
  return bodies
}

describe('chapterUrl', () => {
  it('links to the section in the library', () => {
    expect(chapterUrl(chapter)).toBe('/library?book=pharmacology&chapter=c.xhtml')
    expect(chapterUrl({ ...chapter, search: 'a & b' })).toBe('/library?book=pharmacology&chapter=c.xhtml&q=a+%26+b')
  })
})

describe('searchTextbooks', () => {
  it('asks for the query, safely encoded', async () => {
    let asked: string | null = null
    server.use(
      http.get('/api/textbook/search', ({ request }) => {
        asked = new URL(request.url).searchParams.get('q')
        return HttpResponse.json({ results: [], correctedTo: null, notFound: [] })
      })
    )

    await expect(api.searchTextbooks('a&b c')).resolves.toEqual({ results: [], correctedTo: null, notFound: [] })
    expect(asked).toBe('a&b c')
  })
})

describe('findChapters', () => {
  it('posts the query with the text trimmed, and remembers the answer', async () => {
    const bodies = answer(() => HttpResponse.json([chapter]))
    const query = { topic: 'T', text: 'x'.repeat(7000), limit: 1 }

    const [first, second] = await Promise.all([findChapters(query), findChapters(query)])
    const third = await findChapters(query)

    expect(first).toEqual([chapter])
    expect(second).toEqual([chapter])
    expect(third).toEqual([chapter])
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ topic: 'T', limit: 1 })
    expect((bodies[0].text as string).length).toBe(6000)
  })

  it('does not remember a failure', async () => {
    const bodies = answer(() => HttpResponse.json({ message: 'no' }, { status: 400 }))

    await expect(findChapters({ topic: 'Failing' })).rejects.toMatchObject({ status: 400 })
    await expect(findChapters({ topic: 'Failing' })).rejects.toMatchObject({ status: 400 })

    expect(bodies).toHaveLength(2)
  })
})
