# Demonstration environment (Phase 06.1)

A local, isolated copy of the **real** ZAP PRO | CONNECT app filled with **fictional** data, so
the product owner can try the ADM, Encarregado and Coordenação interfaces, the public QR form,
the dashboard and notifications without any account or production system.

Status: **local only.** No remote preview was created (see §9). Nothing here touches staging or
production: none exists, and the scripts refuse to run against any non-local address.

## 1. Quick start

Requirements on the computer that runs the demo: Docker (running), Node.js 22, this repository
with `npm ci` done in `web/`.

```bash
cd web
npm run demo:reset      # first time: clean local database + demo data, then serves the app
# later:
npm run demo            # starts the stack if needed, seeds only if demo data is missing, serves
```

Open **http://127.0.0.1:3000/demo** in a browser on the same computer.

The first start downloads the Supabase Docker images (several minutes). Seeding takes about one to
two minutes: it goes through the real public form and workflow API, about 70 times.

| Command | What it does |
|---|---|
| `npm run demo` | Starts the local Supabase stack, seeds the demo data if missing, builds the demo app (`dist-demo/`) and serves it on port 3000. `Ctrl+C` stops the web server. |
| `npm run demo -- --lan` | Same, but reachable from another device on the **same private network** (iPad), see §5. |
| `npm run demo -- --port=3100` | Use another port. |
| `npm run demo -- --lan --host=192.168.0.12` | Force the network address to use (if the detected one is wrong). |
| `npm run demo:reset` | **Erases the local database**, applies the migrations, re-seeds the demo data, then serves. Add `-- --no-serve` to only reset. |
| `npm run demo:seed` | Seeds into a running local stack (does nothing if the demo data is already there). |
| `npm run demo:stop` | Stops the local Supabase stack (Docker). Data is kept until the next reset. |

`demo:reset` also erases local E2E test data. That is harmless (the E2E suite re-creates its own
data), but it is the reason the demo runner never resets on its own.

## 2. Role selection

`/demo` (and `/` when signed out) shows the role selection page:

- **ADM**: Helena Duarte (demo).
- **Encarregado**: Joana Prado (demo), assigned to two condominiums.
- **Coordenação**: Marcos Vieira (demo), general coordination (TODOS).

**Entrar como …** signs in with the normal password sign-in, using that dedicated demo account,
and opens that role's normal home screen. It does not take a shortcut around authentication.
The top bar then shows a **DEMO · Trocar perfil** badge that returns to `/demo`, where the current
profile is shown and another role can be chosen (it signs out first).

The same page lists four **public QR forms** (one per demo condominium). They open the real
resident form in a new tab, without login.

## 3. Credentials (demo-only, fictional)

Shared password for every demo account: **`Demo-Zap-2026`**

| Profile | E-mail | Access |
|---|---|---|
| ADM | `adm@demo.zap.test` | Everything an administrator sees (role button) |
| Coordenação (TODOS) | `coordenacao@demo.zap.test` | All four condominiums + dashboard (role button) |
| Encarregado | `encarregado@demo.zap.test` | Jardim Botânico, Vila Serena (role button) |
| Coordenação (restricted) | `patricia@demo.zap.test` | Vila Serena, Parque das Acácias. No dashboard. |
| Encarregado | `diego@demo.zap.test` | Jardim Botânico, Mirante do Lago |
| Encarregado | `rafael@demo.zap.test` | Mirante do Lago |
| Encarregado | `bruno@demo.zap.test` | Parque das Acácias |

The extra accounts can be used on the normal `/login` page, for example to see the restricted
coordinator view. They exist **only** in the local demo database.

- `.test` is a reserved domain, so no e-mail can ever be delivered to these addresses.
- The password protects nothing real. It is also shown on the demo page, so the owner can sign in
  by hand on another device.

## 4. Demo data

All of it is created by `web/scripts/demo.mjs`, through the same paths the product uses:

- condominiums and structures via `admin_create_condominium`;
- submissions via the `public-form` Edge Function, with real photo and video uploads;
- workflow via the occurrence RPCs as the demo encarregados and coordinators;
- staff evidence via `occurrence-media`.

Every name and address is fictional and marked **(DEMO)** or **(demo)**.

