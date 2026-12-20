import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { Request, Response } from 'express'
import { getConfig } from '../config.js'
import { createMcpServer } from './server.js'

export const mcpPath = '/mcp'

// Where OAuth clients find out how to get a token for the MCP endpoint (RFC 9728).
// The standard location for a resource at /mcp is /.well-known/oauth-protected-resource/mcp;
// the root location is also served, for clients that only check there.
export const protectedResourceMetadataPaths = [
  '/.well-known/oauth-protected-resource',
  `/.well-known/oauth-protected-resource${mcpPath}`
]

export const isMcpEnabled = (): boolean => getConfig().MCP_AUDIENCE !== undefined

const getAuthorizationServer = (): string => {
  const config = getConfig()
  const domain = config.AUTH0_DOMAIN !== undefined && config.AUTH0_DOMAIN.trim() !== ''
    ? config.AUTH0_DOMAIN
    : new URL(config.OPENID_URL).hostname
  return `https://${domain}/`
}

// Relative to the MCP endpoint's public URL, so it still works behind a path prefix (e.g. an API Gateway stage).
export const getResourceMetadataUrl = (): string => {
  return new URL('.well-known/oauth-protected-resource', getConfig().MCP_AUDIENCE).toString()
}

export const protectedResourceMetadataController = async (_req: Request, res: Response): Promise<void> => {
  res.json({
    resource: getConfig().MCP_AUDIENCE,
    authorization_servers: [getAuthorizationServer()],
    bearer_methods_supported: ['header'],
    resource_name: 'OSCAR'
  })
}

// Stateless: a new server and transport for each request, and plain JSON responses (no SSE streams),
// since Lambda can't keep anything between requests.
export const mcpController = async (req: Request, res: Response): Promise<void> => {
  const server = createMcpServer()
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  })
  try {
    await server.connect(transport)
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(name, value)
      else if (Array.isArray(value)) headers.set(name, value.join(', '))
    }
    const webRequest = new globalThis.Request(new URL(req.originalUrl, 'http://localhost'), {
      method: 'POST',
      headers,
      body: JSON.stringify(req.body)
    })
    const webResponse = await transport.handleRequest(webRequest, { parsedBody: req.body })
    res.status(webResponse.status)
    webResponse.headers.forEach((value, name) => { res.setHeader(name, value) })
    res.send(await webResponse.text())
  } finally {
    await transport.close()
    await server.close()
  }
}

// Without sessions, there's no server-to-client stream (GET) or session to end (DELETE).
export const mcpMethodNotAllowedController = async (_req: Request, res: Response): Promise<void> => {
  res.status(405).set('Allow', 'POST').json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed' },
    id: null
  })
}
