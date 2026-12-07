# Zap Pro Connect — QR Code System

> Status:
> - **Phase 03:** QR Code administration (environments, QR Codes, labels, download, share).
> - **Phase 04:** the **one fixed resident form** at `/q/<token>`, anonymous submissions,
>   attachments, protocol and abuse protection.
> - **Phase 05/06 (not implemented):** what happens after a submission (occurrences,
>   workflows, dashboards, notifications).
>
> Confirmed rules: BR-07, BR-08, BR-34..BR-40, BR-57, BR-59, BR-63..BR-70
> ([BUSINESS_RULES.md](BUSINESS_RULES.md)).
>
> **No production domain yet (deferred decision D-01).** No production QR Code, printed material
> or permanent URL may be produced or assumed before that decision, which belongs to the final
> deployment phase.
>
> Tables: `environments`, `condominium_levels`, `qr_codes`, `manifestations`,
> `manifestation_attachments`, plus private technical tables
> ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)).

## 1. Concepts

```
Condominium ──► Level (TÉRREO, floors, garages, leisure areas) — optional for an environment
     │                         ▲
     └──► Environment ─────────┘   ◄── QR Code (permanent token) ──► one fixed form
```

| Concept | Identity | What can change |
|---|---|---|
| **Environment** | `environments.id` | Name, location, resident guidance, order, building level and active flag. It never moves to another condominium (enforced by a trigger). |
| **QR Code** | `qr_codes.public_token` (printed) | Label and active flag. Token, condominium and environment are **immutable** (enforced by a trigger). |
| **Form** | — | There is only one, fixed form. It is not stored and not configurable. |

**Templates are retired (Phase 04, A1).** In Phase 03 each QR Code pointed to a reusable,
versioned template. Phase 04 replaces that with one fixed form for every QR Code. Nothing was
deleted:

- `qr_templates`, `qr_template_versions` and `qr_template_environments` stay as **read-only
  history**.
- QR Codes created before Phase 04 keep their identifiers and their historical
  `template_id` / `template_version_id`. Those values are frozen.
- New QR Codes have no template.
- The template RPCs and writes are revoked for every API role.

[TEMPLATE_VERSIONING.md](TEMPLATE_VERSIONING.md) is kept only as a historical record.

## 2. Permanent QR identity (BR-08, BR-59) — **implemented**

**URL and token**
- The QR Code encodes `<PUBLIC_FORM_BASE_URL>/q/<public_token>`.
  - The base URL comes from the frontend setting `VITE_PUBLIC_FORM_BASE_URL`.
  - Production value, decided: **`https://zappro-beige.vercel.app`** (`web/src/config/officialUrl.ts`). It is the default of Vercel production builds and of the Windows app; previews get no default and cannot generate QR codes. Details in DEPLOYMENT.md § 2.5.
  - Only in development and local demo builds does an empty value fall back to the app's own origin (`http://127.0.0.1:3000`), with the TEST band on the label.
- The database generates `public_token` (`private.new_qr_token()`):
  - a UUIDv4 (122 random bits) encoded as URL-safe base64 without padding;
  - exactly 22 characters `[A-Za-z0-9_-]` (check constraint);
  - unique and not derived from any id.
- **QR Codes never expire** (Phase 04 requirement). A QR Code stops working only while it, its
  environment or its condominium is deactivated. It works again once reactivated (E2E-tested).

**Immutability**
- Token, condominium and environment cannot change, not even for administrators
  (`qr_codes_guard`).
- Renaming the environment, changing its level or changing the label never changes the token.
  Downloading again produces exactly the same code (E2E-tested by decoding the PNG).

**Lifecycle and access**
- An environment may have several active QR Codes.
- QR Codes can only be created for an active environment of an active condominium.
- QR Codes are never deleted (no DELETE grant). They are deactivated with an optional reason and
  can be reactivated.
- Only ADM can read the `qr_codes` table. Residents never read it: the public form gets what it
  needs through the server function (§ 5).
- The QR Code detail page has an **"Abrir formulário"** link that opens the public form for that
  token.

**Before production (D-01, BR-40)**
- The production domain is chosen in the final deployment phase.
- Until then every label carries a visible "TESTE — NÃO USAR EM CONDOMÍNIO REAL" banner.
- Tokens created in development databases must never be reused in production.

