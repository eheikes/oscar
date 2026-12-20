# OSCAR web UI

A Svelte + SvelteKit SPA for the OSCAR assistant. Client-side only with static deployment via `adapter-static`. The API base URL is compiled in at build time.

## Requirements

- **Node.js** 18+ 
- **npm** 9+
- **API server** running at the configured `VITE_API_BASE_URL` (default: `http://localhost:3000`)

## Setup

### 1. Install dependencies

From the workspace root:
```bash
npm install
```

Or from this directory:
```bash
npm install
```

### 2. Configure API endpoint

Copy `.env.example` to `.env` and set the API base URL:

```bash
cp .env.example .env
# Edit .env if needed (or leave as-is for http://localhost:3000)
```

**Note:** Vite automatically loads `.env` files. The `VITE_` prefix is required for variables to be accessible in client code.

You can also use `.env.(NODE_ENV value)` files for different environments, e.g. `NODE_ENV=test npm run dev` loads `.env.test` in addition to `.env`. Values in the environment-specific file take precedence over `.env`. If `NODE_ENV` isn't set, Vite's default mode is used (`.env.development` for `npm run dev`, `.env.production` for `npm run build`).

### 3. Configure Auth0

Set the Auth0 values in `.env`:

- `VITE_AUTH0_DOMAIN` (Required): Your Auth0 tenant domain (e.g. `dev-xxxx.us.auth0.com`).
- `VITE_AUTH0_CLIENT_ID` (Required): Your Auth0 Single Page Application Client ID (from **Auth0 Dashboard > Applications > Applications**).
- `VITE_AUTH0_AUDIENCE` (Required): The **API Identifier** created under **Auth0 Dashboard > Applications > APIs** (e.g. `https://xxxxx.us.auth0.com/api/v2/0`).
  > **Note:** Do **not** use the SPA Client ID for this value. Using the Client ID or leaving this empty causes Auth0 to issue an opaque/JWE token instead of a signed RS256 JWT, which will cause API calls to fail with `401 Unauthorized`.
- `VITE_AUTH0_REDIRECT_URI` (Optional): Redirect URI configured in Auth0 (defaults to `window.location.origin`, e.g. `https://localhost:5173`).

The app requires login before any page can be used. After login, API requests include an Auth0 bearer token automatically.

## Running

### Development server

```bash
npm run dev
npm run dev -- --host  # listen on LAN and public addresses too
```

Starts a dev server at `http://localhost:5173`. Hot module reloading enabled.

### Production build

```bash
NODE_ENV=production npm run build
```

Outputs static files to `build/` directory. Ready for deployment to any static host.

To preview the production build locally:
```bash
npm run preview
```

## Testing

Web tests live under `test/e2e` and use `playwright` for browser end-to-end checks. They start the web dev server automatically (at `https://127.0.0.1:4173`), but the API must already be running.

### Running the API for the tests

The tests talk to a real API (and database), using the API's mock authentication instead of Auth0. Start the API with `NODE_ENV=test`, and make sure its config has:

- `MOCK_AUTH=true`
- `auth0|e2e-user` in `ALLOWED_USERS`
- `CORS_ALLOWED_ORIGIN=https://127.0.0.1:4173` (or `*`)
- a high `RATE_LIMITING_MAX` (e.g. `100000`), since the tests make lots of requests

For example, from `packages/api`:

```bash
NODE_ENV=test CORS_ALLOWED_ORIGIN=https://127.0.0.1:4173 RATE_LIMITING_MAX=100000 npm start
```

The tests use the API URL from the same `.env` files as the web app (`.env` and `.env.test`); set `VITE_API_BASE_URL` to override it.

### Commands

```bash
npm run test
VITE_API_BASE_URL=http://127.0.0.1:8081 npm run test  # API on a different port
```

### How authentication works in the tests

The tests never talk to Auth0. Before each page loads, they fill in the Auth0 SDK's `localStorage` cache with a fake logged-in user, and add the API's `mock-token` header to the app's API requests. Tests that need a logged-out user use `test.use({ authenticated: false })`.

### Test data

Each test creates its own items (through the API) with titles starting with `E2E-` and a unique ID, and deletes them afterwards. Items left over from an aborted run are deleted when the next run starts.

### Test environment guard

Before tests run, a startup guard calls `GET /items` on the API.

- Empty item list: allowed
- Non-empty item list: allowed only if every returned item (other than leftover `E2E-` test items) has `createdAt` at least one year old
- Otherwise tests abort with:

`Doesn't seem to be running in a test environment, aborting`

This helps prevent accidentally running browser tests against active/non-test data.

## Deploying

After building the production files:

```bash
npm run upload
```

Syncs the build files with S3 and invalidates the Cloudfront distrbution.


## Architecture

- **Pages**
  - `/` — Home: List items with filters (type, label, search, orderBy, count); soft-delete checkbox
  - `/choose` — Choose: GET form to fetch next recommended items by type
  - `/add` — Add Item: Form to create a new item

- **Components**
  - `ItemRow.svelte` — Shared item display + inline edit + soft-delete
  - `api.ts` — Typed API client (getItems, getNextItems, getTypes, getLabels, createItem, updateItem, getIntegrations, sendToSkylight)
  - `integrations.ts` — Store of the API's enabled integrations, plus integration helpers

- **Key features**
  - Soft-delete: checkbox toggles `deletedAt` (item stays visible as crossed-out)
  - Inline edit: "Edit" button switches to form; Save/Cancel
  - Static deployment: no server-side logic
  - Integrations: features for integrations (e.g. "Send to Skylight" for tasks) only appear if the API reports them as enabled. Integrations are configured on the API server; see the API's README.

## API Integration

The app calls the OSCAR API (packages/api). Endpoints used:

- `GET /items` — list items with filters
- `GET /items/next` — get next recommended item(s)
- `GET /types` — fetch item types for choosers
- `GET /labels` — fetch labels for choosers
- `GET /integrations` — fetch the integrations enabled on the server
- `POST /integrations/skylight/chores` — send a task to Skylight (only if the `skylight` integration is enabled)
- `POST /items` — create new item
- `PATCH /items/:id` — update/soft-delete item

All API requests require authentication. If a request receives `401`, the app redirects to `/login`.
