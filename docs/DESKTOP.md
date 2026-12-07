# Windows desktop app (Phase 10, Tauri 2)

The desktop app is a **Tauri 2 shell around the same web app** (`web/`, built into `web/dist-desktop` and bundled in the installer), talking to the same Supabase backend. There is no second code base: every screen, rule and permission is the web app's.

| Feature | Implementation |
|---|---|
| Installer | NSIS, per-user install (no admin rights), pt-BR/en/es installer text. WebView2 is downloaded by the installer if missing. |
| Single instance | `tauri-plugin-single-instance`: a second launch focuses the running window |
| Deep links | `zappro://` (`tauri-plugin-deep-link`); see below |
| Native notifications | New unread notifications while the window is not focused (`tauri-plugin-notification`). Web Push is turned off inside the app. |
| Start with Windows | Account menu → "Iniciar com o Windows". **Off by default**, stored on that device only (HKCU Run key), never synced. |
| Updates | Signed (`tauri-plugin-updater`). Account menu → "Verificar atualizações". Active only when the build provides a public key and endpoint. |
| Safe window | Bundled assets only; the same CSP as the website plus Tauri's IPC origin; capabilities limited to the permissions above (`src-tauri/capabilities/default.json`); no remote origin gets IPC; HTML drag-and-drop not intercepted |

## Deep links

`zappro://<screen>?<query>` opens (or focuses) the app on that screen. Only the app's own screens are accepted: `/reset-password`, `/login`, `/forgot-password`, `/admin/…`, `/app/…`. Anything else is ignored (`web/src/desktop/deepLink.ts`, unit-tested).

- **Password recovery from the app:** "Esqueceu a senha?" inside the app asks Supabase to send the link to `zappro://reset-password`. The e-mail button then opens the app, which verifies the one-time token itself.
  - Hosted Supabase → Authentication → URL configuration → **Redirect URLs** must contain `zappro://reset-password`. Otherwise Supabase falls back to the website, which also works.
- Some webmail clients do not open custom schemes. The e-mail also prints the link as text, and the website remains a fallback.
- **Invitations** always open the website (the invitee usually has no app yet).

## Data and updates (what is kept)

| Data | Where | Install / update / uninstall |
|---|---|---|
| All business data (condominiums, users, environments, QR codes, occurrences, history, attachments) | Supabase (server) | Never touched by the desktop app |
| Session, language and theme on this device | WebView2 profile `%LOCALAPPDATA%\com.zappro.connect\EBWebView` | **Kept** by updates and by uninstall |
| Start with Windows | `HKCU\…\Run` | Only changed by the user's toggle |

The identifier `com.zappro.connect` names the data folder. **It must never change**, or installed apps would lose their local data.

## Building

```bash
cd web && npm ci && npm run build:desktop      # → web/dist-desktop (needs the VITE_* values below)
cd ../desktop && npm ci && npx tauri build     # → src-tauri/target/release/bundle/nsis/*.exe
```

Build-time values, set as GitHub variables for `.github/workflows/desktop.yml`:

