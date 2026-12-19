import { NextFunction, Request, Response } from 'express'
import openidConnect, { auth } from 'express-openid-connect'
import jwtDecode from 'jsonwebtoken'
import jwksRsa from 'jwks-rsa'
import { getConfig, isMockAuthEnabled } from './config.js'
import { AuthorizationError, JWTError } from './error.js'
import { logger } from './logger.js'
import { mcpPath, protectedResourceMetadataPaths } from './mcp/http.js'
import { getUserById } from './users.js'

declare module 'express-serve-static-core' {
  interface Request {
    user?: Record<string, unknown>
  }
}

export const sessionName = 'appSession'
export const mockSession = 'mock_session_data' // for testing

const config = getConfig()

const authConfig = {
  authRequired: false,
  auth0Logout: true,
  baseURL: config.APP_URL,
  clientID: config.OPENID_CLIENT_ID,
  clientSecret: config.OPENID_CLIENT_SECRET,
  issuerBaseURL: config.OPENID_URL,
  secret: config.ENCRYPTION_KEY
}
export const configureAuth = auth(authConfig)

export const checkAuthn = (req: Request, res: Response, next: NextFunction): void => {
  /* c8 ignore start -- not for production use */
  if (isMockAuthEnabled() && req.cookies[sessionName] === mockSession) {
    req.oidc = JSON.parse(typeof req.cookies.oidc === 'string' ? req.cookies.oidc : '{}')
    return next()
  }
  /* c8 ignore stop */
  openidConnect.requiresAuth()(req, res, next)
}

export const checkAuthz = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  const user = await getUserById(req.oidc?.user?.sub)
  if (user === null) {
    throw new AuthorizationError('User is not authorized for access')
  }
  next()
}

// Routes that don't need a token: the OpenID Connect routes, and the OAuth metadata for MCP clients.
const publicPaths = ['/login', '/logout', '/callback', ...protectedResourceMetadataPaths]
const isPublicPath = (req: Request): boolean => publicPaths.includes(req.path)

// JWKS client for JWT validation
let jwksClient: jwksRsa.JwksClient | null = null

const getJwksClient = (): jwksRsa.JwksClient => {
  if (jwksClient === null) {
    const config = getConfig()
    const auth0Domain =
      config.AUTH0_DOMAIN != null && config.AUTH0_DOMAIN.trim() !== ''
        ? config.AUTH0_DOMAIN
        : extractDomainFromOpenIdUrl(config.OPENID_URL)
    if (auth0Domain == null || auth0Domain.trim() === '') {
      throw new Error('AUTH0_DOMAIN not configured and cannot extract from OPENID_URL')
    }
    jwksClient = jwksRsa({
      cache: true,
      cacheMaxAge: 24 * 60 * 60 * 1000, // 24 hours
      // Tokens with an unknown key ID cause a JWKS fetch, so limit those (cached keys aren't limited).
      rateLimit: true,
      jwksRequestsPerMinute: 10,
      jwksUri: `https://${auth0Domain}/.well-known/jwks.json`
    })
  }
  return jwksClient
}

const extractDomainFromOpenIdUrl = (url: string): string | null => {
  try {
    const parsedUrl = new URL(url)
    return parsedUrl.hostname
  } catch {
    return null
  }
}

// Middleware: Validate JWT Bearer token in Authorization header
export const validateJWT = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
  // Browser CORS preflight does not carry bearer tokens.
  if (req.method === 'OPTIONS') {
    return next()
  }

  if (isPublicPath(req)) {
    return next()
  }

  /* c8 ignore start -- not for production use */
  // Check if running in test/dev mode with mock session
  if (isMockAuthEnabled() && req.cookies[sessionName] === mockSession) {
    // Extract user from oidc cookie if available
    if (typeof req.oidc?.user?.sub === 'string' && req.oidc.user.sub.length > 0) {
      req.user = {
        sub: req.oidc.user.sub,
        email: req.oidc.user.email
      }
    }
    return next()
  }

  // Check if running in test/dev mode with mock token header
  const mockTokenHeader = req.headers['mock-token']
  if (
    isMockAuthEnabled() &&
    typeof mockTokenHeader === 'string' &&
    mockTokenHeader.trim() !== ''
  ) {
    const mockToken = mockTokenHeader
    try {
      // For testing, just parse without verification
      const decoded = jwtDecode.decode(mockToken, { complete: false })
      req.user = decoded as Record<string, unknown>
      return next()
    } catch {
      throw new JWTError('Invalid mock token')
    }
  }
  /* c8 ignore stop */

  const authHeader = req.get('authorization')
  if (authHeader == null || !authHeader.startsWith('Bearer ')) {
    throw new JWTError('Missing or invalid Authorization header')
  }

  const token = authHeader.slice('Bearer '.length)

  try {
    const decoded = jwtDecode.decode(token, { complete: true })
    if (decoded == null) {
      throw new JWTError('Failed to decode token')
    }

    const { header, payload } = decoded
    const config = getConfig()
    const auth0Domain =
      config.AUTH0_DOMAIN != null && config.AUTH0_DOMAIN.trim() !== ''
        ? config.AUTH0_DOMAIN
        : extractDomainFromOpenIdUrl(config.OPENID_URL)
    if (auth0Domain == null || auth0Domain.trim() === '') {
      throw new Error('AUTH0_DOMAIN not configured')
    }

    // Verify signature using JWKS
    const client = getJwksClient()
    const key = await client.getSigningKey(header.kid)
    const signingKey = key.getPublicKey()
    // Tokens for the MCP endpoint are for a separate API, so they can't be used for the rest, and vice versa.
    const audience = req.path === mcpPath ? (config.MCP_AUDIENCE ?? config.OPENID_AUDIENCE) : config.OPENID_AUDIENCE

    jwtDecode.verify(token, signingKey, {
      algorithms: ['RS256'],
      audience,
      issuer: `https://${auth0Domain}/`
    })

    // Token is valid, attach decoded payload to request
    req.user = payload as Record<string, unknown>
    next()
  } catch (err) {
    if (err instanceof Error && err.name === 'TokenExpiredError') {
      throw new JWTError('Token has expired')
    }
    // Log the reason, but don't reveal the verification details (e.g. expected audience/issuer) to the client.
    req.log.info({ reason: err instanceof Error ? err.message : String(err) }, 'Invalid token')
    throw new JWTError('Invalid token')
  }
}

// Middleware: Check if user is in allowed users list
export const checkAllowedUsers = (req: Request, _res: Response, next: NextFunction): void => {
  if (req.method === 'OPTIONS') {
    return next()
  }

  if (isPublicPath(req)) {
    return next()
  }

  /* c8 ignore start -- not for production use */
  // Skip check in dev/test if using mock session
  if (isMockAuthEnabled() && req.cookies[sessionName] === mockSession) {
    return next()
  }
  /* c8 ignore stop */

  // Fail closed: an empty allowlist denies everyone.
  const config = getConfig()
  const allowedUsers = config.ALLOWED_USERS.split(',').map(u => u.trim()).filter(Boolean)
  // Match on the user ID only. Emails can be claimed by unverified accounts.
  const userSub = (req.user?.sub as string | undefined) ?? ''
  logger.debug({ userSub }, 'checkAllowedUsers')

  if (!allowedUsers.includes(userSub)) {
    throw new AuthorizationError(`User ${userSub} is not in allowed users list`)
  }

  next()
}
