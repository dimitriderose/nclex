/** Answers on their way to the server or the sync queue: in neither place yet, so in no count. */
const saving = new Set<Promise<void>>()

// Long enough for a slow connection, short enough not to hold up a page behind failing retries.
const MAX_WAIT_MS = 3_000

export function trackAnswerSave(save: Promise<void>): Promise<void> {
  const tracked = save.finally(() => saving.delete(tracked))
  saving.add(tracked)
  return tracked
}

/** Resolves once `work` has finished, or after a short wait. Never rejects. */
export async function waitBriefly(work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, MAX_WAIT_MS) })
  await Promise.race([work.catch(() => {}), timeout])
  clearTimeout(timer)
}

/** Resolves once the answers being saved have arrived, or after a short wait. Never rejects. */
export async function answersSaved(): Promise<void> {
  if (saving.size > 0) await waitBriefly(Promise.allSettled([...saving]))
}
