import type { PrivacyChange } from '../data/privacy-change'
import { hasTakenEffect, longDate } from '../services/privacy-notice'

export function PrivacyChangeTitle({ change }: { change: PrivacyChange }) {
  return (
    <>
      {hasTakenEffect(change) ? 'Privacy changed on ' : 'Privacy change on '}
      {/* A date split over two lines is harder to read. */}
      <span style={{ whiteSpace: 'nowrap' }}>{longDate(change.effectiveOn)}</span>
    </>
  )
}
