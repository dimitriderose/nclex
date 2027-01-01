import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../services/question-service', () => ({
  questionService: {
    generateBatch: vi.fn(),
  },
}))

vi.mock('../../services/api', () => ({ api: { getProgress: vi.fn() } }))
vi.mock('../../services/offline-cases', () => ({
  offlineCases: { getCases: vi.fn(() => []), refresh: vi.fn() },
}))

import { api } from '../../services/api'
import { offlineCases } from '../../services/offline-cases'
import { startViewing, stopViewing } from '../../services/session'
import { setStudyDataUser } from '../../services/user-study-data'
import { offlineBank } from '../../services/offline-bank'
import { offlineSaved } from '../../services/offline-saved'
import { questionService } from '../../services/question-service'
import type { GeneratedQuestion } from '../../types/content'

const BANK_TOPICS = [
  'Pharmacological Therapies', 'Management of Care', 'Safety and Infection Control',
  'Physiological Adaptation', 'Reduction of Risk Potential', 'Basic Care and Comfort',
  'Health Promotion and Maintenance', 'Psychosocial Integrity',
]
const BANK_SIZE = 85

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const refusal = (status = 502) => Object.assign(new Error('refused'), { status })

/** Answers each request with new questions of the type asked for. */
function serveBatches(
  fail: (call: number) => boolean = () => false,
  empty: (call: number) => boolean = () => false
) {
  let call = 0
  let next = 0
  vi.mocked(questionService.generateBatch).mockImplementation(async ({ topics, count, questionTypes }) => {
    if (fail(call)) {
      call++
      throw refusal()
    }
    if (empty(call++)) return []
    return Array.from({ length: count ?? 0 }, (_, i) =>
      makeQuestion({ id: uuid(next++), type: questionTypes![0], topic: topics[i % topics.length] })
    )
  })
}

const oldBank = () => Array.from({ length: 100 }, (_, i) => makeQuestion({ id: `old-${i}` }))
const storeOldBank = (generatedAt: string) => {
  localStorage.setItem('nclex:offline_bank', JSON.stringify(oldBank()))
  localStorage.setItem('nclex:offline_bank_meta', JSON.stringify({ generatedAt, count: 100, topics: [], version: 1 }))
}

