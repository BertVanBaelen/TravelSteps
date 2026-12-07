# UI/UX Review Report — TravelSteps web app

- **Date:** 2026-12-07 · **Audited on:** `feat/v3-9-place-search-gaps` · **Fixes applied on:** `fix/ui-ux-review` (reset onto `origin/main`, uncommitted)
- **Skill:** `ui-ux-review` (escapeboy/claude-code-kit), focus: full audit
- **Scope:** `code/web/src` — 65 `.tsx` files, `styles.css` (6,297 lines), `index.html`. React 19 + Vite, one hand-written stylesheet, no Tailwind.
- **Method:** static code audit plus computed WCAG contrast ratios (script over the `:root` tokens). **Nothing was run in a browser or screen reader**; items marked *(verify)* need a runtime check.
- **Boundaries followed:** the audit itself was report only. The fixes were applied afterwards on your instruction ("fix all"); see *Resolution* below. The text of items 1–17 is the original audit and is left as written, except where marked **Correction**.

> The skill ships with Laravel/Tailwind discovery globs; they were replaced by `src/**/*.tsx` and `src/styles.css`.

---

## Resolution (applied after the audit, not committed)

| # | Item | Status | What changed |
|---|---|---|---|
| 1 | Modal focus | **Fixed** | New `components/Modal.tsx` (native `<dialog>.showModal()`: trap, inert background, Esc, focus restore). Used by `ConfirmDialog`, `ImmichKeyDialog`, `DeleteUserDialog` (now closes on Esc), `Lightbox`, `PhotoPicker`. `Slideshow`/`ContextBar` already correct, left alone. |
| 2 | User menu | **Fixed** | `Menu.tsx`: focus moves to the first item on open, ArrowDown/Up on the trigger opens it, Esc returns focus to the trigger; `menu-head` moved outside `role="menu"`. |
| 3 | Dead `Button`/`Card` | **Fixed (deleted)** | Both files removed (no importers); restorable from git. The 121 hand-built `.btn` sites were not touched. |
| 4 | Type-scale drift | **Partly fixed** | 18 raw sizes swapped to tokens (the 13 exact duplicates plus `1.2rem`, `1.1rem`, `1.05rem`, `0.95rem`). **Skipped:** 17 off-scale display sizes remain (`1.625rem`, `1.75rem`, `2.125rem`, …); they need a design decision, not a swap. |
| 5 | px breakpoints | **Fixed** | `601px` → `37.5em`, `max-width: 600px` → `37.499em`. |
| 6 | Focus ring | **Fixed** | One global `:focus-visible` rule; menu items get an inset outline (see correction below). |
| 7 | PhotoPicker tabs | **Fixed** | Tab roles dropped; `aria-pressed` buttons. |
| 8 | Destructive confirm | **Fixed** | `danger` confirms start on Cancel. |
| 9 | Hints / errors | **Partly fixed** | Hint is now `aria-describedby`, not part of the label. **Skipped:** per-field `aria-invalid`/error association — no call site has a field-level error yet. |
| 10 | Filename as name | **Fixed** | Button name is place + date (fallback "1 photo"); image `alt=""`. |
| 11 | Skip link / route announce | **Fixed** | Skip link before the nav (focuses `<main>`, no URL change); polite live region in the banner announces the page title. |
| 12 | Reduced motion | **Fixed** | `.fab`, `.map-loading` added to the block; carousel scroll honours `prefersReducedMotion()`. |
| 13 | Tap sizes | **Fixed** | `.gallery-nav` → `var(--tap)`, `.rte-btn` → 44px. |
| 14 | Like heart | **Fixed** | Liked icon uses `--accent-ink`; dead `labelled`/`.action-btn` branch and the unused `likes.unlike` string removed; new test pins heart ≥ 3:1 on the card. |
| 15 | a11y tooling | **Partly fixed** | `eslint-plugin-jsx-a11y` (recommended) added as a devDependency, lint clean. 6 targeted `eslint-disable` comments, each with a reason (backdrop click as an Esc shortcut, `aria-activedescendant` listbox, grid key delegation, user-requested autofocus). **Skipped:** axe/keyboard component tests — the repo has no DOM test environment. |
| 16 | Hard-coded colours | **Partly fixed** | Skeleton gradient uses `var(--line-soft)`; the `!important` hack at the old `:3036` is gone. **Skipped:** the `#fff` → `--on-brand` token sweep (32 sites, no visible change). |
| 17 | Dark mode / forced colours | **Skipped** | Informational; a product decision. |

