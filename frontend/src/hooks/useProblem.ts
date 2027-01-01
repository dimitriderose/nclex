import { useCallback, useEffect, useState } from 'react'
import { connectionLoss } from '../services/connection'
import { useConnection } from './useConnection'

/**
 * A failure's message, for a screen that says once that it can't connect: one for want of a
 * connection is dropped as soon as that is said. `lost` tells that it was one.
 */
export function useProblem() {
  const away = useConnection() !== 'online'
  const [problem, setProblem] = useState({ message: '', lost: false })

  useEffect(() => {
    if (away && problem.lost && problem.message) setProblem({ message: '', lost: true })
  }, [away, problem])

  const set = useCallback((message: string, err?: unknown) => {
    setProblem({ message, lost: !!err && connectionLoss(err) !== null })
  }, [])

  return [away && problem.lost ? '' : problem.message, set, problem.lost] as const
}
