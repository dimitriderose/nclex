/** Partial credit makes scores fractional: at most one decimal, and no trailing ".0". */
export function formatScore(score: number): string {
  return String(Math.round(score * 10) / 10)
}
