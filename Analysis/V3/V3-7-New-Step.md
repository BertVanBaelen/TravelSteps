# Phase V3-7 – New step from photos

Status: ✅ implemented in 2.7.0 (see *Status* at the end) – scope extended 2026-12-03: take a photo
(uploaded to Immich), place search and address names; the ten open questions were settled with
their defaults on 2026-12-03 (see *Decisions taken*).

Mockup board: *New step from photos*.

## Goal
Replace the 2,500 px form with every field open by a short, guided editor that starts from the
photos and fills in what it can. Photos can come from Immich **or be taken right now**; places can
be found by **searching** (a restaurant, a hotel, an address), by tapping the map, by GPS or from the
photos, and every picked point can be named after the **place, the address or the locality**.

## Build order inside this phase
Each part is a working increment; 7b and 7c only depend on 7a's section structure.

| Part | Result | Risk |
|------|--------|------|
| **7a** Guided editor + suggestions from photos | Sections, sticky bar, drafts, clustering of photo GPS | low – UI only |
| **7b** Take a photo → Immich | Camera button, upload to the traveller's Immich, offline queue | **highest** – new Immich permission, async processing, offline |
| **7c** Places: search, name candidates, refine on the map | Search-as-you-type, venue / address / locality names, marker drag renames | medium – depends on the geocoding provider |

Do 7b second: it has the unknowns (Immich behaviour on the real server), so find out early.

## What exists today (checked in the code, 2.5.0)
- **Photos:** `PhotoPicker` only *reads* Immich (timeline, albums, smart search). `ImmichClient`
  (`server/src/immich/client.ts`) has no upload and `request()` only sends JSON. Travellers'
  Immich keys are documented with read permissions only (`asset.read`, `asset.view`,
  `asset.download`, `album.read`, `server.about`).
- **Places:** `LocationEditor` already has GPS, "Kies op kaart" (tap), "Uit foto's" (one point per
  photo with GPS – no clustering yet), a **Zoek** button (`GET /api/routing/search`) and background
  naming of new points (`GET /api/routing/reverse`). Markers are already draggable, but the name
  is not updated after a drag.
- **Geocoding** (`server/src/routing/service.ts`): OpenRouteService when `ORS_API_KEY` is set,
  otherwise the public Nominatim. `reverse()` returns **one short, locality-level name** (Nominatim
  `zoom=14`) – never a street address or a nearby restaurant. 6 s timeout, in-memory cache.
  The public Nominatim must not be used for search-as-you-type (usage policy: one explicit search
  per request, no autocomplete).
- **Offline:** Dexie database `travelsteps` v1 with `drafts` and `outbox` (`web/src/offline/db.ts`);
  `sync.ts` sends outbox items in order. Server `bodyLimit` is 1 MB; avatars are base64 JSON; there
  is no multipart plugin.

## Tasks

### Structure (`PostEditorPage.tsx`)
- Top bar: **Annuleren**, title "Nieuwe stap" / "Stap bewerken".
- Progress: **1 · Foto's → 2 · Waar, wanneer → 3 · Verhaal**. One section open at a time;
  finished sections **fold up with a tick** and a one-line summary ("Foto's · 2 gekozen ·
  Wijzigen").
- Sticky bottom bar, always visible: **Bewaar als concept** (secondary) and **Verder** (primary;
  "Publiceren" in the last section).
- Edit mode: same sections, all folded with their summary; any can be opened; "Opslaan" instead of
  Verder. Verwijderen sits at the bottom (moved from the step page, V3-4).

### 1 · Foto's
- Two sources side by side: **Foto maken** (new, 7b) and **Kies uit Immich** (existing
  `PhotoPicker`). "Overslaan" for a step without photos.
- Offline: *Kies uit Immich* is disabled with the message that picking needs the network;
  *Foto maken* keeps working (see 7b).

#### 7b · Take a photo (new)
**Interaction**
- **Foto maken** is a 48 px button with a camera icon and the words. It opens the phone's own
  camera through a hidden `<input type="file" accept="image/*" capture="environment">`.
  Why not `getUserMedia`: the native camera gives full resolution, HDR / night mode and EXIF,
  works in the installed PWA, and needs no camera-permission screen. Revisit only if "take several
  in a row" turns out to matter.
- On a desktop (no coarse pointer) the same control is **Foto uploaden** without `capture`: a
  normal file chooser, so uploading from a computer comes for free.
- The photo shows in the selected-photos strip at once (local preview) with a state: *Uploaden…* →
  ✓, or *Wacht op verbinding* (offline), or *Opnieuw proberen* (failed). The editor stays usable
  while it uploads; **publishing waits** until every photo has an Immich id (or is queued).
- Several photos: the button can be pressed again; `multiple` is only set on desktop (a phone
  camera returns one photo per press).
- Where it ends up: the **traveller's own Immich**, as a normal Immich asset (shows in their
  Immich timeline). Removing the photo from the step or deleting the step **never deletes it from
  Immich**.

