import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getConfig } from '../config.js'
import { getTimeZone } from '../time.js'
import { registerPrompts } from './prompts.js'
import { registerTools } from './tools.js'

const getInstructions = (): string => `
OSCAR is a personal assistant that keeps track of things to do: tasks, and media to read, watch, listen to, or play.
Use it to decide what the user should do (or watch, read, etc) next, and to keep the list up to date.

How to use it:
- Start with get_overview, which shows the current time, the item types and labels, and what's overdue, due today, and recently done.
- Use suggest_next for recommendations. Its order and reasons reflect the user's own prioritization rules, so prefer them over your own ordering unless the user asks otherwise.
- Ask the user before adding, changing, or completing items, unless they've told you to go ahead.

What the fields mean:
- type: what kind of item it is. Each type has a readable verb, e.g. "task" is something to "do" and "watch-passive" is something to "passively watch".
- completedAt: when the item was checked off as done (or watched, read, etc). Open items have none. Use complete_item and reopen_item to change it.
- rank: priority from 0 to 10; higher is more important. It's the main ordering for non-task items.
- length: minutes for tasks, video, and audio; pages for reading.
- due: when it's due, mainly for tasks.
- labels: "busywork" is routine work best done in batches; "important" is meaningful, non-routine work; "urgent" and "trivial" move a task earlier or later. "work" and "personal" say which part of life it's for.
- parent/children: big tasks can be broken into subtasks. A parent can't be completed (or suggested) while it has open subtasks.

For tasks, suggest_next alternates between working through about ${getConfig().WORK_CHUNK_SIZE} minutes of busywork and doing important tasks.
Times are in ISO 8601. The user's time zone is ${getTimeZone()}.
`.trim()

// A new server is made for each request (the endpoint is stateless).
export const createMcpServer = (): McpServer => {
  const server = new McpServer(
    { name: 'oscar', title: 'OSCAR', version: '0.1.0' },
    { instructions: getInstructions() }
  )
  registerTools(server)
  registerPrompts(server)
  return server
}
