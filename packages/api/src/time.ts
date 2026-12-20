import { getConfig } from './config.js'

// Days are calculated in the TIMEZONE setting, or the server's local time zone if it isn't set.
export const getTimeZone = (): string => {
  return getConfig().TIMEZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone
}

interface DateParts { year: number, month: number, day: number }

const getDateParts = (date: Date, timeZone: string): DateParts & { hour: number, minute: number, second: number } => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric'
  }).formatToParts(date)
  const get = (type: string): number => Number(parts.find(part => part.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') }
}

// How far ahead of UTC the time zone is at the given moment, in ms.
const getOffset = (date: Date, timeZone: string): number => {
  const { year, month, day, hour, minute, second } = getDateParts(date, timeZone)
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second)
  return asUtc - (date.getTime() - date.getMilliseconds())
}

// The moment that a calendar day starts in the time zone.
const startOfCalendarDay = ({ year, month, day }: DateParts, timeZone: string): Date => {
  const midnightUtc = Date.UTC(year, month - 1, day)
  // Check the offset again at the result, in case a DST change falls in between.
  const firstGuess = midnightUtc - getOffset(new Date(midnightUtc), timeZone)
  return new Date(midnightUtc - getOffset(new Date(firstGuess), timeZone))
}

// The first and last moments of the day that the given time falls on.
export const getDayBounds = (date: Date = new Date(), timeZone: string = getTimeZone()): { start: Date, end: Date } => {
  const { year, month, day } = getDateParts(date, timeZone)
  const start = startOfCalendarDay({ year, month, day }, timeZone)
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1))
  const nextStart = startOfCalendarDay({
    year: nextDay.getUTCFullYear(),
    month: nextDay.getUTCMonth() + 1,
    day: nextDay.getUTCDate()
  }, timeZone)
  return { start, end: new Date(nextStart.getTime() - 1) }
}

export const isSameDay = (a: Date, b: Date, timeZone: string = getTimeZone()): boolean => {
  const partsA = getDateParts(a, timeZone)
  const partsB = getDateParts(b, timeZone)
  return partsA.year === partsB.year && partsA.month === partsB.month && partsA.day === partsB.day
}
