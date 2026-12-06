# @ubay/brand

Design tokens, CSS primitives and logo for **Ubay Wallet** (testnet-only prototype; DEMOUSD has no value).
Spec: [`docs/design/PRODUCT_DESIGN.md`](../../docs/design/PRODUCT_DESIGN.md) · QA: [`docs/design/DESIGN_QA_CHECKLIST.md`](../../docs/design/DESIGN_QA_CHECKLIST.md)

## Install (workspace)

```jsonc
// apps/<app>/package.json
"dependencies": { "@ubay/brand": "workspace:*" }
```

## Usage

```ts
// main.tsx — order matters: tokens first, then base, then app CSS
import '@ubay/brand/tokens.css';
import '@ubay/brand/base.css';
import './app.css';
```

```tsx
import { ubayMarkSvg, ubayLockupSvg, ubayMarkDataUri } from '@ubay/brand/logo';
// Status labels, badge variants and error copy are owned by @ubay/shared (src/ui-status.ts):
import { INVOICE_STATUS_COPY, SPONSOR_ERROR_COPY, API_ERROR_COPY, confirmingLabel } from '@ubay/shared';

// Logo (currentColor — set `color` on the wrapper)
<span className="app-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ubayMarkSvg }} />
<link rel="icon" href={ubayMarkDataUri('#2f5bea')} />   // or packages/brand/assets/ubay-mark.svg

// Status badge
const s = INVOICE_STATUS_COPY[invoice.state];
<span className={`ubay-badge ubay-badge--${s.badge}`}>{s.label}</span>
```

`@ubay/brand` is source-only (TS consumed by Vite, no build step). It holds **no copy**: `@ubay/shared`
(`packages/shared/src/ui-status.ts`) is the single owner of state labels, badge mapping and error copy, and its unit test
enforces that only invoice state `PAID` is ever labelled paid/complete/success.

## Tokens (stable names)

| Group | Tokens |
|---|---|
| Brand | `--ubay-color-primary` (`-hover`, `-active`, `-subtle`), `--ubay-color-on-primary` |
| Surfaces | `--ubay-color-bg`, `--ubay-color-surface` (`-raised`, `-sunken`), `--ubay-color-border` (`-strong`) |
| Text | `--ubay-color-text`, `--ubay-color-text-muted`, `--ubay-color-text-subtle` (placeholder only) |
| Status | `--ubay-color-{success,warning,danger,info,neutral}` + `-bg` + `-border` |
| Testnet | `--ubay-color-testnet-bg`, `--ubay-color-testnet-text`, `--ubay-color-testnet-border` |
| Type | `--ubay-font-sans`, `--ubay-font-mono`, `--ubay-font-size-{xs,sm,md,lg,xl,2xl}`, `--ubay-font-weight-*`, `--ubay-line-height-{tight,normal}` |
| Space | `--ubay-space-1..8` = 4, 8, 12, 16, 24, 32, 48, 64 px |
| Radius | `--ubay-radius-{sm,md,lg,pill}` = 6, 10, 16, 999 px |
| Elevation | `--ubay-shadow-{sm,md}` |
| Focus | `--ubay-focus-ring` (box-shadow), `--ubay-focus-ring-color` |
| Motion | `--ubay-duration-{fast,normal,slow}` = 120/200/320 ms (0 under reduced motion), `--ubay-easing-standard` |
| Layout | `--ubay-content-max` (480 px wallet), `--ubay-content-max-wide`, `--ubay-control-height` (44 px) |

Dark theme follows `prefers-color-scheme`. Force a theme with `<html data-theme="light|dark">`.
Legacy names from `docs/sections/03-frontend.md` (`--ubay-primary`, `--ubay-ink`, `--ubay-muted`, …) are aliased.

## Classes (base.css)

| Class | Notes |
|---|---|
| `.ubay-banner--testnet` | Sticky top banner. Required on every screen. Text: `TESTNET – no real value` |
| `.ubay-card` (`--flat`), `.ubay-card__header`, `.ubay-card__title`, `.ubay-kv` | Panels; `.ubay-kv` is a `<dl>` of label/value rows |
| `.ubay-button` + `--primary` (default) / `--secondary` / `--ghost` / `--danger`, `--block`, `--sm` | Disabled: `disabled` or `aria-disabled="true"`. Loading: `aria-busy="true"` (or `.ubay-button--loading`) + keep a text label |
| `.ubay-badge--{awaiting,confirming,paid,review,expired,failed,neutral}` | Status pill with a dot; always include text |
| `.ubay-field`, `__label`, `__hint`, `__error`, `.ubay-input` | Set `aria-invalid="true"` on errors |
| `.ubay-amount` (`--hero`, `--lg`), `.ubay-amount__unit` | Tabular numerals |
| `.ubay-address` (`--full`, `--chip`) | Monospace, ellipsis; put full value in `title` + `aria-label` |
| `.ubay-alert--{success,warning,danger}`, `.ubay-progress`, `.ubay-table`, `.ubay-spinner`, `.ubay-skeleton`, `.ubay-copy[data-copied]`, `.ubay-visually-hidden`, `.ubay-container(--wide)`, `.ubay-stack`, `.ubay-row`, `.ubay-muted`, `.ubay-meta` | Helpers |

## Contrast

`node packages/brand/scripts/contrast.mjs` (add `--md` for a table) checks every text/background pair in both themes
against WCAG AA and exits non-zero on failure. Current result: 58/58 pass.

## Logo

Original geometric mark: a rounded square with a "U" knocked out; the U's right arm is shorter (an open tray — "payment
received"). Wordmark "ubay" is drawn from strokes (no font). Minimum size 16 px (mark), 20 px height (lockup).
Clear space = 1/4 of mark height. Use `currentColor`; on primary fills use `--ubay-color-on-primary`.
The merchant app's own shop brand ("Demo Shop") must look different from Ubay — use a neutral text wordmark there.
