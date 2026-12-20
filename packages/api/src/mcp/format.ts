import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z, ZodError } from 'zod'
import { fromError } from 'zod-validation-error'
import { ClientError, NotFoundError } from '../error.js'
import type { ItemWithRelations } from '../items.js'
import { logger } from '../logger.js'

// Items are shown to the model with "completedAt" instead of "deletedAt", since a completed
// (checked-off) item isn't deleted, and the model shouldn't think of completing as destructive.

const itemRefSchema = z.object({ id: z.string(), title: z.string() })

export const itemSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.string(),
  labels: z.array(z.string()),
  due: z.string().nullable(),
  length: z.number().nullable(),
  rank: z.number().nullable(),
  uri: z.string().nullable(),
  completedAt: z.string().nullable(),
  parent: itemRefSchema.nullable(),
  children: z.object({ total: z.number(), open: z.number() })
})
export type ItemSummary = z.infer<typeof itemSummarySchema>

export const itemDetailSchema = itemSummarySchema.extend({
  author: z.string().nullable(),
  summary: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  children: z.array(itemRefSchema.extend({ completedAt: z.string().nullable() }))
})
export type ItemDetail = z.infer<typeof itemDetailSchema>

// pg returns numeric columns as strings.
const toNumber = (value: number | string | null): number | null => value === null ? null : Number(value)

export const summarizeItem = (item: ItemWithRelations): ItemSummary => ({
  id: item.id,
  title: item.title,
  type: item.type,
  labels: item.labels,
  due: item.due,
  length: toNumber(item.length),
  rank: toNumber(item.rank),
  uri: item.uri,
  completedAt: item.deletedAt,
  parent: item.parent === null ? null : { id: item.parent.id, title: item.parent.title },
  children: {
    total: item.children.length,
    open: item.children.filter(child => child.deletedAt === null).length
  }
})

export const detailItem = (item: ItemWithRelations): ItemDetail => ({
  ...summarizeItem(item),
  author: item.author,
  summary: item.summary,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
  children: item.children.map(child => ({ id: child.id, title: child.title, completedAt: child.deletedAt }))
})

// Returns the data both as structured content (for harnesses) and as text (for chat clients).
export const toolResult = (data: Record<string, unknown>): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data
})

export const toolError = (message: string): CallToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true
})

// Runs a tool, turning errors the model can fix into error results.
// Other errors get a generic message, since they can include internals (e.g. SQL).
export const runTool = async (name: string, fn: () => Promise<CallToolResult>): Promise<CallToolResult> => {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ZodError) {
      return toolError(fromError(err).message)
    }
    if (err instanceof ClientError || err instanceof NotFoundError) {
      return toolError(err.message)
    }
    logger.error({ err, tool: name }, 'MCP tool failed')
    return toolError('Internal server error')
  }
}