**Verified in Chromium** (a temporary harness, since deleted): `ConfirmDialog` (trap, Esc, backdrop click, focus restore, Cancel-first for danger), `Menu` (keyboard open, arrows, Esc, focus ring), `Lightbox` (full viewport, trap, arrows, Esc, scroll lock), `PhotoPicker` (layout, `aria-pressed`), `Field` name/description, skip link, and the global focus ring on links, `.icon-btn`, `.btn-primary`, inputs, textarea and the select trigger.
**Automated:** lint clean, 77/77 tests, production build passes.
**Not verified in a browser:** `ImmichKeyDialog` and `DeleteUserDialog` (not exported; code-reviewed, they share `Modal`), the route live region, the visual effect of the font-size and breakpoint changes, `.rte-btn` toolbar wrapping at 44px, and anything on the real server (`better-sqlite3` isn't built locally).

---

## Design System Overview

### Colors
Tokens in `styles.css:3-91`: paper/sand/line neutrals, `--forest` (brand), `--sunset` (accent), `--fjord`, semantic `--danger/--info/--warn`, `--control-border`.

Computed contrast (WCAG 2.x):

| Pair | Ratio | Need | Result |
|---|---|---|---|
| `--ink` on `--paper` | 14.69 | 4.5 | pass |
| `--muted` on paper / card / sand | 7.09 / 7.64 / 6.61 | 4.5 | pass |
| white on `--forest` / `--forest-dark` | 6.49 / 9.55 | 4.5 | pass |
| white on `--danger` / `--count-badge` | 6.57 / 5.18 | 4.5 | pass |
| `--accent-ink` on `--accent-tint` / paper | 5.09 / 5.64 | 4.5 | pass |
| info / warn alert text on their bg | 7.24 / 6.86 | 4.5 | pass |
| `--fjord` on paper (lowest text pair) | 4.82 | 4.5 | pass |
| `--control-border` on white / paper | 3.84 / 3.56 | 3 | pass |
| `--forest` focus ring on paper | 6.02 | 3 | pass |
| white on `--sunset` | 3.07 | 4.5 | **fail, but never used as a text background** |
| `--like` (= `--sunset`) heart icon on white / on `--like-tint` | 3.07 / 2.84 | 3 (non-text) | pass / **fail by 0.16** — see Medium 14 |
| `--gap-dot` / `--gap-line` / `--route-dash` on paper | 2.58 / 2.17 / 1.80 | 3 | below 3:1 — only matters if the timeline gap markers carry meaning not given in text *(verify)* |

`styles.test.ts:43-78` already pins the important text pairs and control outline at the thresholds above — good guardrail. The unpinned pairs are the two the table flags.

**Issues:** hard-coded colours outside `:root` (see Enhancement 16); no dark mode (Enhancement 17).

### Typography
Tokens: `--text-meta` 15px (floor), `--text-body` 17px, `--text-story` 18px, `--text-step-title` 22px, `--text-page-title` 30px, `--text-l` 20px (`styles.css:72-80`). Display font Bricolage Grotesque, body Segoe UI/system stack. Minimum size is enforced by a test (`styles.test.ts:80-87`) with a documented allow-list of three small sizes (avatar initials, "+N", map-marker numbers) — accepted, not a finding.

**Issues:** token drift — High 4.

### Spacing / shape / motion
`--space-1..5`, `--radius-xs..full`, `--shadow-s/m/l`, `--tap: 48px` (used 30×), `--ease-out`. Spacing tokens are defined but most rules use raw rem/px values; no finding raised (not user-visible).

### Components
**Shared and used:** `Field`/`TextAreaField`/`SelectField`/`Alert`, `Listbox`, `Menu`, `Sheet`, `Avatar`, `EmptyState`, `Skeleton`, `Fab`, `Gallery`/`Lightbox`, `Slideshow`, `DateTimePicker`, `ConfirmDialog`, `ContextBar`, `LikeButton`, `PageTitle`.
**Shared but unused:** `Button.tsx`, `Card.tsx`, `buttonClass()` — zero importers (High 3).
**Hand-rolled repeatedly:** modal shells ×6 (High 3 / Critical 1), `.btn` markup ×121, `.card` markup ×51.

---

## Critical Issues (broken keyboard UX)

### 1. Modal dialogs don't contain focus or give it back
**WCAG:** 2.4.3 Focus Order (Level A) — assessors differ on whether this is a hard A failure or a best practice; the ARIA modal-dialog pattern requires it either way.
**Problem:** five custom dialogs set `aria-modal="true"` but have no focus trap and no inert background; two of them also lose focus on close, three never move it in. Two other modals in the same codebase do it correctly, so the app already has the right pattern.

| Dialog | Moves focus in | Contains Tab | Focus after close | Esc |
|---|---|---|---|---|
| `ConfirmDialog.tsx:89-100` | yes (confirm button, `:75`) | **no** | **lost** (focused button unmounts → `<body>`) | yes |
| `ImmichKeyDialog` — `AdminUsersPage.tsx:91-98` | yes (`autoFocus`, `:115`) | **no** | **lost** (same) | yes (`:71-77`) |
| `Lightbox` — `Gallery.tsx:223-227`, effect `:204-217` | **no** | **no** | stays on the opener, unless the user Tabs into it | yes |
| `PhotoPicker.tsx:60` (Esc `:30`) | **no** | **no** | stays on the opener | yes |
| `DeleteUserDialog` — `AdminUsersPage.tsx:187-196` | **no** | **no** | stays on the opener | **no** |
| `Slideshow.tsx:57-91` | yes | yes | restored | yes |
| `ContextBar.tsx:133,166` (native `<dialog>`, `showModal()`) | yes | yes | restored | yes |

**Impact:** in `Lightbox`, `PhotoPicker` and `DeleteUserDialog` focus never enters the dialog, so a screen reader isn't told it opened, and Tab walks through the hidden page behind it (from `LibraryPage` that is hundreds of thumbnails). After `ConfirmDialog` (every delete confirmation) or `ImmichKeyDialog` closes, focus falls to `<body>` and screen-reader users lose their place. `DeleteUserDialog` (an admin delete flow) also can't be dismissed with Esc.

**Fix (needs your OK — it touches 5 components):** the cheapest correct option is the native element `ContextBar` already uses; it gives trap, inert background, Esc and focus return for free.
```tsx
function ModalShell({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); return () => ref.current?.close(); }, []);
  return (
    <dialog ref={ref} aria-label={label}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => e.target === e.currentTarget && onClose()}>
      {children}
    </dialog>
  );
}
```
Caveats: `ConfirmDialog`/`ImmichKeyDialog` have a `closing` animation state that must be kept; `Lightbox` is full-bleed and needs the `<dialog>` default styles reset. Alternative: extract the focus/trap effect from `Slideshow.tsx:57-91` into one `useModalFocus` hook.

### 2. User menu doesn't manage focus
**Files:** `Menu.tsx:21-58` (used only by `UserMenu.tsx:20`, in both the banner and the sidebar), `Sheet.tsx:4-22`.
**WCAG:** 2.4.3 Focus Order (A), 4.1.2 / ARIA `menu` pattern.
**Problem:** opening the menu doesn't move focus into it, ArrowDown on the trigger doesn't open it, and Esc just unmounts the panel (`useDismiss`). If focus is on a menu item when Esc is pressed, that element disappears and focus falls to `<body>`. `Listbox.tsx:56-64` in the same codebase does all of this correctly. Also `role="menu"` contains a non-menuitem `div.menu-head` (`UserMenu.tsx:38`).
**Fix:**
```tsx
// Menu.tsx
useEffect(() => {
  if (open) panel.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
}, [open]);
// close on Escape via a handler that also calls trigger.current?.focus(), as Listbox.close() does
```
Move `menu-head` out of the `role="menu"` element (or give it `role="presentation"`).

---

## High Priority (consistency)

### 3. `Button` and `Card` are dead code; everything is hand-assembled
**Files:** `components/Button.tsx`, `components/Card.tsx` — no importers in `src/` (`<Button`: 0, `<Card`: 0, `buttonClass`: 0).
**Evidence:** 121 raw `className="btn …"` sites and 51 raw `card` sites. The variant strings are assembled by hand and drift in class order only (`btn btn-small btn-secondary` ×11, `btn btn-secondary btn-small`, `btn btn-primary btn-small` ×5, `btn btn-small btn-primary` ×4) — visually identical, which is why nobody noticed. Beyond `ButtonVariant` there are five more button species: `btn-text` ×13, `btn-link` ×5, `btn-outline` ×3, `pill-btn` ×3, `action-btn` ×1, `icon-btn` ×11.
**Recommendation (ask first):** either delete the two unused files, or adopt `Button` so variants and the `type="button"` default live in one place. Don't do a 121-site migration without a reason; adoption can be incremental.

### 4. Type-scale drift
35 of ~124 `font-size` declarations in `styles.css` are raw values instead of tokens. **13 are exact duplicates of existing tokens** (`1.375rem` ×6 = `--text-step-title`; `1.25rem` ×4 = `--text-l`; `1.125rem` ×3 = `--text-story`). Another 18 are off-scale (`1.2rem`, `1.1rem`, `1.05rem`, `0.95rem`, `1.7rem`, `1.1875rem`, `1.625rem`, `1.75rem`, `2.125rem`, …). Replace the 13 duplicates first; they are zero-risk.

### 5. Breakpoint units mixed
Layout breakpoints are `em` (`37.5em`, `56em`, `68.75em`, `90em`) so they follow the user's text size — `Layout.tsx:47-50` calls this out. Two rules use px: `styles.css:3256` (`min-width: 601px`) and `:3442` (`max-width: 600px`, the phone bottom-sheet). With a larger browser default font the nav switches to the phone layout at a wider viewport than the sheet does, giving a phone nav with desktop dropdowns in between *(verify)*. Convert both to `37.5em` / `37.499em`.

### 6. Focus ring is brand-styled on custom controls but browser-default on buttons
Custom controls get `outline: 2px solid var(--brand)` (e.g. `:222`, `:417`, `:2879`, `:3054`, `:4299`). There is no global `:focus-visible` rule and no explicit rule for `.btn`, `.icon-btn`, `.pill-btn`, `.action-btn`, `.library-thumb`, `.gallery-nav`, so those fall back to the browser's default ring. That is visible, so this is **not an a11y failure** — only inconsistency. Checked: there is no `outline: none/0` on any button, and each of the 8 `all: unset` rules (`styles.css:215,280,326,3807,3855,4385,4941,5073`, which would otherwise strip the default ring) has its own `:focus-visible` rule; the one exception, `.notification-photo`, is `tabindex=-1` + `aria-hidden` on purpose.
**Correction (found while fixing):** the menu items (`.menu-panel a/button`, which use `all: unset`) were *not* fine. Their `:focus-visible` rule changed only the background, a 1.06:1 tint, so the focused item was effectively invisible (WCAG 2.4.7 / 1.4.11). They now also get `outline: 2px solid var(--brand)` inset by `-2px`. One `:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px }` rule would unify it. *(verify the default ring against `--forest` buttons and the dark photo overlays.)*

---

## Medium Priority (accessibility improvements)

### 7. PhotoPicker tabs are an incomplete ARIA tab pattern
`PhotoPicker.tsx:74-87` — `role="tablist"`/`role="tab"`/`aria-selected` but no `tabpanel`, no `aria-controls`, no roving `tabindex`, no arrow-key handling. Either finish the pattern or drop the roles and use `aria-pressed`/`aria-current` buttons. **WCAG 4.1.2 (A)**.

### 8. Destructive confirm focuses the destructive button
`ConfirmDialog.tsx:73-75` always focuses the confirm button, including when `danger` is true. Focus the Cancel button for destructive confirms. Best practice (APG alertdialog); not a WCAG failure.

### 9. Form hints are part of the label; errors aren't tied to fields
`Field.tsx:12-16` renders the hint inside `<label>`, so it becomes part of the accessible name instead of a description. Errors are shown through a form-level `Alert` with `role="alert"` (`Field.tsx:74-86`) — announced, so **3.3.1 (A) is met** — but no field gets `aria-invalid` or `aria-describedby`. Low impact today (login, change-password, profile forms), worth fixing before forms grow.

### 10. Raw file name used as accessible name
`PhotoPicker.tsx:223` — `alt={a.fileName ?? ''}` inside a button with `aria-pressed`, so a screen-reader user hears e.g. "IMG_4021.jpg, toggle button". **WCAG 1.1.1 (A), minor.** Use the place/date or "Photo n" instead.

### 11. Route changes are not announced; no skip link
`PageTitle.tsx:53-56` only sets `document.title`; nothing moves focus or announces the new page. `Layout.tsx:118-196` puts `<nav>` (7 tab stops on desktop) before `<main>`. **2.4.1 Bypass Blocks (A) is satisfied by the landmarks** (`<nav aria-label>`, `<main>`, `<header>`), so this is advisory. Cheapest improvements: a skip link, and focusing the `<h1>` (or a polite live region) on navigation.

### 12. Reduced motion is mostly covered, with gaps
27 animations; covered by `styles.css:2024`, `3572-3587`, `4247`, `4754`, `6293`. **Not covered:** `.fab` entrance (`:1065`), `.map-loading` (`:1988`), and `Gallery.tsx:50` smooth-scrolls unconditionally. Short entrance effects — **2.3.3 (AAA)** only. The celebration layer is correctly hidden (`:4247`).

### 13. Two controls are below the app's own tap size
`.gallery-nav` 36×36 (`styles.css:2308-2309`) and `.rte-btn` 40×40 (`:2860-2861`) against `--tap: 48px` and the 44px guideline. **2.5.8 Target Size Minimum (AA, 24px) passes; 2.5.5 (AAA, 44px) fails.** The carousel arrows overlay photos on phones, where this matters most.

### 14. Like heart: icon contrast on the liked state, and a dead variant
`.like-btn svg { color: var(--like) }` (`styles.css:1548`) on `.like-btn.liked { background: var(--like-tint) }` (`:1552`) is **2.84:1** — just under the 3:1 needed for a graphical object (**WCAG 1.4.11, AA**). It is mitigated by the visible text label, the filled-heart shape and `aria-pressed`, so treat it as borderline; but the filled heart *is* the sighted user's state indicator, and the tint+border change (`--like-line` on tint is 1.45:1) doesn't add much. **Fix:** in the liked state use `--accent-ink` for the icon (6.08:1 on white, 5.62:1 on the tint) or darken `--like`; add `like` on `like-tint` to the token pairs in `styles.test.ts`.
Separately, the unlabelled branch `LikeButton.tsx:64-76` and its CSS `.action-btn` / `.action-btn.liked` (`styles.css:1274-1290`) are **never rendered** — both call sites (`PostCard.tsx:110`, `PostDetailPage.tsx:144`) pass `labelled`. If that branch were ever used, `.action-btn.liked` would colour the like-*count text* `--like` at 3.07:1 on white, a real 1.4.3 (AA) failure. Delete it, or fix the colour first.

---

## Enhancement Opportunities

### 15. No automated a11y checks
`eslint.config.js` has `react-hooks` only (no `eslint-plugin-jsx-a11y`), and there are **zero component tests** (`*.test.tsx`: 0; the existing tests are `lib/*` and `styles.test.ts`). A `jsx-a11y` recommended config would flag a few structural things (the `onClick` backdrops, `autoFocus` in `ImmichKeyDialog`/`PlaceSearch`, the `role` on `<nav role="tablist">`) but not the focus-management problems, so the higher-value addition is a few axe/keyboard tests on the dialogs and menu — exactly where the Critical issues are.

### 16. Hard-coded colours
69 colour declarations outside `:root`. Most are legitimate (white-on-photo scrims, celebration art). Actionable: `color: #fff` ×32 on brand/danger fills with no `--on-brand` token; the skeleton gradient repeats `#efe8dc` (= `--line-soft`); `color: #fff !important` at `styles.css:3036` is a specificity hack.

### 17. No dark mode / forced-colors support
No `prefers-color-scheme` or `forced-colors` rules; `theme-color` is fixed. Informational — only worth it if users ask.

---

## Responsive Design Review

- **Layouts:** three, em-based — bottom tabs (phone), labelled rail (tablet), sidebar (desktop). Solid and documented (`Layout.tsx:47-50`).
- **Touch targets:** `--tap: 48px` is used in 30 places; `.icon-btn` is 48×48 (`:941-949`). Exceptions are Medium 13.
- **Viewport:** `width=device-width, initial-scale=1, viewport-fit=cover`, zoom not disabled.
- **Type scaling:** rem-based, 15px floor test-enforced.
- **Gaps:** px breakpoints (High 5). Not verified at 200% zoom / large text *(verify)*.

## Verified OK

`lang` synced at runtime (`i18n/store.ts:35`); per-route `document.title`; a single `<h1>` per page by design (the banner swaps to a `<span>` when the page has its own heading — `PageTitle.tsx:110-116`; not checked page by page); icon-only buttons I looked at all have `aria-label` (spot-check, not exhaustive); decorative images use `alt=""`; `aria-pressed` on toggles incl. like button; combobox in `PlaceSearch.tsx:122-199` and listbox in `Listbox.tsx` follow the APG patterns; toast/status/alert live regions present; slideshow has a pause control; the 15px type floor and token contrast pairs are test-enforced.

## Summary Statistics

| Severity | Count |
|---|---|
| Critical | 2 |
| High | 4 |
| Medium | 8 |
| Enhancement | 3 |
| **Total** | **17** |

**WCAG 2.2:** no Level AA failure in code that renders (all rendered text contrast pairs pass; 2.5.8 passes); **one borderline AA** (1.4.11, liked-heart icon, Medium 14). **Level A:** keyboard focus management (Critical 1, 2: 2.4.3), incomplete tab pattern (Medium 7: 4.1.2), one minor 1.1.1 (Medium 10). **AAA only:** 2.3.3, 2.5.5. No compliance percentage is given — it would be invented; a runtime axe + screen-reader pass is needed for that.

## Recommended Action Plan

**Phase 1 — keyboard UX (Critical)**
1. One modal shell/hook for the five dialogs (Critical 1); add Esc + initial focus to `DeleteUserDialog` at minimum.
2. `Menu` focus-in / focus-return (Critical 2).

**Phase 2 — consistency**
3. Decide `Button`/`Card`: delete or adopt (High 3).
4. Swap the 13 duplicate font-size values for tokens (High 4); convert the two px breakpoints (High 5).
5. One global `:focus-visible` rule (High 6).

**Phase 3 — a11y polish**
6. Tab pattern, Cancel-first destructive confirm, filename alt, field descriptions (Medium 7-10).
7. Skip link + route announcement, reduced-motion gaps, 44px targets (Medium 11-13).
8. Liked-heart icon colour + delete the unused `action-btn` variant (Medium 14).

**Phase 4 — guardrails**
9. axe checks on dialogs/menu and `jsx-a11y` in ESLint (Enhancement 15).

> This plan is the original audit's. It has since been applied, apart from the items marked partly fixed or skipped in *Resolution* above. The shared component became `Modal.tsx` (a thin wrapper around `<dialog>`) rather than a `ModalShell` hook.
