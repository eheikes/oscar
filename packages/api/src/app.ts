import bodyParser from 'body-parser'
import cookieParser from 'cookie-parser'
import cors from 'cors'
import express, { type NextFunction, type Request, type Response } from 'express'
import { rateLimit } from 'express-rate-limit'
import { checkAllowedUsers, configureAuth, validateJWT } from './auth.js'
import { getConfig, isDevelopment } from './config.js'
import {
  addItemController,
  deleteItemController,
  getItemController,
  getIntegrationsController,
  getItemsController,
  getLabelsController,
  getNextItemController,
  getProfileController,
  getRetroItemsController,
  getTypesController,
  getWebpageController,
  updateItemController
} from './controllers.js'
import { errorHandler, JWTError, throw404 } from './error.js'
import { getEnabledIntegrations } from './integrations/index.js'
import { httpLogger, logger } from './logger.js'
import {
  getResourceMetadataUrl,
  isMcpEnabled,
  mcpController,
  mcpMethodNotAllowedController,
  mcpPath,
  protectedResourceMetadataController,
  protectedResourceMetadataPaths
} from './mcp/http.js'

const config = getConfig()
const integrations = getEnabledIntegrations() // throws on startup if an integration isn't configured

export const app = express()

const rateLimitOptions = {
  windowMs: config.RATE_LIMITING_WINDOW,
  standardHeaders: true, // return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // disable the `X-RateLimit-*` headers
  ipv6Subnet: config.RATE_LIMITING_IPV6_SUBNET,
  // API Gateway adds an X-Forwarded-For header, but serverless-http already sets the client IP
  // from the gateway's request context, so don't trust (or warn about) the header.
  validate: { xForwardedForHeader: false },
  logger: {
    // pino methods throw if called without their logger as `this`
    warn: logger.warn.bind(logger),
    error: logger.error.bind(logger)
  }
} as const

// Agents make many calls in a row, so the MCP endpoint has its own (higher) limit.
app.use(mcpPath, rateLimit({ ...rateLimitOptions, limit: config.MCP_RATE_LIMITING_MAX }))
app.use(rateLimit({ ...rateLimitOptions, limit: config.RATE_LIMITING_MAX, skip: req => req.path === mcpPath }))

app.use(httpLogger)

app.use(bodyParser.json())

app.set('x-powered-by', false)

// MCP clients can run in any browser origin. They authenticate with bearer tokens, not cookies.
if (isMcpEnabled()) {
  app.use([mcpPath, ...protectedResourceMetadataPaths], cors({
    origin: '*',
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept', 'Mcp-Protocol-Version'],
    exposedHeaders: ['WWW-Authenticate']
  }))
}
app.use(cors({
  origin: config.CORS_ALLOWED_ORIGIN === '' ? false : config.CORS_ALLOWED_ORIGIN
}))
app.use(cookieParser())
/* eslint-disable @typescript-eslint/no-misused-promises -- async middleware is supported by Express v5 */
app.use(configureAuth) // adds /login, /logout, and /callback routes
app.use(validateJWT) // Validate JWT tokens for API requests
app.use(checkAllowedUsers) // Check if user is in allowed users list
/* eslint-enable @typescript-eslint/no-misused-promises */

/* eslint-disable @typescript-eslint/no-misused-promises -- async supported by Express v5 */
if (isDevelopment()) {
  app.get('/', getWebpageController)
}
app.get('/items/next', getNextItemController)
app.get('/items/retro', getRetroItemsController)
app.get('/items/:itemId', getItemController)
app.delete('/items/:itemId', deleteItemController)
app.patch('/items/:itemId', updateItemController)
app.get('/items', getItemsController)
app.post('/items', addItemController)
app.get('/types', getTypesController)
app.get('/labels', getLabelsController)
app.get('/profile', getProfileController)
app.get('/integrations', getIntegrationsController)
if (isMcpEnabled()) {
  app.post(mcpPath, mcpController)
  app.get(mcpPath, mcpMethodNotAllowedController)
  app.delete(mcpPath, mcpMethodNotAllowedController)
  for (const path of protectedResourceMetadataPaths) {
    app.get(path, protectedResourceMetadataController)
  }
  // Tell MCP clients where to find out how to sign in (RFC 9728).
  app.use(mcpPath, (err: Error, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof JWTError) {
      res.set('WWW-Authenticate', `Bearer resource_metadata="${getResourceMetadataUrl()}"`)
    }
    next(err)
  })
}
for (const integration of integrations) {
  app.use(`/integrations/${integration.id}`, integration.router)
}
/* eslint-enable @typescript-eslint/no-misused-promises */

app.all('/*any', throw404)
app.use(errorHandler)