**Server** (`routes/immich.ts`, `immich/client.ts`)
- `POST /api/immich/upload` – traveller only (not viewers), CSRF header as every write, rate limit
  (about 20/min). **Raw binary body** (`Content-Type: image/jpeg|png|webp|heic|heif`), route-level
  `bodyLimit` of 25 MB, so no new multipart dependency. Metadata in headers: url-encoded file name,
  capture time (`File.lastModified`) and an optional SHA-1.
- The server turns it into Immich's `POST /api/assets` multipart call (`assetData`,
  `deviceAssetId`, `deviceId: "travelsteps"`, `fileCreatedAt`, `fileModifiedAt`) with the
  traveller's key and the `x-immich-checksum` header, so a retry after a dropped connection
  returns the same asset (`duplicate`) instead of a second copy. Upload timeout about 120 s
  (new constant next to `MEDIA_TIMEOUT_MS`).
- `ImmichClient.request()` learns `FormData` bodies (skip the JSON content type and `stringify`).
- Returns `{ asset: ImmichAsset, status: 'created' | 'duplicate' }`. A 403 from Immich becomes a
  clear error "Je Immich-sleutel mag geen foto's uploaden" (the key needs **`asset.upload`**).
- Audit log line (user, size, status); the original file name is sanitised as for downloads.
- Service worker: `/api/immich/upload` is `NetworkOnly` (like the other `/api` calls). CSP is
  unchanged: everything is proxied.

**Immich processes asynchronously.** Right after the upload the asset has no EXIF (date, GPS, city)
and its thumbnail may not exist yet.
- Suggestions start from what the phone knows: time = `File.lastModified`, position = a quick fix
  from `navigator.geolocation` requested when the camera opens (same permission as the existing
  "Huidige locatie" button; `maximumAge` 60 s, `timeout` 5 s; denial is fine, the photo's own EXIF
  may still carry GPS).
- The editor then polls `GET /api/immich/assets/:id` (about 5 times, 2 s apart) until EXIF
  arrives and refines the suggestions – **only where the traveller has not changed anything**.
- Until the thumbnail exists the local preview stays; step cards and the gallery must tolerate
  one failed thumbnail request right after publishing (retry / skeleton, not a broken image).
- Decision: the phone's position fix is only used as a *suggestion for the step's place*; we do
  **not** write GPS into the Immich asset (`PUT /assets/:id`), because that races with Immich's own
  metadata job.

**Offline queue (part of 7b)**
- A photo taken without signal is the one thing that cannot be redone, so it must survive.
- Dexie **version 2** adds a table `photos` (`id`, `postId`, `blob`, `name`, `takenAt`, optional
  `lat`/`lng`, `status`). Additive, so v1 drafts and outbox items keep working.
- While offline the step references the photo by a **client-generated UUID**; the draft and the
  outbox item list which ids are local (`localPhotos`, optional field).
- `syncOutbox()` first uploads the item's pending photos, replaces each local id in
  `input.assets` (and the cover) with the Immich id, **then** saves the post. If an upload fails
  with a 4xx (for example the key lacks `asset.upload`) the item gets status *error* with the
  message and the blob stays until the traveller retries or discards. 5xx / offline keeps it
  pending, as today.
- Ask for persistent storage (`navigator.storage.persist()`) when the first photo is queued; iOS
  can evict the storage of a non-installed web app.

