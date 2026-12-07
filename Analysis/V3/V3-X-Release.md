# Phase V3-X – Release v3.0.0

Status: 🟡 **3.0.0 release candidate** – code, version and docs done; the device, upgrade and
Home Assistant checks below are still open, so the phase is not marked ✅ yet (see *Result*)

## Goal
Ship V3-1 … V3-9 as **3.0.0** after checking the guardrails across the whole app, the upgrade
from 2.0.0 and the new server behaviour.

## Tasks

### Accessibility and large text
- Every screen at **100, 130, 160, 200 %** text on phone (390 px), tablet portrait (834 px),
  tablet landscape (1194 px) and desktop (1440 px): no clipped text, no horizontal scroll, layout
  steps back as designed (em breakpoints).
- Contrast check of all token pairs and of text on travel colours (automated test).
- Keyboard-only and screen-reader pass (VoiceOver iOS, TalkBack Android) on: context sheet, step
  card buttons, comment field, rest-day actions, reminder actions, step editor sections,
  slideshow.
- Tap targets ≥ 48 px (spot-check with the dev overlay).

### Upgrade test from 2.0.0
- Restore a 2.0.0 database with users, travels, steps, likes, comments, notifications, push
  subscriptions and trusted grants; start 3.0.0: migrations run (travel colour, rest days,
  reminder prefs, time zone, reminders_sent), travel colours look the same as before.
- Installed 2.0.0 PWA with offline drafts in the outbox: update, drafts open in the new editor
  and sync.
- Old notification links (`/post/:id`, `/reizen/:id`, `/meldingen`) work.

### Security review
- New endpoints: rest days (permission = may post), reminder settings (own user only), step
  neighbours (visibility), notification photo (media permission), post counts (no leak of
  steps from invisible travels).
- Scheduler: no duplicate or cross-user reminders; time-zone input validated as IANA name.
- Fonts self-hosted; CSP unchanged (no Google Fonts host).

### Docs and release
- `Functional requirements.md`, `Technical requirements.md`, `README.md` + `README.nl.md`
  (reminder, rest days, travel colour), `V3 roadmap.md` and this README marked ✅.
- `code/CHANGELOG.md` section **3.0.0 – TravelSteps 3** with screenshots in
  `code/docs/changelog/3.0.0/`.
- Bump `code/config.yaml` and `APP_VERSION` to 3.0.0; push to `main`.
- Manual check on Home Assistant: add-on updates, data kept, reminder arrives at 21:00.

## Acceptance criteria
- All checks above done and noted here; typecheck, lint, tests and build pass; release workflow
  green; 3.0.0 runs on the Home Assistant server.

## Result (release candidate, 2026-12-07)

### Done
- **Version 3.0.0:** `code/config.yaml` and `APP_VERSION` (the release workflow fails when they
  differ), the four `package.json` files and the lock file, both READMEs (version line and the
  health-check example).
- **Checks run on this machine:** typecheck, lint and the web build pass; web tests 81/81.
- **Contrast (automated):** `styles.test.ts` now also pins `--ink-2` and `--fjord` as text on paper
  and card, and checks every travel colour at 3:1 on paper, card, sand and white. A travel colour
  is only ever a ring, swatch, border or map line, never text or a text background, so there is
  no text-on-travel-colour pair to test.
- **Keyboard and screen reader (code and Chromium, not a screen reader):** dialogs, the profile
  menu, skip link, focus ring, route announcement, form descriptions, tap sizes and reduced
  motion; the audit and what was left out are in [`../UI-UX-Review.md`](../UI-UX-Review.md).
- **Security review (reading the code and its tests):**
  - *Rest days:* the travel must be visible (404), then `canPost` or admin (403), the day is a
    valid date inside the travel; `travels.ts` `restDayTravel`, test "laat wie mag posten en de
    beheerder rustdagen markeren" in `content.test.ts`.
  - *Reminder settings:* `PATCH /api/profile` updates only the logged-in user (the id comes from
    the session); time is `HH:mm`, the time zone must be an IANA name the runtime knows
    (`updateProfileSchema` in `shared/src/auth.ts`).
  - *Step neighbours:* only reachable through a post the user may see (404 otherwise) and taken
    from the same travel; the test in `content.test.ts` shows an outsider gets 404.
  - *Notification photo:* the notification list drops notifications of travels the user can no
    longer see before it builds the photo and text (`dropInaccessible`), and every notification
    carries its travel id; the photo itself is loaded through `/api/media/:assetId/:size`
    (`mediaRoutes`), which only serves an asset used in a travel the user may see, with the key
    of whoever published it, or else from the user's own library.
  - *Notification read/clear:* every update is limited to the user's own rows (`user_id = ?`).
  - *Post counts:* `postCounts` is only called for travels that were already filtered by
    visibility (`toTravelSummary`).
  - *Scheduler:* one run per traveller who may post, in their own time zone; `reminders_sent`
    has a primary key on user, travel and day and is written with `INSERT OR IGNORE`, so a repeat
    run or a restart cannot send a second one, and a reminder is only addressed to its own user.
    An unknown stored time zone falls back to the server's.
  - *Fonts and CSP:* the fonts are bundled (`@fontsource-variable`, 4 `.woff2` in the build, no
    external URL in `index.html` or the CSS); `app.ts` has no change in its policy since 2.0.0.
  - *Dependencies:* `npm audit --omit=dev` showed 2 moderate advisories (`glob`, `minimatch`,
    under `@fastify/static`). `@fastify/static` 10.1.5 → 10.1.12, inside its range, brings
    `glob` 14 and the fixed `minimatch`: now 0 vulnerabilities. A small script served files with
    the app's exact `@fastify/static` options and cache headers and got the same result as
    before.
- **Docs:** `code/CHANGELOG.md` section 3.0.0, `Functional requirements.md` and
  `Technical requirements.md` (accessibility, shared components), this file.

### Still open (cannot be done from the development machine)
- **Server tests:** the server suite does not run locally (`better-sqlite3` is not built on this
  machine); it runs in the release workflow (`npm test`) before anything is built. Run it once
  where the binding exists, in particular after the `@fastify/static` update.
- **Large text:** every screen at 100, 130, 160 and 200 % text on 390, 834, 1194 and 1440 px.
- **Screen readers:** VoiceOver (iOS) and TalkBack (Android) on the screens listed above, and
  the route announcement in a real screen reader.
- **Upgrade test from 2.0.0:** a restored 2.0.0 database (users, travels, steps, likes, comments,
  notifications, push subscriptions, trusted grants) and an installed 2.0.0 PWA with offline
  drafts in the outbox; old notification links.
- **Screenshots:** `code/docs/changelog/3.0.0/` has not been made (needs the running app).
- **Release:** the release workflow green on `main`, then the Home Assistant check (add-on
  updates, data kept, reminder arrives at 21:00). Mark this phase ✅ in `V3 roadmap.md` and
  `V3/README.md` only after that.
