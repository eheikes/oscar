import { config as loadEnvFile } from 'dotenv'
import { DeepReadonlyObject, parseEnv, ParsedSchema, z } from 'znv' // znv 0.5 needs its own zod v3 instance; import z from 'zod' after upgrading to znv 1.x

const isValidTimeZone = (timeZone: string): boolean => {
  try {
    // eslint-disable-next-line no-new
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

const fields = {
  APP_URL: z.string(),
  ALLOWED_USERS: z.string().trim().min(1),
  AUTH0_DOMAIN: z.string().optional(),
  CORS_ALLOWED_ORIGIN: z.string().default(''), // empty string means CORS is disabled
  DB_HOST: z.string(),
  DB_PORT: z.coerce.number().default(5432),
  DB_USER: z.string(),
  DB_PASSWORD: z.string(),
  DB_NAME: z.string(),
  DB_SSL: z.coerce.boolean().default(true),
  DB_REJECT_UNAUTHORIZED: z.coerce.boolean().default(true),
  DB_CA_FILE: z.coerce.string().optional(),
  ENCRYPTION_KEY: z.string(),
  INTEGRATIONS: z.string().default(''), // comma-separated IDs of the integrations to enable
  MOCK_AUTH: z.boolean().default(false), // accept mock credentials; for local development & tests only
  NODE_ENV: z.string().optional(),
  OPENID_CLIENT_ID: z.string(),
  OPENID_AUDIENCE: z.string(),
  OPENID_CLIENT_SECRET: z.string(),
  OPENID_URL: z.string(),
  MCP_AUDIENCE: z.string().url().optional(), // the MCP endpoint's public URL, and its API identifier in Auth0; enables /mcp
  MCP_RATE_LIMITING_MAX: z.coerce.number().default(1000), // requests to /mcp per RATE_LIMITING_WINDOW
  RATE_LIMITING_WINDOW: z.coerce.number().default(15 * 60 * 1000), // 15 mins
  RATE_LIMITING_MAX: z.coerce.number().default(100),
  RATE_LIMITING_IPV6_SUBNET: z.coerce.number().default(56),
  SKYLIGHT_API_URL: z.string().default('https://app.ourskylight.com/api'),
  SKYLIGHT_API_VERSION: z.string().default('2026-08-05'), // sent in the skylight-api-version header
  SKYLIGHT_AUTH_HEADER: z.string().optional(), // full Authorization header value, e.g. "Basic abc123"; or use a refresh token
  SKYLIGHT_CATEGORY_ID: z.string().optional(), // profile to assign chores to; unassigned ("up for grabs") if not set
  SKYLIGHT_COMPLETED_BY_CATEGORY_ID: z.string().optional(), // profile that completes chores; defaults to SKYLIGHT_CATEGORY_ID
  SKYLIGHT_DEVICE_FINGERPRINT: z.string().optional(), // device ID that goes with the refresh token
  SKYLIGHT_FRAME_ID: z.string().optional(),
  SKYLIGHT_OAUTH_CLIENT_ID: z.string().default('skylight-mobile'),
  SKYLIGHT_OAUTH_URL: z.string().default('https://app.ourskylight.com/oauth/token'),
  SKYLIGHT_REFRESH_TOKEN: z.string().optional(), // initial OAuth refresh token; rotated tokens are kept in the DB
  SKYLIGHT_TIMEZONE: z.string().default('UTC'), // for converting due dates to the Skylight's local date/time
  TIMEZONE: z.string().refine(isValidTimeZone, 'Must be an IANA time zone, e.g. America/Chicago').optional(), // for "today" and "overdue"; defaults to the server's time zone
  WORK_CHUNK_SIZE: z.coerce.number().default(30)
}
export type Config = DeepReadonlyObject<ParsedSchema<typeof fields>>

let config: Config | null = null

// Helper function to allow mocking in tests
export const getConfig = (): Config => {
  if (config == null) {
    // First file wins, and existing environment variables are not overridden.
    // Without a NODE_ENV, only load .env, so a stray dev/test file can't change the environment.
    loadEnvFile({
      quiet: true, // don't log a line on every start (Lambda reports it as an ERROR)
      path: process.env.NODE_ENV === undefined ? ['.env'] : [`.env.${process.env.NODE_ENV}`, '.env']
    })
    const parsed = parseEnv(process.env, fields)
    assertSafeMockAuth(parsed)
    config = parsed
  }
  return config
}

const devEnvironments = ['development', 'local', 'test']
const localHostnames = ['localhost', '127.0.0.1', '[::1]']

// Mock auth bypasses all authentication, so refuse to start if it's enabled outside a local dev/test setup.
const assertSafeMockAuth = (config: Config): void => {
  if (!config.MOCK_AUTH) { return }
  if (!devEnvironments.includes(config.NODE_ENV ?? '')) {
    throw new Error(`MOCK_AUTH cannot be enabled when NODE_ENV is "${config.NODE_ENV ?? ''}"`)
  }
  const hostname = URL.canParse(config.APP_URL) ? new URL(config.APP_URL).hostname : ''
  if (!localHostnames.includes(hostname)) {
    throw new Error('MOCK_AUTH can only be enabled when APP_URL is a localhost URL')
  }
}

export const isMockAuthEnabled = (): boolean => {
  return getConfig().MOCK_AUTH
}

export const isLocal = (): boolean => {
  const config = getConfig()
  return config.NODE_ENV === 'local'
}

export const isDevelopment = (): boolean => {
  const config = getConfig()
  return config.NODE_ENV === 'development' || isLocal()
}

export const isTest = (): boolean => {
  const config = getConfig()
  return config.NODE_ENV === 'test'
}

// Helper function for tests
export const clearConfig = /* c8 ignore next */ (): void => {
  config = null
}