**Immich key permission**
- Existing keys do not have `asset.upload`. README (EN + NL) and the key dialog in Profiel list it
  as an *extra* permission "to take photos in the app"; everything else keeps working without it.
- No key, no Immich address, or a viewer: *Foto maken* is hidden or disabled with the reason.
- Verify against the live Immich version before building: the exact multipart fields,
  `x-immich-checksum` behaviour, whether `GET /api-keys/me` can be used to show "this key may
  upload" in Profiel (nice to have; the 403 message is the fallback).

### 2 · Waar, wanneer – suggestions from the photos
- Info line: "Ingevuld uit je foto's: datum, tijd en twee plaatsen. Kijk even na of het klopt."
- **Reis**: travel picker (cover + colour); suggested from the photo date (travel whose dates
  contain it), else today's default as now.
- **Datum** and **Tijd** on **separate full-width rows** ("dinsdag 7 juli 2026 · dag 4", "16:20"),
  so nothing is cut off; suggested from the earliest photo's `takenAt`. One-day travel: date fixed
  (as v1.2.8).
- **Plaatsen**: suggested from photo GPS (reuse `LocationEditor`'s "from photos" logic): photos in
  time order, clustered by distance (e.g. > 500 m apart = new place, median coordinate), name from
  the reverse lookup, with "uit foto IMG_4102". For a photo taken in the app without GPS the
  position fix of 7b is used. Between places: **"Hoe ging je verder?"** with Wandelen / Fietsen /
  Auto / Boot (+ Trein / Vliegtuig behind "Meer") as 48 px chips. **Plaats toevoegen** (search /
  map / current location).

#### 7c · Places: search, names and refining on the map
"Refine the map" is read here as: put a place *exactly* where it belongs and call it what you want
– in the same step while writing it, or later with *Stap bewerken* / in the next step (it is the
same editor). No new map style or tiles.

**Search as you type** (`LocationEditor`, replaces the Zoek button where possible)
- A labelled combobox "Zoek een plaats of adres": starts at 3 characters, 300 ms debounce, stale
  requests are aborted, at most 6 results, each a 48 px row with the name in bold, the context
  ("Hoofdstraat 12, Gent, België") underneath and a kind icon (place / address). Keyboard and
  screen-reader support: `role="combobox"` + `listbox`, announced result count and loading state,
  Esc closes. Offline: field disabled with the reason; tap, GPS and photos keep working.
- **Provider – no new account, no new dependency:** reuse `RoutingService`. With `ORS_API_KEY`
  set, use OpenRouteService's Pelias **autocomplete** (`/geocode/autocomplete`), which returns
  places, addresses and **venues (OSM points of interest: restaurants, hotels, viewpoints …)**.
  Without the key the field falls back to today's behaviour: type, then **Zoek** / Enter, one
  request per search on Nominatim (its policy forbids autocomplete). The client learns which mode
  applies from a capability flag on an existing bootstrap response, not by trying.
- New `GET /api/routing/suggest?q=&lat=&lng=` (traveller only, rate limit about 60/min, same cache
  and 6 s timeout, the ORS key never reaches the browser, no CSP change). `GeocodeResult` gets
  optional `kind` and `context` (additive).
- **Bias, not restriction:** `lat`/`lng` come from, in order, the map centre once the traveller has
  moved it, the first photo's GPS, the previous step's last place; otherwise none. Never requires
  the geolocation permission. This is what makes "pizzeria" find the one *here*.
- Honest limit: venue coverage is OpenStreetMap's. A small café may be missing; the manual name
  field is always there. Google Places would cover more but has storage and billing conditions
  that do not fit a stored place (see the V3-9 analysis) and is not proposed.
- Picking a result **appends** a place (name = the result's name, coordinates = the result's)
  and never overwrites a name the traveller typed. Changing an existing place is an explicit
  *Andere plek zoeken* on that row (replace, with cancel).

**Name candidates for any point** (answers "when I pick a spot on the street or from my picture I
want to see the address if I want that")
- `GET /api/routing/reverse` keeps `name` (so old clients are unaffected) and **adds**
  `place: { venue?, address?, locality? }`, all from the one upstream call that is made today:
  - `venue`: the nearest named point of interest within about 30 m (name + kind, e.g. *restaurant*),
  - `address`: street + house number, postcode, town ("Hoofdstraat 12, 9000 Gent"),
  - `locality`: today's short name.
  ORS: `/geocode/reverse` with `layers=venue,address`, a small radius and `size=5`. Nominatim:
  `zoom=18` with `addressdetails`. The whole structure is cached (10 m grid), so showing the
  candidates costs no extra request.
- **Default stays as today:** a point from the map, GPS or a photo is named with the *locality*.
  The address is **opt-in**: each place row has **Andere naam kiezen**, which shows up to three
  48 px chips – *Pizzeria Roma · restaurant · 20 m*, *Hoofdstraat 12, Gent*, *Gent* – and a tap
  fills the name field. The name stays editable.
- **Marker drag renames:** dragging a pin re-runs the lookup. If the name was filled in
  automatically it is replaced; if the traveller typed or picked it, it stays and the row offers
  *Naam bij deze plek zoeken*. This "auto / user" flag lives in component state only; places of
  an existing step count as *user* so editing a step never renames its places.
- Stored data does not change: `Location` stays `{ name?, lat, lng }`; the address is only a way
  to fill `name`. (Option for later: an optional `address` field to show a second line on the step
  – additive, needs a decision, see open questions.)
- Privacy: search text and coordinates go to the configured provider (ORS or Nominatim) – as the
  existing search and reverse lookup already do. State it in README (EN + NL) next to the ORS
  option.

### 3 · Verhaal
- Title and story (existing rich-text editor), then **Cijfers · optioneel** folded by default:
  "Afstand en hoogte komen uit de route" – distance and ascent prefilled from the route preview
  (already returned as `distanceKm` / `ascentM`), editable; temperature, duration and custom
  stats as today.

### Drafts (decision: local only)
- **Bewaar als concept** saves to the existing offline outbox (IndexedDB) as a draft that is not
  sent; the outbox list (Profiel › Concepten en wachtrij) opens it in this editor at the section
  where it was left. No server change. Photos taken for a draft stay in the `photos` table (7b)
  until the step is published or the draft is discarded (discarding also deletes the blobs).

### Texts
Dutch base, English from the start (`nl.ts` / `en.ts`): *Foto maken*, *Foto uploaden*,
*Uploaden…*, *Wacht op verbinding*, *Opnieuw proberen*, *Je Immich-sleutel mag geen foto's
uploaden*, *Zoek een plaats of adres*, *Andere naam kiezen*, *Andere plek zoeken*, *Naam bij deze
plek zoeken*, plus the empty / error / offline states of the combobox.

### Server (summary)
| Change | Part | Compatible because |
|--------|------|--------------------|
| `POST /api/immich/upload` (+ `FormData` in `ImmichClient`) | 7b | new endpoint |
| Original file name in the asset DTO if missing | 7a | optional field |
| `GET /api/routing/suggest` | 7c | new endpoint |
| `place` added to `GET /api/routing/reverse`; `kind`, `context` added to `GeocodeResult` | 7c | additive fields |
| No migration, no new option, no new dependency | – | `ORS_API_KEY` stays optional |

## Compatibility
- Same `postInputSchema` and `locationSchema`, same posts API; outbox entries from 2.x open in the
  new editor (old entries without a "section" open at section 1 with everything filled).
- Dexie v2 is additive; an installed PWA with an old service worker and v1 outbox items still
  syncs after the update.
- Routes `/posts/nieuw` and `/posts/:id/bewerken` unchanged; `?reis=` and the new `?datum=`
  (from the journey and the reminder) prefill travel and date.
- Without `asset.upload`, without an ORS key, offline or with a slow provider, every existing way
  of adding photos and places keeps working; the new parts degrade to a clear message.
- Photos uploaded by the app are ordinary Immich assets; the "may see / may download" rules and the
  media proxy are unchanged.
- Security: upload is traveller-only, size- and type-limited, rate-limited, uses only the caller's
  own key, never caches or logs file content. Add the new endpoints to the V3-X security review.

## Acceptance criteria
**7a**
- Picking 2 photos with GPS and time fills travel, date, time and 2 places; changing anything
  manually is never overwritten by a later suggestion.
- Works fully offline without photos; drafts survive closing the app.
- At 200 % text: date and time rows readable, bottom bar does not cover the focused field.

**7b**
- *Foto maken* opens the camera on a phone, and the photo appears in the strip, uploads to the
  traveller's Immich and can be published in the step; the step shows it.
- Retrying a dropped upload never creates a second Immich asset.
- A photo taken offline survives closing the app and is uploaded before its step is sent when the
  connection returns; the published step shows the Immich photo.
- Without `asset.upload` the traveller gets the clear message and can still pick Immich photos.
- A viewer cannot upload; a file over 25 MB or of another type is refused with a clear message.
- A photo taken in the app (with or without EXIF GPS) leads to a suggested place and time.

**7c**
- Typing 3+ characters shows suggestions (with an ORS key) without a request per keystroke:
  debounce and cancellation are tested; without the key the Zoek button still works.
- Searching a restaurant near the step's photos finds it (bias), and picking it adds a place with
  its coordinates and name.
- For a point picked on a street or taken from a photo, *Andere naam kiezen* offers the address
  (and a nearby venue when one exists); choosing one sets the name; nothing changes unless chosen.
- Dragging a pin renames an automatic name and keeps a typed one.
- Search and reverse failures never block saving a step.
- Keyboard and screen-reader use of the combobox; 100/130/160/200 % text; Dutch and English.

**All**
- Typecheck, lint, tests and build pass. Tests: clustering and suggestion precedence; building
  `place` from Nominatim and ORS fixtures; upload route (viewer, no key, Immich 403, size, type);
  outbox ordering and id replacement; combobox debounce / out-of-order responses.

## Decisions taken (2026-12-03: the defaults in bold were confirmed)
1. **Reading of "refine the map":** precise placing + naming, in the same step or later
   (as written above). Correct, or did you mean something else, such as another map style?
2. **Search provider:** ORS autocomplete when `ORS_API_KEY` is set, otherwise the Zoek button
   on Nominatim. Alternative for key-less autocomplete: Photon (public demo = fair use only) or a
   managed provider such as Geoapify – see the proposed V3-9 analysis on branch
   `analysis/v3-location-search`. Check the ORS plan's geocoding quota (autocomplete uses several
   requests per search).
3. **Offline camera in the first release:** **yes** (7b includes the queue). The smaller option is
   online-only first, with the queue as a follow-up inside this phase.
4. **Album:** **no album**; photos land in the normal Immich timeline. Alternative: an album
   "TravelSteps" (needs `album.create` and `albumAsset.create` on the key).
5. **Default name of a picked point:** **locality, as today**; venue and address are one tap away.
   Alternative: use a venue within 30 m by default.
6. **Address as its own field** on the step ("Pizzeria Roma" with "Hoofdstraat 12, Gent" under it):
   **no**, only as a way to fill the name. Yes would add an optional `address` to `locationSchema`.
7. **Write GPS into Immich** for photos taken in the app without GPS: **no** (see the race above).
8. **Releases:** **one release, 2.7.0, when 7a–7c are done**; 7a alone can ship earlier if wanted.
9. **V3-9:** the proposed place-search phase is folded into 7c. When that branch is merged, mark
   `V3-9-Place-Search.md` as "folded into V3-7" and keep its provider notes; the roadmap and
   README rows already mention it.
10. **Existing Immich keys** need `asset.upload` for the camera: each traveller adds the permission
    (or makes a new key). Mention it in the 2.7.0 changelog.

## Verify before building (needs the real Immich / phones)
- Immich: multipart field names, `x-immich-checksum` / `duplicate` response, time until EXIF and
  thumbnail exist, `GET /api-keys/me`.
- Phones: does `capture` give a file with EXIF GPS on your Android and iPhone (iOS often strips
  it; HEIC → JPEG conversion); the app's own camera path in the installed PWA.
- ORS: `layers=venue` coverage around your travel areas, `focus.point` bias, quota.
- Cloudflare Tunnel request-size limit (should allow 25 MB; confirm for your plan).

## Status – ✅ implemented (2.7.0)
- **7a – guided editor:** `PostEditorPage` is three `EditorSection`s (Foto's → Waar, wanneer →
  Verhaal) with a progress list and a sticky bar (Bewaar als concept · Verder / Publiceren). Parts
  fold up to a summary line; an existing step opens with all three folded. `suggestFromPhotos` /
  `suggestionPatch` (`lib/places.ts`) propose travel, day/time and places (500 m median clusters,
  first 12 photos) behind *touched* flags, so a manual change or an existing/restored step is never
  overwritten; a blue note and "uit foto IMG_…" per place say what came from the photos. The draft
  stores the part (`Draft.section`).
- **7b – camera:** `CameraButton` ("Foto maken" with `capture` on touch devices, "Foto uploaden" on
  a computer) → `addLocalPhoto` stores the file in Dexie **v2** `photos` and uploads it at once with
  `POST /api/immich/upload` (raw body, magic-byte check, 25 MB, rate limit 20/min, viewer 403, no
  key 400, key without `asset.upload` 403 with an explaining message). The row's id stands in for
  the asset id in drafts and the outbox; `resolvePhotoIds` swaps it for the Immich id before
  `savePost` (offline/5xx: outbox with local ids, photo sent first on reconnect; 4xx: status
  `error` + message + "Opnieuw proberen"). Duplicates (`x-immich-checksum`) return the same asset.
  Rows are removed after publish/discard and after 14 days. `usePhotoPoints` reads the photos'
  EXIF (polling a fresh upload up to 5 × 2 s) so suggestions improve once Immich knows the file.
- **7c – places:** `/api/routing/capabilities`, `/suggest` (ORS autocomplete, `focus.point` bias),
  `/search` (Nominatim, `viewbox`, `bounded=0`, `addressdetails`) and `/reverse?place=1`
  (`venue ≤ 30 m`, `address ≤ 60 m`, `locality`). `PlaceSearch` is an ARIA combobox (arrow keys,
  Enter, Escape; live "n resultaten"); without an ORS key it searches on Zoek/Enter only.
  `usePlaceNaming` names new places with their locality, "Andere naam kiezen" offers venue /
  address / locality, "Andere plek zoeken" replaces a place, a marker drag renames an automatic
  name and keeps a typed one (with "Naam bij deze plek zoeken"). `ModeChips`: four modes + Meer.
- **V3-9** is folded into 7c; `V3-9-Place-Search.md` is not on this branch, so there was nothing to
  mark here (do it when that branch is merged).
- Decisions that differ slightly from the analysis: the capability flag is a small new endpoint
  (`/api/routing/capabilities`); `reverse` returns `place` only with `?place=1` (plain reverse and
  its callers unchanged, no extra Nominatim call per map tap); the naming hook lives in the page so
  suggested places are named while the map part is folded; no `localPhotos` on outbox items (the
  `photos` table is looked up instead); a best-effort wait of at most 7.5 s for the thumbnail before a
  publish (`waitForThumbnail`).
- No new dependency, no server migration. Changelog 2.7.0 tells travellers with an older Immich key
  to add `asset.upload`.
- Tests: `server/test/places.test.ts` (15: upload helpers and route cases, ORS/Nominatim fixtures,
  suggest/capabilities/reverse), `web/src/lib/places.test.ts`, `searcher.test.ts`, i18n key
  completeness. Checked in the browser against a fake Immich and fake ORS: suggestions from three
  photos, camera photo → upload → publish with the Immich id (Dexie row removed), search with the
  keyboard, name chips, replace a place, 403 and no-key messages, Immich down → pending → sent on
  `online`, phone width (375 px: no horizontal scroll, targets ≥ 44 px).

### Not done / to check
- Everything in *Verify before building* with a real Immich and real phones: multipart field names,
  `duplicate` and `asset.upload` on your Immich version, time until EXIF/thumbnail exist, whether
  `capture` keeps EXIF GPS on Android and iPhone (HEIC), the camera path in the installed PWA.
- ORS venue coverage around your travel areas and the daily quota; the Cloudflare 25 MB limit.
- 130 % and 200 % text size on a device; screenshots for the 2.7.0 changelog.
- Not covered by an automated browser test: the drag-rename of a marker (unit-tested logic only),
  Nominatim mode (tested on the server with fixtures; the browser check used the ORS mode).
