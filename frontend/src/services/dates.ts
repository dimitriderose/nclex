// Arithmetic on yyyy-mm-dd days, all in UTC so that no timezone can shift them.
const DAY_MS = 86_400_000

export const dayTime = (day: string) => Date.parse(`${day}T00:00:00Z`)

export const addDays = (day: string, count: number) =>
  new Date(dayTime(day) + count * DAY_MS).toISOString().slice(0, 10)

export const daysBetween = (from: string, to: string) => Math.round((dayTime(to) - dayTime(from)) / DAY_MS)

export const formatDay = (day: string | number, options: Intl.DateTimeFormatOptions) =>
  new Date(typeof day === 'string' ? dayTime(day) : day).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })

export const SHORT_DATE: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }

export function examCaption(today: string, examDate: string) {
  const away = daysBetween(today, examDate)
  const date = formatDay(examDate, SHORT_DATE)
  if (away === 0) return 'Your exam is today'
  if (away < 0) return `Your exam was on ${date}`
  return `Your exam is on ${date} (in ${away} ${away === 1 ? 'day' : 'days'})`
}