function makeQuestion(overrides: Partial<GeneratedQuestion> = {}): GeneratedQuestion {
  return {
    id: overrides.id ?? 'q1',
    type: 'mc',
    stem: 'Test question',
    options: [
      { id: 'a', text: 'Option A', isCorrect: true },
      { id: 'b', text: 'Option B', isCorrect: false },
    ],
    rationale: 'Because A',
    ncjmmStep: 'recognize_cues',
    ncjmmValidated: true,
    topic: overrides.topic ?? 'pharmacology',
    difficulty: 'medium',
    source: 'test',
    sourceKey: 'test-key',
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

describe('offline-bank', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(questionService.generateBatch).mockReset()
    vi.mocked(api.getProgress).mockReset()
    vi.mocked(offlineCases.getCases).mockReset().mockReturnValue([])
    vi.mocked(offlineCases.refresh).mockReset().mockResolvedValue(null)
    setStudyDataUser(null)
    stopViewing()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  describe('getBank', () => {
    it('returns empty array when no bank stored', () => {
      expect(offlineBank.getBank()).toEqual([])
    })

    it('returns parsed questions from localStorage', () => {
      const questions = [makeQuestion({ id: 'q1' }), makeQuestion({ id: 'q2' })]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))
      const result = offlineBank.getBank()
      expect(result).toHaveLength(2)
      expect(result[0].id).toBe('q1')
    })

    it('returns empty array on corrupt JSON', () => {
      localStorage.setItem('nclex:offline_bank', '{not-valid-json')
      expect(offlineBank.getBank()).toEqual([])
    })
  })

  describe('setBank', () => {
    it('stores questions and updates meta', () => {
      const questions = [
        makeQuestion({ id: 'q1', topic: 'pharmacology' }),
        makeQuestion({ id: 'q2', topic: 'fundamentals' }),
      ]
      offlineBank.setBank(questions)

      const stored = JSON.parse(localStorage.getItem('nclex:offline_bank')!)
      expect(stored).toHaveLength(2)

      const meta = JSON.parse(localStorage.getItem('nclex:offline_bank_meta')!)
      expect(meta.count).toBe(2)
      expect(meta.topics).toContain('pharmacology')
      expect(meta.topics).toContain('fundamentals')
      expect(meta.version).toBe(3)
      expect(meta.generatedAt).toBeTruthy()
    })

    it('handles quota exceeded gracefully', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('QuotaExceededError')
      })

      // Should not throw
      expect(() => offlineBank.setBank([makeQuestion()])).not.toThrow()
      expect(warnSpy).toHaveBeenCalled()

      warnSpy.mockRestore()
      vi.mocked(Storage.prototype.setItem).mockRestore()
    })
  })

  describe('getMeta', () => {
    it('returns null when no meta stored', () => {
      expect(offlineBank.getMeta()).toBeNull()
    })

    it('returns parsed meta from localStorage', () => {
      const meta = { generatedAt: '2024-01-01T00:00:00Z', count: 50, topics: ['pharm'], version: 1 }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.getMeta()).toEqual(meta)
    })

    it('returns null on corrupt JSON', () => {
      localStorage.setItem('nclex:offline_bank_meta', 'bad-json')
      expect(offlineBank.getMeta()).toBeNull()
    })
  })

  describe('shouldRegenerateBank', () => {
    it('returns true when meta is null (no bank)', () => {
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('returns true when bank is too small (< half the target)', () => {
      const meta = {
        generatedAt: new Date().toISOString(),
        count: 30,
        topics: ['pharm'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('returns true when bank size is just below the regeneration threshold', () => {
      const meta = {
        generatedAt: new Date().toISOString(),
        count: 42,
        topics: ['pharm'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('returns false when bank is at half the target', () => {
      const meta = {
        generatedAt: new Date().toISOString(),
        count: 43,
        topics: ['pharm'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })

    it('returns true when bank is too old (> 24 hours)', () => {
      const oldDate = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
      const meta = {
        generatedAt: oldDate,
        count: 100,
        topics: ['pharm'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('returns false when bank is within 24 hours', () => {
      const recentDate = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
      const meta = {
        generatedAt: recentDate,
        count: 100,
        topics: ['pharm'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })

    it('returns true when bank age is just past the staleness window', () => {
      const justOverDate = new Date(Date.now() - (24 * 60 * 60 * 1000 + 60 * 1000)).toISOString()
      const meta = {
        generatedAt: justOverDate,
        count: 100,
        topics: ['pharm'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('returns false when bank age is just within the staleness window', () => {
      const justUnderDate = new Date(Date.now() - (23 * 60 * 60 * 1000 + 59 * 60 * 1000)).toISOString()
      const meta = {
        generatedAt: justUnderDate,
        count: 100,
        topics: ['pharm'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })

    it('returns true for a bank from before every question type', () => {
      const meta = {
        generatedAt: new Date().toISOString(),
        count: 100,
        topics: ['pharm'],
        version: 2,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('returns false for a fully valid bank', () => {
      const meta = {
        generatedAt: new Date().toISOString(),
        count: 100,
        topics: ['pharm', 'fundamentals'],
        version: 3,
      }
      localStorage.setItem('nclex:offline_bank_meta', JSON.stringify(meta))
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })
  })

  describe('getRandomQuestion', () => {
    it('returns null when bank is empty', () => {
      expect(offlineBank.getRandomQuestion()).toBeNull()
    })

    it('returns a question from the bank', () => {
      const questions = [makeQuestion({ id: 'q1' }), makeQuestion({ id: 'q2' })]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))
      const result = offlineBank.getRandomQuestion()
      expect(result).not.toBeNull()
      expect(['q1', 'q2']).toContain(result!.id)
    })

    it('filters by topic (case-insensitive partial match)', () => {
      const questions = [
        makeQuestion({ id: 'q1', topic: 'Pharmacology' }),
        makeQuestion({ id: 'q2', topic: 'Fundamentals' }),
        makeQuestion({ id: 'q3', topic: 'Advanced Pharmacology' }),
      ]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))

      const result = offlineBank.getRandomQuestion('pharm')
      expect(result).not.toBeNull()
      expect(['q1', 'q3']).toContain(result!.id)
    })

    it('returns null when topic filter matches nothing', () => {
      const questions = [makeQuestion({ id: 'q1', topic: 'Pharmacology' })]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))
      expect(offlineBank.getRandomQuestion('nonexistent')).toBeNull()
    })

    it('returns the only question when bank has one item', () => {
      const questions = [makeQuestion({ id: 'q1' })]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))
      const result = offlineBank.getRandomQuestion()
      expect(result!.id).toBe('q1')
    })
  })

  describe('getRandomQuestion for a sub-topic or step', () => {
    beforeEach(() => offlineBank.setBank([
      makeQuestion({ id: 'q1', topic: 'Management of Care', subtopic: 'Beta-Blockers', ncjmmStep: 'take_action' }),
      makeQuestion({ id: 'q2', topic: 'Psychosocial Integrity', ncjmmStep: 'analyze_cues' }),
    ]))

    it('matches any topic, the step, and the sub-topic ignoring case and punctuation', () => {
      expect(offlineBank.getRandomQuestion('Any topic', [], { ncjmmStep: 'analyze_cues' })!.id).toBe('q2')
      expect(offlineBank.getRandomQuestion('Management of Care', [], { subtopic: 'beta blockers' })!.id).toBe('q1')
    })

    it('returns nothing rather than a question that does not match', () => {
      expect(offlineBank.getRandomQuestion('Any topic', [], { ncjmmStep: 'evaluate_outcomes' })).toBeNull()
      expect(offlineBank.getRandomQuestion('Psychosocial Integrity', [], { subtopic: 'Beta-Blockers' })).toBeNull()
    })
  })

  describe('getRandomQuestion with ids already shown', () => {
    const store = (...ids: string[]) =>
      localStorage.setItem('nclex:offline_bank', JSON.stringify(ids.map((id) => makeQuestion({ id }))))
    const pick = (shown: string[]) => offlineBank.getRandomQuestion(undefined, shown)!.id

    it('prefers a question not shown yet', () => {
      store('q1', 'q2', 'q3')
      for (let i = 0; i < 20; i++) expect(pick(['q1', 'q3'])).toBe('q2')
    })

    it('repeats one other than the last shown once all have been shown', () => {
      store('q1', 'q2')
      for (let i = 0; i < 20; i++) expect(pick(['q2', 'q1'])).toBe('q2')
    })

    it('repeats the only question there is', () => {
      store('q1')
      expect(pick(['q1'])).toBe('q1')
    })
  })

  describe('removeQuestion', () => {
    it('removes question by id and updates bank', () => {
      const questions = [makeQuestion({ id: 'q1' }), makeQuestion({ id: 'q2' })]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))

      offlineBank.removeQuestion('q1')

      const remaining = offlineBank.getBank()
      expect(remaining).toHaveLength(1)
      expect(remaining[0].id).toBe('q2')
    })

    it('does nothing if question id not found', () => {
      const questions = [makeQuestion({ id: 'q1' })]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))

      offlineBank.removeQuestion('nonexistent')
      expect(offlineBank.getBank()).toHaveLength(1)
    })
  })

  describe('getBankSize', () => {
    it('returns 0 for empty bank', () => {
      expect(offlineBank.getBankSize()).toBe(0)
    })

    it('returns correct count', () => {
      const questions = [makeQuestion({ id: 'q1' }), makeQuestion({ id: 'q2' })]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(questions))
      expect(offlineBank.getBankSize()).toBe(2)
    })
  })

  describe('clearBank', () => {
    it('removes both bank and meta from localStorage', () => {
      localStorage.setItem('nclex:offline_bank', '[]')
      localStorage.setItem('nclex:offline_bank_meta', '{}')

      offlineBank.clearBank()

      expect(localStorage.getItem('nclex:offline_bank')).toBeNull()
      expect(localStorage.getItem('nclex:offline_bank_meta')).toBeNull()
    })

    it('forgets a failed refill', () => {
      setStudyDataUser('u1')
      localStorage.setItem('nclex:offline_bank_failed_at:user:u1', new Date().toISOString())

      offlineBank.clearBank()

      expect(localStorage.getItem('nclex:offline_bank_failed_at:user:u1')).toBeNull()
    })

    it('does not throw when keys do not exist', () => {
      expect(() => offlineBank.clearBank()).not.toThrow()
    })
  })

  describe('getRandomQuestion for a type', () => {
    beforeEach(() => offlineBank.setBank([
      makeQuestion({ id: 'mc1', topic: 'Management of Care', type: 'mc' }),
      makeQuestion({ id: 's1', topic: 'Management of Care', type: 'sata' }),
      makeQuestion({ id: 's2', topic: 'Psychosocial Integrity', type: 'sata' }),
      makeQuestion({ id: 'd1', topic: 'Pharmacological Therapies', type: 'dosage' }),
    ]))
    const pick = (topic: string, questionType: 'mc' | 'sata' | 'dosage', shown: string[] = []) =>
      offlineBank.getRandomQuestion(topic, shown, { questionType })!.id

    it('serves the type asked for, within the topic', () => {
      for (let i = 0; i < 20; i++) expect(pick('Management of Care', 'sata')).toBe('s1')
    })

    it('serves another type when the topic has none of it', () => {
      expect(pick('Psychosocial Integrity', 'dosage')).toBe('s2')
    })

    it('serves an unshown question of another type before repeating', () => {
      for (let i = 0; i < 20; i++) expect(pick('Management of Care', 'sata', ['s1'])).toBe('mc1')
    })

    it('repeats within the type once everything was shown', () => {
      for (let i = 0; i < 20; i++) expect(pick('Management of Care', 'sata', ['s1', 'mc1'])).toBe('s1')
    })
  })

  describe('populateBank', () => {
    const requests = () => vi.mocked(questionService.generateBatch).mock.calls.map(([options]) => options)

    it('asks for the PRD composition in batches of 5, one type each', async () => {
      serveBatches()

      const result = await offlineBank.populateBank()

      expect(requests().every((r) => r.count === 5 && r.questionTypes!.length === 1)).toBe(true)
      expect(requests().map((r) => r.questionTypes![0])).toEqual([
        ...Array(4).fill('mc'), ...Array(4).fill('sata'), ...Array(3).fill('pharmacology'),
        ...Array(3).fill('dosage'), ...Array(3).fill('mc'),
      ])
      // SATA goes round the topics, all different within a batch.
      expect(requests()[4].topics).toEqual(BANK_TOPICS.slice(0, 5))
      expect(requests()[5].topics).toEqual([...BANK_TOPICS.slice(5), ...BANK_TOPICS.slice(0, 2)])
      expect(requests()[8].topics).toEqual(['Pharmacological Therapies'])
      expect(requests()[11].topics).toEqual(['Pharmacological Therapies'])
      expect(result).toHaveLength(BANK_SIZE)
      expect(offlineBank.getBank()).toEqual(result)
      expect(offlineBank.getMeta()).toMatchObject({ count: BANK_SIZE, version: 3 })
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })

    it('takes the first 20 from the 3 weakest topics with enough answers', async () => {
      setStudyDataUser('u1')
      const topic = (name: string, correct: number, total: number) => ({ topic: name, correct, total })
      vi.mocked(api.getProgress).mockResolvedValue({
        topics: [
          topic('Management of Care', 9, 10),
          topic('Psychosocial Integrity', 2, 10),
          topic('Basic Care and Comfort', 5, 10),
          topic('Reduction of Risk Potential', 0, 9),
          topic('Heart Failure', 0, 20),
          topic('Physiological Adaptation', 6, 20),
        ],
      } as never)
      serveBatches()

      await offlineBank.populateBank()

      const weakest = ['Psychosocial Integrity', 'Physiological Adaptation', 'Basic Care and Comfort']
      expect(requests()[0].topics).toEqual(weakest)
      // The next batch carries on where the last left off.
      expect(requests()[1].topics).toEqual([weakest[2], weakest[0], weakest[1]])
    })

    it.each([
      ['there are none', () => vi.mocked(api.getProgress).mockResolvedValue({ topics: [] } as never)],
      ['the call fails', () => vi.mocked(api.getProgress).mockRejectedValue(new Error('down'))],
    ])('uses every topic for the weakest when %s', async (_name, arrange) => {
      setStudyDataUser('u1')
      arrange()
      serveBatches()

      await offlineBank.populateBank()

      expect(requests()[0].topics).toEqual(BANK_TOPICS.slice(0, 5))
    })

    it('marks every request as background work', async () => {
      serveBatches()

      await offlineBank.populateBank()

      expect(requests().every((options) => options.background === true)).toBe(true)
    })

    it('excludes what it has, sending UUIDs only, and drops repeats', async () => {
      vi.mocked(questionService.generateBatch).mockResolvedValue([
        makeQuestion({ id: uuid(1) }), makeQuestion({ id: uuid(1) }), makeQuestion({ id: 'fallback' }),
      ])

      const result = await offlineBank.populateBank()

      expect(result.map((q) => q.id)).toEqual([uuid(1), 'fallback'])
      expect(requests()[0].excludeIds).toBeUndefined()
      expect(requests()[1].excludeIds).toEqual([uuid(1)])
    })

    it('saves after each batch, replacing old questions of the same type, and stays due', async () => {
      const generatedAt = '2020-01-01T00:00:00.000Z'
      storeOldBank(generatedAt)
      const sizes: number[] = []
      let call = 0
      vi.mocked(questionService.generateBatch).mockImplementation(async ({ questionTypes }) => {
        sizes.push(offlineBank.getBankSize())
        // The tab closes during the sixth request.
        if (call === 5) return new Promise(() => {})
        const n = call++ * 5
        return Array.from({ length: 5 }, (_, i) => makeQuestion({ id: uuid(n + i), type: questionTypes![0] }))
      })

      void offlineBank.populateBank()
      await vi.waitFor(() => expect(sizes).toHaveLength(6))

      // 20 MC took the place of 20 old ones; there was no old SATA to drop.
      expect(sizes).toEqual([100, 100, 100, 100, 100, 105])
      expect(offlineBank.getBank().filter((q) => q.id.startsWith('old-'))).toHaveLength(80)
      expect(offlineBank.getMeta()).toMatchObject({ generatedAt, version: 1 })
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('drops the old questions once half was collected, except of a type that came up short', async () => {
      const old = [...oldBank(), ...Array.from({ length: 20 }, (_, i) => makeQuestion({ id: `old-sata-${i}`, type: 'sata' }))]
      localStorage.setItem('nclex:offline_bank', JSON.stringify(old))
      serveBatches(undefined, (call) => call === 5)

      const result = await offlineBank.populateBank()

      expect(result).toHaveLength(BANK_SIZE - 5)
      expect(offlineBank.getBank().map((q) => q.id)).toEqual([
        ...Array.from({ length: 5 }, (_, i) => `old-sata-${i}`),
        ...result.map((q) => q.id),
      ])
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })

    it('goes on to the next part of the composition after a refused request', async () => {
      serveBatches((call) => call === 0)

      const result = await offlineBank.populateBank()

      expect(requests()).toHaveLength(14)
      expect(requests()[1].questionTypes).toEqual(['sata'])
      expect(result).toHaveLength(BANK_SIZE - 20)
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })

    it('ends the run at two refused requests in a row, keeping the old questions', async () => {
      storeOldBank('2020-01-01T00:00:00.000Z')
      // Over half has been collected by then.
      serveBatches((call) => call >= 10)

      const result = await offlineBank.populateBank()

      expect(questionService.generateBatch).toHaveBeenCalledTimes(12)
      expect(result).toHaveLength(50)
      expect(offlineBank.getBank().some((q) => q.id.startsWith('old-'))).toBe(true)
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('ends a part once all its topics gave nothing new, and not before', async () => {
      // The SATA part: its first batch covers five of the eight topics.
      serveBatches(undefined, (call) => call === 4 || call === 5)

      await offlineBank.populateBank()

      expect(requests().map((q) => q.questionTypes![0])).toEqual([
        ...Array(4).fill('mc'), ...Array(2).fill('sata'), ...Array(3).fill('pharmacology'),
        ...Array(3).fill('dosage'), ...Array(3).fill('mc'),
      ])
    })

    it.each([
      ['no connection', new TypeError('Failed to fetch')],
      ['a 503 in place of an answer', refusal(503)],
    ])('stops at %s without a wait before the next refill', async (_name, error) => {
      setStudyDataUser('u1')
      vi.mocked(questionService.generateBatch).mockRejectedValue(error)

      await offlineBank.maybeRegenerateBank()
      expect(questionService.generateBatch).toHaveBeenCalledTimes(1)

      await offlineBank.maybeRegenerateBank()
      expect(questionService.generateBatch).toHaveBeenCalledTimes(2)
    })

    it.each([
      ['the student signs out', () => setStudyDataUser(null)],
      ['another student signs in', () => setStudyDataUser('u2')],
      ['an admin starts viewing a student', () => startViewing('token', () => {})],
    ])('starts no further batch once %s', async (_name, change) => {
      storeOldBank('2020-01-01T00:00:00.000Z')
      setStudyDataUser('u1')
      vi.mocked(questionService.generateBatch).mockImplementation(async () => {
        change()
        return [makeQuestion({ id: uuid(1) })]
      })

      await offlineBank.populateBank()

      expect(questionService.generateBatch).toHaveBeenCalledTimes(1)
      expect(offlineBank.getBank().filter((q) => q.id.startsWith('old-'))).toHaveLength(99)
      expect(localStorage.getItem('nclex:offline_bank_failed_at:user:u1')).toBeNull()
    })

    it('asks for nothing if the student changes while progress is read', async () => {
      setStudyDataUser('u1')
      vi.mocked(api.getProgress).mockImplementation(async () => {
        setStudyDataUser(null)
        return { topics: [] } as never
      })
      serveBatches()

      expect(await offlineBank.populateBank()).toEqual([])
      expect(questionService.generateBatch).not.toHaveBeenCalled()
      expect(localStorage.getItem('nclex:offline_bank_failed_at:user:u1')).toBeNull()
    })

    it('keeps the bank due when under half was collected', async () => {
      serveBatches((call) => call > 2)

      await offlineBank.populateBank()

      expect(offlineBank.getBankSize()).toBe(15)
      expect(offlineBank.getMeta()!.generatedAt).toBe(new Date(0).toISOString())
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('saves nothing when every batch fails', async () => {
      vi.mocked(questionService.generateBatch).mockRejectedValue(refusal())

      expect(await offlineBank.populateBank()).toEqual([])
      expect(localStorage.getItem('nclex:offline_bank')).toBeNull()
      expect(localStorage.getItem('nclex:offline_bank_meta')).toBeNull()
    })
  })

  describe('fillFromSaved', () => {
    // Each student is filled once per app open, so each test needs its own.
    let students = 0
    const signIn = () => setStudyDataUser(`early-${++students}`)
    const requests = () => vi.mocked(questionService.generateBatch).mock.calls.map(([options]) => options)

    beforeEach(() => {
      vi.mocked(api.getProgress).mockResolvedValue({ topics: [] } as never)
      vi.mocked(offlineCases.refresh).mockResolvedValue([])
      signIn()
    })

    it('fills an empty bank from saved questions alone, and saves the cases', async () => {
      serveBatches()
      expect(await offlineBank.fillFromSaved()).toBe(true)

      expect(offlineBank.getBankSize()).toBe(BANK_SIZE)
      expect(requests()).toHaveLength(5)
      expect(requests().every((r) => r.savedOnly && r.count! <= 20)).toBe(true)
      expect(offlineCases.refresh).toHaveBeenCalledOnce()
    })

    it('leaves the full refill due, which then runs', async () => {
      serveBatches()
      await offlineBank.fillFromSaved()
      expect(offlineBank.shouldRegenerateBank()).toBe(true)

      vi.mocked(questionService.generateBatch).mockClear()
      await offlineBank.maybeRegenerateBank()

      expect(requests().length).toBeGreaterThan(0)
      expect(requests().some((r) => r.savedOnly)).toBe(false)
      expect(offlineBank.shouldRegenerateBank()).toBe(false)
    })

    it('does not date a small bank as fresh', async () => {
      offlineBank.setBank([makeQuestion({ id: 'kept' })])
      serveBatches(() => false, (call) => call > 0)
      await offlineBank.fillFromSaved()

      expect(offlineBank.getBank().map((q) => q.id)).toContain('kept')
      expect(offlineBank.shouldRegenerateBank()).toBe(true)
    })

    it('holds a refill back until it is done', async () => {
      let release = () => {}
      const held = new Promise<void>((resolve) => { release = resolve })
      vi.mocked(questionService.generateBatch).mockImplementation(async () => {
        await held
        return []
      })
      const fill = offlineBank.fillFromSaved()
      const refill = offlineBank.maybeRegenerateBank()
      await vi.waitFor(() => expect(requests()).toHaveLength(1))
      await new Promise((resolve) => setTimeout(resolve))
      expect(requests()).toHaveLength(1)

      release()
      await Promise.all([fill, refill])
      expect(requests().filter((r) => !r.savedOnly).length).toBeGreaterThan(0)
    })

    it('waits for a refill under way, and then has nothing to do', async () => {
      serveBatches()
      const refill = offlineBank.maybeRegenerateBank()
      await offlineBank.fillFromSaved()
      await refill

      expect(requests().some((r) => r.savedOnly)).toBe(false)
    })

    it('asks once per student, however little there is', async () => {
      serveBatches(() => false, () => true)
      await offlineBank.fillFromSaved()
      await offlineBank.fillFromSaved()

      expect(requests()).toHaveLength(5)
    })

    it('tries again after a failed request, sharing the run under way, and sets no wait', async () => {
      serveBatches(() => true)
      await Promise.all([offlineBank.fillFromSaved(), offlineBank.fillFromSaved()])
      expect(requests()).toHaveLength(1)

      serveBatches()
      expect(await offlineBank.fillFromSaved()).toBe(true)
      expect(offlineBank.getBankSize()).toBe(BANK_SIZE)
      expect(await offlineBank.maybeRegenerateBank()).toBe(true)
    })

    it('tries again when only the case studies failed', async () => {
      serveBatches()
      vi.mocked(offlineCases.refresh).mockResolvedValueOnce(null)
      await offlineBank.fillFromSaved()
      await offlineBank.fillFromSaved()

      expect(offlineCases.refresh).toHaveBeenCalledTimes(2)
    })

    it('tries again after being interrupted', async () => {
      const student = `early-${++students}`
      setStudyDataUser(student)
      serveBatches()
      const serve = vi.mocked(questionService.generateBatch).getMockImplementation()!
      vi.mocked(questionService.generateBatch).mockImplementationOnce((options) => {
        signIn()
        return serve(options)
      })
      await offlineBank.fillFromSaved()
      expect(requests()).toHaveLength(1)

      setStudyDataUser(student)
      await offlineBank.fillFromSaved()
      expect(requests().length).toBeGreaterThan(1)
    })

    it('never shrinks the saved bank, part way or at the end', async () => {
      const old = Array.from({ length: 42 }, (_, i) => makeQuestion({ id: `old-${i}` }))
      offlineBank.setBank(old)
      serveBatches(() => false, (call) => call > 0)
      const sizes: number[] = []
      const setBank = offlineBank.setBank.bind(offlineBank)
      const spy = vi.spyOn(offlineBank, 'setBank').mockImplementation((questions, stamp) => {
        sizes.push(questions.length)
        setBank(questions, stamp)
      })
      await offlineBank.fillFromSaved()
      spy.mockRestore()

      expect(sizes.length).toBeGreaterThan(0)
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(old.length)
    })

    it('leaves a bank that is at least half full alone', async () => {
      offlineBank.setBank(oldBank())
      vi.mocked(offlineCases.getCases).mockReturnValueOnce([{} as never])
      expect(await offlineBank.fillFromSaved()).toBe(false)
      expect(requests()).toHaveLength(0)
      expect(offlineCases.refresh).not.toHaveBeenCalled()
    })

    it('does nothing when signed out or while an admin views a student', async () => {
      setStudyDataUser(null)
      expect(await offlineBank.fillFromSaved()).toBe(false)
      signIn()
      startViewing('token', () => {})
      expect(await offlineBank.fillFromSaved()).toBe(false)
      stopViewing()

      expect(requests()).toHaveLength(0)
      expect(offlineCases.refresh).not.toHaveBeenCalled()
    })
  })

  describe('maybeRegenerateBank', () => {
    beforeEach(() => setStudyDataUser('u1'))

    const fresh = () => offlineBank.setBank(
      Array.from({ length: BANK_SIZE }, (_, i) => makeQuestion({ id: `existing-${i}` }))
    )

    it('refills a stale bank and saves the case studies', async () => {
      vi.mocked(offlineCases.getCases).mockReturnValue([{} as never])
      serveBatches()

      expect(await offlineBank.maybeRegenerateBank()).toBe(true)
      expect(offlineBank.getBankSize()).toBe(BANK_SIZE)
      expect(offlineCases.refresh).toHaveBeenCalledTimes(1)
    })

    it('leaves a fresh bank alone, fetching case studies only when none are saved', async () => {
      fresh()

      expect(await offlineBank.maybeRegenerateBank()).toBe(false)
      expect(offlineCases.refresh).toHaveBeenCalledTimes(1)
      vi.mocked(offlineCases.getCases).mockReturnValue([{} as never])
      expect(await offlineBank.maybeRegenerateBank()).toBe(false)

      expect(offlineCases.refresh).toHaveBeenCalledTimes(1)
      expect(questionService.generateBatch).not.toHaveBeenCalled()
    })

    it('runs once for calls that overlap', async () => {
      serveBatches()

      const [first, second] = await Promise.all([offlineBank.maybeRegenerateBank(), offlineBank.maybeRegenerateBank()])

      expect([first, second]).toEqual([true, true])
      expect(questionService.generateBatch).toHaveBeenCalledTimes(17)
      expect(offlineCases.refresh).toHaveBeenCalledTimes(1)
    })

    it('returns false when stale but nothing could be fetched', async () => {
      vi.mocked(questionService.generateBatch).mockRejectedValue(refusal())

      expect(await offlineBank.maybeRegenerateBank()).toBe(false)
    })

    it.each([
      ['signed out', () => setStudyDataUser(null)],
      ['viewing a student', () => startViewing('token', () => {})],
    ])('does nothing when %s', async (_name, arrange) => {
      arrange()

      expect(await offlineBank.maybeRegenerateBank()).toBe(false)
      expect(questionService.generateBatch).not.toHaveBeenCalled()
      expect(offlineCases.refresh).not.toHaveBeenCalled()
    })

    describe('after a failed refill', () => {
      const FAILED_AT = 'nclex:offline_bank_failed_at:user:u1'
      const HOUR = 60 * 60 * 1000
      const fail = () => vi.mocked(questionService.generateBatch).mockRejectedValue(refusal())

      afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
      })

      it('waits an hour before the next', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        fail()
        await offlineBank.maybeRegenerateBank()
        expect(localStorage.getItem(FAILED_AT)).toBe(new Date().toISOString())

        vi.setSystemTime(Date.now() + HOUR - 1)
        await offlineBank.maybeRegenerateBank()
        expect(questionService.generateBatch).toHaveBeenCalledTimes(2)

        vi.setSystemTime(Date.now() + 1)
        await offlineBank.maybeRegenerateBank()
        expect(questionService.generateBatch).toHaveBeenCalledTimes(4)
      })

      it('does not hold up another student', async () => {
        fail()
        await offlineBank.maybeRegenerateBank()
        setStudyDataUser('u2')
        serveBatches()

        expect(await offlineBank.maybeRegenerateBank()).toBe(true)
      })

      it('also waits after a run of empty batches', async () => {
        vi.mocked(questionService.generateBatch).mockResolvedValue([])

        await offlineBank.maybeRegenerateBank()
        await offlineBank.maybeRegenerateBank()

        // Enough of each part to cover its topics: 2, 2, 1, 1, 2.
        expect(questionService.generateBatch).toHaveBeenCalledTimes(8)
      })

      it('still fetches case studies when none are saved', async () => {
        fail()
        await offlineBank.maybeRegenerateBank()
        vi.mocked(offlineCases.refresh).mockClear()

        await offlineBank.maybeRegenerateBank()
        expect(offlineCases.refresh).toHaveBeenCalledTimes(1)
        vi.mocked(offlineCases.getCases).mockReturnValue([{} as never])
        await offlineBank.maybeRegenerateBank()
        expect(offlineCases.refresh).toHaveBeenCalledTimes(1)
      })

      it.each([
        ['in the future', new Date(Date.now() + 24 * HOUR).toISOString()],
        ['unreadable', 'soon'],
      ])('ignores a time that is %s', async (_name, time) => {
        localStorage.setItem(FAILED_AT, time)
        serveBatches()

        expect(await offlineBank.maybeRegenerateBank()).toBe(true)
      })

      it('forgets it once a refill succeeds', async () => {
        localStorage.setItem(FAILED_AT, new Date(Date.now() - 2 * HOUR).toISOString())
        serveBatches()

        await offlineBank.maybeRegenerateBank()

        expect(localStorage.getItem(FAILED_AT)).toBeNull()
      })

      it('carries on when storage throws', async () => {
        for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
          vi.spyOn(Storage.prototype, method).mockImplementation(() => {
            throw new Error('denied')
          })
        }
        fail()

        await expect(offlineBank.maybeRegenerateBank()).resolves.toBe(false)
      })
    })
  })
})

describe('the saving sign', () => {
  let students = 0
  /** Whether it was up at each request. */
  let during: boolean[]

  beforeEach(() => {
    localStorage.clear()
    stopViewing()
    setStudyDataUser(`sign-${++students}`)
    vi.mocked(api.getProgress).mockReset().mockResolvedValue({ topics: [] } as never)
    vi.mocked(offlineCases.getCases).mockReset().mockReturnValue([{ id: 'c' } as never])
    vi.mocked(offlineCases.refresh).mockReset().mockResolvedValue([])
    during = []
    let next = 0
    vi.mocked(questionService.generateBatch).mockReset().mockImplementation(async ({ count, questionTypes }) => {
      during.push(offlineSaved.isSaving())
      return Array.from({ length: count ?? 0 }, () => makeQuestion({ id: uuid(next++), type: questionTypes![0] }))
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it.each([
    ['an early fill', () => offlineBank.fillFromSaved()],
    ['a refill', () => offlineBank.maybeRegenerateBank()],
  ])('is up during %s and down after it', async (_name, save) => {
    const seen = vi.fn()
    const unsubscribe = offlineSaved.subscribe(seen)
    await save()
    unsubscribe()

    expect(during.length).toBeGreaterThan(0)
    expect(during.every(Boolean)).toBe(true)
    expect(offlineSaved.isSaving()).toBe(false)
    // Once as it starts, once for each change to the bank, once as it ends.
    expect(seen.mock.calls.length).toBeGreaterThan(2)
  })

  it('comes down when a save fails', async () => {
    vi.mocked(questionService.generateBatch).mockRejectedValue(new Error('offline'))
    await offlineBank.fillFromSaved()
    await offlineBank.maybeRegenerateBank()

    expect(offlineSaved.isSaving()).toBe(false)
  })

  it('stays down when there is nothing to save', async () => {
    offlineBank.setBank(Array.from({ length: BANK_SIZE }, (_, i) => makeQuestion({ id: uuid(i) })))
    const seen = vi.fn()
    const unsubscribe = offlineSaved.subscribe(seen)
    await offlineBank.fillFromSaved()
    await offlineBank.maybeRegenerateBank()
    unsubscribe()

    expect(seen).not.toHaveBeenCalled()
  })

  it('counts overlapping saves, and one ended twice only once', () => {
    const first = offlineSaved.begin()
    const second = offlineSaved.begin()
    first()
    first()
    expect(offlineSaved.isSaving()).toBe(true)
    second()
    expect(offlineSaved.isSaving()).toBe(false)
  })
})
