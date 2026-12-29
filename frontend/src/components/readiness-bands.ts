import type { ReadinessBand } from '../types'

export const BANDS: Record<ReadinessBand, { label: string; color: string; min: number; max: number; tint: string }> = {
  Low: { label: 'Low (<60)', color: '#ef4444', min: 0, max: 60, tint: '#fee2e2' },
  Borderline: { label: 'Borderline (60-74)', color: '#f59e0b', min: 60, max: 75, tint: '#fef9c3' },
  High: { label: 'High (75-89)', color: '#22c55e', min: 75, max: 90, tint: '#dcfce7' },
  'Very High': { label: 'Very High (90+)', color: '#059669', min: 90, max: 100, tint: '#dbeafe' },
}

export const bandFor = (score: number) =>
  (Object.keys(BANDS) as ReadinessBand[]).filter((band) => score >= BANDS[band].min).pop() ?? 'Low'