| Variable | Use |
|---|---|
| `DESKTOP_SUPABASE_URL`, `DESKTOP_SUPABASE_PUBLISHABLE_KEY` | The production project (public values). Without them the installer is a test build that cannot sign in. |
| `PUBLIC_FORM_BASE_URL`, `PUBLIC_APP_URL` | Optional: desktop builds default to the official URL `https://zappro-beige.vercel.app` (DEPLOYMENT.md § 2.5). A desktop origin is never used for QR codes. |
| `SENTRY_DSN_PUBLIC` | Optional monitoring (docs/MONITORING.md) |
| `TAURI_UPDATER_PUBKEY`, `TAURI_UPDATER_ENDPOINT` | Update public key, and the URL of `latest.json` on the download host |
| Secrets `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Update signing key: generated once by the owner with `npx tauri signer generate`, kept offline and in GitHub secrets, **never committed** |

Without the release key, CI generates a **throwaway** key pair for that run only. This proves the signing step; such artifacts must never be published.

**Update integrity:**
- Every update package is signed (minisign: Ed25519 over the BLAKE2b-512 hash of the file). The updater installs nothing whose signature does not verify against the public key built into the app.
- CI checks the same thing independently with `desktop/scripts/verify-update-signature.mjs`:
  - both installers verify against the key embedded in the build;
  - a copy with one byte changed is refused.
- **The private key is the root of trust.** If it is lost, installed apps can never accept a new update; if it leaks, an attacker who also controls the download host could push software. Keep it offline and in GitHub secrets only.

### Code signing (Authenticode): requirements (not configured)

Update signing does **not** sign the installer for Windows. Without Authenticode, SmartScreen shows "Windows protected your PC" on first download, and users must click "More info → Run anyway". Options:

| Option | What it needs | Notes |
|---|---|---|
| **Azure Artifact Signing** (formerly Trusted Signing) | Azure subscription, identity validation of the publisher (individual or organisation), a monthly fee | Recommended where the publisher is eligible: no hardware token, works from GitHub Actions. Eligibility depends on country and entity type; check before relying on it. |
| OV code-signing certificate from a CA | Company or individual validation; since 2023 the key must live on a hardware token or a cloud HSM (e.g. Azure Key Vault, SSL.com eSigner) | SmartScreen reputation builds up with downloads. |
| No signing | — | Works, with the SmartScreen warning; acceptable only for an internal pilot. |

Tauri integration once a signer exists: `bundle.windows.signCommand` in a CI-only config overlay, e.g.
- `trusted-signing-cli -e <endpoint> -a <account> -c <profile> %1` (Artifact Signing), or
- a `relic`/`signtool` command for Key Vault/HSM.

Credentials go in GitHub secrets; nothing is committed. See the [Tauri Windows signing guide](https://v2.tauri.app/distribute/sign/windows/).

### Distribution (not done; needs authorization)

1. Build with production variables and the release key (`desktop.yml`, `workflow_dispatch`).
2. Upload `Zap Pro Connect_<v>_x64-setup.exe`, its `.sig`, and a `latest.json` to an HTTPS host the owner controls (e.g. a GitHub Release of a public repository, or object storage). `latest.json`:
   ```json
   {
     "version": "1.0.1",
     "notes": "…",
     "pub_date": "<ISO date>",
     "platforms": {
       "windows-x86_64": {
         "signature": "<contents of the .sig file>",
         "url": "https://<host>/Zap.Pro.Connect_1.0.1_x64-setup.exe"
       }
     }
   }
   ```
3. Set `TAURI_UPDATER_ENDPOINT` to that `latest.json` URL **before** building the first public version: the endpoint is compiled into the app.
4. Set `VITE_DESKTOP_DOWNLOAD_URL` in Vercel Production to the installer URL. The website then offers the download (Windows desktop browsers only).

## Website download entry

The login screens show "Baixar o aplicativo para Windows" **only** when all of these hold:

1. the website build has `VITE_DESKTOP_DOWNLOAD_URL` set to an `https://` URL of a hosted installer;
2. the browser is Windows desktop (not Android, iPhone, iPad or other mobile);
3. the page is not running inside the app.

Until a signed installer is hosted, leave the variable empty. Then the entry does not exist.

## Verification

- **Windows (real installer, clean `windows-latest` runner)**: `.github/workflows/desktop.yml` builds 1.0.0 and 1.0.1 and runs `desktop/scripts/windows-smoke.ps1`:
  - silent install;
  - uninstall entry, version and `zappro://` registration;
  - launch with an open window (screenshot);
  - start with Windows off by default;
  - a second launch and an OS deep link leave **one** process;
  - upgrade 1.0.0 → 1.0.1 keeps the data marker and the WebView profile, and launches;
  - uninstall removes the program and keeps user data.

  Results and screenshots are attached to each run.
- **Linux (development sanity only, not a Windows test)**: the same shell builds and starts under Xvfb, renders the sign-in screen under the CSP, and enforces single instance. The updater-enabled build starts and produces a signed update package.
- **Update integrity** (Windows CI): both installers' signatures verify against the embedded public key; a tampered package is refused.
- **Not verified:**
  - native notifications on a real Windows desktop session (CI runners have no interactive notification centre);
  - an over-the-air update from a hosted `latest.json` (no host or release key yet);
  - SmartScreen behaviour of an unsigned installer.
