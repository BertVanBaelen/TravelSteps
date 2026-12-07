# Technical requirements – TravelSteps

## Hosting
- Runs as a **Docker container** on the Home Assistant server (no Nginx add-on is used).
- The container exposes **one HTTP port** (default `8080`, configurable) that serves both the API and the frontend. This port is published to the host so a **Cloudflare Tunnel** can expose it publicly. TLS is terminated by Cloudflare.
- All persistent data is stored in a **host-mounted volume** (e.g. `/share/travelsteps` → `/data` in the container), so it survives restarts and container updates.
- Delivered with a `Dockerfile` and `docker-compose.yml`; configuration via environment variables.

## Stack
| Part | Choice |
|------|--------|
| Backend | Node.js (LTS) + TypeScript, Fastify (or Express), Zod validation |
| Frontend | React + TypeScript + Vite, `vite-plugin-pwa` (Workbox) |
| Map | Leaflet + OpenStreetMap tiles |
| Routing | OpenRouteService API (profiles: foot-hiking, cycling-regular, driving-car); straight lines for plane/boat |
| Geocoding | OpenRouteService / Nominatim search |
| Offline storage | IndexedDB (e.g. Dexie) for drafts and cached content |
| Database | SQLite (better-sqlite3) for all data: users, sessions, travels, posts, members, viewers, comments, likes, subscriptions, notifications |
| Rich text editor | WYSIWYG editor with Markdown storage (TipTap + tiptap-markdown, lazy-loaded chunk, bundled for offline use) |
| Push | Web Push (VAPID, e.g. `web-push` package) |
| Tests | Vitest (unit), Playwright (e2e smoke) |

## Storage layout (`/data`)
```
/data
  travelsteps.db                 # SQLite: all application data
  .session-secret              # generated when SESSION_SECRET is not set
  .vapid.json                  # generated VAPID key pair for Web Push
  uploads/avatars/             # uploaded profile pictures (only non-Immich files)
```
Main tables: `users` (+ `role` admin/traveller/viewer, encrypted Immich key, `language` nl/en/NULL), `travels` (+ `owner_id`), `travel_members` (status invited/accepted), `travel_viewers`, `travel_rest_days` (V3-5: `travel_id`, `day` YYYY-MM-DD, `marked_by`, primary key travel + day; cascades with the travel, `marked_by` becomes NULL when that user is deleted), `trusted_users`, `posts` (+ `author_id`; locations, segments incl. cached route geometry, arrival, stats and photo asset IDs as JSON columns; photo owner = post author), `likes`, `comments`, `subscriptions`, `notifications` (+ `day` for reminders; `type` post/invite/like/comment/reminder), `reminders_sent` (V3-6: `user_id`, `travel_id`, `day`, primary key all three, cascades; guarantees one reminder per user/travel/day), `push_subscriptions`. `users` also has `reminder_enabled`, `reminder_time` (HH:MM, default 21:00) and `time_zone` (IANA, reported by the app).
- Schema changes via the existing append-only migration list (`PRAGMA user_version`).
- **One-time migration** of the former Markdown store (`travels/<slug>/travel.md`, `posts/*.md`): at startup, if the `travels/` folder exists and the database has no travels, all travels/posts are imported (owner/author = the admin), the global `IMMICH_API_KEY` is copied to the admin's account, and the folder is renamed to `travels.migrated/`. No Markdown export afterwards.
- Route geometry is cached in the post row so routing is only called on change.

## Authorization model
- Role checks on the server for every endpoint.
- A user **may see** a travel if: admin, owner, accepted member, or on the travel's viewer list. Every content query (feed, post, map, library, travels, media proxy) is filtered by this rule.
- **Post**: create only in travels where the user is owner/accepted member; edit only own posts; delete own posts, or any post as travel owner/admin.
- **Travel**: edit details, members and viewers only as owner/admin.
- **Rest days** (`PUT`/`DELETE /api/travels/:id/rest-days/:day`): whoever may post in the travel (owner, accepted member) and the admin; the day must be a real date within the travel dates (400 otherwise). Returned to everyone who may see the travel as `restDays` in the travel DTO.
- **Comments**: delete as comment author, post author, travel owner or admin.
- Blog filter (`?traveller=<userId>` or all): posts in travels where that user is owner/accepted member, intersected with the visibility rule. `GET /api/travellers` lists the selectable travellers with `travelCount` (number of their travels visible to the caller).

