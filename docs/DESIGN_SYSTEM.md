# Zap Pro Connect — Design System

> Status: **direction confirmed** (Phase 01.1); **tokens and the base components of the
> authenticated shell and sign-in screens implemented** in Phase 02 (`web/src/styles/`). Screenshots:
> [`docs/screenshots/phase-02/`](screenshots/phase-02/).
> The visual direction in [PRODUCT_SPECIFICATION.md § 7](PRODUCT_SPECIFICATION.md#7-visual-identity-and-design-direction-confirmed--phase-011)
> is confirmed by the owner. The concrete token values, mappings and component rules below are
> **[RECOMMENDED]**: they implement that direction and may be adjusted during Phase 02, with owner
> review through real screenshots. Any change to the *direction* itself needs owner approval.

## 1. Principles

1. **Neutral first.** Off-white, grays and near-black make up almost every pixel. Colour carries meaning.
2. **Accents are small.** Orange and green (and, sparingly, a few others) appear in badges, dots,
   icons, thin indicators, primary buttons and counters. They are never large background areas.
3. **Clarity over decoration.** No gradients, decorative illustrations, heavy shadows,
   glassmorphism or ornamental borders. Every element must help someone read or act.
4. **Operational efficiency.** Dense enough for daily work, with clear hierarchy, predictable
   placement and few clicks for frequent actions.
5. **One identity, two layouts.** The resident form and the staff platform share tokens, typography
   and components. Their layouts differ: the resident form is a single-column, mobile-first flow;
   the staff app is a navigation-based workspace.
6. **Not a generic admin template.** No placeholder widgets, decorative charts or unused panels.

## 2. Colour tokens [RECOMMENDED values]

Contrast ratios below were computed against the WCAG 2.x formula during Phase 01.1. Target:
**≥ 4.5:1** for text and **≥ 3:1** for UI boundaries and icons.

### 2.1 Neutrals

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--color-bg` | `#FAFAF7` | App background (off-white) | — |
| `--color-surface` | `#FFFFFF` | Cards, tables, form fields, dialogs | — |
| `--color-surface-muted` | `#F2F2EE` | Secondary backgrounds, table header, hover | — |
| `--color-border` | `#E3E3DE` | Dividers, card borders (decorative) | — |
| `--color-border-strong` | `#8A8A84` | Input borders, focusable control outlines | 3.32 on bg |
| `--color-text` | `#1C1C1A` | Primary text (near-black) | 16.3 on bg |
| `--color-text-secondary` | `#5C5C57` | Secondary text, labels | 6.4 on bg |
| `--color-text-tertiary` | `#6B6B65` | Meta information (timestamps, hints) | 5.1 on bg |

### 2.2 Accents

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--color-orange-600` | `#C2410C` | **Primary action** background (white text), orange text | 5.18 white-on; 4.95 on bg |
| `--color-orange-500` | `#EA580C` | Small indicators, dots, icons only (not for white text) | — |
| `--color-orange-50` | `#FFF4ED` | Badge background (with orange-600 text) | 4.79 |
| `--color-green-700` | `#15803D` | Success/completed text, confirmation button | 5.02 white-on; 4.80 on bg |
| `--color-green-50` | `#EEF9F1` | Badge background (with green-700 text) | 4.65 |
| `--color-blue-700` / `-50` | `#1D4ED8` / `#EEF3FE` | Sparing: informational / in-progress states | 6.03 |
| `--color-red-700` / `-50` | `#B91C1C` / `#FDEFEF` | Sparing: errors, destructive actions, reopened marker | 5.78 |
| `--color-violet-700` / `-50` | `#6D28D9` / `#F4F0FE` | Sparing: one category only (see § 4.2) | 6.34 |
| `--color-focus` | `#C2410C` | 2 px focus ring with 2 px offset | — |

Avoid: white text on `#EA580C` (3.56:1) or on light green (`#16A34A` gives 3.30:1). Both fail AA for normal text.

## 3. Typography

- Font stack: `Arial, "Helvetica Neue", Helvetica, "Liberation Sans", sans-serif`.
  These are system fonts: no web-font download, no extra dependency.
- Scale (rem at 16 px base): 12 / 14 / **16 (body)** / 18 / 20 / 24 / 30. Mobile body is never below 16 px,
  which also prevents iOS zooming into form fields.
- Weights: 400 regular, 700 bold only.
- Line height 1.5 for body and 1.25 for headings. Normal letter spacing. Sentence-case headings.
- Status and category labels may keep their official uppercase wording (e.g. `CONCLUSÃO VALIDADA`)
  in small badges with normal letter spacing.

## 4. Meaningful colour mapping [RECOMMENDED]

Colour is never the only signal: every status and category also shows its text label (and an icon
for categories).

### 4.1 Occurrence statuses

| Meaning | Supervisor flow | Coordinator flow | Colour |
|---|---|---|---|
| Waiting for someone to act | NOTIFICADO | NOTIFICADO | Orange (badge orange-50 / orange-600) |
| Taken / acknowledged | ASSUMIDO | CIENTE | Neutral (`--color-surface-muted` background / `--color-text-secondary` text) |
| Work ongoing | EXECUÇÃO | MONITORAMENTO | Blue (blue-50 / blue-700) |
| Final state reached | CONCLUÍDO | CONCLUSÃO VALIDADA | Green (green-50 / green-700) |
| Occurrence closed | — | — | Green, solid small dot |
| Reopened (marker on history and list) | — | — | Red outline badge |

### 4.2 Manifestation categories

| Category | Accent | Icon idea |
|---|---|---|
| SOLICITAR REFORÇO NA LIMPEZA | Orange | broom / sparkle |
| SOLICITAR ATENÇÃO NA ZELADORIA | Blue | wrench |
| SUGERIR UMA MELHORIA | Violet | lightbulb |
| REGISTRAR UM ELOGIO | Green | thumbs-up / heart |

Categories appear as a small coloured dot or icon next to the label, never as full coloured cards.

## 5. Layout, spacing and elevation

- Spacing scale (px): 4, 8, 12, 16, 24, 32, 48. Card padding 16 on mobile and 24 on desktop.
- Radius: 6 px for controls and 8 px for cards. No pill-shaped large containers.
- Borders over shadows. One subtle shadow is allowed for overlays only
  (`0 1px 2px rgb(0 0 0 / 0.06), 0 4px 12px rgb(0 0 0 / 0.06)`).
- Breakpoints: mobile < 640, tablet 640–1023, desktop ≥ 1024. Mobile-first CSS.
- Touch targets ≥ 44 × 44 px.
- Staff app: top bar (56 px) plus a persistent side navigation (256 px) from 1024 px. Below
  1024 px the side navigation becomes a **drawer** opened from the top-bar menu button (decided in
  Phase 02: the navigation has more entries than a bottom bar holds well). Below 480 px the top bar
  shows only the logo mark. Content max width 1280 px. Unavailable modules appear as disabled
  items with a short "coming soon" badge.
- Resident form: single column, max width about 480 px, centred. The four categories are large
  tappable options. Observation and attachment are optional. One clear primary button. The
  confirmation screen shows the protocol.

## 6. Components

Implemented in Phase 02: button (primary, secondary, ghost, icon), text/password input with
show/hide, field label/hint/error, alert (error, info, success), card, badge, dropdown menu
(language selector, account menu), spinner and full-page states, access-denied / not-found pages,
side navigation with drawer. Planned:
Button (primary orange-600 / secondary neutral outline / destructive red / ghost), input,
textarea, select, file picker (photo/video), status badge, category tag, card, table with
responsive card fallback on mobile, tabs, dialog, toast, empty state, notification bell with
counter (orange), pagination, timeline (occurrence history).

## 6a. Dark mode (Phase 10)

- **Choice:** System (default), Light or Dark. It is set in the top bar (`ThemeSelector`, also on the sign-in screens) and is a **device preference** in `localStorage` `zpc.theme`. "System" removes the key, and is never written to the database.
- **Mechanism:** `src/styles/tokens.css` defines light values on `:root`. Dark overrides only the colour tokens, in two identical blocks: `:root[data-theme='dark']` (explicit) and `@media (prefers-color-scheme: dark) { :root:not([data-theme]) }` (System). `main.tsx` applies the saved choice before the first render, so there is no flash and no inline script (the CSP forbids one).
- **Semantic tokens:**
  - plain accents (`--color-orange-600`, `--color-green-700`…) are **text/icon** colours, lighter in dark;
  - `--color-*-solid` are **filled** surfaces carrying `--color-on-solid` white text;
  - `--color-inverse-*` is the selected-segment chip;
  - `--color-scrim` is the drawer and dialog backdrop.

  No component uses a hex value; only `tokens.css` does.
- **WCAG AA:** `npm run check:contrast` (CI) computes 78 token pairs in both themes: text 4.5:1; focus ring, control borders and solid fills 3:1.
- **QR label:** never themed. `lib/qr.ts` draws it black modules on white, with no gradients, so the downloaded PNG/SVG and the print are identical in every theme (tested in `e2e/phase10-theme.spec.ts`).
- **Screenshots:** `docs/screenshots/phase-10/theme-{light,dark,system-dark-os}-*.png` (`CAPTURE_SCREENSHOTS=1`).

## 7. Implementation guidance [RECOMMENDED]

- Tokens are implemented as **CSS custom properties** in one file (e.g. `src/styles/tokens.css`).
  This is the single source of truth.
- **No UI component library** is planned. Components are built in-house on top of the tokens so
  the result does not look like a generic template.
- Any styling dependency (e.g. Tailwind CSS, mapped to the tokens) or icon dependency (e.g. a
  tree-shakable SVG icon set) must be justified in the Phase 02 report and kept minimal. Neither
  is approved yet.
- Accessibility: visible focus, semantic HTML, labels on all inputs, `prefers-reduced-motion`
  respected, no colour-only meaning.
- Visual conformance to this document is verified through **real screenshots** of the running
  app (see [DEVELOPMENT_ROADMAP.md § Visual review workflow](DEVELOPMENT_ROADMAP.md#visual-review-workflow)).
