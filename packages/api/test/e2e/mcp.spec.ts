import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AddressInfo } from 'node:net'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../../src/app.js'
import { getConfig } from '../../src/config.js'
import { getDatabaseConnection } from '../../src/database.js'
import { fetchPageTitle } from '../../src/page-title.js'
import { createMockToken } from './helpers/auth.js'

vi.mock('../../src/page-title.js', () => ({ fetchPageTitle: vi.fn() }))

const accept = 'application/json, text/event-stream'
const config = getConfig()
let nextId = 1

const rpc = async (method: string, params: Record<string, unknown> = {}, token = createMockToken()): Promise<request.Response> => {
  return await request(app).post('/mcp')
    .set('mock-token', token)
    .set('Accept', accept)
    .send({ jsonrpc: '2.0', id: nextId++, method, params })
}

interface ToolResult {
  isError?: boolean
  content: Array<{ type: string, text: string }>
  structuredContent?: any
}

const callTool = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
  const response = await rpc('tools/call', { name, arguments: args })
  expect(response.status).toBe(200)
  expect(response.body.error).toBeUndefined()
  return response.body.result
}

describe('MCP endpoint', () => {
  const db = getDatabaseConnection()

  beforeEach(async () => {
    vi.mocked(fetchPageTitle).mockReset().mockResolvedValue(null)
    await db('item_labels').delete()
    await db('items').delete()
  })

  describe('protocol', () => {
    it('should initialize with instructions, tools, and prompts', async () => {
      const response = await rpc('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1.0.0' }
      })
      expect(response.status).toBe(200)
      expect(response.headers['mcp-session-id']).toBeUndefined() // stateless
      const { result } = response.body
      expect(result.serverInfo.name).toBe('oscar')
      expect(result.capabilities.tools).toBeDefined()
      expect(result.capabilities.prompts).toBeDefined()
      expect(result.instructions).toContain('get_overview')
      expect(result.instructions).toContain('pages for reading')
    })

    it('should list the tools', async () => {
      const response = await rpc('tools/list')
      const tools = response.body.result.tools as Array<{ name: string, annotations: { readOnlyHint?: boolean } }>
      expect(tools.map(tool => tool.name).sort()).toEqual([
        'add_item', 'complete_item', 'get_item', 'get_overview', 'list_completed',
        'list_items', 'reopen_item', 'suggest_next', 'update_item'
      ])
      expect(tools.find(tool => tool.name === 'suggest_next')?.annotations.readOnlyHint).toBe(true)
      expect(tools.find(tool => tool.name === 'add_item')?.annotations.readOnlyHint).toBe(false)
    })

    it('should list and render the prompts', async () => {
      const list = await rpc('prompts/list')
      expect(list.body.result.prompts.map((prompt: { name: string }) => prompt.name).sort())
        .toEqual(['plan_my_day', 'review_week', 'what_to_consume'])

      const prompt = await rpc('prompts/get', { name: 'plan_my_day', arguments: { availableMinutes: '45' } })
      expect(prompt.body.result.messages[0].content.text).toContain('maxLength 45')
    })

    it('should reject GET and DELETE with 405', async () => {
      await request(app).get('/mcp').set('mock-token', createMockToken()).expect(405).expect('Allow', 'POST')
      await request(app).delete('/mcp').set('mock-token', createMockToken()).expect(405)
    })

    it('should not allow cross-origin requests from browsers', async () => {
      // Even from the origin that's allowed for the rest of the API.
      const origin = config.CORS_ALLOWED_ORIGIN === '' ? 'https://example.com' : config.CORS_ALLOWED_ORIGIN
      const preflight = await request(app).options('/mcp')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization, content-type')
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined()
      const response = await request(app).post('/mcp')
        .set('Origin', origin)
        .set('mock-token', createMockToken())
        .set('Accept', accept)
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      expect(response.status).toBe(200)
      expect(response.headers['access-control-allow-origin']).toBeUndefined()
    })

    it('should return 406 if the client does not accept JSON and SSE', async () => {
      await request(app).post('/mcp')
        .set('mock-token', createMockToken())
        .set('Accept', 'application/json')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
        .expect(406)
    })
  })

  it('should work with the SDK client', async () => {
    const server = app.listen(0)
    try {
      const { port } = server.address() as AddressInfo
      const client = new Client({ name: 'test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`), {
        requestInit: { headers: { 'mock-token': createMockToken() } }
      }))
      expect(client.getInstructions()).toContain('OSCAR')
      const result = await client.callTool({ name: 'add_item', arguments: { title: 'From the client', type: 'read', length: 300 } })
      expect(result.structuredContent).toMatchObject({ title: 'From the client', length: 300 })
      const suggestions = await client.callTool({ name: 'suggest_next', arguments: { type: 'read' } })
      expect((suggestions.structuredContent as any).suggestions[0].item.title).toBe('From the client')
      await client.close()
    } finally {
      server.close()
    }
  })

  describe('auth', () => {
    it('should return 401 with the resource metadata URL when there is no token', async () => {
      const response = await request(app).post('/mcp').set('Accept', accept).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      expect(response.status).toBe(401)
      expect(response.headers['www-authenticate'])
        .toBe(`Bearer resource_metadata="${new URL('/.well-known/oauth-protected-resource', config.MCP_AUDIENCE).toString()}"`)
    })

    it('should not add the WWW-Authenticate header to other routes', async () => {
      const response = await request(app).get('/items')
      expect(response.status).toBe(401)
      expect(response.headers['www-authenticate']).toBeUndefined()
    })

    it('should return 403 for users who are not allowed', async () => {
      const response = await rpc('tools/list', {}, createMockToken({ sub: 'auth0|someone-else' }))
      expect(response.status).toBe(403)
    })

    it.each([
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp'
    ])('should serve the protected resource metadata at %s without a token', async (path) => {
      const response = await request(app).get(path).expect(200)
      expect(response.body).toEqual({
        resource: config.MCP_AUDIENCE,
        authorization_servers: [`https://${config.AUTH0_DOMAIN ?? new URL(config.OPENID_URL).hostname}/`],
        bearer_methods_supported: ['header'],
        resource_name: 'OSCAR'
      })
    })
  })

  describe('tools', () => {
    it('should add, get, update, complete, and reopen an item', async () => {
      const added = await callTool('add_item', {
        title: 'Write the MCP tests',
        type: 'task',
        labels: ['work', 'important'],
        length: 30,
        rank: 7.5
      })
      expect(added.isError).toBeUndefined()
      const id = added.structuredContent.id
      expect(added.structuredContent).toMatchObject({
        title: 'Write the MCP tests',
        type: 'task',
        length: 30,
        rank: 7.5,
        completedAt: null
      })
      expect(JSON.parse(added.content[0].text)).toEqual(added.structuredContent)

      const fetched = await callTool('get_item', { id })
      expect(fetched.structuredContent.labels.sort()).toEqual(['important', 'work'])
      expect(fetched.structuredContent.rank).toBe(7.5) // a number, not the string pg returns

      const updated = await callTool('update_item', { id, title: 'Write more MCP tests', rank: null })
      expect(updated.structuredContent).toMatchObject({ title: 'Write more MCP tests', rank: null, length: 30 })

      const completed = await callTool('complete_item', { id })
      expect(completed.structuredContent.completedAt).toEqual(expect.any(String))
      const completedAgain = await callTool('complete_item', { id })
      expect(completedAgain.structuredContent.completedAt).toBe(completed.structuredContent.completedAt)

      const reopened = await callTool('reopen_item', { id })
      expect(reopened.structuredContent.completedAt).toBeNull()
    })

    it('should use the web page title for non-task items without a title', async () => {
      vi.mocked(fetchPageTitle).mockResolvedValue('An Article')
      const uri = 'https://example.com/article'
      const added = await callTool('add_item', { type: 'read', uri })
      expect(added.structuredContent).toMatchObject({ title: 'An Article', type: 'read', uri })
      expect(fetchPageTitle).toHaveBeenCalledWith(uri)
    })

    it('should not read the web page if there is a title', async () => {
      const added = await callTool('add_item', { title: 'Mine', type: 'read', uri: 'https://example.com/article' })
      expect(added.structuredContent.title).toBe('Mine')
      expect(fetchPageTitle).not.toHaveBeenCalled()
    })

    it('should ask the agent to guess if the title cannot be read', async () => {
      const unreadable = await callTool('add_item', { type: 'read', uri: 'https://example.com/file.pdf' })
      expect(unreadable.isError).toBe(true)
      expect(unreadable.content[0].text).toContain('Could not read a title from the URI')
      expect(unreadable.content[0].text).toContain('best guess')

      vi.mocked(fetchPageTitle).mockClear()
      for (const args of [{ type: 'read' }, { type: 'read', uri: 'ftp://example.com/file' }]) {
        const result = await callTool('add_item', args)
        expect(result.isError).toBe(true)
        expect(result.content[0].text).toContain('best guess')
      }
      expect(fetchPageTitle).not.toHaveBeenCalled()
      expect(await db('items')).toEqual([])
    })

    it('should require a title for tasks', async () => {
      const result = await callTool('add_item', { type: 'task', uri: 'https://example.com/' })
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toBe('Tasks need a title')
      expect(fetchPageTitle).not.toHaveBeenCalled()
    })

    it('should add subtasks and show their counts', async () => {
      const parent = await callTool('add_item', { title: 'Parent', type: 'task' })
      await callTool('add_item', { title: 'Child', type: 'task', parentId: parent.structuredContent.id })
      const listed = await callTool('list_items', { search: 'parent' })
      expect(listed.structuredContent.items[0].children).toEqual({ total: 1, open: 1 })
    })

    it('should list items with filters', async () => {
      await callTool('add_item', { title: 'Overdue', type: 'task', due: '2024-01-01T00:00:00Z' })
      await callTool('add_item', { title: 'Later', type: 'task', due: '2099-01-01T00:00:00Z' })
      await callTool('add_item', { title: 'A movie', type: 'watch' })
      const tasks = await callTool('list_items', { types: ['task'], dueBefore: '2025-01-01T00:00:00Z' })
      expect(tasks.structuredContent.items.map((item: { title: string }) => item.title)).toEqual(['Overdue'])
    })

    it('should suggest the next items with reasons', async () => {
      await callTool('add_item', { title: 'Low', type: 'watch', rank: 2 })
      await callTool('add_item', { title: 'High', type: 'watch', rank: 9 })
      const result = await callTool('suggest_next', { type: 'watch', count: 2 })
      expect(result.structuredContent.suggestions.map((s: { item: { title: string } }) => s.item.title)).toEqual(['High', 'Low'])
      expect(result.structuredContent.suggestions[0].reason).toBe('This item has a rank of 9.0.')
    })

    it('should return an empty list when there is nothing to suggest', async () => {
      const result = await callTool('suggest_next', { type: 'read' })
      expect(result.isError).toBeUndefined()
      expect(result.structuredContent).toEqual({ suggestions: [] })
    })

    it('should give an overview', async () => {
      await callTool('add_item', { title: 'Overdue', type: 'task', due: '2024-01-01T00:00:00Z' })
      const done = await callTool('add_item', { title: 'Done', type: 'read' })
      await callTool('complete_item', { id: done.structuredContent.id })

      const result = await callTool('get_overview')
      const overview = result.structuredContent
      expect(overview.timeZone).toEqual(expect.any(String))
      expect(overview.overdueTasks.total).toBe(1)
      expect(overview.overdueTasks.items[0].title).toBe('Overdue')
      expect(overview.types.find((type: { id: string }) => type.id === 'task').openCount).toBe(1)
      expect(overview.labels.map((label: { id: string }) => label.id)).toContain('busywork')
      expect(overview.completedToday.map((item: { title: string }) => item.title)).toEqual(['Done'])
      expect(overview.completedLast7Days).toEqual([{ type: 'read', count: 1 }])
    })

    it('should list completed items', async () => {
      const done = await callTool('add_item', { title: 'Done', type: 'task' })
      await callTool('add_item', { title: 'Not done', type: 'task' })
      await callTool('complete_item', { id: done.structuredContent.id })
      const result = await callTool('list_completed')
      expect(result.structuredContent.items.map((item: { title: string }) => item.title)).toEqual(['Done'])
    })

    it('should return errors that the model can fix', async () => {
      const badLabel = await callTool('add_item', { title: 'X', type: 'task', labels: ['nope'] })
      expect(badLabel.isError).toBe(true)
      expect(badLabel.content[0].text).toContain('Invalid labels: "nope"')

      const missing = await callTool('get_item', { id: '00000000-0000-4000-8000-000000000000' })
      expect(missing.isError).toBe(true)
      expect(missing.content[0].text).toBe('Item not found')

      const badRank = await callTool('add_item', { title: 'X', type: 'task', rank: 11 })
      expect(badRank.isError).toBe(true)
      expect(badRank.content[0].text).toContain('rank')
    })

    it('should not complete an item with open subtasks', async () => {
      const parent = await callTool('add_item', { title: 'Parent', type: 'task' })
      await callTool('add_item', { title: 'Child', type: 'task', parentId: parent.structuredContent.id })
      const result = await callTool('complete_item', { id: parent.structuredContent.id })
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('active child items')
    })
  })
})
