# OSCAR API Server

This project contains the API server for the OSCAR assistant. It is written for AWS Lambda and RDS.

## Installation & Usage

1. Create a Postgres DB in AWS RDS
    * Create the schemas defined in `test/mocks/postgres`.
1. Create a serverless instance in AWS Lambda
    * Set the handler to `index.handler`.
    * Under `Configuration -> General configuration`, set the memory to at least 512 MB and the timeout to at least 10 seconds. The defaults (128 MB, 3 seconds) are too small: Lambda allocates CPU in proportion to memory, and larger requests (e.g. `GET /items?count=100`) will time out and return a 500.
    * Set the required environment variables under `Configuration -> Environment variables`. See [`.env.test`](.env.test) for the list of variables and examples.
    * Set up an API gateway as the trigger.
    * Set throttling limits on the API gateway stage (and optionally an AWS WAF rate-based rule). The app's own rate limiting (`RATE_LIMITING_*` variables) is kept in memory, so each Lambda instance has its own count, and it resets on every cold start.
    * Consider setting a reserved concurrency on the Lambda, to cap how many instances (and DB connections) a flood of requests can create.
1. Download the [AWS RDS certificate bundle for your region](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html#UsingWithRDS.SSL.RegionCertificates) and replace the `rds-ca-bundle.pem` file in this `api` folder.
1. Rename `.env.example` to `.env` and update it with your configuration, _or_ set those variables in your environment.
    * Make sure `NODE_ENV` is _not_ set to `development`, and `MOCK_AUTH` is _not_ set.
1. Run `npm install && npm run migrate` to create/update the DB tables.
    * The Lambda does _not_ run migrations itself, so run this whenever you deploy a version with new migrations (before running the release).
1. Run `npm run build:release && ARN=YOUR_ARN npm run release`.
    * Replace `YOUR_ARN` with the ARN of your Lambda instance.

## API Reference

The API is documented as an OpenAPI (Swagger) YAML file at [docs/openapi.yaml](docs/openapi.yaml).

You can import this file into Swagger UI, Redoc, or other OpenAPI-compatible tooling.

## Authentication

All API endpoints require a valid Auth0 access token in the `Authorization` header.

Example:

```bash
curl -H "Authorization: Bearer <ACCESS_TOKEN>" http://localhost:3000/items
```

Behavior:

- Missing or invalid token returns `401`.
- Authenticated users not in `ALLOWED_USERS` return `403`.
- CORS preflight (`OPTIONS`) requests are allowed without a token.

### Required authentication environment variables

- `OPENID_CLIENT_ID`: Auth0 application client ID.
- `OPENID_CLIENT_SECRET`: Auth0 application client secret.
- `OPENID_AUDIENCE`: **Required**. The **API Identifier** created under **Auth0 Dashboard > Applications > APIs** (e.g. `https://api.example.com` or `http://localhost:8080`). Must match the `VITE_AUTH0_AUDIENCE` configured in the web app.
  > **Note:** Do **not** use the Application Client ID. The API Identifier is needed so Auth0 issues signed RS256 JWTs that this API can verify against JWKS.
- `OPENID_URL`: Auth0 issuer URL (for example, `https://your-tenant.us.auth0.com`).
- `AUTH0_DOMAIN`: Optional explicit Auth0 domain. If omitted, it is derived from `OPENID_URL`.
- `ALLOWED_USERS`: **Required**. Comma-separated allowlist of Auth0 user IDs (the token's `sub` claim, e.g. `google-oauth2|1234567890`). You can find a user's ID under **Auth0 Dashboard > User Management > Users**. Email addresses are not accepted, since an unverified account can claim any email. The server will not start if this is unset or blank, so that it never allows every authenticated user by accident.

### Subtasks

Items support an optional `parentId` field (`parent_id` in the database) for parent/child relationships.

- `parentId` defaults to `null`.
- `parentId` can be provided on create or update only when the parent item exists.
- Parent items cannot be hard-deleted while they still have child items.
- Parent items cannot be soft-deleted (`deletedAt` set) until all child items are soft-deleted.
- `/items/next` ignores parent items while any child is still active (not soft-deleted).

### Time zone

- `TIMEZONE` (optional): The IANA time zone (e.g. `America/Chicago`) used to decide what "today" and "overdue" mean, e.g. when choosing the next task. Defaults to the server's time zone, which is UTC on Lambda.

## MCP Server

The API is also an [MCP](https://modelcontextprotocol.io) server at `/mcp`, so AI agents (Claude, etc.) can look up, add, and update items, and decide what to do (or watch, read, etc.) next. It's turned on by setting `MCP_AUDIENCE`.

It uses the Streamable HTTP transport, statelessly: every request is a `POST`, there are no sessions, and responses are plain JSON. `GET` and `DELETE` return `405`.

CORS is turned off for `/mcp` (`CORS_ALLOWED_ORIGIN` doesn't apply to it), so MCP clients that run in a web page can't use it. Desktop, CLI, and hosted clients (Claude Code, the Claude apps, claude.ai) don't need CORS.

### Tools and prompts

| Tool | What it does |
|---|---|
| `get_overview` | The current time, item types and labels, overdue tasks, tasks due today, and what was recently completed. Agents should start here. |
| `suggest_next` | The next items of a type, with the reasons they were chosen (the same logic as `/items/next`). Can be limited to items that fit in a given length. |
| `list_items`, `get_item`, `list_completed` | Look up items. |
| `add_item`, `update_item` | Add or change items. For non-task items, `add_item` can read the title from the web page at `uri`. |
| `complete_item`, `reopen_item` | Check an item off, or undo that. |

Items are shown to agents with `completedAt` in place of `deletedAt`. Items can't be hard-deleted through MCP.

If `add_item` gets a non-task item with an HTTP(S) `uri` and no `title`, the server requests the page and uses its `<title>`. If that doesn't work (e.g. it isn't HTML, or the site blocks the request), the agent is told to guess the title instead. Only public addresses are requested, so it can't be used to reach the server's internal network.

Prompts: `plan_my_day`, `what_to_consume`, and `review_week`.

### MCP authentication

MCP clients sign in with OAuth through Auth0, and register themselves with Dynamic Client Registration (DCR). The server publishes where to sign in at `/.well-known/oauth-protected-resource` (RFC 9728), and a `401` from `/mcp` points to it in the `WWW-Authenticate` header. `ALLOWED_USERS` still applies.

- `MCP_AUDIENCE`: The public URL of the MCP endpoint (e.g. `https://api.example.com/mcp`). It must also be the **API Identifier** of a separate API in Auth0. Tokens for this API only work on `/mcp`, and tokens for `OPENID_AUDIENCE` don't work there.
- `MCP_RATE_LIMITING_MAX` (optional): Requests allowed to `/mcp` per `RATE_LIMITING_WINDOW`, separate from the rest of the API. Defaults to `1000`.

Auth0 setup:

1. **Create an API** (**Applications > APIs**) with the identifier set to the `MCP_AUDIENCE` URL and RS256 signing. Turn on **Allow Offline Access**, so clients get refresh tokens.
2. **Give third-party apps access to the API by default**. Apps registered with DCR are third-party apps, and they can only use APIs granted to them. See Auth0's "Configure Third-Party Applications".
3. **Promote your login connection** (**Authentication >** your connection **> Settings > Advanced > Promote Connection to Domain Level**). Third-party apps can only use domain-level connections. Consider turning on **Disable Sign Ups** for it, too.
4. **Turn on DCR** (**Settings > Advanced > Dynamic Client Registration (DCR)**), and make sure **Resource Parameter Compatibility Profile** is on, so that Auth0 issues tokens for the API that the client asks for. Optionally, also turn on **Client ID Metadata Document (CIMD)** registration, which some clients use instead of DCR.

To check that DCR is on, this should print the registration URL:

```bash
curl -s https://YOUR_TENANT.us.auth0.com/.well-known/oauth-authorization-server | jq .registration_endpoint
```

For local development with `MOCK_AUTH`, clients can send a `mock-token` header instead of signing in.

## Integrations

Integrations connect OSCAR to other services. They're built in, but turned off by default. To enable integrations, set `INTEGRATIONS` to a comma-separated list of their IDs (e.g. `INTEGRATIONS=skylight`), along with any settings they need. The server won't start if an enabled integration is missing required settings.

The web app asks the API which integrations are enabled (`GET /integrations`), and only shows the features of those integrations.

### Skylight Calendar (`skylight`)

Lets you send tasks to a [Skylight Calendar](https://ourskylight.com/) as chores, either when adding a task or later from its row in the item list. Checking off a task in OSCAR marks its chores as complete in Skylight.

> **Note:** Skylight doesn't have an official public API. This integration uses the same API as Skylight's own apps, based on community research ([go-skylight](https://github.com/sebrandon1/go-skylight), [skylight-api](https://github.com/TheEagleByte/skylight-api)). It could stop working if Skylight changes that API.

Settings:

- `SKYLIGHT_FRAME_ID` (required): The ID of your Skylight frame (a number).
- Credentials (required): set **either** the refresh token settings (recommended) **or** `SKYLIGHT_AUTH_HEADER`, not both.
    - `SKYLIGHT_REFRESH_TOKEN` and `SKYLIGHT_DEVICE_FINGERPRINT`: An OAuth refresh token and the device ID that goes with it. OSCAR uses them to get short-lived access tokens, like Skylight's own apps do. See [Skylight credentials](#skylight-credentials).
    - `SKYLIGHT_AUTH_HEADER`: A fixed value for the `Authorization` header, e.g. `Basic abc123...`. Only useful if you have a long-lived token. The `Bearer` tokens that the Skylight web app uses expire within a day.
- `SKYLIGHT_CATEGORY_ID` (optional): The ID of the profile (Skylight calls these "categories") to assign chores to. If not set, chores are added as "up for grabs".
- `SKYLIGHT_COMPLETED_BY_CATEGORY_ID` (optional): The ID of the profile to credit when OSCAR marks a chore complete. Skylight requires a profile for every completion, even for "up for grabs" chores. Defaults to `SKYLIGHT_CATEGORY_ID`. If neither is set, chores aren't marked complete, and checking off a task shows a warning.
- `SKYLIGHT_TIMEZONE` (optional): The time zone of your Skylight, as an IANA name like `America/Chicago`. Used to convert a task's due date to the chore's date and time. Defaults to `UTC`.
- `SKYLIGHT_API_URL` (optional): Defaults to `https://app.ourskylight.com/api`.
- `SKYLIGHT_API_VERSION` (optional): The `skylight-api-version` header to send. Defaults to `2026-08-05`.
- `SKYLIGHT_OAUTH_URL` (optional): The token endpoint. Defaults to `https://app.ourskylight.com/oauth/token`.
- `SKYLIGHT_OAUTH_CLIENT_ID` (optional): The OAuth client ID. Defaults to `skylight-mobile`.

#### Skylight credentials

Skylight's refresh tokens change every time they're used. OSCAR starts with `SKYLIGHT_REFRESH_TOKEN`, then keeps the latest one in the database (in the `integration_tokens` table, encrypted with `ENCRYPTION_KEY`). So you only need to set it up once, unless the token is revoked.

To get a refresh token and device fingerprint:

1. Open a **private/incognito window** in a desktop browser, and log in to the Skylight web app at [ourskylight.com](https://ourskylight.com/).
    * Use a separate login like this because once OSCAR uses the refresh token, the browser's copy stops working, and that browser session would be logged out.
1. Open the browser's developer tools (F12), go to the **Console** tab, and run:
    ```js
    JSON.parse(localStorage.getItem('mmkv.default\\auth-storage')).state
    ```
1. Copy the `refreshToken` value into `SKYLIGHT_REFRESH_TOKEN`, and the `uniqueId` value into `SKYLIGHT_DEVICE_FINGERPRINT`.
1. Find your frame ID: go to the **Network** tab, open any page for your frame (e.g. the calendar or chores), and filter the requests for `api/frames`. The number after `/frames/` (e.g. `https://app.ourskylight.com/api/frames/1234567/chores?...`) is your frame ID.
1. Close the window **without logging out**. Logging out revokes the token.
1. Restart (or redeploy) the API.

If OSCAR reports "Skylight rejected the refresh token", the token was revoked (e.g. by logging out of that session) or expired. Repeat the steps above, and set the new token in `SKYLIGHT_REFRESH_TOKEN`. A new value there replaces the token in the database. (Leaving the old value set is fine, since OSCAR only uses it again if it changes.) The server logs have more details about failures.

Refresh tokens may expire if they aren't used for a while (Skylight hasn't documented how long). To keep the token in use, set up the daily [scheduled run](#scheduled-runs).

To find the ID of a profile to assign chores to (or credit completions to), look for a request to `.../api/frames/{frame ID}/categories` in the Network tab. Each entry in `data` has an `id`, and its `attributes.label` is the profile's name.

### Scheduled runs

Some integrations need to do things regularly, even when OSCAR isn't being used. Currently, the Skylight integration refreshes its tokens, so that the refresh token doesn't expire from disuse. Run the scheduled tasks once a day:

* **AWS Lambda:** In Amazon EventBridge, create a rule with a schedule (e.g. `rate(1 day)`) that targets the Lambda function. The Lambda recognizes the rule's `Scheduled Event` events. (If you use EventBridge _Scheduler_ instead, set the target's input to `{"detail-type": "Scheduled Event"}`.) A failed run shows up as a Lambda error, so you can set a CloudWatch alarm on the function's `Errors` metric.
* **Elsewhere:** Run `npm run scheduled` (e.g. from cron), with the same configuration as the server. It exits with an error if a task fails.

How tasks are converted to chores:

- The item's title becomes the chore's title, and its summary becomes the chore's description.
- The due date is converted to the date and time in `SKYLIGHT_TIMEZONE`. A due time of midnight is treated as "any time that day", so the chore gets no time.
- Tasks without a due date are added for today.
- Only items with the `task` type can be sent. Sending a task again creates another chore.
- When a task is checked off in OSCAR, all the chores it was sent as are marked complete in Skylight. If that fails, the task is still checked off, and the web app shows a warning. Restoring (unchecking) a task doesn't change the chores in Skylight. Tasks sent before this feature was added (before migration `0009`) aren't linked to their chores.
- Other changes to the task (e.g. its title or due date) aren't synced to Skylight.

## Development

Remember to set your environment variables (using `.env` or other method) to configure the app. Set a `NODE_ENV` environment variable to `development` for debugging.

Scripts for local development:

* Run a local server: `NODE_ENV=local npm start`. This runs any pending DB migrations first.
* Run DB migrations: `npm run migrate`.
* Lint the files: `npm run lint`.
* Build the app: `npm run build`. Run `npm run build:release` to minify the files.
* Upload & publish to AWS Lambda: `ARN=<LAMBDA ARN> npm run release`
    * Replace `<LAMBDA ARN>` with your Lambda function's ARN.

For running automated tests:

* To run all tests: `npm run test`.
* You can use the `.env` or `.env.(NODE_ENV value)` files to set the environment values. Values in `.env.(NODE_ENV value)` take precedence over `.env`, and variables already set in the environment take precedence over both. If `NODE_ENV` is not set, only `.env` is loaded.
* The tests use mock credentials (a `mock-token` header or a mock session cookie) instead of real Auth0 tokens. Set `MOCK_AUTH=true` in `.env.test` to accept them. The server refuses to start with `MOCK_AUTH` enabled unless `NODE_ENV` is `development`, `local`, or `test` and `APP_URL` is a localhost URL.
* To run end-to-end tests:
    1. Start a local Postgres server. You can run a temporary server with Docker using something like `docker run -v ./test/mocks/postgres:/docker-entrypoint-initdb.d -e POSTGRES_PASSWORD=test -d -p 5432:5432 postgres`.
    1. Update `.env.test` to match the database credentials.
    1. Run `npm run test:e2e`.

### Dev Troubleshooting

#### `npm start` crashes with uncaught exception

If you see:

```
node:internal/process/esm_loader:46
      internalBinding('errors').triggerUncaughtException(
                                ^
[Object: null prototype] {
  [Symbol(nodejs.util.inspect.custom)]: [Function: [nodejs.util.inspect.custom]]
}
```

It's probably a problem with the types. Run `npm run build` to see the error.

#### DB query isn't working

Add `DEBUG=knex:query` to your command to print out the Knex SQL queries.
