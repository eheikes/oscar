import { getDatabaseConnection } from './database.js'
import { getItems, getRetroItems, type ItemWithRelations } from './items.js'
import { getLabels, type Label } from './labels.js'
import { getDayBounds, getTimeZone } from './time.js'
import { getTypes } from './types.js'

export interface TypeSummary {
  id: string
  readable: string
  openCount: number
}

export interface ItemList {
  total: number
  items: ItemWithRelations[] // the first few
}

export interface Overview {
  now: string
  timeZone: string
  types: TypeSummary[]
  labels: Label[]
  overdueTasks: ItemList
  tasksDueToday: ItemList
  completedToday: ItemWithRelations[]
  completedLast7Days: Array<{ type: string, count: number }>
}

const listLimit = 20

const countOpenTasksDue = async (range: { after?: Date, before: Date }): Promise<number> => {
  const db = getDatabaseConnection()
  let query = db('items').count({ count: '*' }).where('type_id', 'task').whereNull('deleted_at').where('due', '<', range.before)
  if (range.after !== undefined) {
    query = query.where('due', '>=', range.after)
  }
  const [row] = await query
  return Number(row.count)
}

// A snapshot of what's open, due, and recently done, so an agent can plan from a single call.
export const getOverview = async (): Promise<Overview> => {
  const db = getDatabaseConnection()
  const now = new Date()
  const { start: startOfToday, end: endOfToday } = getDayBounds(now)
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

  const [types, labels, openCounts, overdue, overdueTotal, dueToday, dueTodayTotal, completedToday, completedCounts] = await Promise.all([
    getTypes({}),
    getLabels(),
    db('items').select('type_id').count({ count: '*' }).whereNull('deleted_at').groupBy('type_id'),
    getItems({ type: 'task', dueBefore: now.toISOString(), orderBy: 'due', count: String(listLimit) }),
    countOpenTasksDue({ before: now }),
    getItems({ type: 'task', dueAfter: now.toISOString(), dueBefore: new Date(endOfToday.getTime() + 1).toISOString(), orderBy: 'due', count: String(listLimit) }),
    countOpenTasksDue({ after: now, before: new Date(endOfToday.getTime() + 1) }),
    getRetroItems({ since: startOfToday.toISOString() }),
    db('items').select('type_id').count({ count: '*' }).whereNotNull('deleted_at').where('deleted_at', '>=', weekAgo).where('deleted_at', '<=', now).groupBy('type_id')
  ])

  const openCountByType = new Map(openCounts.map(row => [row.type_id, Number(row.count)]))
  return {
    now: now.toISOString(),
    timeZone: getTimeZone(),
    types: types.map(type => ({ ...type, openCount: openCountByType.get(type.id) ?? 0 })),
    labels,
    overdueTasks: { total: overdueTotal, items: overdue },
    tasksDueToday: { total: dueTodayTotal, items: dueToday },
    completedToday,
    completedLast7Days: completedCounts.map(row => ({ type: row.type_id, count: Number(row.count) }))
  }
}
