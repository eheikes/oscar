import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ParsedQs } from 'qs'
import { z } from 'zod'
import { ClientError, NotFoundError } from '../error.js'
import { notifyItemCompleted } from '../integrations/index.js'
import { addItem, getItem, getItems, getNextItem, getRetroItems, updateItem } from '../items.js'
import { getOverview } from '../overview.js'
import { fetchPageTitle } from '../page-title.js'
import { detailItem, itemDetailSchema, itemSummarySchema, runTool, summarizeItem, toolResult } from './format.js'

// The item functions take query-string-style params; drop the unset ones.
const toParams = (params: Record<string, unknown>): ParsedQs => {
  return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)) as ParsedQs
}

const id = z.string().uuid().describe('The item ID')
const datetime = z.string().datetime({ offset: true })
const typeId = z.string().describe('Item type ID, e.g. "task" or "watch" (see get_overview for the list)')
const labelIds = z.array(z.string()).describe('Label IDs (see get_overview for the list)')

const editableFields = {
  title: z.string().max(256),
  type: typeId,
  labels: labelIds,
  due: datetime.nullable().describe('When the item is due (ISO 8601 with offset), mainly for tasks'),
  length: z.number().nonnegative().nullable().describe('Size of the item: minutes for tasks, video, and audio; pages for reading'),
  rank: z.number().min(0).max(10).nullable().describe('Priority, 0-10 (higher is more important)'),
  uri: z.string().url().nullable().describe('Link to the item (e.g. the video or article)'),
  summary: z.string().nullable().describe('Notes or a description'),
  author: z.string().max(256).nullable().describe('Author or creator, for media'),
  parentId: id.nullable().describe('ID of the parent item, to make this a subtask')
}

// Uses the given title, or for non-task items, the title of the web page that the URI points to.
const resolveTitle = async (title: string | undefined, type: string, uri: string | null | undefined): Promise<string> => {
  if (title !== undefined && title.trim() !== '') { return title }
  if (type === 'task') {
    throw new ClientError('Tasks need a title')
  }
  const hasWebUri = typeof uri === 'string' && /^https?:/i.test(uri)
  const pageTitle = hasWebUri ? await fetchPageTitle(uri) : null
  if (pageTitle === null) {
    throw new ClientError(`${hasWebUri ? 'Could not read a title from the URI' : 'There is no web page to read a title from'}. ` +
      'Call add_item again with your best guess at the title, or ask the user if you can\'t tell what the item is.')
  }
  return pageTitle
}

const itemWithWarnings = itemDetailSchema.extend({
  warnings: z.array(z.string()).optional().describe('Problems updating integrations (the item was still completed)')
})

