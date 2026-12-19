import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { GetPromptResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

const userPrompt = (text: string): GetPromptResult => ({
  messages: [{ role: 'user', content: { type: 'text', text } }]
})

export const registerPrompts = (server: McpServer): void => {
  server.registerPrompt('plan_my_day', {
    title: 'Plan my day',
    description: 'Make a plan of tasks for today',
    argsSchema: {
      availableMinutes: z.string().optional().describe('How many minutes are available')
    }
  }, ({ availableMinutes }) => userPrompt(
    'Help me plan what to work on today using OSCAR.\n' +
    '1. Call get_overview to see what is overdue, due today, and already done today.\n' +
    '2. Call suggest_next with type "task"' +
    (availableMinutes !== undefined ? ` and maxLength ${availableMinutes}` : '') + ' for recommendations.\n' +
    '3. Propose an ordered plan' +
    (availableMinutes !== undefined ? ` that fits in ${availableMinutes} minutes (task lengths are in minutes)` : '') +
    ', and briefly say why each task is in it. Mention anything overdue that did not fit.\n' +
    'Don\'t complete or change any items until I confirm.'
  ))

  server.registerPrompt('what_to_consume', {
    title: 'What should I watch/read/listen to?',
    description: 'Pick something to watch, read, listen to, or play',
    argsSchema: {
      type: z.string().describe('The item type, e.g. watch, read, listen, or play'),
      mood: z.string().optional().describe('What you are in the mood for, or how much time you have')
    }
  }, ({ type, mood }) => userPrompt(
    `Help me pick something from OSCAR of type "${type}".\n` +
    `Call suggest_next with type "${type}" and count 10, and look at the results` +
    (mood !== undefined ? `, keeping in mind: ${mood}` : '') + '.\n' +
    'Recommend one, with a runner-up, and explain the choice in a sentence or two. ' +
    'Lengths are in minutes, except for reading (pages). Include the link if there is one.'
  ))

  server.registerPrompt('review_week', {
    title: 'Review my week',
    description: 'Summarize what was done in the last week and flag what needs attention',
    argsSchema: {}
  }, () => userPrompt(
    'Review my last week in OSCAR.\n' +
    '1. Call list_completed to see what I finished in the last 7 days, and summarize it by type.\n' +
    '2. Call get_overview, and list_items with dueBefore set to now, to find overdue tasks.\n' +
    '3. Point out anything that has been overdue a long time, and suggest whether to reschedule, ' +
    'break it into subtasks, or drop it. Don\'t change anything until I confirm.'
  ))
}