### 2.1 Token security

| Threat | Mitigation |
|---|---|
| Enumeration of condominiums or environments | Tokens are random and sparse (2¹²² space). `anon` cannot read `qr_codes`. The public function gives the same `unavailable` answer for malformed, unknown and inactive tokens, and is rate-limited. |
| Leaking internal ids | The URL contains only the token. Public responses never include internal ids (E2E-tested). |
| Abuse by someone who has seen the sticker | The token identifies a place; it is not a secret. Rate limits apply per sender and per QR Code, and ADM can deactivate a QR Code instantly. |
| Forged submissions to other environments | The server derives condominium, environment and level **from the token only**. Ids sent by the browser are ignored (E2E-tested). |

## 3. The fixed resident form (A1, BR-35..BR-37, BR-63) — **implemented**

Every QR Code opens the same form. Only the place differs:

| Part | Content | Source |
|---|---|---|
| Header | Kicker "Formulário público", title "Sugestões, elogios e solicitações", condominium name, environment name and its level (e.g. "Garagem — bloco A · GARAGEM -1"). | Owner decision, Phase 04. Place resolved server-side. |
| Anonymity box | **Phase 06:** one orange box — "Você não precisa se identificar" + three short lines (no name/phone/apartment asked; describe what you saw, a photo helps; avoid personal data in the text). | Owner decision 2.2 (BR-82). It encourages anonymity without promising that no technical data is processed. |
| Guidance | **Removed in Phase 05** (owner brief: no contextual tips). The form shows no generic tips, level tips or environment guidance; the stored `resident_guidance` values are kept but not shown. Each category keeps its short explanatory hint. | — |
| Category (**required**) | The four fixed categories (BR-35). They cannot be modified. | `manifestation_category` enum and `public.manifestation_categories()`. |
| Observation (optional) | Free text, up to `max_observation_chars` (default 2000). Placeholder adapted to the chosen category. | — |
| Photo / video (optional) | The form states that attachments are optional (§ 7). | — |

The form has no identification fields, no login and no protocol lookup.

Interface text is available in **pt-BR (default), en and es** through the typed i18n
dictionaries (language selector in the header). The four category labels are the official
Portuguese labels, shown without hints (Phase 06, BR-63).

## 4. Building levels (A2)

