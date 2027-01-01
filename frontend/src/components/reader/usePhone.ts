import { useSyncExternalStore } from 'react'

function watchWidth(onChange: () => void) {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/** The reader's phone layout, at the same width as its styles. */
export function usePhone() {
  return useSyncExternalStore(watchWidth, () => window.innerWidth <= 640)
}
