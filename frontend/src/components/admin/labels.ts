import { NCJMM_STEPS } from '../../types/content'

export const stepLabel = (step: string) => NCJMM_STEPS.find((s) => s.key === step)?.label ?? step

/** "IN_PROGRESS" -> "In progress". */
export const humanize = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replace(/_/g, ' ')
