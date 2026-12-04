import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { Location } from '@travelsteps/shared';
import { api } from '../api';
import { useOnline } from '../offline/db';
import type { RouteValue } from './LocationEditor';

export const pointKey = (p: { lat: number; lng: number }) => `${p.lat},${p.lng}`;

const without = (set: ReadonlySet<string>, key: string): ReadonlySet<string> => {
  const next = new Set(set);
  next.delete(key);
  return next;
};

async function lookup(lat: number, lng: number): Promise<string | undefined> {
  if (!navigator.onLine) return undefined;
  try {
    const r = await api<{ name: string | null }>(`/routing/reverse?lat=${lat}&lng=${lng}`);
    return r.name?.slice(0, 120) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Names the places of a step. A place that is new (from the map, GPS, a photo or a suggestion)
 * and has no name gets its locality in the background, unless the traveller types one first.
 * Which names were found automatically is remembered: dragging a pin renames those, and keeps a
 * name the traveller typed or picked.
 *
 * It lives in the editor page, not in the map component, so places suggested from photos are
 * named even while the map section is folded.
 */
export function usePlaceNaming(route: RouteValue, setRoute: Dispatch<SetStateAction<RouteValue>>) {
  const online = useOnline();
  /** Places already looked at: only new ones are named. */
  const seen = useRef(new Set<string>());
  /** Places whose name was found automatically. */
  const auto = useRef(new Set<string>());
  /** Points looked up right now. */
  const [naming, setNaming] = useState<ReadonlySet<string>>(new Set());
  /** Dragged places that kept a name of the traveller's: offer to look up one for the new spot. */
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());

  async function fill(key: string, lat: number, lng: number, force: boolean) {
    setNaming((s) => new Set(s).add(key));
    const name = await lookup(lat, lng);
    setNaming((s) => without(s, key));
    if (!name) return;
    setRoute((r) => {
      const i = r.locations.findIndex((l) => pointKey(l) === key && (force || !l.name));
      if (i < 0) return r;
      auto.current.add(key);
      return { ...r, locations: r.locations.map((l, j) => (j === i ? { ...l, name } : l)) };
    });
    setMoved((s) => without(s, key));
  }

  useEffect(() => {
    const present = new Set(route.locations.map(pointKey));
    for (const key of [...seen.current]) if (!present.has(key)) seen.current.delete(key);
    for (const key of [...auto.current]) if (!present.has(key)) auto.current.delete(key);
    for (const loc of route.locations) {
      const key = pointKey(loc);
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      if (!loc.name && online) void fill(key, loc.lat, loc.lng, false);
    }
  }, [route.locations, online]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    naming,
    moved,
    /** Places that exist when a step is opened: never named or renamed behind the traveller's back. */
    seed(locations: Location[]) {
      for (const l of locations) seen.current.add(pointKey(l));
    },
    /** The traveller typed or chose this name: it is theirs now. */
    claim(loc: Location) {
      auto.current.delete(pointKey(loc));
      setMoved((s) => without(s, pointKey(loc)));
    },
    /** A pin was dragged: the place at its new spot. */
    drag(from: Location, to: { lat: number; lng: number }): Location {
      const key = pointKey(from);
      const own = Boolean(from.name) && !auto.current.has(key);
      auto.current.delete(key);
      if (own) {
        setMoved((s) => new Set(s).add(pointKey(to)));
        return { ...from, ...to };
      }
      // An automatic name does not belong to the new spot: look for the one that does.
      const moved: Location = { ...from, ...to };
      delete moved.name;
      return moved;
    },
    /** "Naam bij deze plek zoeken". */
    rename(loc: Location) {
      void fill(pointKey(loc), loc.lat, loc.lng, true);
    },
  };
}

export type PlaceNaming = ReturnType<typeof usePlaceNaming>;
