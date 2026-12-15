# Event Ticketing Frontend

React and Vite client for the seat selection, live seat synchronization, purchase, ticket, and QR flow.

## Local setup

```bash
cd frontend
npm ci
npm run dev
```

The Vite development server proxies `/events`, `/guest-sessions`, `/tickets`, `/orders`, `/check-ins`, and `/ws` to `http://127.0.0.1:8001`. Set `VITE_BACKEND_PROXY_TARGET` in `.env.local` when the backend uses another origin or port.

## Commands

```bash
npm run dev
npm test
npm run build
```

## Browser verification

Install the Playwright Chromium browser with `npx playwright install chromium`. Run `npm run test:e2e` to open the staff page in Chromium. This check starts Vite on port 4176 and can run without FastAPI.

For the live reservation test, run FastAPI against a separate seeded PostgreSQL test database. Seats A1 and A2 must be available at Opening Night Concert. Leave port 5173 free and run the following in PowerShell:

```powershell
$env:E2E_SEEDED_INVENTORY = '1'
npm.cmd run test:e2e
Remove-Item Env:E2E_SEEDED_INVENTORY
```

The test uses two isolated guest sessions and checks the live lock and release. It makes no purchases.
To reuse a Vite instance that is already running, set `E2E_BASE_URL` to its address before running the tests. For the live test, ensure the backend allows that origin.

For the staff acceptance check, open `/staff/check-in` on localhost or HTTPS. Use the staff credential provided by the backend operator and a ticket from test inventory. Check the correct event, then rescan the same test ticket to verify the already-used result. A successful check-in consumes that test ticket.

## Source responsibilities

- `components/`: reusable UI elements
- `pages/`: page-level state and workflows
- `services/`: REST API requests
- `websocket/`: live seat status connection

## Integration contract

The frontend preserves backend seat statuses: `AVAILABLE`, `LOCKED`, and `SOLD`. `SELECTED` displays the current draft or the guest's reservation. The draft is sent together when the guest chooses **Reserve seats**.

Serve the frontend and API behind the same origin in production. Add that origin to the backend’s `ALLOWED_ORIGINS` setting. For the local HTTP demo, configure the backend with `SESSION_COOKIE_SECURE=false`. See the [Stage 1 API contract](../docs/contracts/s1.md).
