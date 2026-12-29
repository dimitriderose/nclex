import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

import { contentApi } from '../../services/content-api'

function mockOkResponse(data: unknown) {
  return { ok: true, json: () => Promise.resolve(data) }
}

function mockErrorResponse(status: number, body?: unknown) {
  return {
    ok: false,
    status,
    json: body ? () => Promise.resolve(body) : () => Promise.reject(new Error('not json')),
  }
}

describe('content-api', () => {
  beforeEach(() => {
    mockFetch.mockReset()
  })

  // ---- authedFetch error handling ----
  describe('authedFetch error handling', () => {
    it('throws error with message from response body', async () => {
      mockFetch.mockResolvedValue(mockErrorResponse(400, { message: 'Bad key' }))
      await expect(contentApi.getCachedContent('k')).rejects.toThrow('Bad key')
    })

    it('throws fallback with status when JSON parse fails', async () => {
      mockFetch.mockResolvedValue(mockErrorResponse(500))
      await expect(contentApi.getCachedContent('k')).rejects.toThrow('Request failed')
    })

    it('throws fallback with status when body has no message', async () => {
      mockFetch.mockResolvedValue(mockErrorResponse(422, {}))
      await expect(contentApi.getCachedContent('k')).rejects.toThrow('Request failed: 422')
    })
  })

  // ---- getCachedContent ----
  describe('getCachedContent', () => {
    it('fetches content by encoded key', async () => {
      const data = { id: '1', contentKey: 'drug/aspirin', source: 'fda' }
      mockFetch.mockResolvedValue(mockOkResponse(data))
      const result = await contentApi.getCachedContent('drug/aspirin')
      expect(result).toEqual(data)
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/content/drug%2Faspirin',
        expect.objectContaining({ credentials: 'include' })
      )
    })

    it('throws on error response', async () => {
      mockFetch.mockResolvedValue(mockErrorResponse(404, { message: 'Not found' }))
      await expect(contentApi.getCachedContent('missing')).rejects.toThrow('Not found')
    })
  })

  // ---- searchContent ----
  describe('searchContent', () => {
    it('searches with encoded query', async () => {
      const results = [{ id: '1', contentKey: 'drug/aspirin' }]
      mockFetch.mockResolvedValue(mockOkResponse(results))
      const result = await contentApi.searchContent('aspirin & ibuprofen')
      expect(result).toEqual(results)
      expect(mockFetch).toHaveBeenCalledWith(
        '/api/content/search?q=aspirin%20%26%20ibuprofen',
        expect.objectContaining({ credentials: 'include' })
      )
    })

    it('throws on error', async () => {
      mockFetch.mockResolvedValue(mockErrorResponse(400, { message: 'Bad query' }))
      await expect(contentApi.searchContent('')).rejects.toThrow('Bad query')
    })
  })

  // ---- bulkGetContent ----
  describe('bulkGetContent', () => {
    it('sends POST with keys array', async () => {
      const results = [{ id: '1' }, { id: '2' }]
      mockFetch.mockResolvedValue(mockOkResponse(results))
      const result = await contentApi.bulkGetContent(['k1', 'k2'])
      expect(result).toEqual(results)
      expect(mockFetch).toHaveBeenCalledWith('/api/content/bulk', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ keys: ['k1', 'k2'] }),
      }))
    })

    it('throws on error', async () => {
      mockFetch.mockResolvedValue(mockErrorResponse(500))
      await expect(contentApi.bulkGetContent(['k1'])).rejects.toThrow('Request failed')
    })
  })
})