## Front-end UI
- In code and API a step is still a `post` (`/api/posts`, `PostCard`, URLs `/post/:id`); only the user-visible wording says "stap".
- Design tokens (colours, spacing, radius, shadows, text sizes, easing) as CSS custom properties in `web/src/styles.css` ("Reisdagboek" palette since V3-1). Font sizes in rem; `--text-meta` (15 px) is the minimum and `--tap` (48 px) the minimum control height. `web/src/styles.test.ts` checks the contrast of the token pairs (4.5:1 text, 3:1 control outlines and travel colours) and the minimum font size.
- Fonts are self-hosted (`@fontsource-variable/bricolage-grotesque`, `@fontsource-variable/atkinson-hyperlegible-next`; Latin and Latin Extended only, declared in `web/src/fonts.css`) and precached by the service worker; the CSP is unchanged.
- Breakpoints in em: phone below 37.5 em, tablet 37.5–68.75 em, desktop from 68.75 em. `Layout.tsx` renders one `<nav>` that CSS turns into the bottom tabs, the rail or the sidebar.
- Travel colour: `travels.color` (a key of `TRAVEL_COLORS` in `shared`; the V3-1 migration gave existing travels the colour the map showed before, new travels get the owner's first unused colour). `Travel.color` is always set; `travelColor()` in `web/src/lib/travel.ts` maps it to hex. Map line style per transport mode in `lineStyle()` (`web/src/lib/map.ts`); the tile pane has a CSS filter.
- Shared components in `web/src/components`: `Avatar`/`AvatarStack` (initials + stable colour fallback), `Fab`/`FabStack` (floating add/edit buttons above the bottom nav), `FabMenu` (expanding speed dial), `Listbox` (accessible picker with `pill`/`field`/`compact` variants; used by `SelectField` and inline pickers – no native `<select>`s), `ContextBar` (context bar + "Wat wil je zien?" sheet as a native modal `<dialog>`; the chosen diary and travel live in `BlogContext`, the travel is stored under `travelsteps.travel.<userId>`), `LineLegend`, `RouteLine` (decorative route motif), `ModeIcon`/`modeOptions` (transport mode icons), `SettingsMenu` (rows for the profile/settings hubs), `Modal` (a native `<dialog>` opened with `showModal()`, so the browser gives the focus trap, the inert background, Esc and the return of focus; used by every dialog and the photo viewer; `data-autofocus` marks the element that gets focus first, because React's `autoFocus` runs before the dialog is open), `ConfirmDialog` (`useConfirm`, on `Modal`; animated, always a title, icons; a destructive confirmation starts on Cancel), `DateTimePicker` (`DatePicker`/`TimePicker` sheets, `DateField`/`DateTimeField`; no native date inputs), `CopyButton` (clipboard with http fallback), `EmptyState`, `Skeleton*`, `Sheet` (dropdown, bottom sheet below 37.5 em), `Menu` (ARIA menu: focus moves to the first item, arrow keys, Esc returns focus to the trigger).
- `Celebration.tsx`: `CelebrationProvider` in `Layout.tsx` with `useCelebrate()`; inline SVG + CSS keyframes, `pointer-events: none`, `aria-hidden`, disabled with `prefers-reduced-motion: reduce`; survives the navigation after saving. `celebrate()` returns a promise: creating a travel or step awaits the ~1 s full-screen animation before the API call (resolves immediately with reduced motion).
- Add/edit actions are floating action buttons; header actions (delete, leave, mark all read) and other action buttons show an icon next to their text label. Since V3-4/V3-5 the step and travel pages show a visible **Bewerken** button in the header instead of an edit FAB / FAB menu (`usePageTitle(title, { back, backLabel })` renders "‹ backLabel" instead of the title); deleting a step is in the editor's danger zone.
- Timeline, step page and journey (V3-3–V3-5): `PostCard` (photo-first card), `Step.tsx` (`DayBadge`, `PlaceLine`, `StatChips`, `FigureTiles`, `LikersLine`, `useTravelOf`), `Journey.tsx` (`JourneyTotals`, `JourneyList`), `lib/journey.ts` (`buildJourney`: steps, legs, grouped empty/rest days; unit tests incl. time zones), `lib/travel.ts` (`dayOf`, `stepDay`, `daysBetween`, `dominantMode`, `stepDistance`, `placeLine`), `lib/useMedia.ts` (`useMediaQuery`). Day numbers use the step's moment in the device time zone. The desktop map follows the feed with one `IntersectionObserver` (no scroll handlers); `MapView` takes `focusId` (Sunset highlight + zoom, no animation with reduced motion) and `onSelect`. The travel page loads all its steps through the feed endpoint (pages of 50).
- **Accessibility (3.0.0; audit in `Analysis/UI-UX-Review.md`):** ESLint runs `eslint-plugin-jsx-a11y` (recommended rules, `no-autofocus` for DOM elements only) on `web/**/*.tsx`; the few `eslint-disable` comments each give their reason. One global `:focus-visible` ring (2 px `--brand`); `Layout` has a skip link before the navigation that focuses `<main id="main" tabindex="-1">` without changing the URL, and the page banner holds a `role="status"` line with the page title that announces a route change. Form hints are linked with `aria-describedby` (not part of the label); photo buttons are named by place and date, not by file name. Animations and the carousel scroll respect `prefers-reduced-motion`.
- API additions (all optional for old clients): `PostDetail.neighbours { previous, next }` (`{ id, title, date, coverAssetId }` of the steps before/after in the same travel), `Travel.restDays`, `TravelSummary.distanceByGroup { ownPower, total }` (`ownPower` = km of `lopen`/`fietsen` segments and arrivals, `total` = `distanceKm`).

## Immich integration
- Immich runs on the same HA server; one shared URL (env `IMMICH_URL`). **Each traveller has their own API key**, set by the admin or by the traveller in the profile. `IMMICH_API_KEY` is no longer used (migrated to the admin account).
- Keys are stored **encrypted** in SQLite (AES-256-GCM, key derived from the session secret) and never returned to the client (only "set" + connection test).
- Images are **never stored twice**: only asset IDs are saved, together with the user whose key was used (post author; travel cover → owner).
- The backend proxies thumbnails and previews (`/api/media/:assetId/thumb|preview`) using that owner's key, only for **assets referenced in a post/travel the requester may see**, or any asset in the requester's own library (for picking). Responses are cached with HTTP cache headers. Missing/removed key → placeholder.
- Originals (`/api/media/:assetId/original`) via `canUseAuthorRights(requester, authorId, travelId)` (`server/src/trust/permissions.ts`): admin, the author, or a user in `trusted_users` (owner_id, trusted_id) of the author who may see the travel. Fetched with the owner's key, Content-Disposition: attachment with the original file name, Cache-Control: private, no-store, audit log line per download; 403 when visible but not allowed, 404 ORIGINAL_UNAVAILABLE without owner key. DTOs carry canDownloadOriginal (post, travel cover, library photo). Endpoints GET/PUT/DELETE /api/profile/trusted[/:userId] (travellers/admin). The service worker uses NetworkOnly for originals.
- Photo picker: browse/search the traveller's own Immich timeline and albums; read EXIF GPS for location suggestion.

## Notifications
- `notifications` table drives the in-app list (unread count via `read_at`).
- Web Push with VAPID; key pair generated at first start and stored in `/data/.vapid.json`. Browser subscriptions stored per user/device; expired endpoints (404/410) are removed.
- Events: new post (subscribers of the author + co-members, filtered by visibility), invitation, like/comment on own post. Sent on first publish only (`published_at`), not on edits. Sending is asynchronous and must not block the request.
- Service worker (`web/public/push-sw.js`) handles `push` and `notificationclick` (opens the related post/travel). A push payload may carry `actions` (`write`, `rest`), `writeUrl` and `restDay`; action `rest` does `PUT /api/travels/:id/rest-days/:day` itself (session cookie + CSRF header) and falls back to opening `/meldingen`.
- **Day reminder (V3-6):** `ReminderScheduler` (`server/src/notifications/reminders.ts`) runs every 5 minutes (`setInterval` in `buildApp`, unref'd) and sends within a 10-minute window after the user's `reminder_time` in their `time_zone` (fallback: server zone / `TZ`). Duplicates are prevented by `INSERT OR IGNORE INTO reminders_sent`; runs that were missed are not made up. Creating or editing a post, or marking a rest day, resolves/removes the reminder (`resolveReminders`, `dropReminders`).
- **New step from photos (V3-7):** `POST /api/immich/upload` takes the raw image (`Content-Type` `image/jpeg|png|webp|heic|heif`, at most 25 MB; headers `x-file-name` URL-encoded, `x-taken-at`), checks the magic bytes (`server/src/immich/upload.ts`: `sniffImage`, `cleanFileName`, `parseTakenAt`) and forwards it as multipart to Immich `POST /api/assets` with the **traveller's own key** (`deviceAssetId travelsteps-<sha1>`, `deviceId travelsteps`, `x-immich-checksum` so a repeat answers `duplicate` with the same asset id). Answers `{ asset, status }` with status `created` or `duplicate` (the asset as the other Immich endpoints return it); 400 `IMMICH_NO_KEY`, 403 `IMMICH_UPLOAD_FORBIDDEN` (key without `asset.upload`), 403 for viewers, 413/415, rate limit 20/min. `GET /api/routing/capabilities` tells the client whether search-as-you-type is possible (ORS key); `GET /api/routing/suggest?q&lat&lng` (ORS autocomplete with `focus.point` bias, ≥ 3 characters) and `GET /api/routing/search` (Nominatim with a `viewbox` around the bias, `bounded=0`) return `{ name, lat, lng, kind, title, context }`; `GET /api/routing/reverse?lat&lng&place=1` adds `place { venue ≤ 30 m, address ≤ 60 m, locality }` (without `place=1` the answer is unchanged). **Nominatim policy (V3-9):** every upstream call to the public Nominatim goes through `RoutingService.nominatim()`, which uses a `Pacer` so calls start at least 1 s apart for the whole app (a call that would wait more than 6 s fails like any upstream error: search → 502 `GEOCODE_FAILED`, reverse → no name) and sends `User-Agent: TravelSteps/<version> (+<repository URL>)`; the maps credit openrouteservice.org by HeiGIT and OpenStreetMap as the ORS terms ask.
- **Web (V3-7):** `PostEditorPage` has three `EditorSection`s with touched flags (`travel`, `date`, `places`) so `suggestFromPhotos`/`suggestionPatch` (`web/src/lib/places.ts`, 500 m median clustering, first 12 photos, EXIF polling in `usePhotoPoints` for a fresh upload) never overwrite a manual change; `usePlaceNaming` (`components/placeNaming.ts`) names new unnamed places and tracks which names are automatic; `PlaceSearch` is an ARIA combobox on `createSearcher` (300 ms debounce, abort, out-of-order safe). Photos taken in the app are rows of the Dexie **v2** table `photos` (`id` = a client UUID that stands in for the asset id in drafts and the outbox, `blob`, `name`, `takenAt`, `lat/lng`, `status`, `assetId`); `resolvePhotoIds` (`offline/photos.ts`, called before `savePost`) swaps those ids for the Immich ids (offline or 5xx: the step goes to the outbox with local ids and the photo is uploaded first on reconnect; 4xx: the photo gets status `error` with a message). Rows are removed after publish or discard and after 14 days; `navigator.storage.persist()` is requested. `Draft.section` remembers the editor part. No server migration.
- **Photos page and slideshow (V3-8):** no server change: `GET /api/library` already returns `postId`, `postTitle`, `date`, `travelId`, `travelName` per photo. `LibraryPage` groups in the client (`lib/library.ts`: `groupBySteps` keeps the list order, newest step first; `slideshowOrder` reverses the steps but not the photos inside one); the URL parameter is `?per=datum` (default Per stap; the old `?per=reis` falls back to the default). `Slideshow` (`components/Slideshow.tsx`) is a `role="dialog"` over the page: 5 s timer per photo (`setTimeout` re-armed on each change, stops on the last one), only the next preview is preloaded (`new Image()`), focus moves to the play button and back, Tab is kept inside, `aria-live` is `off` while playing and `polite` while paused, a failed image (`onError`) moves on in the direction the traveller was going. The fade is a CSS animation that `prefers-reduced-motion` switches off. Grid columns are em media queries (37.5 / 68.75 / 90 em).
- `GET /api/notifications` groups likes per step, local day and read state and returns `actors`, `ids`, `photoAssetId`, `day`, `dayNumber`; `POST /api/notifications/read` takes `id`, `ids` or nothing (all). `PATCH /api/profile` also accepts `reminderEnabled`, `reminderTime`, `timeZone`.
- Install banner: shown on iOS/Android when not in `display-mode: standalone` (iOS: `navigator.standalone`); Android uses `beforeinstallprompt`, iOS shows instructions. iOS supports Web Push only for home-screen PWAs (16.4+).

## Authentication & security
- Passwords hashed with **Argon2id**.
- Session-based auth: random session ID in an **HttpOnly, Secure, SameSite=Lax** cookie, stored server-side in SQLite, sliding expiry (e.g. 30 days for the PWA).
- CSRF protection for state-changing requests (SameSite + custom header / token).
- **Rate limiting** and incremental lockout on login.
- First admin from configuration (`ADMIN_USERNAME`/`ADMIN_PASSWORD`) with a forced password change; all API calls except the change are blocked until done.
- New users get `mustChangePassword`.
- Authorization per endpoint as described above. All content endpoints require login: only `GET /api/health`, `POST /api/auth/login` and `POST /api/auth/logout` are public (`config.public`). A test enumerates every registered `/api` route and asserts that this whitelist is complete and that all other routes return 401 without a session.
- Security headers (CSP, HSTS via Cloudflare, X-Content-Type-Options, Referrer-Policy). Markdown rendered sanitized (no raw HTML), also for editor output.
- Secrets (ORS key, session secret) only via environment variables; per-user Immich keys encrypted in the database; never in the repo.
- Trust proxy headers from Cloudflare (`CF-Connecting-IP`) for rate limiting.

## PWA / offline
- i18n: hand-written, `web/src/i18n` (`locales/nl.ts` is the base, `locales/en.ts` typed as `Messages` so missing keys fail typecheck; a unit test checks identical keys). `useT()` in components, `messages()` in non-React modules; `<html lang>` follows the language; errors translated by `code` with the server message as fallback. Server push texts in `server/src/notifications/messages.ts`.
- Installable (manifest, icons, Dutch name), service worker with:
  - app shell precache,
  - runtime cache for API reads and media thumbnails (stale-while-revalidate),
  - offline map tiles for recently viewed area (best effort).
- Drafts stored in IndexedDB per user; an outbox queue (for all travellers) syncs on reconnect (`online` event + Background Sync where supported). Conflict rule: last write wins, with `updatedAt` check and a warning.
- The selected blog ("whose blog") is stored in `localStorage` per device.
- GPS via Geolocation API.

## Configuration (env)
`PORT`, `DATA_DIR`, `IMMICH_URL`, `ORS_API_KEY`, `ORS_URL`, `SESSION_SECRET`, `PUBLIC_URL`, `TZ` (backup time and fallback time zone of the day reminder), `ADMIN_USERNAME`, `ADMIN_PASSWORD`. (`IMMICH_API_KEY` only read once for the migration to the admin account.)

## Backup
- Everything needed is in `/data` (SQLite + avatars + secrets). Include in Home Assistant backups or a periodic copy; SQLite backup via online backup API.
