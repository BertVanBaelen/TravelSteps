# Phase V3-9 – Place search

Status: ✅ search delivered in 2.7.0 (with V3-7); gaps closed in 2.9.0

The first version of this analysis (26 Nov) proposed a place search with a choice of providers. It
was written before V3-7 shipped and 2.7.0 already contains almost all of it. This file now records
what exists, the decisions the code took, and the few gaps 2.9.0 closed.

## Goal
Let a traveller find a real-world place while adding or editing a step, select it, and use its
name and coordinates as a place of the step. Manual entry, map tap, current location and
photo-based places stay.

## Delivered in 2.7.0

| Requirement | Where |
|-------------|-------|
| Labelled field, ARIA combobox, keyboard and screen-reader support, 48 px results | `PlaceSearch.tsx` |
| Start at 3 characters, 300 ms pause, stale requests aborted, out-of-order answers ignored, max 6 results | `lib/searcher.ts` (+ `searcher.test.ts`), `PlaceSearch.tsx` |
| Loading, empty, error and "only works online" states in Dutch and English | `PlaceSearch.tsx`, `locales/*` |
| Result kind (place, address, town), a short title and context to tell equal names apart | `routing/service.ts` (`orsResult`, `nominatimResult`) |
| Results near – never restricted to – the map area, the last place, the first photo with GPS or the arrival point; no location permission needed | `LocationEditor.searchBias` |
| Provider key never in the browser; requests go through the app server with rate limits (30–60/min) and an LRU cache | `routes/routing.ts`, `RoutingService.cached` |
| Picking a result **adds** a new place; **Andere plek zoeken** **replaces** one, explicitly | `LocationEditor.pickResult` / `replaceWith` |
| The title is only a suggestion and stays editable; typing never moves the coordinates | `LocationEditor` name input, `usePlaceNaming.claim` |
| Search needs a connection; the rest of the editor, saving and the offline outbox do not | `PlaceSearch` (disabled offline), `useOnline` |
| Existing representation (`Location` with name, lat, lng); no schema or API change | `shared/src/content.ts` |

## Decisions (the open questions of the first analysis)
1. **Provider:** OpenRouteService when a key is set (the key is already needed for routes; it has
   autocomplete), the public Nominatim without a key (search on a button only, because Nominatim
   forbids search-as-you-type). **No** Photon, Geoapify, Mapbox or Google and **no** provider-neutral
   interface: there is one implementation per mode, `ORS_URL` can point at an own ORS server, and
   Mapbox and Google have rules about storing results (unchecked here) that matter for a travel
   diary. Revisit only if the ORS quota or terms become a problem.
2. **Place title:** the venue or address name when the result has one, else the town (`title`);
   the rest of the label is shown as `context`. One helper, `placeName`, makes the name.
3. **Several places:** a search always appends; replacing is the separate "Andere plek zoeken".
4. **Coordinates:** a result sets them; renaming never moves them; dragging a marker moves them.
5. **Scope:** venues, addresses and towns.
6. **Bias:** see above; never required.
7. **Privacy:** what is typed and the coordinates around it (4 decimals, about 10 m) go to the
   provider through the server, together with nothing that identifies the traveller. The hint under
   the search field names the provider (OpenRouteService or Nominatim) and the README says so.

## Closed in 2.9.0
- **Nominatim usage policy** (the public server allows 1 request per second for the whole
  application and wants an identifying `User-Agent`): all calls go through
  `RoutingService.nominatim()` with a `Pacer` that starts them at least 1 s apart; a call that would
  wait more than 6 s fails like any upstream error (search → "lukt nu niet", reverse → no name, the
  traveller can type one). Before this, places suggested from photos fired their lookups at once.
  The `User-Agent` is `TravelSteps/<version> (+<repository URL>)`.
- **Attribution:** the OpenRouteService terms ask for "© openrouteservice.org by HeiGIT | Map data
  © OpenStreetMap contributors" wherever its data is shown; the map credit says so.
- **Privacy line** under the search field, naming the service that receives the text.
- **One name helper** (`placeName`, tested) instead of the same expression in three places.

## Not done, on purpose
- **Provider swap / second provider** (Photon etc.): see decision 1.
- **Component tests** for add-versus-replace and "typing never changes coordinates": the web tests
  run in a node environment and a DOM test setup is not worth a dependency for two handlers. The
  logic that can go wrong (debounce, order, naming) is unit-tested; the rest is in the manual checks.
- Known limits, not changed: a picked result equal to the last place is ignored silently, and a
  step holds at most 50 places.

## Manual checks (not done on real devices yet)
- Search while typing with an ORS key and with the quota used up (error state, step still saves).
- Without a key: **Zoek** twice in a row and a step with several photo places – names arrive one by
  one. A burst holds at most 7 lookups (1 s apart, 6 s maximum wait); further places stay unnamed
  until the traveller types a name, because the editor does not retry a place it has tried.
- Offline: the field is disabled and says so; map, GPS and typed names still work.
- 100–200 % text: result list and the longer credit on narrow maps do not cover controls.
- Screen reader: result count is announced, arrow keys move through the list.

## Acceptance criteria
- The criteria of the first analysis hold as listed above; the Nominatim queue, `User-Agent` and
  `placeName` are covered by tests (`server/test/places.test.ts`, `web/src/lib/places.test.ts`).
- Typecheck, lint, tests and build pass.