| Condominium | Structure | Environments (QR Codes labelled DEMO) |
|---|---|---|
| Residencial Jardim Botânico (DEMO) | 2 garages, TÉRREO, 12 floors, Rooftop (leisure) | Portaria, Hall social, Elevador social, Corredor do 7º andar, Garagem G1, Garagem G2, Piscina |
| Condomínio Vila Serena (DEMO) | TÉRREO, 4 floors, Área de lazer (leisure) | Portaria, Corredor do 2º andar, Playground, Churrasqueira, Salão de festas |
| Edifício Mirante do Lago (DEMO) | 3 garages, TÉRREO, 20 floors, Mezanino (leisure) | Hall de entrada, Elevador de serviço, Academia, Corredor do 15º andar, Garagem G3 |
| Residencial Parque das Acácias (DEMO) | Garage, TÉRREO, Clube (leisure) | Portaria, Quadra poliesportiva, Espaço pet, Bicicletário, Garagem coberta |

Since Phase 08 garages are always below TÉRREO (GARAGEM -1, -2…) and leisure areas are
independent levels with their own order (no number). Every environment has a parent level and
is shown as "LEVEL → ENVIRONMENT" (e.g. "ÁREA DE LAZER → Playground" is listed as
"Área de lazer → Playground").

**Submissions.** 70 in total:

- all four categories;
- short and long observations, and some with no observation;
- resident photos, and one video.

**Workflow stages.** Every stage appears, from new submissions to closed ones, including:

- staff observations and staff completion evidence;
- closures, reopenings and re-closures;
- six different staff members in the histories.

**Dates.** History dates are spread over the last ~60 days, so the dashboard has a real volume
curve and age bands.

**Notifications.** Created by the normal triggers. Those older than two days are marked as read.

The data is deterministic: every `demo:reset` produces the same demo (protocols and QR tokens are
random).

**Featured items** (today), useful for a walkthrough:

- the long observation at *Corredor do 7º andar* (Jardim Botânico, two photos, in execution with
  a staff observation);
- the Playground item with a video (Vila Serena, awaiting validation);
- a compliment for the Quadra (Parque das Acácias, closed with evidence).

## 5. iPad or another device

1. Put the computer and the iPad on the **same trusted private Wi-Fi** (home or office), not a
   public network.
2. On the computer, run `npm run demo -- --lan`. It prints an address such as
   `http://192.168.0.12:3000/demo`.
3. Open that address in Safari on the iPad.
4. If it does not load, allow incoming connections for Node.js and Docker on ports **3000** and
   **54321** in the computer's firewall.

In this mode the web server and the local Supabase API answer on the private network. Everyone on
that Wi-Fi who knows the address can open the demo, which is why it must only be used on a trusted
network and stopped afterwards (`Ctrl+C`, then `npm run demo:stop`). The app refuses to run in demo
mode against any public address.

Over plain `http://` on a LAN address, browsers do not enable Service Workers. **Web Push** is
therefore unavailable on the iPad in this mode. The bell and the in-app notification centre still
work.

## 6. Isolation and security

- **Separate environment.** Only the local Docker database is written to. Every script refuses a
  Supabase URL that is not localhost or a private address (`isLocalOrPrivateUrl`, the same rule
  as the app). No hosted project exists or is contacted.
- **Nothing in production behaviour changed.** No change to authentication, RLS, grants,
  permissions or business rules. Demo accounts sign in with the normal password flow and get
  exactly the rights of their role.
- **Demo mode is compiled in only for the demo build.** It needs `VITE_DEMO_MODE=true`, which only
  the runner sets in `web/.env.demo.local` (gitignored). In a normal build `__DEMO_BUILD__` is the
  constant `false`, and none of the following is in the bundle:
  - the demo page;
  - the role buttons;
  - the demo badge;
  - the demo account list;
  - the password.

  `npm run check:demo` (CI) verifies this. Even a demo build stays inactive unless its Supabase URL
  is local or private.
- **No privileged key in the app.** The runner reads the local service key from
  `supabase status` and uses it only inside its own process (to create the demo users and insert
  environments). It is never written to a file or into the build. The demo build receives public
  values only (URL, publishable key, demo password, demo QR tokens). The demo bundle passes the
  same secret scan as production.
