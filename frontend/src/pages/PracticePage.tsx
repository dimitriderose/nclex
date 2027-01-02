import { useState, useCallback, useRef, useEffect, useId } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { QuestionCard } from '../components/QuestionCard'
import type { AnswerResult, QuestionCardHandle } from '../components/QuestionCard'
import { QuestionVoice } from '../components/QuestionVoice'
import { BackChevron } from '../components/BackChevron'
import { PlaceHeader } from '../components/PlaceHeader'
import './PracticePage.css'
import { questionService } from '../services/question-service'
import { offlineBank } from '../services/offline-bank'
import { addMissToReviewCopy, refreshReviewCopy } from '../services/review-store'
import { onSyncItemDone, syncQueue } from '../services/sync-queue'
import { connectionLoss, getConnection } from '../services/connection'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { answersSaved, trackAnswerSave } from '../services/answer-saves'
import { getStudyDataUser, plannedProgress, watchForStudyDataClear } from '../services/user-study-data'
import { api } from '../services/api'
import type { ApiError } from '../services/api'
import { ANY_TOPIC, NCJMM_STEPS, PRACTICE_TOPICS } from '../types/content'
import type { GeneratedQuestion, NCJMMStep, QuestionType } from '../types/content'
import type { StudyPlanItem } from '../types'

const QUESTION_TYPES: { value: QuestionType; label: string }[] = [
  { value: 'mc', label: 'Multiple Choice' },
  { value: 'sata', label: 'Select All That Apply' },
  { value: 'dosage', label: 'Dosage Calculation' },
  { value: 'pharmacology', label: 'Pharmacology' },
]

type PracticeType = QuestionType | 'mixed'

const TYPE_CHOICES: { value: PracticeType; label: string }[] = [...QUESTION_TYPES, { value: 'mixed', label: 'Mixed' }]

const randomTypeIndex = () => Math.floor(Math.random() * QUESTION_TYPES.length)

// The server deals the types out in the order given, so a mixed batch starts at a random one;
// otherwise small top-ups would rarely reach the last.
function batchTypes(selection: PracticeType): QuestionType[] {
  if (selection !== 'mixed') return [selection]
  const types = QUESTION_TYPES.map((t) => t.value)
  const start = randomTypeIndex()
  return [...types.slice(start), ...types.slice(0, start)]
}

// Prefetch queue tuning: fill to QUEUE_TARGET on (re)selection, top back up in the
// background once the queue drops to QUEUE_REPLENISH_THRESHOLD remaining (after serving
// the current question, so the user always has a couple buffered while we fetch more).
const QUEUE_TARGET = 5
const QUEUE_REPLENISH_THRESHOLD = 2
// How many questions may be in the writing at once. Each takes tens of seconds.
const MAX_WRITING = 2

const MAX_EXCLUDE_IDS = 500
// Long enough that arrowing through a filter, or picking a topic and then a sub-topic, asks once.
const FILTER_DEBOUNCE_MS = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Selection {
  topic: string
  questionType: PracticeType
  subtopic?: string
  ncjmmStep?: NCJMMStep
}

/** Where the last miss has got to. 'lost': it will never be in Review. */
type MissState = 'saving' | 'saved' | 'device' | 'lost'

const MISS_NOTES: Record<MissState, string | undefined> = {
  saving: 'Saving to Review...',
  saved: 'Saved to Review.',
  device: 'Saved on this device. It will go to Review when you reconnect.',
  lost: undefined,
}

const keyOf = (s: Selection) => JSON.stringify([s.topic, s.questionType, s.subtopic, s.ncjmmStep])

// With a sub-topic or step the bank is usually thin, so each question may have to be written,
// against an hourly limit. Those are only written ahead once the student has asked for one or
// answered one; saved ones are free, and are fetched straight away. A question loaded by a change
// of filter is not asked for: the student may only be passing through.
const isNarrow = (s: Selection) => Boolean(s.subtopic || s.ncjmmStep)

/** One round of fetching ahead, for one selection. */
interface Fill {
  chosen: Selection
  /** Whether questions may be written for it, or only saved ones fetched. */
  write: boolean
  /** Set while the student waits: given the next question, or null if there will be none. */
  waiting?: (next: GeneratedQuestion | null) => void
  /** Sends more requests if the queue has room. Unset until writing has started. */
  more?: () => void
}