export const registerTools = (server: McpServer): void => {
  server.registerTool('get_overview', {
    title: 'Get overview',
    description: 'Start here. Returns the current time and time zone, the item types and labels (with how many ' +
      'items of each type are open), overdue tasks, tasks due later today, what was completed today, and how many ' +
      'items of each type were completed in the last 7 days. Lists show at most 20 items; "total" has the full count.',
    inputSchema: {},
    outputSchema: {
      now: z.string(),
      timeZone: z.string(),
      types: z.array(z.object({ id: z.string(), readable: z.string(), openCount: z.number() })),
      labels: z.array(z.object({ id: z.string(), readable: z.string() })),
      overdueTasks: z.object({ total: z.number(), items: z.array(itemSummarySchema) }),
      tasksDueToday: z.object({ total: z.number(), items: z.array(itemSummarySchema) }),
      completedToday: z.array(itemSummarySchema),
      completedLast7Days: z.array(z.object({ type: z.string(), count: z.number() }))
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async () => await runTool('get_overview', async () => {
    const overview = await getOverview()
    return toolResult({
      ...overview,
      overdueTasks: { total: overview.overdueTasks.total, items: overview.overdueTasks.items.map(summarizeItem) },
      tasksDueToday: { total: overview.tasksDueToday.total, items: overview.tasksDueToday.items.map(summarizeItem) },
      completedToday: overview.completedToday.map(summarizeItem)
    })
  }))

  server.registerTool('suggest_next', {
    title: 'Suggest what to do next',
    description: 'Recommends the next items of one type, best first, each with the reason it was chosen. ' +
      'For tasks, this rotates between overdue busywork, busywork due today, and important tasks, based on what ' +
      'was recently completed, then orders by due date (adjusted for the urgent, busywork, and trivial labels). ' +
      'If that finds nothing, it falls back to busywork due today, then to any open task. ' +
      'For other types, it orders by rank, then oldest first. Parent items with open subtasks are never suggested. ' +
      'Returns an empty list if nothing matches.',
    inputSchema: {
      type: typeId,
      labels: labelIds.optional().describe('Only suggest items with at least one of these labels'),
      maxLength: z.number().nonnegative().optional().describe('Only suggest items that fit in this length (minutes, or pages for reading). Items with no length are included.'),
      count: z.number().int().min(1).max(20).default(5).describe('How many suggestions to return')
    },
    outputSchema: {
      suggestions: z.array(z.object({ item: itemSummarySchema, reason: z.string() }))
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ type, labels, maxLength, count }) => await runTool('suggest_next', async () => {
    let results: Awaited<ReturnType<typeof getNextItem>> = []
    try {
      results = await getNextItem(toParams({ type, label: labels, maxLength, count }))
    } catch (err) {
      if (!(err instanceof NotFoundError)) { throw err }
    }
    return toolResult({ suggestions: results.map(({ item, reason }) => ({ item: summarizeItem(item), reason })) })
  }))

  server.registerTool('list_items', {
    title: 'List items',
    description: 'Searches items. By default returns open (not completed) items, soonest due first.',
    inputSchema: {
      types: z.array(z.string()).optional().describe('Only items of these types'),
      labels: labelIds.optional().describe('Only items with all of these labels'),
      search: z.string().optional().describe('Words that must all appear in the title (case-insensitive)'),
      minRank: z.number().optional(),
      maxRank: z.number().optional(),
      dueAfter: datetime.optional().describe('Only items due at or after this time'),
      dueBefore: datetime.optional().describe('Only items due before this time'),
      includeCompleted: z.boolean().default(false),
      orderBy: z.enum(['due', 'rank', 'createdAt', 'updatedAt', 'title', 'length', 'random']).default('due'),
      orderDir: z.enum(['asc', 'desc']).default('asc'),
      limit: z.number().int().min(1).max(100).default(25),
      offset: z.number().int().nonnegative().optional()
    },
    outputSchema: { items: z.array(itemSummarySchema) },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async (args) => await runTool('list_items', async () => {
    const items = await getItems(toParams({
      type: args.types,
      label: args.labels,
      search: args.search,
      minimumRank: args.minRank,
      maximumRank: args.maxRank,
      dueAfter: args.dueAfter,
      dueBefore: args.dueBefore,
      includeDeleted: args.includeCompleted,
      orderBy: args.orderBy,
      orderDir: args.orderDir,
      count: args.limit,
      offset: args.offset
    }))
    return toolResult({ items: items.map(summarizeItem) })
  }))

  server.registerTool('get_item', {
    title: 'Get item',
    description: 'Gets all the details of one item, including its subtasks.',
    inputSchema: { id },
    outputSchema: itemDetailSchema.shape,
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ id }) => await runTool('get_item', async () => {
    return toolResult(detailItem(await getItem(id)))
  }))

  server.registerTool('list_completed', {
    title: 'List completed items',
    description: 'Lists items completed since a given time (default: the last 7 days), by type and then completion time.',
    inputSchema: {
      since: datetime.optional(),
      types: z.array(z.string()).optional().describe('Only items of these types'),
      labels: labelIds.optional().describe('Only items with at least one of these labels')
    },
    outputSchema: { items: z.array(itemSummarySchema) },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, async ({ since, types, labels }) => await runTool('list_completed', async () => {
    const items = await getRetroItems(toParams({ since, type: types, label: labels }))
    return toolResult({ items: items.map(summarizeItem) })
  }))

  server.registerTool('add_item', {
    title: 'Add item',
    description: 'Adds a task, or something to read, watch, listen to, or play. Tasks need a title. For other types, ' +
      'if the user didn\'t give a title, don\'t ask for one: if there\'s an HTTP(S) URI, leave out the title and it will be ' +
      'read from the web page; otherwise, guess it from what the user said. Tell the user which title was used.',
    inputSchema: {
      ...editableFields,
      title: editableFields.title.optional().describe('Required for tasks, and for other items without an HTTP(S) URI. ' +
        'If left out, the title of the web page at the URI is used.'),
      labels: editableFields.labels.optional(),
      due: editableFields.due.optional(),
      length: editableFields.length.optional(),
      rank: editableFields.rank.optional(),
      uri: editableFields.uri.optional(),
      summary: editableFields.summary.optional(),
      author: editableFields.author.optional(),
      parentId: editableFields.parentId.optional(),
      replace: z.boolean().default(false).describe('Replace any open item with the same title and type, instead of adding a duplicate')
    },
    outputSchema: itemDetailSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  }, async ({ replace, ...item }) => await runTool('add_item', async () => {
    const title = await resolveTitle(item.title, item.type, item.uri)
    const added = await addItem(replace ? { replace: 'true' } : {}, { ...item, title })
    return toolResult(detailItem(added))
  }))

  server.registerTool('update_item', {
    title: 'Update item',
    description: 'Changes an item. Only the given fields are changed; use null to clear one. ' +
      '"labels" replaces all the labels. To complete or reopen an item, use complete_item or reopen_item.',
    inputSchema: {
      id,
      ...Object.fromEntries(Object.entries(editableFields).map(([key, schema]) => [key, schema.optional()]))
    },
    outputSchema: itemDetailSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, async ({ id, ...changes }) => await runTool('update_item', async () => {
    const { item } = await updateItem(id, changes)
    return toolResult(detailItem(item))
  }))

  server.registerTool('complete_item', {
    title: 'Complete item',
    description: 'Checks off an item as done (or watched, read, etc). It can be undone with reopen_item. ' +
      'An item with open subtasks can\'t be completed.',
    inputSchema: { id },
    outputSchema: itemWithWarnings.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  }, async ({ id }) => await runTool('complete_item', async () => {
    const current = await getItem(id)
    if (current.deletedAt !== null) {
      return toolResult(detailItem(current)) // already completed
    }
    const { item, completed } = await updateItem(id, { deletedAt: new Date().toISOString() })
    const warnings = completed ? await notifyItemCompleted(item) : []
    return toolResult(warnings.length > 0 ? { ...detailItem(item), warnings } : detailItem(item))
  }))

  server.registerTool('reopen_item', {
    title: 'Reopen item',
    description: 'Marks a completed item as not done.',
    inputSchema: { id },
    outputSchema: itemDetailSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }, async ({ id }) => await runTool('reopen_item', async () => {
    const { item } = await updateItem(id, { deletedAt: null })
    return toolResult(detailItem(item))
  }))
}
