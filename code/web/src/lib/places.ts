import {
  haversineKm,
  type GeocodeResult,
  type Location,
  type TravelSummary,
} from '@travelsteps/shared';
import { dayOf } from './travel';

/** What the editor knows about one photo: from Immich, or from the phone for a new one. */
export interface PhotoPoint {
  id: string;
  /** Capture time (ISO). */
  takenAt: string | null;
  lat: number | null;
  lng: number | null;
  /** City and country as Immich knows them. */
  place: string | null;
  fileName: string | null;
}

/** Photos closer together than this are the same place. */
export const CLUSTER_METERS = 500;

export interface PlaceCluster {
  lat: number;
  lng: number;
  /** Place name from the photo (Immich), when there is one. */
  name?: string;
  /** File name of the first photo here ("uit foto IMG_4102"). */
  from: string | null;
  count: number;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Photos in time order become places: a photo within `CLUSTER_METERS` of the place being built
 * belongs to it, a photo further away starts the next place (so A, B, A gives three places, the
 * way the day went). A place sits at the median coordinate of its photos.
 */
export function clusterPhotos(photos: PhotoPoint[], meters = CLUSTER_METERS): PlaceCluster[] {
  const located = photos
    .filter((p): p is PhotoPoint & { lat: number; lng: number } => p.lat !== null && p.lng !== null)
    .sort((a, b) => (a.takenAt ?? '9999').localeCompare(b.takenAt ?? '9999'));
  const groups: (typeof located)[] = [];
  for (const photo of located) {
    const group = groups[groups.length - 1];
    const center: [number, number] | null = group
      ? [median(group.map((p) => p.lat)), median(group.map((p) => p.lng))]
      : null;
    if (group && center && haversineKm(center, [photo.lat, photo.lng]) * 1000 <= meters) {
      group.push(photo);
    } else {
      groups.push([photo]);
    }
  }
  return groups.map((group) => ({
    lat: round6(median(group.map((p) => p.lat))),
    lng: round6(median(group.map((p) => p.lng))),
    ...(group.find((p) => p.place)?.place
      ? { name: group.find((p) => p.place)!.place!.slice(0, 120) }
      : {}),
    from: group[0]!.fileName,
    count: group.length,
  }));
}

/** The travel the day falls in (the most recently started when several do). */
export function travelFor(iso: string, travels: TravelSummary[]): string | null {
  const day = dayOf(iso);
  const matches = travels
    .filter((t) => t.canPost && t.startDate <= day && (!t.endDate || day <= t.endDate))
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  return matches[0]?.id ?? null;
}

export interface Suggestion {
  /** Earliest capture time (ISO). */
  takenAt: string | null;
  travelId: string | null;
  places: PlaceCluster[];
}

export function suggestFromPhotos(photos: PhotoPoint[], travels: TravelSummary[]): Suggestion {
  const times = photos.map((p) => p.takenAt).filter((t): t is string => !!t);
  const takenAt = times.length ? times.reduce((a, b) => (a < b ? a : b)) : null;
  return {
    takenAt,
    travelId: takenAt ? travelFor(takenAt, travels) : null,
    places: clusterPhotos(photos),
  };
}

/** What the traveller has changed by hand: those parts are never overwritten by a suggestion. */
export type Touched = Partial<Record<'travel' | 'date' | 'places', boolean>>;

export interface EditorValues {
  travelId: string;
  /** `YYYY-MM-DDTHH:mm` local. */
  date: string;
  locations: Location[];
}

export interface SuggestionPatch {
  travelId?: string;
  /** ISO moment: the earliest photo. */
  takenAt?: string;
  places?: PlaceCluster[];
}

/**
 * The parts of a suggestion that may be applied: only what is untouched, and only places
 * when none are there yet (or the ones there are an earlier suggestion).
 */
export function suggestionPatch(
  s: Suggestion,
  touched: Touched,
  current: EditorValues,
  suggestedBefore: boolean,
): SuggestionPatch {
  const patch: SuggestionPatch = {};
  if (!touched.travel && s.travelId && s.travelId !== current.travelId) patch.travelId = s.travelId;
  if (!touched.date && s.takenAt) patch.takenAt = s.takenAt;
  if (
    !touched.places &&
    s.places.length > 0 &&
    (current.locations.length === 0 || suggestedBefore)
  ) {
    patch.places = s.places;
  }
  return patch;
}

/** The name a search result gives a place: its own title, else the first part of its label. */
export function placeName(r: Pick<GeocodeResult, 'title' | 'name'>): string {
  return (r.title || r.name.split(',')[0]!).trim().slice(0, 120);
}