/** What a link asked to practise, as it came from the address bar. */
export interface PracticeFilter {
  topic?: string
  subtopic?: string
  step?: string
}

function initialChoice({ topic, subtopic, step }: PracticeFilter) {
  const ncjmmStep: NCJMMStep | '' = NCJMM_STEPS.find((s) => s.key === step)?.key ?? ''
  if (topic && PRACTICE_TOPICS.includes(topic)) return { topic, subtopic: subtopic ?? '', ncjmmStep }
  return { topic: topic === ANY_TOPIC || ncjmmStep ? ANY_TOPIC : PRACTICE_TOPICS[0], subtopic: '', ncjmmStep }
}

/** The sub-topic names of a topic; empty while loading and when they can't be loaded. */
function useSubtopics(topic: string): string[] {
  const [loaded, setLoaded] = useState<{ topic: string; names: string[] }>({ topic: '', names: [] })

  useEffect(() => {
    if (topic === ANY_TOPIC) return
    let stale = false
    questionService.getSubtopics(topic).then(
      (names) => { if (!stale) setLoaded({ topic, names }) },
      () => {},
    )
    return () => { stale = true }
  }, [topic])

  return loaded.topic === topic ? loaded.names : []
}

interface PracticePageProps {
  /** Set when practice was started from the study plan. */
  planned?: { topic: string; count: number }
  filter?: PracticeFilter
  initialType?: PracticeType
  /**
   * Set by "Practice hands-free" on the Voice screen. 'any': on any topic. 'choose': once the
   * student has picked a topic.
   */
  handsFree?: boolean | 'any' | 'choose'
}

