import { useEffect, useState } from 'react'
import { parseNGNQuestion } from '../services/ngn-scoring'
import { offlineBank } from '../services/offline-bank'
import { offlineCases } from '../services/offline-cases'
import { offlineSaved } from '../services/offline-saved'
import type { GeneratedQuestion, NGNCaseStudy } from '../types/content'

// A question with nothing to answer, or a case with no question that can be scored, is no use.
const answerable = (q: GeneratedQuestion) =>
  !!q?.stem?.trim() && (q.type === 'dosage' ? !!q.calculation : (q.options?.length ?? 0) > 1)
const scorable = (c: NGNCaseStudy) => !!c?.questions?.some((q) => parseNGNQuestion(q) !== null)

function read() {
  const bank = offlineBank.getBank().filter(answerable)
  return {
    saving: offlineSaved.isSaving(),
    questions: new Set(bank.map((q) => q.id)).size,
    cases: offlineCases.getCases().filter(scorable).length,
  }
}

/** What the student could practice offline right now, and whether more is being saved. */
export function useOfflineSaved() {
  const [state, setState] = useState(read)

  useEffect(() => {
    const update = () => setState(read())
    const unsubscribe = offlineSaved.subscribe(update)
    // A save may have moved on between the first render and here.
    update()
    return unsubscribe
  }, [])

  return state
}
