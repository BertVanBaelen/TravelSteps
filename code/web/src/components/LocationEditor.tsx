import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  segmentKey,
  type GeocodeResult,
  type LatLng,
  type Location,
  type PlaceCandidates,
  type RoutePreview,
  type RoutingCapabilities,
  type Segment,
  type TransportMode,
} from '@travelsteps/shared';
import { api, errorMessage } from '../api';
import { useT } from '../i18n';
import { formatNumber } from '../lib/format';
import { DEFAULT_COLOR, createMap, drawSegment, fitTo, lineStyle } from '../lib/map';
import { clusterPhotos, type PhotoPoint } from '../lib/places';
import { useOnline } from '../offline/db';
import { Alert } from './Field';

import { MapIcon, PhotoIcon, PinIcon } from './icons';
import { Listbox } from './Listbox';
import { ModeChips } from './ModeChips';
import { modeOptions } from './ModeIcon';
import { PlaceSearch, type Bias } from './PlaceSearch';
import { pointKey, type PlaceNaming } from './placeNaming';

export interface RouteValue {
  locations: Location[];
  segments: Segment[];
  arrival: Segment | null;
}

interface Props {
  value: RouteValue;
  onChange: (v: RouteValue) => void;
  /** Names the places (lives in the editor page); see `usePlaceNaming`. */
  names: PlaceNaming;
  travelId: string;
  postId?: string;
  /** ISO date of the post (decides which post comes before it). */
  date: string;
  /** Photos of the step: how many, and what they know about time and place. */
  photoCount: number;
  photoPoints: PhotoPoint[];
  /** Small texts under a place ("uit foto IMG_4102"), by "lat,lng". */
  hints?: Record<string, string>;
  /** Called with the totals of a calculated route. */
  onRoute?: (preview: RoutePreview) => void;
  /** The traveller changed the places by hand (so suggestions leave them alone). */
  onEdit?: () => void;
}

const sameLoc = (a: Location | undefined, b: Location | undefined) =>
  !!a && !!b && a.lat === b.lat && a.lng === b.lng;