export function PracticePage({ planned: linked, filter, initialType = 'mc', handsFree = false }: PracticePageProps) {
  // Hands-free moves on to the plan's next topic without leaving the page.
  const [planned, setPlanned] = useState(linked)
  const [question, setQuestion] = useState<GeneratedQuestion | null>(null)
  const [loading, setLoading] = useState(false)
  // A new object for each failure, so that Voice says it again when a retry fails too.
  // `cantWrite`: the server answered, and only the AI that writes questions is out.
  const [error, setError] = useState<{ message: string; cantWrite?: boolean; lost?: boolean } | null>(null)
  // "Practice saved questions" was chosen: they come from this device until the choice changes.
  const savedRef = useRef(false)
  const [initial] = useState(() =>
    initialChoice({ ...filter, topic: handsFree === 'any' ? ANY_TOPIC : filter?.topic ?? planned?.topic }))
  const [selectedTopic, setSelectedTopic] = useState(initial.topic)
  const [selectedSubtopic, setSelectedSubtopic] = useState(initial.subtopic)
  const [selectedStep, setSelectedStep] = useState(initial.ncjmmStep)
  const [selectedType, setSelectedType] = useState<PracticeType>(initialType)
  const [questionsAnswered, setQuestionsAnswered] = useState(0)
  const [result, setResult] = useState<AnswerResult | null>(null)
  // Counts questions shown: the same one can come up again, and must start unanswered.
  const [showing, setShowing] = useState(0)
  // The type asked for, when a saved question of another type is shown instead.
  const [missingType, setMissingType] = useState<string | null>(null)
  const [missState, setMissState] = useState<MissState>('saving')
  // The queued attempt of the miss on the card. A new object for each, so a late answer about
  // an earlier one changes nothing.
  const missRef = useRef<{ queued?: string }>({})
  const cardRef = useRef<QuestionCardHandle>(null)
  // The answer on screen was the last the plan asked for in its topic.
  const [reached, setReached] = useState(false)
  // location.key survives reload and browser Back, and is new for each click on the plan's link
  const location = useLocation()
  const [planKey] = useState<string>(() => location.state?.planKey ?? location.key)
  const progressOf = (plan: typeof planned) => plannedProgress(`${planKey}:${plan?.topic}:${plan?.count}`)
  const [firstStep] = useState(() => progressOf(planned))
  // Where the count of the plan's present topic is kept.
  const stepRef = useRef(firstStep)
  const [plannedAnswered, setPlannedAnswered] = useState(firstStep.read)
  // Counted as each answer is given, ahead of the count kept and shown once it is saved.
  const plannedRef = useRef(plannedAnswered)
  const [plannedGiven, setPlannedGiven] = useState(plannedAnswered)

  // The prefetch queue lives in a ref (not state) — it's mutated by async fetches and
  // read synchronously when serving "Next Question", and queue contents alone shouldn't
  // trigger re-renders (only `question`/`loading`/`error` need to).
  const queueRef = useRef<GeneratedQuestion[]>([])
  // The fill in flight, if any. A fill for an earlier selection no longer holds it: it sends
  // nothing more, and what arrives for it is dropped.
  const fillRef = useRef<Fill | null>(null)
  // Which type the next written question of a mixed selection has.
  const turnRef = useRef<number | null>(null)
  // The question request the student is waiting for. One for an earlier selection no longer holds it.
  const requestRef = useRef<symbol | null>(null)
  // The question being fetched follows a change of filter, so it must not move the page.
  const quietRef = useRef(false)
  // Ids shown this session, oldest first.
  const shownRef = useRef(new Set<string>())

  const selection: Selection = {
    topic: selectedTopic,
    questionType: selectedType,
    subtopic: selectedSubtopic || undefined,
    ncjmmStep: selectedStep || undefined,
  }
  const queueKey = keyOf(selection)

  const subtopics = useSubtopics(selectedTopic)
  // A sub-topic from a link stays selectable even when the list doesn't have it.
  const subtopicOptions = selectedSubtopic && !subtopics.includes(selectedSubtopic)
    ? [selectedSubtopic, ...subtopics]
    : subtopics

  const excludeIds = useCallback(() => {
    // Offline questions can have other ids, and one of those would fail the whole request.
    const ids = [...shownRef.current, ...queueRef.current.map((q) => q.id)].filter((id) => UUID.test(id))
    return ids.length > 0 ? ids.slice(-MAX_EXCLUDE_IDS) : undefined
  }, [])

  const show = useCallback((next: GeneratedQuestion) => {
    // Re-added so that the question just shown is always last.
    shownRef.current.delete(next.id)
    shownRef.current.add(next.id)
    queueRef.current = queueRef.current.filter((q) => q.id !== next.id)
    setQuestion(next)
    setResult(null)
    setReached(false)
    missRef.current = {}
    setMissState('saving')
    setMissingType(null)
    setShowing((n) => n + 1)
  }, [])

  /** Queues what is new in a batch, giving a waiting student the first. False if nothing was new. */
  const receive = useCallback((fill: Fill, batch: GeneratedQuestion[]) => {
    // Checked on arrival: a question may have been shown or queued while this was in flight.
    const taken = new Set([...shownRef.current, ...queueRef.current.map((q) => q.id)])
    const fresh = batch.filter((q) => {
      if (taken.has(q.id)) return false
      taken.add(q.id)
      return true
    })
    if (fresh.length === 0) return false
    const { waiting } = fill
    if (waiting) {
      fill.waiting = undefined
      // The student has now had a question of this selection, so more may be written,
      // unless it came by itself after a change of filter.
      if (!quietRef.current) fill.write = true
      waiting(fresh.shift()!)
    }
    queueRef.current = [...queueRef.current, ...fresh]
    return true
  }, [])

  const endFill = useCallback((fill: Fill) => {
    if (fillRef.current !== fill) return
    fillRef.current = null
    fill.waiting?.(null)
  }, [])

  const runFill = useCallback(async (fill: Fill) => {
    const { chosen } = fill
    const ask = (count: number, questionTypes: QuestionType[], exclude: string[] | undefined, savedOnly?: boolean) =>
      questionService.generateBatch({
        topics: [chosen.topic],
        questionTypes,
        count,
        difficulty: 'medium',
        ncjmmStep: chosen.ncjmmStep,
        subtopic: chosen.subtopic,
        excludeIds: exclude,
        savedOnly,
      })

    // Saved questions first, in one request: they come back at once and cost nothing.
    const wanted = QUEUE_TARGET - queueRef.current.length
    // The types a mixed selection should get and the bank didn't have.
    let owed: QuestionType[] = []
    if (wanted > 0) {
      try {
        const types = batchTypes(chosen.questionType)
        const saved = await ask(wanted, types, excludeIds(), true)
        if (fillRef.current !== fill) return
        owed = Array.from({ length: wanted }, (_, i) => types[i % types.length])
        for (const { type } of saved) {
          if (owed.includes(type)) owed.splice(owed.indexOf(type), 1)
        }
        receive(fill, saved)
      } catch {
        // Offline or a server error: a click has its own request and fallbacks.
        endFill(fill)
        return
      }
    }
    if (!fill.write) {
      endFill(fill)
      return
    }

    // Then the rest are written, one request each, so that each can be used as soon as it is ready.
    const nextType = () => {
      if (chosen.questionType !== 'mixed') return chosen.questionType
      const missing = owed.shift()
      if (missing) return missing
      turnRef.current ??= randomTypeIndex()
      return QUESTION_TYPES[turnRef.current++ % QUESTION_TYPES.length].value
    }
    let writing = 0
    // A request that fails or brings nothing stops more being sent until the student takes another
    // question: no retry loop. A student waiting for this fill then makes their own request.
    let stopped = false
    const stop = () => {
      stopped = true
      const { waiting } = fill
      fill.waiting = undefined
      waiting?.(null)
    }
    const more = () => {
      if (fillRef.current !== fill) return
      while (!stopped && writing < MAX_WRITING && queueRef.current.length + writing < QUEUE_TARGET) {
        writing += 1
        const excluded = excludeIds()
        ask(1, [nextType()], excluded).then(
          (batch) => {
            writing -= 1
            if (fillRef.current !== fill) return
            // The other request may have brought the same saved question, which the next one leaves out.
            const sameAsOther = batch.some((q) => UUID.test(q.id) && !excluded?.includes(q.id))
            if (!receive(fill, batch) && !sameAsOther) stop()
            more()
          },
          () => {
            writing -= 1
            if (fillRef.current !== fill) return
            stop()
            more()
          },
        )
      }
      if (writing === 0) endFill(fill)
    }
    fill.more = () => {
      stopped = false
      more()
    }
    more()
  }, [excludeIds, receive, endFill])

  // One fill at a time: a running one is only asked whether the queue now has room.
  const startFill = useCallback((chosen: Selection, write: boolean) => {
    if (fillRef.current) {
      fillRef.current.more?.()
      return
    }
    const fill: Fill = { chosen, write }
    fillRef.current = fill
    runFill(fill)
  }, [runFill])

  const replenishIfLow = useCallback((chosen: Selection) => {
    if (fillRef.current || queueRef.current.length <= QUEUE_REPLENISH_THRESHOLD) startFill(chosen, true)
  }, [startFill])

  /** `quiet` is true only after a change of filter. A click passes its event. */
  const generateQuestion = useCallback(async (quiet?: unknown) => {
    quietRef.current = quiet === true
    setError(null)
    // Loading by itself, for a narrow selection: this one question and no more.
    const onlyThis = quiet === true && isNarrow(selection)

    if (savedRef.current) {
      const saved = offlineBank.getRandomQuestion(ANY_TOPIC, [...shownRef.current])
      if (saved) {
        setLoading(false)
        show(saved)
        return
      }
    }

    // Serve instantly from the prefetch queue when possible — no spinner in the common case.
    const queued = queueRef.current.shift()
    if (queued) {
      setLoading(false)
      show(queued)
      if (!onlyThis) replenishIfLow(selection)
      return
    }

    const request = Symbol()
    requestRef.current = request
    setLoading(true)
    setQuestion(null)
    setMissingType(null)

    try {
      // A question already on its way is used, not a second one paid for. Offline it may never
      // come, and the request below fails over to the saved ones at once.
      const fill = fillRef.current
      if (fill && navigator.onLine) {
        const arrived = await new Promise<boolean>((resolve) => {
          fill.waiting = (next) => {
            if (next && requestRef.current === request) show(next)
            resolve(next !== null)
          }
          // One left with a single request after a failure sends another.
          fill.more?.()
        })
        if (requestRef.current !== request) return
        if (arrived) {
          if (!onlyThis) replenishIfLow(selection)
          return
        }
      }

      const q = await questionService.generate({
        topic: selection.topic,
        questionType: selection.questionType === 'mixed' ? QUESTION_TYPES[randomTypeIndex()].value : selection.questionType,
        difficulty: 'medium',
        ncjmmStep: selection.ncjmmStep,
        subtopic: selection.subtopic,
        excludeIds: excludeIds(),
      })
      if (requestRef.current !== request) return
      show(q)
      // So that the next one is ready.
      if (!onlyThis) startFill(selection, true)
    } catch (e) {
      if (requestRef.current !== request) return
      // Try offline bank
      const wanted = selection.questionType === 'mixed' ? undefined : selection.questionType
      const offlineQ = offlineBank.getRandomQuestion(selection.topic, [...shownRef.current], {
        ncjmmStep: selection.ncjmmStep,
        subtopic: selection.subtopic,
        questionType: wanted,
      })
      if (offlineQ) {
        show(offlineQ)
        if (wanted && offlineQ.type !== wanted) {
          setMissingType(QUESTION_TYPES.find((t) => t.value === wanted)!.label)
        }
      } else if ((e as ApiError).status === 502 && (e as ApiError).fromServer) {
        setError({ message: "New questions can't be written right now.", cantWrite: true })
      } else {
        const loss = connectionLoss(e)
        const away = loss === 'offline' ? "You're offline" : "Can't reach the server"
        setError({
          lost: loss !== null,
          message: loss
            ? `${away}, and no saved question fits these choices. Try another topic.`
            : isNarrow(selection)
              ? 'Could not find a question for this sub-topic or step. Choose all sub-topics or all steps.'
              : 'Could not generate a question. Try a different topic.',
        })
      }
    } finally {
      if (requestRef.current === request) setLoading(false)
    }
    // selection is rebuilt on every render; queueKey changes exactly when it does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueKey, replenishIfLow, startFill, excludeIds, show])

  // The request a change of filter has yet to make.
  const debounceRef = useRef<ReturnType<typeof setTimeout>>()

  // "Choose a topic" on the Voice screen: hands-free waits for a tap, so that the list of topics
  // can be moved through freely.
  const [choosing, setChoosing] = useState(handsFree === 'choose')
  const [startHandsFree, setStartHandsFree] = useState(handsFree === true || handsFree === 'any')
  const chosen = () => {
    if (!choosing) return
    setChoosing(false)
    setStartHandsFree(true)
  }

  // On a new selection, discard what was queued for the previous one (it no longer matches)
  // and prefetch so the first "New Question" is quick. A student who had asked for a question
  // gets a matching one by itself.
  useEffect(() => {
    queueRef.current = []
    savedRef.current = false
    setLoading(false)
    setError(null)
    setMissingType(null)
    startFill(selection, !isNarrow(selection))
    // These are still what they were before this change.
    // After a failure the filters are what the student is using: they wait for New Question.
    // From the plan they stay on the page, so there it tries again by itself.
    if (question || loading || (error && planned)) {
      setQuestion(null)
      setResult(null)
      setLoading(true)
      debounceRef.current = setTimeout(() => generateQuestion(true), FILTER_DEBOUNCE_MS)
    }
    // On leaving the selection or the page: a question that arrives afterwards must not be shown
    // or start a fill, the fill sends nothing more, and a student waiting on it is released.
    return () => {
      clearTimeout(debounceRef.current)
      requestRef.current = null
      const fill = fillRef.current
      fillRef.current = null
      fill?.waiting?.(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueKey])

  const handleAnswer = useCallback(async (result: AnswerResult) => {
    setResult(result)
    // Counted before anything is saved, so that Voice can say so with the result.
    const step = stepRef.current
    const nth = result.topic === planned?.topic ? ++plannedRef.current : 0
    if (nth) {
      setPlannedGiven(nth)
      setReached(nth === planned?.count)
    }
    setQuestionsAnswered((prev) => prev + 1)
    // Nothing was written ahead of a question that came by itself. Answering it starts that.
    if (quietRef.current && isNarrow(selection)) replenishIfLow(selection)

    const historyEntry = {
      topic: result.topic,
      correct: result.correct,
      timestamp: new Date().toISOString(),
      ncjmmStep: result.ncjmmStep,
      questionType: result.questionType,
      credit: result.credit,
      timeTaken: result.timeTaken,
    }

    const cleared = watchForStudyDataClear()
    const student = getStudyDataUser()

    // Records the attempt server-side (attempt history and auto-flagging of wrong answers).
    // Queued before sending, so that closing the tab does not lose it.
    const attempt = { questionId: result.questionId, correct: result.correct, credit: result.credit, attemptedAt: historyEntry.timestamp }
    // A miss carries its question, so that it counts in Review before the server has it.
    const missed = !result.correct && question && result.questionId ? { ...attempt, question } : null
    let queued: string | undefined
    try {
      queued = syncQueue.enqueue('attempt_record', missed ?? attempt, student)
    } catch {
      // Storage is full: it can still be sent.
    }
    if (missed) addMissToReviewCopy(missed, student)
    const dequeue = () => {
      if (queued && !cleared()) syncQueue.remove(queued, student)
    }
    const miss = { queued }
    if (missed) {
      missRef.current = miss
      setMissState(getConnection() === 'online' ? 'saving' : 'device')
    }
    const tell = (state: MissState) => {
      if (missRef.current === miss) setMissState((now) => (now === 'saved' ? now : state))
    }
    const recorded = () => {
      tell('saved')
      dequeue()
      // The server has added a missed question to Review.
      if (!attempt.correct) refreshReviewCopy()
    }
    questionService.recordAttempt(attempt.questionId, attempt.correct, attempt.attemptedAt, attempt.credit).then(recorded, (e) => {
      // Refused for good, e.g. the question has no bank id. Otherwise it stays queued.
      const status = (e as { status?: number } | undefined)?.status
      // With nothing queued, as when storage is full, it is not on this device either.
      tell(status === 400 || status === 404 || !queued ? 'lost' : 'device')
      if (status === 400 || status === 404) {
        dequeue()
        // It will never be in Review, so the server's answer replaces the stand-in.
        if (missed) refreshReviewCopy()
      }
    })

    const queueHistory = () => {
      if (!cleared()) syncQueue.enqueue('history_append', historyEntry, student)
    }
    // Offline, the retries would only delay queueing it.
    if (!navigator.onLine) {
      queueHistory()
    } else {
      // Tracked, so that Today can wait for it when the student leaves straight after answering.
      await trackAnswerSave(api.appendHistory(historyEntry).then(() => {}, queueHistory))
    }
    // Kept once the answer is saved, so the plan already includes it when the student goes back.
    // Saves may finish out of order, or after the plan has gone on to its next topic.
    if (nth) {
      step.save(Math.max(step.read(), nth))
      if (stepRef.current === step) setPlannedAnswered((n) => Math.max(n, nth))
    }
    // selection is rebuilt on every render; replenishIfLow only needs what queueKey covers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planned?.topic, planned?.count, queueKey, replenishIfLow, question])

  // A queued miss that a later sync sends, or gives up on, while its card is still open.
  useEffect(
    () =>
      onSyncItemDone((id, sent) => {
        if (id === missRef.current.queued) setMissState(sent ? 'saved' : 'lost')
      }),
    []
  )

  // Only questions from the bank go to Review.
  const missNote = ({ id }: GeneratedQuestion) => (UUID.test(id) ? MISS_NOTES[missState] : undefined)

  // From the plan, the filters are folded away and the first question comes by itself.
  const [filtersOpen, setFiltersOpen] = useState(false)
  // From the plan, and from Voice, the first question comes by itself, asked for once.
  const navigate = useNavigate()
  useEffect(() => {
    // Forgotten, so that a reload or Back does not start hands-free without a tap.
    if (handsFree) navigate(`${location.pathname}${location.search}`, { replace: true, state: { planKey } })
    if (planned ? plannedRef.current >= planned.count : !startHandsFree) return
    // Deferred, so that StrictMode's trial run of the effects neither asks twice nor drops the answer.
    const timer = setTimeout(generateQuestion)
    return () => clearTimeout(timer)
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Each new question starts at its top. The plan's first one is already there.
  const questionTopRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Not after a change of filter: the student is still using the filters.
    if (quietRef.current) return
    if (showing > (planned ? 1 : 0)) questionTopRef.current?.scrollIntoView?.({ block: 'start' })
    // The button that asked for it has gone, so focus moves to the question.
    if (showing > 0 && document.activeElement === document.body) questionTopRef.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showing])

  // A question from Practice has the screen to itself, with a way back to choosing.
  const open = !planned && (question !== null || loading)
  const newQuestionRef = useRef<HTMLButtonElement>(null)
  const [closed, setClosed] = useState(0)
  useEffect(() => {
    if (closed > 0) newQuestionRef.current?.focus()
  }, [closed])

  // The plan's question loads by itself, so it does again once the connection is back.
  useReloadOnReconnect(planned && error?.lost, generateQuestion)

  const practiceSaved = () => {
    savedRef.current = true
    generateQuestion()
  }

  const closeQuestion = () => {
    savedRef.current = false
    clearTimeout(debounceRef.current)
    requestRef.current = null
    const fill = fillRef.current
    fill?.waiting?.(null)
    if (fill) fill.waiting = undefined
    setQuestion(null)
    setResult(null)
    setLoading(false)
    setError(null)
    setMissingType(null)
    setClosed((n) => n + 1)
  }

  // Looked up one answer early, so that it is there to say with the last one.
  const almostDone = !!planned && plannedGiven >= planned.count - 1
  const [nextInPlan, setNextInPlan] = useState<StudyPlanItem | null>()
  const planTopic = planned?.topic
  const planCount = planned?.count ?? 0
  useEffect(() => {
    setNextInPlan(undefined)
    if (!almostDone) return
    let stale = false
    answersSaved()
      .then(async () => {
        // The last answer, where it has yet to be given, is not in the server's figures.
        const toCome = Math.max(0, planCount - plannedRef.current)
        const plan = await api.getStudyPlan()
        if (stale) return
        const left = plan.dailyQuestionGoal - plan.answeredToday - toCome
        const next = plan.items.find((item) => item.topic !== planTopic)
        setNextInPlan(next && left > 0 ? { ...next, questionCount: Math.min(next.questionCount, left) } : null)
      })
      .catch((e) => console.warn('Could not look up what is next in the plan:', e))
    return () => { stale = true }
  }, [almostDone, planTopic, planCount])

  const goOn = (next: StudyPlanItem) => {
    const plan = { topic: next.topic, count: next.questionCount }
    setPlanned(plan)
    // From nothing: the server's count is what is left, even where the topic has come round again.
    stepRef.current = progressOf(plan)
    stepRef.current.save(0)
    plannedRef.current = 0
    setPlannedGiven(0)
    setPlannedAnswered(0)
    setReached(false)
    // The change of topic brings the question.
    setSelectedTopic(next.topic)
    setSelectedSubtopic('')
    setSelectedStep('')
  }

  const planSpoken = () => {
    if (!reached || !planned) return undefined
    const done = `That's ${planned.count}.`
    if (nextInPlan === undefined) return { note: `${done} Say next to keep practicing.` }
    if (nextInPlan === null) return { note: `${done} You've finished today's plan. Say next to keep practicing.` }
    const { topic, questionCount } = nextInPlan
    return {
      note: `${done} Next in your plan is ${topic}, ${questionCount} question${questionCount === 1 ? '' : 's'}.`
        + ' Say next to go on.',
      onNext: () => goOn(nextInPlan),
    }
  }

  const id = useId()
  const onPlan = planned && planned.topic === selectedTopic ? planned : undefined
  const planDone = !!onPlan && plannedAnswered >= onPlan.count

  return (
    <div className={`practice-page${onPlan && (question || loading) ? ' planned-question' : ''}`}>
      {onPlan && (
        <div className="planned-line">
          <Link to="/" className="planned-stop" aria-label="Stop and go back to Today">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </Link>
          <div className="planned-bar" aria-hidden="true">
            <div style={{ width: `${Math.min(1, plannedAnswered / onPlan.count) * 100}%` }} />
          </div>
          <span className="planned-count" aria-hidden="true">
            {Math.min(plannedAnswered, onPlan.count)} of {onPlan.count}
          </span>
        </div>
      )}

      {!planned && !open && <PlaceHeader place="practice" />}

      {open && (
        <div className="practice-back">
          <button type="button" className="back-link" onClick={closeQuestion}>
            <BackChevron />Questions
          </button>
        </div>
      )}

      {planned && (
        <div className="planned-actions">
          <button type="button" className="practice-quiet" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
            Change topic
          </button>
          {onPlan && (
            <div className="planned-status" role="status">
              <span className={planDone ? undefined : 'sr-only'}>
                {planDone
                  ? `Done: ${plannedAnswered} ${onPlan.topic} questions answered.`
                  : `Study plan: ${plannedAnswered} of ${onPlan.count} ${onPlan.topic} questions`}
              </span>
              <Link to="/plan">{planDone ? 'See your updated plan' : 'Back to plan'}</Link>
            </div>
          )}
        </div>
      )}

      {(planned ? filtersOpen : !open) && <div className="practice-controls">
        <div>
          <label htmlFor={`${id}-topic`}>Topic</label>
          <select
            id={`${id}-topic`}
            value={selectedTopic}
            onChange={(e) => {
              setSelectedTopic(e.target.value)
              setSelectedSubtopic('')
            }}
          >
            {[...PRACTICE_TOPICS, ANY_TOPIC].map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-subtopic`}>Sub-topic</label>
          <select
            id={`${id}-subtopic`}
            value={selectedSubtopic}
            onChange={(e) => setSelectedSubtopic(e.target.value)}
            disabled={selectedTopic === ANY_TOPIC}
          >
            <option value="">All sub-topics</option>
            {subtopicOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-step`}>Clinical judgment step</label>
          <select
            id={`${id}-step`}
            value={selectedStep}
            onChange={(e) => setSelectedStep(e.target.value as NCJMMStep | '')}
          >
            <option value="">All steps</option>
            {NCJMM_STEPS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-type`}>Question type</label>
          <select id={`${id}-type`} value={selectedType} onChange={(e) => setSelectedType(e.target.value as PracticeType)}>
            {TYPE_CHOICES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <button ref={newQuestionRef} type="button" onClick={() => { chosen(); generateQuestion() }} disabled={loading}>
          {loading ? 'Generating...' : choosing ? 'Start hands-free' : 'New Question'}
        </button>
        {questionsAnswered > 0 && <span className="questions-count">{questionsAnswered} answered this session</span>}
      </div>}

      {error && (
        <div className="practice-error">
          {error.message}
          {error.cantWrite ? (
            <div className="practice-error-actions">
              {offlineBank.getBankSize() > 0 && (
                <button type="button" onClick={practiceSaved}>Practice saved questions</button>
              )}
              <Link to="/review">Go to Review</Link>
              {planned && <button type="button" onClick={generateQuestion}>Try again</button>}
            </div>
          ) : (
            planned && <button type="button" onClick={generateQuestion}>Try again</button>
          )}
        </div>
      )}

      {loading && <p className="practice-loading" role="status">Loading your question...</p>}

      <div ref={questionTopRef} className="practice-question" tabIndex={-1}>
        {/* Always here, so that hands-free carries on between questions. */}
        <QuestionVoice
          key={`${closed}:${startHandsFree}`}
          question={question}
          questionKey={String(showing)}
          questionNumber={showing}
          result={result}
          card={cardRef}
          onNext={() => { if (!loading) generateQuestion() }}
          loadError={error}
          // Not after "‹ Questions", which mounts it afresh.
          startHandsFree={startHandsFree && closed === 0}
          plan={planSpoken()}
        />

        {question && (
          <>
            {missingType && (
              <p role="status">No more saved {missingType} questions for this topic, so here's another type.</p>
            )}
            <QuestionCard
              key={showing}
              question={question}
              onAnswer={handleAnswer}
              missNote={missNote}
              voiceRef={cardRef}
              onSkip={result ? undefined : generateQuestion}
            />
            {result && (
              <div className="practice-next answered">
                <button type="button" onClick={generateQuestion} disabled={loading}>
                  {loading ? 'Generating...' : 'Next Question'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