- **No account management in the demo.** The following are disabled in demo mode, with a
  clear "not available in the demonstration" panel or badge:
  - inviting people;
  - staff details (suspend, role, password, invitations);
  - assigning or removing condominium team members.

  This is a demo-scope restriction in the interface. The real server rules are unchanged, and the
  data is local only.
- **Allowed demo actions.** Everything else works on demo data: assume or advance occurrences,
  observations, evidence, CIENTE/validation/reopen, condominium structure, environments, QR Codes,
  and public form submissions. All of it stays in the local database and is undone by
  `npm run demo:reset`.

## 7. Dashboard in the demo

The dashboard shows exactly three indicators: **MANIFESTAÇÕES RECEBIDAS**, **EM ABERTO** and
**ENCERRADAS**.

- Received = Em aberto + Encerradas.
- A reopened occurrence counts as open again and is never counted twice.

Intermediate states remain available through the "Situação atual" filter, the tables and the
workflow screens. Definitions: [DASHBOARD.md](DASHBOARD.md) §2.2.

The demo tests compare the three numbers with the database for each demo condominium.

## 8. Tests

- `npm run test:e2e:demo` (`playwright.demo.config.ts`) builds and serves the demo on port 3100,
  seeding if needed, then checks:
  - the role selection and the correct interface per role;
  - the badge back to `/demo`;
  - the encarregado's scope;
  - that account management is blocked;
  - data isolation, and that no secret reaches the build;
  - the variety of the data;
  - the three indicators against the database, and the three labels in pt-BR, en and es;
  - the open/closed filters, detail navigation and the notification centre;
  - a real public form submission;
  - no horizontal overflow on iPad (portrait and landscape) and on a phone.
- **CI isolation (Phase 08):** in GitHub Actions the demo suite runs after
  `npm run demo:reset -- --no-serve`, which resets the throwaway CI database to the demo data
  only, so records left by the main suite cannot affect it. Locally nothing is reset: the demo
  tests compare with the exact demo records in the database and never delete developer data.
- `e2e/demo-guard.spec.ts` (main suite) checks the normal build:
  - `/` goes to `/login`;
  - `/demo` is "Página não encontrada";
  - there is no demo link or badge;
  - account management is unchanged.
- `npm run check:demo` checks that the production bundle has no demo code.
- Unit tests check that the role buttons match the seeded accounts and that the app and the seed
  use the same host rule.
- Screenshots: `CAPTURE_SCREENSHOTS=1 npx playwright test -c playwright.demo.config.ts
  screenshots-demo`, saved in [`screenshots/phase-06.1/`](screenshots/phase-06.1/).

## 9. Remote preview: not created

No secure remote preview exists:

- the repository has no linked hosting or staging project;
- creating one needs the owner's accounts and decisions D-02 (hosting) and D-03 (Supabase project)
  in [PRODUCTION_READINESS.md](PRODUCTION_READINESS.md);
- a public tunnel to this local demo would expose an administrative interface with a published
  password to the internet, which this phase forbids.

Options, each needing **owner approval**:

1. **Staging (recommended).** A free-tier Supabase project and a preview deploy on the chosen host,
   created with the owner's accounts. The demo seed is then adapted to run there **once**, from a
   trusted machine. Today it refuses non-local URLs on purpose.
2. **Access-controlled tunnel.** A tunnel from the demo computer, put behind an identity check
   (for example a zero-trust access policy limited to the owner's e-mail). This needs an account
   with the tunnel provider and the owner's decision.

Until then, the local demo with `--lan` is the way to test on an iPad.

## 10. Limitations

- **Local only.** The demo computer must stay on while it is used.
- Web Push is unavailable over a LAN address (no HTTPS). The in-app notifications work.
- Account-management screens are disabled by design.
- Video duration is checked in the browser only (unchanged, see PRODUCTION_READINESS §3).
- Seeded histories are back-dated by a local housekeeping step. The live actions you take during
  the demo get the current time.
- The demo data shares the local database with the developer's E2E data unless `demo:reset` was
  run.

## 11. Shutting down

1. Press `Ctrl+C` in the terminal running `npm run demo` (stops the web server).
2. Run `npm run demo:stop` (stops the Docker containers; data is kept).
3. Optional: run `npx -y supabase@3.5.0 stop --no-backup` from the repository root to also delete
   the local data volumes.
