# Drauwper admin: `admin-server` + `admin-portal`

The admin/moderation panel now runs as its own service, separate from the main API server:

| Part | What | Default address |
|---|---|---|
| `admin-server/` | Standalone Express JSON API (own process, shares the MySQL database) | `http://127.0.0.1:4100` |
| `admin-portal/` | React + TypeScript + Tailwind single-page app | `http://localhost:5178` (dev) |

The legacy server-rendered panel (`server/server-admin.js`, mounted at `/admin` on the main server) is untouched and keeps
working until you decide to remove it.

## Running it

```bash
# 1. API
cd admin-server
npm install
npm run make-admin -- you@example.com   # one-time: grant yourself admin (see "Access")
npm start                                # or: npm run dev (auto-restart)

# 2. Portal (dev)
cd admin-portal
npm install
npm run dev                              # proxies /api to the admin server
```

For a single-process deploy, run `npm run build` in `admin-portal/`: if `admin-portal/dist` exists the admin server serves it
(and falls back to `index.html` for client-side routes). Set `ADMIN_SERVE_STATIC=false` to turn that off. If the portal is
hosted elsewhere, build it with `VITE_API_URL=https://admin-api.example.com` and add its origin to `ADMIN_CORS_ORIGINS`.

## Access

Admins are normal Drauwper accounts (same email, password and optional 2FA) that also have an active `admin` row in the
`archiveStaff` table. The same table backs the archive staff portal (`staff-portal/`), where admins can also manage staff.

* Grant: `npm run make-admin -- you@example.com` (revoke with `--revoke`).
* Every request re-checks the role and ban status, so deactivating an admin takes effect immediately.
* Admin tokens are signed with a different secret than normal user tokens (`ADMIN_JWT_SECRET`, or `JWT_SECRET` + `:admin-portal`),
  so a normal user token can never be used as an admin token, and the reverse.
* Login failures return one generic message, and attempts are rate limited per IP + email (10 per 15 minutes).
* This replaces the old shared `ADMIN_SECRET` password; the new server does not use it.

## Configuration (environment variables)

Values are read from `admin-server/.env`, then `server/.env` (shared DB credentials, `JWT_SECRET`, `STRIPE_SECRET_KEY`).

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PORT` | `4100` | Port the admin API listens on |
| `ADMIN_HOST` | `127.0.0.1` | Bind address (use `0.0.0.0` only behind a reverse proxy) |
| `ADMIN_JWT_SECRET` | derived from `JWT_SECRET` | Secret for admin tokens |
| `ADMIN_JWT_EXPIRES_IN` | `8h` | Admin session length |
| `ADMIN_CORS_ORIGINS` | `http://localhost:5178,http://127.0.0.1:5178` | Comma-separated allowed browser origins |
| `ADMIN_SERVE_STATIC` | `true` | Serve `admin-portal/dist` when it exists |
| `ADMIN_LOG_FILE` | (auto) | Override the main server log file shown in Logs |
| `MAIN_SERVER_URL` | `http://localhost:4000` | Base URL for assets stored on the main server (ID documents, uploads) |
| `ADMIN_API_TARGET` | `http://127.0.0.1:4100` | Dev only: where the portal's Vite proxy sends `/api` |

## API conventions

* Public: `GET /api/health`, `POST /api/auth/login` (body `{email, password, code?}`; `{requiresTOTP: true}` means ask for the 2FA code).
* Authenticated: `GET /api/auth/me` and everything under `/api/admin/*` (header `Authorization: Bearer <token>`).
* Routes live in `admin-server/src/routes/{core,moderation,review,payments}.js`; each exports `register(router, ctx)`.
* Legacy path -> new path: page `GET /review/posts` is now JSON `GET /api/admin/review/posts`, and action `POST /api/review/...`
  is now `POST /api/admin/review/...` (same for `/api/moderation`, `/api/db`).

## What changed from the legacy panel

* The main server's in-memory request analytics and recent-log buffer cannot be shared across processes, so they are not
  shown. Logs are read from the main server's log files on disk instead.
* "Clear logs" (which only cleared the in-memory buffer) was dropped.
* The database query runner is stricter: a single `SELECT`, `SHOW`, `DESCRIBE` or `EXPLAIN SELECT` only (no stacked statements,
  `SLEEP`, `INTO OUTFILE`, `FOR UPDATE`), capped at 1000 rows with a 10 s execution limit.
* Health reports "Degraded" when the database is unreachable (legacy always said "Healthy").
* Post detail JSON moved to `GET /api/admin/review/posts/:id` to match the portal route.
* Credit/refund/ban logic is a faithful port. Behaviour was only changed where the legacy code was an injection or crash risk.

## Known issues found during the port (not changed)

* **Notifications are silently failing.** The live `notifications` table has a `relatedDropId` column, but `DB/notifications.sql`,
  the legacy admin panel and the main app all insert into `relatedpostId`. Ban/unban/flag notifications (and likely other
  notifications) fail with `Unknown column 'relatedpostId'`, while the admin UI still says "notified". Fix the table with
  `ALTER TABLE notifications CHANGE relatedDropId relatedpostId varchar(36) DEFAULT NULL;`.
* Redeem "reject" can refund credits twice if the request was already failed; purchase "reject" does not reverse credits for a
  completed purchase.
* Manual account flags record the flagged user as `flaggedBy`; credits edits are absolute and write no wallet ledger row;
  banning has no guard against banning admins; verification review stores `reviewedBy = 'admin'` instead of the real admin.
* Uploaded ID documents are served by the main server's public `/uploads` static route.
* Several GET handlers run `CREATE TABLE`/`ALTER TABLE` bootstraps lazily (kept from the legacy code).

## Tests

```bash
cd admin-server && npm test        # API unit tests (no database needed)
cd admin-portal && npm run build   # typechecks (strict) and builds the portal
```
