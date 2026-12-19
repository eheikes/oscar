import { describe, expect, it } from 'vitest'
import { getDayBounds, isSameDay } from '../../src/time.js'

describe('time', () => {
  describe('getDayBounds()', () => {
    it('should return the start and end of the day in the time zone', () => {
      const { start, end } = getDayBounds(new Date('2026-06-15T03:00:00Z'), 'America/Chicago') // June 14, 10pm CDT
      expect(start.toISOString()).toEqual('2026-06-14T05:00:00.000Z')
      expect(end.toISOString()).toEqual('2026-06-15T04:59:59.999Z')
    })

    it('should handle days with a DST change', () => {
      const { start, end } = getDayBounds(new Date('2026-03-08T18:00:00Z'), 'America/Chicago') // DST starts at 2am
      expect(start.toISOString()).toEqual('2026-03-08T06:00:00.000Z')
      expect(end.toISOString()).toEqual('2026-03-09T04:59:59.999Z')
    })

    it('should handle UTC', () => {
      const { start, end } = getDayBounds(new Date('2026-12-31T23:30:00Z'), 'UTC')
      expect(start.toISOString()).toEqual('2026-12-31T00:00:00.000Z')
      expect(end.toISOString()).toEqual('2026-12-31T23:59:59.999Z')
    })
  })

  describe('isSameDay()', () => {
    it('should compare calendar days in the time zone', () => {
      const a = new Date('2026-06-15T03:00:00Z')
      const b = new Date('2026-06-14T15:00:00Z')
      expect(isSameDay(a, b, 'America/Chicago')).toBe(true)
      expect(isSameDay(a, b, 'UTC')).toBe(false)
    })
  })
})
