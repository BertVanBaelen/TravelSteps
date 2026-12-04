# Phase V3-8 – Photos

Status: ✅ implemented in 2.8.0 (see *Status* at the end)

Mockup board: *Desktop · photos* (phone/tablet follow the same structure with fewer columns).

## Goal
Every picture with its story: photos grouped per step, large thumbnails, and a slideshow to watch
the whole trip.

## Tasks

### Page (`LibraryPage.tsx`)
- Header: "Foto's", context bar line "Lofoten & Senja · 13 foto's · iedereen".
- Toggle **Per stap** (default) / **Per datum** (segmented control, 48 px).
- **Per stap**: one group per step with day badge, step title (link to the step) and "3 foto's";
  thumbnails in a grid. **Per datum**: groups per calendar day (current behaviour, restyled).
- Large thumbnails: column count from the container width in **em** (so columns drop as the text
  grows): phone 2, tablet 3, desktop 4–5. Square crops with 20 px radius; alt text "Open foto:
  …" from the step title.
- Tapping a photo opens the existing gallery/lightbox (with Download original).

### Slideshow – "Diavoorstelling"
- Full-screen viewer over the current selection, in step order: photo, and below it (never on
  top) the day badge and step title.
- Controls: previous / pause-play / next / close (48 px, labelled), arrow keys, space, Esc;
  swipe on touch. Auto-advance every ~5 s; "reduce motion" disables fades.
- Uses the preview-size media (not originals); preloads the next photo only.

### Server
- `LibraryPhoto` gains `postTitle` (if not present) so groups need no extra requests; grouping
  happens in the client from the existing list (already has `postId`, `date`).

## Compatibility
- Same endpoint (`/api/library`), fields added only. Offline: cached thumbnails as today; the
  slideshow shows only cached photos offline.

## Acceptance criteria
- Per stap and Per datum show the same photos; groups in the right order.
- Slideshow fully usable with keyboard and screen reader; stops at the end.
- Typecheck, lint, tests and build pass.

## Status – ✅ implemented (2.8.0)
- **Page:** `LibraryPage` has **Per stap** (default) and **Per datum** (`?per=datum`; the old
  `?per=reis` falls back to the default – the context bar already chooses the travel). A step group
  is the day badge, the step title as a link and "n foto's"; with "Alle reizen" the travel name is
  added. Grouping happens in the client (`lib/library.ts`), no server change: `LibraryPhoto` already
  carried `postTitle`. Square thumbnails with a 20 px radius, columns 2 / 3 / 4 / 5 at
  0 / 37.5 / 68.75 / 90 em. The existing lightbox (with Download origineel) is unchanged.
- **Slideshow:** `components/Slideshow.tsx`, started by the "Diavoorstelling" button over the
  photos shown (also when a travel is chosen). **Order: oldest step first**, photos of a step in
  their own order (`slideshowOrder`) – the page itself stays newest first, like the timeline. Photo
  with day badge, title and "n / N" under it; 5 s per photo, stops on the last; Vorige /
  Pauzeren-Afspelen / Volgende / Sluiten (48 px, text and icon; two rows on a phone); arrow keys,
  space, Esc, swipe; focus moves in and back, Tab stays inside; `aria-live` off while playing,
  polite while paused; preview size, only the next photo is preloaded; a photo that fails to load
  is skipped in the direction of travel; fade removed under `prefers-reduced-motion`.
- Tests: `web/src/lib/library.test.ts` (4). Checked in the browser on seeded data: both groupings
  show the same six photos, slideshow order and captions, auto-advance and stop at the end,
  space/arrows/Tab/Esc, focus return, the photo that returns 404 at the end, phone width (375 px:
  two columns, controls in two rows, no horizontal scroll, targets 48 px).

### Not done / to check
- Swiping, a screen reader (VoiceOver / TalkBack) and 130 % / 200 % text on real devices; the
  mockup's "Lofoten & Senja · 13 foto's · iedereen" line is not added to the context bar (the page
  group headers carry the counts).
- A broken thumbnail (photo deleted from Immich) still shows the browser's broken-image icon; the
  slideshow ends on it when it is the last photo.
- Offline: only photos that happen to be cached show; there is no "available offline" marker.
- Very large libraries: all groups render at once (thumbnails load lazily); no paging yet.