Condominiums have a building structure: exactly one TÉRREO, floors, garages and leisure areas.
The editor and its rules are described in [CONDOMINIUM_MANAGEMENT.md](CONDOMINIUM_MANAGEMENT.md#2-building-structure).

- Every environment sits on exactly one level (Phase 08; "Todo o condomínio" removed). Lists,
  the QR detail and the public form show **LEVEL → ENVIRONMENT**.
- A printed label shows the location at print time. If the structure changes later (e.g. floors
  reordered), the token still points to the same environment, but an old print may show an
  outdated level label: reprint when that matters.
- The level is shown on the form and saved with every submission as a snapshot (kind, number,
  name), so later renumbering does not rewrite history.
- A level that still has active environments cannot be removed.

## 5. Public flow — **implemented (Phase 04)**

```
Resident scans → GET /q/<token>
  The SPA loads only the public bundle: no supabase-js, no session, public key only.

  → GET  functions/v1/public-form?token=…
         rate check (resolve) → public_form_resolve(token)
      ← { form: { condominium, environment, level, categories, limits } }   (no guidance since Phase 05)
        or 404 { error: "unavailable" }

  → for each chosen file:
      POST functions/v1/public-form { action:"upload", token, kind, mime, size, name }
         rate check (upload) → validate kind / MIME / extension / size (DB settings)
         → slot in private.public_upload_slots
         → single-use signed upload URL
      ← { upload_id, upload_url }
      PUT <upload_url>   (the file goes straight to the PRIVATE bucket; x-upsert false)

  → POST functions/v1/public-form { action:"submit", token, category, observation?,
                                    submission_key (uuid), attachments: [upload_id…] }
         same submission_key already stored for this QR Code → same protocol (duplicate:true)
         rate check (submit)
         for each attachment: slot belongs to this QR Code and is unused;
           read the first bytes and the real size of the object;
           the file signature must match the declared type, otherwise the object is deleted
           and the request refused (attachment_invalid)
         public_form_submit(...) → protocol, manifestation, attachment rows (one transaction)
      ← { protocol: "ZP-YYMM-XXXXXX", duplicate:false }
  → confirmation screen with the protocol (copy button, date and time, "send another")
```

Implementation notes:
- **Edge Function** `supabase/functions/public-form`, with `verify_jwt = false`. Every request is
  validated inside the function. The service-role key is provided by the platform and never
  leaves the function.
- **Database functions:** `public.public_form_*`, `security definer`, executable by
  `service_role` only (`anon` gets 401/404, E2E-tested).
- **Errors:** stable codes only, never database messages or stack traces:

  | Code | HTTP |
  |---|---|
  | `unavailable` | 404 |
  | `invalid` | 422 |
  | `malformed` | 400 |
  | `rate_limited` | 429 |
  | `conflict` | 409 |
  | `attachment_invalid`, `attachment_missing` (with `upload_id`) | 422 |
  | `payload_too_large` | 413 (JSON body > 16 KiB) |
  | `method_not_allowed` | 405 |
  | `temporarily_unavailable` | 503 |

- **Usable after a failed upload:** the failed item shows "Tentar de novo" and "Remover". When an
  attachment is refused at submission, only that item is marked; the resident can remove it and
  send without it (E2E-tested).
- **Protocol** (BR-38): `ZP-YYMM-XXXXXX`, six random characters from an alphabet without
  ambiguous characters (`2-9A-HJ-NP-Z`). Unique (constraint, with retry). It is not sequential,
  so it reveals no volume.
- **Idempotency:** each form instance generates a random `submission_key`. Retrying the same
  submission returns the same protocol without creating a new row. The same key on another QR
  Code is refused (`conflict`), so a key cannot be used to read someone else's protocol.
- **No workflows yet.** Occurrences, assignment, status, dashboards and push notifications are
  Phases 05/06. Phase 04 stores the manifestation only.

## 6. Abuse prevention (BR-23, BR-66) — **implemented**

**Rate limits** (`private.public_form_settings`, configurable):

| Action | Default limit |
|---|---|
| Resolve | 60 per sender per minute |
| Upload | 30 per sender per 10 minutes |
| Submit | 5 per sender per 10 minutes and 30 per day |
| Submit, per QR Code | 30 per 10 minutes |

**How the sender is identified.** The sender is a **keyed hash** of the client address: an HMAC
with a random pepper that never leaves the database. The ledger holds no QR Code and no
manifestation link, so submissions stay anonymous, and it is purged after 2 days.

**Where the address comes from.** By default it is the *last* `X-Forwarded-For` entry, which the
trusted gateway appends, so a forged header cannot bypass the limit (E2E-tested). The source is
configurable with the function variable `PUBLIC_FORM_CLIENT_IP`:

| Value | Address used |
|---|---|
| `xff-right` (default) | Last `X-Forwarded-For` entry |
| `xff-left` | First `X-Forwarded-For` entry |
| A header name | That header |

**This must be verified on the hosted project before production (D-04).**

**Other protections**
- **Duplicates:** see idempotency in § 5. The submit button is disabled while sending.
- **Validation:** category in the fixed list, observation length, UUID formats, at most 12
  attachment ids, a JSON object body of at most 16 KiB.

## 7. Attachments (BR-37, BR-64, BR-65) — **implemented**

Owner answer: "Up to 5 photos - larger videos." **Interpretation applied** (all values
configurable in `private.public_form_settings`):

| Limit | Default |
|---|---|
| Photos per submission | 5 |
| Photo size | 10 MB each (JPEG, PNG, WEBP, HEIC/HEIF) |
| Videos per submission | 1 |
| Video size | 50 MB = 52,428,800 bytes (MP4, MOV, WEBM); the Supabase Free plan's upload limit |
| Video duration | 120 s, **checked in the browser only** |
| Unused upload slots | Removed after 24 h, together with their files |

**Checks in order**
1. **Browser** (convenience only): extension and MIME type agree, size, video duration.
2. **Server, before issuing a slot:** kind, MIME type, extension and declared size.
3. **Storage bucket:** `file_size_limit` 50 MB and an allowed MIME list (and the project's global upload limit, 50 MB).
4. **Server, before storing the submission:** the real size and **file signature** of the
   uploaded object (`supabase/functions/_shared/fileSignature.ts`, unit-tested). SVG, HTML,
   scripts and any other content are refused even when renamed `.jpg` (E2E-tested).

**Storage**
- Files live in the **private** bucket `manifestation-attachments`. It has no `storage.objects`
  policy, so there is no public URL and no anonymous or staff download (E2E-tested). Staff
  viewing comes with the Phase 05 workflow.
- Signed upload URLs are single-use: a second PUT cannot overwrite the file.
- Abandoned uploads are cleaned up by the function itself, opportunistically on later upload
  requests, so no scheduler is needed.
- Stored files are kept until the retention decision (Phase 06).

## 8. QR Code generation, download and sharing — **implemented (Phase 03)**

- Rendered in the browser (`web/src/lib/qr.ts`) with `qrcode-generator` (MIT, no dependencies,
  no network): error-correction level **M**, 4-module quiet zone. No external QR service.
- **Label** (480 × 680 SVG):
  - content: orange "TESTE" banner, product name, QR, environment name, condominium, optional
    location, instruction text and the URL in small print;
  - text in pt-BR (the residents' language) whatever the administrator's interface language;
  - all text XML-escaped.
- **Downloads:**
  - SVG (vector, for print shops) and PNG (960 × 1360 px, rendered from the same SVG);
  - file name `qr-<environment-slug>-<first 8 token chars>.<ext>`.
- **Share:** the device's native share sheet with the PNG (Web Share API level 2). Falls back to
  sharing the URL, then to copying it.
- **Production printing** happens only after D-01.

## 8a. QR Codes list and batch generation — **implemented (editor reorganisation)**

- **Grouped list.** The QR Codes list (condominium tab and the global page) groups every code
  under its environment's real parent level (condominium + level, in the editor's order), each
  group collapsible, with its number of codes; "Recolher todos / Expandir todos". Search and the
  active / inactive / all filter apply inside the groups. A code appears in exactly one group;
  codes of an environment whose level was removed are grouped under "nível removido".
- **Batch generation ("Gerar em lote").** A checklist of the condominium's active environments,
  grouped by level, with "Selecionar todos" and "Limpar seleção". Environments that already have
  an active QR Code are marked "já tem QR Code ativo" and cannot be selected. One call,
  `admin_generate_qr_codes(environment_ids)`, returns one row per environment: `created`,
  `existing` (another code became active meanwhile: nothing created) or `failed` (with its
  SQLSTATE; "Tentar novamente os que falharam" retries only those). Each environment is handled
  in its own subtransaction under a per-environment advisory lock, so two concurrent batches
  never both create a code. Tokens, condominium and permanent URL follow exactly the same rules
  as a single code (same table, guard, grants and audit trigger; security invoker).
- **With a new environment.** "+ Ambiente" in the Estrutura tab can create the first QR Code
  together with the environment (`admin_create_environment(..., p_with_qr => true)`): both or
  neither.
- **One active QR Code per environment** (database: partial unique index
  `qr_codes_one_active_per_environment`). The single "Gerar QR Code" dialog marks and disables
  environments that already have an active code; any second active code — single creation,
  batch, re-activation of an old code, concurrent requests — is refused by the database
  (`23505`) with "Este ambiente já possui um QR Code ativo. O QR Code existente foi mantido sem
  alterações." (the batch reports it as `existing`). Inactive codes are kept as history; once
  the active code is deactivated a new one may be generated.

## 9. Open questions and deferred items

- D-01: production domain.
- D-04: confirm the client-address source on the hosted project.
- Phase 05: whether every category creates an occurrence (Q-P14), and staff access to
  submissions and attachments in the interface.
- Phase 06: retention of attachments and of manifestations; push notifications.
- Whether supervisors and coordinators may view or print QR Codes (ADM only so far).
- Whether the printable label should exist in other languages (pt-BR only).
- Server-side video duration check (needs media parsing; browser-only for now).
