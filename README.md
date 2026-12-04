# zap

**Zap Pro Connect** — web platform connecting condominium residents (via permanent QR Codes) to Zap Pro operational staff. Backend: Supabase.

Project documentation lives in [`docs/`](docs/) — start with [`docs/PRODUCT_SPECIFICATION.md`](docs/PRODUCT_SPECIFICATION.md) and [`docs/DEVELOPMENT_ROADMAP.md`](docs/DEVELOPMENT_ROADMAP.md).

Database migrations: [`supabase/migrations/`](supabase/migrations/). Local Supabase configuration: [`supabase/config.jsonc`](supabase/config.jsonc).

## Web application (`web/`)

```bash
npx supabase start                    # local Supabase (Docker)
cd web && npm ci
cp .env.example .env.local            # fill with the local URL and publishable key (npx supabase status)
npm run dev                           # http://127.0.0.1:3000
```

Tests: `npm test` (unit), `npx supabase test db` (database, from the repository root),
`npx playwright test` (end-to-end, needs the local stack; see [`docs/AUTHENTICATION.md`](docs/AUTHENTICATION.md#7-testing)).
Authentication and first-administrator setup: [`docs/AUTHENTICATION.md`](docs/AUTHENTICATION.md).
Languages: [`docs/I18N.md`](docs/I18N.md).
