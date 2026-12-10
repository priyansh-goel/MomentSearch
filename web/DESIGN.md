# MomentSearch console: design brief

This is the frontend mockup of the MomentSearch console (see `../PRD.md`). All data is mock, held client-side in `lib/store.tsx`. Nothing calls a server.

## Direction

The product is MomentSearch, not Stripe. Only the design language is borrowed from the Stripe Dashboard: white, precise, dense but calm, with sentence-case labels and exact money everywhere. It should feel like a shipped product, not a UI kit and not a wireframe. That means real-looking data, real-looking Stripe object IDs, honest empty and error states, and no decoration that isn't information.

The signature element is the **meter strip**: a quiet white row under the top bar with credit left, the six usage meters, and month to date. Digits roll (tabular figures in the UI font, never mono) whenever usage lands, and the changed cell glows amber for a moment. Everything else stays quiet.

**Money shows up only where someone decides or checks.** Credit left and month to date in the strip, one price next to the Ask button, the estimate before indexing, a collapsed receipt under each answer, and Billing. No prices on toggles, list rows, toasts, history, or buttons.

### Principles

1. **Money is always visible and exact.** Sub-cent amounts show 3 decimals ($0.002). Invoice amounts show cents.
2. **Price before, receipt after.** Every billable button shows its cost, and every finished action shows what it cost plus its ledger ID.
3. **Billing detail stays in billing.** Stripe object IDs (`cus_`, `mtr_`, `credgr_`, `in_`) appear in mono and copyable, but only on billing pages and in receipts. There are no sandbox badges, no Stripe sync widgets, and no hardware or model panels in the global chrome.
4. **Quiet chrome, loud data.** Hairlines, not boxes. No gradients, no drop-shadow-on-every-card, no glow.
5. **Say it once.** A number, date, or explanation appears in one place per screen. If the meter strip or a summary already shows it, the section below doesn't repeat it.
6. **The normal state is quiet.** "Ready", "Reported", and "In Stripe" are muted text with a small green check. Only states that need attention (queued, catching up, failed) get a colored badge.
7. **Name the Stripe feature, don't explain it.** On Billing, each section carries a `StripeTag` (Meters, Invoicing, Billing credits, Checkout, Test clocks). How it works goes in the tag's tooltip, not in a paragraph on the page.

### Avoid

- ALL-CAPS eyebrow labels, `→` glued onto button text, and mono for ordinary labels (mono is only for IDs, code, and the odometer digits).
- Identical rounded cards for everything. Use sections divided by hairlines. Reserve bordered panels for things that really are objects (an invoice, a receipt, a modal).
- Fade-and-slide-up on every block. The only choreographed motion is the Ask reveal (clip cards land in order) and the odometer roll. Motion that answers a click (drawer opens, toast appears) is fine.

## Tokens (see `app/globals.css`)

| Token | Hex | Use |
| --- | --- | --- |
| `canvas` | `#FFFFFF` | Page background |
| `wash` | `#F6F7F9` | Sidebar hover, table header, inset areas |
| `line` | `#E3E6EC` | Hairlines and borders |
| `ink` | `#1A1D2B` | Primary text |
| `ink-2` | `#545969` | Secondary text |
| `ink-3` | `#8A8F9E` | Muted text, placeholders |
| `accent` | `#5546FF` | Primary buttons, links, focus ring |
| `accent-tint` | `#EEEDFF` | Selected nav, accent backgrounds |
| `flash` | `#FFC65C` | Meter digits that just changed |
| `ok` | `#137A3A` on `#E3F6E9` | Paid, in sync, ready, sent |
| `warn` | `#A3530B` on `#FFF0DC` | Pending, low credit, catching up |
| `bad` | `#C2343B` on `#FDE8E9` | Failed, 402 |
| `playhead` | `#E5484D` | Video playhead only |

Meter identity colors (colorblind-checked, fixed order, never reused for anything else):

| Meter | Color |
| --- | --- |
| Indexing `video_minutes_indexed` | `#257DE0` |
| Storage `storage_gb_months` | `#00B894` |
| Retrievals `retrievals` | `#F47230` |
| Answers `answers_generated` | `#6A4CE2` |
| Clips `clip_exports` | `#EE7FAC` |
| Live `live_minutes` | `#C49000` |

Text never uses a meter color. Show a colored dot beside the label instead.

### Type

- **Instrument Sans** for all UI. Base 14px/20px. Tables 13px/18px. Page title 26px/32px semibold, -0.01em. Section title 15px/22px semibold.
- **JetBrains Mono** for IDs, code, JSON, and odometer digits only.
- `tabular-nums` for table number columns. Proportional figures for big standalone numbers.

### Layout (laptop first, 1280 to 1512 wide)

```
┌──────────────┬──────────────────────────────────────────────────────────┐
│ Account  ▾   │  Search or ask…  ⌘K                                Docs  │  top bar 56px
│              ├──────────────────────────────────────────────────────────┤
│ Home         │ Credit $0.039 [Top up] │ Index │ Storage │ Retr │ Ans │ Clips │ Live │ MTD │  meter strip 60px (white)
│ Ask          ├──────────────────────────────────────────────────────────┤
│ Library      │  Page title                                 [actions]    │
│ Clips        │  Tabs                                                     │
│ Live         │  content (left aligned, max 1200px, 32px side padding)   │
│ Billing      │                                                           │
│ Developers   │                                                           │
│ Settings     │                                                           │
└──────────────┴──────────────────────────────────────────────────────────┘
  sidebar 232px
```

Standalone pages without the shell: `/checkout`, `/portal`, `/invoice/[id]` (hand-offs to Stripe, kept for old links). There's no signup page.

The Live nav item shows a red pulse dot and "N alerts" while a camera has open alerts. On `/live`, alert colors follow severity (high `#E5484D`, medium `#F0A020`, info `#4C9AFF`, watch words `#8B7DFF`); an open alert pulses a ring around the video (`.alert-ring`, off under reduced motion).

## Components (in `components/ui`)

`Button` (primary, secondary, ghost, danger; sizes sm/md), `Badge` (status pills), `StripeTag` and `Tip` (hover or focus notes), `Tabs`, `Table` helpers, `Drawer` (right side panel), `Modal`, `toast()`, `Odometer`, `Frame` (generated video thumbnail), `Player` (mock clip player with captions and playhead), `CodeBlock` (JSON/curl with highlighting), `CopyId`, `MeterDot`, `Money`, `PageHeader`, `Section`, `EmptyState`, `Segmented`, `Kbd`, `Skeleton`.

## Copy

Plain, active, sentence case. Errors say what happened and how to fix it. Buttons say exactly what they do, and the toast uses the same verb ("Export clip" leads to "Clip exported"). Always capitalize "Creator".