/** One segment per consecutive pair; cached geometry is kept only while still valid. */
export function normalizeRoute(v: RouteValue, previousFirst?: Location): RouteValue {
  const { locations } = v;
  const segments: Segment[] = [];
  for (let i = 0; i < locations.length - 1; i++) {
    const old = v.segments[i];
    const mode: TransportMode = old?.mode ?? v.segments[i - 1]?.mode ?? v.arrival?.mode ?? 'lopen';
    const key = segmentKey(mode, locations[i]!, locations[i + 1]!);
    segments.push(old && old.key === key ? old : { mode });
  }
  let arrival = v.arrival;
  if (
    arrival &&
    (locations.length === 0 || (previousFirst && !sameLoc(previousFirst, locations[0])))
  ) {
    arrival = { mode: arrival.mode };
  }
  return { locations, segments, arrival };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function markerIcon(n: number): L.DivIcon {
  return L.divIcon({
    className: 'loc-marker',
    html: `<span>${n}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

/** Names offered for a point, as chips (the current name is left out). */
type NameChoices =
  { index: number; status: 'loading' } | { index: number; status: 'ready'; place: PlaceCandidates };

export function LocationEditor({
  value,
  onChange,
  names,
  travelId,
  postId,
  date,
  photoCount,
  photoPoints,
  hints = {},
  onRoute,
  onEdit,
}: Props) {
  const msg = useT();
  const online = useOnline();
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const [addMode, setAddMode] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [routeInfo, setRouteInfo] = useState<RoutePreview | null>(null);
  const [routing, setRouting] = useState(false);
  const [autocomplete, setAutocomplete] = useState(false);
  const [choices, setChoices] = useState<NameChoices | null>(null);
  /** Index of the place that is being replaced through a new search. */
  const [replacing, setReplacing] = useState<number | null>(null);
  const [fromHints, setFromHints] = useState<Record<string, string>>({});

  // Latest value for map event handlers.
  const valueRef = useRef(value);
  valueRef.current = value;
  const addModeRef = useRef(addMode);
  addModeRef.current = addMode;
  const namesRef = useRef(names);
  namesRef.current = names;
  /** Where the traveller moved the map to: the best guess of where they want to search. */
  const movedTo = useRef<Bias | null>(null);
  const routeInfoRef = useRef(routeInfo);
  routeInfoRef.current = routeInfo;
  const photoPointsRef = useRef(photoPoints);
  photoPointsRef.current = photoPoints;

  const update = (next: RouteValue, byTraveller = true) => {
    if (byTraveller) onEdit?.();
    onChange(normalizeRoute(next, valueRef.current.locations[0]));
  };

  // Search while typing only exists with an OpenRouteService key; the server says which.
  useEffect(() => {
    if (!online) return;
    api<RoutingCapabilities>('/routing/capabilities')
      .then((c) => setAutocomplete(c.autocomplete))
      .catch(() => undefined);
  }, [online]);

  /** Results are biased towards (never restricted to) the area the traveller is working in. */
  function searchBias(): Bias | null {
    const last = valueRef.current.locations.at(-1);
    const photo = photoPointsRef.current.find((p) => p.lat !== null && p.lng !== null);
    const arrival = routeInfoRef.current?.arrival?.geometry?.[0];
    return (
      movedTo.current ??
      (last ? { lat: last.lat, lng: last.lng } : null) ??
      (photo ? { lat: photo.lat!, lng: photo.lng! } : null) ??
      (arrival ? { lat: arrival[0], lng: arrival[1] } : null)
    );
  }

  /** Adds the points right away; the names arrive from `usePlaceNaming` when they have none. */
  function addPoints(points: Location[]) {
    const current = valueRef.current;
    const locations = [...current.locations];
    for (const p of points) {
      const loc = { lat: round6(p.lat), lng: round6(p.lng), ...(p.name ? { name: p.name } : {}) };
      if (locations.length >= 50) break;
      if (sameLoc(locations[locations.length - 1], loc)) continue;
      locations.push(loc);
    }
    update({ ...current, locations });
  }

  const addPointsRef = useRef(addPoints);
  addPointsRef.current = addPoints;

  // Create the map once.
  useEffect(() => {
    if (!mapEl.current) return;
    const map = createMap(mapEl.current, true);
    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!addModeRef.current) return;
      setAddMode(false);
      addPointsRef.current([{ lat: e.latlng.lat, lng: e.latlng.lng }]);
    });
    // Only a drag by the traveller counts (fitting the view to the points does not).
    map.on('dragend', () => {
      const c = map.getCenter();
      movedTo.current = { lat: c.lat, lng: c.lng };
    });
    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);
    fitTo(
      map,
      valueRef.current.locations.map((l) => [l.lat, l.lng] as LatLng),
    );
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Toggle via classList: a React className update would wipe Leaflet's own classes
  // (leaflet-container clips the tiles), letting the map spill out of its box.
  useEffect(() => {
    mapEl.current?.classList.toggle('map-adding', addMode);
  }, [addMode]);

  // Redraw points and lines.
  const pointsSig = value.locations.map((l) => `${l.lat},${l.lng}`).join(';');
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const { locations, segments, arrival } = value;
    if (arrival?.geometry && arrival.geometry.length >= 2) {
      L.polyline(arrival.geometry, lineStyle(arrival, '#4b5651', true)).addTo(layer);
    }
    for (let i = 0; i < locations.length - 1; i++) {
      drawSegment(
        layer,
        segments[i] ?? { mode: 'lopen' },
        locations[i]!,
        locations[i + 1]!,
        DEFAULT_COLOR,
      );
    }
    locations.forEach((loc, i) => {
      const marker = L.marker([loc.lat, loc.lng], {
        icon: markerIcon(i + 1),
        draggable: true,
      }).addTo(layer);
      if (loc.name) marker.bindTooltip(loc.name);
      marker.on('dragend', () => {
        const p = marker.getLatLng();
        const current = valueRef.current;
        const from = current.locations[i];
        if (!from) return;
        const moved = namesRef.current.drag(from, { lat: round6(p.lat), lng: round6(p.lng) });
        update({
          ...current,
          locations: current.locations.map((l, j) => (j === i ? moved : l)),
        });
      });
    });
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fit the view when points are added or removed (not on every drag).
  const count = value.locations.length;
  useEffect(() => {
    const map = mapRef.current;
    if (map && count > 0)
      fitTo(
        map,
        valueRef.current.locations.map((l) => [l.lat, l.lng] as LatLng),
      );
  }, [count]);

  // Calculate the route (debounced) when points or modes change.
  const routeSig = JSON.stringify([
    pointsSig,
    value.segments.map((s) => s.mode),
    value.arrival?.mode ?? null,
    travelId,
    date,
  ]);
  useEffect(() => {
    if (!online || (value.locations.length === 0 && !value.arrival)) {
      setRouteInfo(null);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setRouting(true);
      try {
        const current = valueRef.current;
        const preview = await api<RoutePreview>('/routing/preview', {
          method: 'POST',
          body: {
            travelId: travelId || undefined,
            postId,
            date,
            locations: current.locations,
            segments: current.segments,
            arrival: current.arrival,
          },
        });
        if (cancelled) return;
        setRouteInfo(preview);
        // Latest locations: a place name may have arrived while the route was calculated.
        onChange({
          locations: valueRef.current.locations,
          segments: preview.segments,
          arrival: preview.arrival,
        });
        onRoute?.(preview);
      } catch {
        if (!cancelled) setRouteInfo(null);
      } finally {
        if (!cancelled) setRouting(false);
      }
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [routeSig, online]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(
        err instanceof Error && !(err as { status?: number }).status
          ? err.message
          : errorMessage(err),
      );
    } finally {
      setBusy(null);
    }
  }

  function addGps() {
    void run('gps', async () => {
      if (!navigator.geolocation) throw new Error(msg.locations.gpsUnavailable);
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 20_000,
          maximumAge: 30_000,
        }),
      ).catch(() => {
        throw new Error(msg.locations.gpsFailed);
      });
      addPoints([{ lat: pos.coords.latitude, lng: pos.coords.longitude }]);
    });
  }

  /** One place per group of photos (a photo within 500 m of the last one is the same place). */
  function fromPhotos() {
    setError(null);
    const clusters = clusterPhotos(photoPoints);
    if (clusters.length === 0) {
      setError(msg.locations.noPhotoGps);
      return;
    }
    const next: Record<string, string> = {};
    for (const c of clusters) {
      if (c.from) next[pointKey(c)] = msg.locations.fromPhoto(c.from);
    }
    setFromHints((h) => ({ ...h, ...next }));
    addPoints(
      clusters.map((c) => ({ lat: c.lat, lng: c.lng, ...(c.name ? { name: c.name } : {}) })),
    );
  }

  /** A search result becomes a new place, named after it. */
  function pickResult(r: GeocodeResult) {
    addPoints([{ lat: r.lat, lng: r.lng, name: (r.title ?? r.name.split(',')[0]!).slice(0, 120) }]);
  }

  /** "Andere plek zoeken": the result replaces this place, with its name. */
  function replaceWith(i: number, r: GeocodeResult) {
    const name = (r.title ?? r.name.split(',')[0]!).slice(0, 120);
    const loc = { lat: round6(r.lat), lng: round6(r.lng), name };
    names.claim(loc);
    update({ ...value, locations: value.locations.map((l, j) => (j === i ? loc : l)) });
    setReplacing(null);
  }

  const setLocation = (i: number, patch: Partial<Location>) =>
    update({
      ...value,
      locations: value.locations.map((l, j) => (j === i ? { ...l, ...patch } : l)),
    });

  function move(i: number, dir: -1 | 1) {
    const locations = [...value.locations];
    const [item] = locations.splice(i, 1);
    locations.splice(i + dir, 0, item!);
    update({ ...value, locations });
  }

  const remove = (i: number) => {
    setChoices(null);
    setReplacing(null);
    update({ ...value, locations: value.locations.filter((_, j) => j !== i) });
  };

  const setMode = (i: number, mode: TransportMode) =>
    update({ ...value, segments: value.segments.map((s, j) => (j === i ? { mode } : s)) });

  /** Shows (or hides) the names this spot can have: the place, the address, the locality. */
  function toggleNames(i: number) {
    if (choices?.index === i) {
      setChoices(null);
      return;
    }
    const loc = value.locations[i];
    if (!loc) return;
    setChoices({ index: i, status: 'loading' });
    api<{ place?: PlaceCandidates }>(`/routing/reverse?lat=${loc.lat}&lng=${loc.lng}&place=1`)
      .then((r) =>
        setChoices((c) =>
          c?.index === i ? { index: i, status: 'ready', place: r.place ?? {} } : c,
        ),
      )
      .catch(() =>
        setChoices((c) => (c?.index === i ? { index: i, status: 'ready', place: {} } : c)),
      );
  }

  function nameChips(i: number, place: PlaceCandidates) {
    const current = value.locations[i]?.name;
    const all = [
      place.venue && {
        key: 'venue',
        name: place.venue.name,
        label: msg.locations.venueName(
          place.venue.name,
          place.venue.kind ?? null,
          place.venue.distanceM ?? null,
        ),
      },
      place.address && { key: 'address', name: place.address, label: place.address },
      place.locality && { key: 'locality', name: place.locality, label: place.locality },
    ].filter((c): c is { key: string; name: string; label: string } => Boolean(c));
    return all.filter((c) => c.name !== current).slice(0, 3);
  }

  const noPlaces = value.locations.length === 0;
  const loadingLabel =
    busy === 'gps'
      ? msg.locations.locating
      : names.naming.size > 0
        ? msg.locations.lookingUp
        : routing
          ? msg.locations.routing
          : null;

  return (
    <div className="stack location-editor">
      <PlaceSearch
        autocomplete={autocomplete}
        online={online}
        bias={searchBias}
        onPick={pickResult}
      />

      <div className="row-actions">
        <button
          type="button"
          className="btn btn-small btn-secondary"
          onClick={addGps}
          disabled={busy !== null}
        >
          <PinIcon /> {busy === 'gps' ? msg.locations.locating : msg.locations.gps}
        </button>
        <button
          type="button"
          className={`btn btn-small ${addMode ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => setAddMode((m) => !m)}
          aria-pressed={addMode}
        >
          <MapIcon /> {addMode ? msg.locations.tapMap : msg.locations.mapTap}
        </button>
        <button
          type="button"
          className="btn btn-small btn-secondary"
          onClick={fromPhotos}
          disabled={photoCount === 0 || busy !== null}
          title={photoCount === 0 ? msg.locations.noPhotos : undefined}
        >
          <PhotoIcon /> {msg.locations.fromPhotos}
        </button>
      </div>
      {error && <Alert kind="error">{error}</Alert>}

      <div className="editor-map-wrap" aria-busy={loadingLabel !== null}>
        <div ref={mapEl} className="map editor-map" />
        {loadingLabel && (
          <div className="map-loading" role="status">
            <span className="map-loading-pill">
              <span className="spinner" aria-hidden="true" />
              {loadingLabel}
            </span>
          </div>
        )}
      </div>

      <div className="field">
        <label className="field-label" htmlFor="arrival">
          {msg.locations.arrival}
        </label>
        <Listbox
          id="arrival"
          variant="field"
          title={msg.locations.arrival}
          selected={noPlaces ? '' : (value.arrival?.mode ?? '')}
          disabled={noPlaces}
          onSelect={(id) =>
            update({ ...value, arrival: id ? { mode: id as TransportMode } : null })
          }
          options={[
            {
              id: '',
              label: msg.locations.noArrival,
              icon: (
                <span className="picker-icon picker-icon-muted">
                  <PinIcon />
                </span>
              ),
            },
            ...modeOptions(),
          ]}
        />
        <span className="field-hint">
          {noPlaces ? msg.locations.arrivalNeedsPlace : msg.locations.arrivalHint}
        </span>
      </div>

      {value.locations.length === 0 ? (
        <p className="muted">{msg.locations.empty}</p>
      ) : (
        <ol className="loc-list">
          {value.locations.map((loc, i) => {
            const key = pointKey(loc);
            const hint = hints[key] ?? fromHints[key];
            return (
              <li key={i}>
                <div className="loc-row">
                  <span className="loc-num">{i + 1}</span>
                  <input
                    value={loc.name ?? ''}
                    onChange={(e) => {
                      names.claim(loc);
                      setLocation(i, { name: e.target.value || undefined });
                    }}
                    placeholder={
                      names.naming.has(key)
                        ? msg.locations.lookingUp
                        : `${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}`
                    }
                    aria-label={msg.locations.name(i + 1)}
                    maxLength={120}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => move(i, -1)}
                    disabled={i === 0}
                    aria-label={msg.editor.moveUp}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => move(i, 1)}
                    disabled={i === value.locations.length - 1}
                    aria-label={msg.editor.moveDown}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="icon-btn btn-danger"
                    onClick={() => remove(i)}
                    aria-label={msg.common.delete}
                  >
                    ×
                  </button>
                </div>
                {hint && <p className="loc-hint muted">{hint}</p>}
                <div className="loc-tools">
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => toggleNames(i)}
                    aria-expanded={choices?.index === i}
                  >
                    {msg.locations.otherName}
                  </button>
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => setReplacing(replacing === i ? null : i)}
                    disabled={!online}
                    aria-expanded={replacing === i}
                  >
                    {msg.locations.searchAgain}
                  </button>
                  {names.moved.has(key) && (
                    <button
                      type="button"
                      className="btn-text"
                      onClick={() => names.rename(loc)}
                      disabled={!online || names.naming.has(key)}
                    >
                      {msg.locations.nameForSpot}
                    </button>
                  )}
                </div>
                {choices?.index === i && (
                  <div
                    className="name-chips"
                    role="group"
                    aria-label={msg.locations.namesTitle(i + 1)}
                  >
                    {choices.status === 'loading' && (
                      <span className="muted">{msg.locations.namesLoading}</span>
                    )}
                    {choices.status === 'ready' && nameChips(i, choices.place).length === 0 && (
                      <span className="muted">{msg.locations.namesNone}</span>
                    )}
                    {choices.status === 'ready' &&
                      nameChips(i, choices.place).map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          className="name-chip"
                          onClick={() => {
                            names.claim(loc);
                            setLocation(i, { name: c.name.slice(0, 120) });
                            setChoices(null);
                          }}
                        >
                          {c.label}
                        </button>
                      ))}
                  </div>
                )}
                {replacing === i && (
                  <PlaceSearch
                    autocomplete={autocomplete}
                    online={online}
                    bias={() => ({ lat: loc.lat, lng: loc.lng })}
                    onPick={(r) => replaceWith(i, r)}
                    onCancel={() => setReplacing(null)}
                    autoFocus
                  />
                )}
                {i < value.segments.length && (
                  <div className="loc-segment">
                    <span className="field-label">{msg.locations.howContinued}</span>
                    <ModeChips
                      value={value.segments[i]!.mode}
                      label={msg.locations.mode(i + 1, i + 2)}
                      onChange={(mode) => setMode(i, mode)}
                    />
                    {value.segments[i]!.distanceKm !== undefined && (
                      <span className="muted">
                        {formatNumber(value.segments[i]!.distanceKm!)} km
                      </span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <p className="muted route-status" aria-live="polite">
        {!online
          ? msg.locations.routeOffline
          : routing
            ? msg.locations.routing
            : routeInfo && value.locations.length > 1
              ? msg.locations.routeTotal(
                  formatNumber(routeInfo.distanceKm),
                  formatNumber(routeInfo.ascentM),
                )
              : ''}
        {online && routeInfo?.fallback && !routing && ` ${msg.locations.fallback}`}
      </p>
    </div>
  );
}
