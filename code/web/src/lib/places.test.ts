import { describe, expect, it } from 'vitest';
import type { TravelSummary } from '@travelsteps/shared';
import {
  clusterPhotos,
  placeName,
  suggestFromPhotos,
  suggestionPatch,
  travelFor,
  type PhotoPoint,
} from './places';

const photo = (
  id: string,
  takenAt: string | null,
  lat: number | null,
  lng: number | null,
  extra = {},
) => ({ id, takenAt, lat, lng, place: null, fileName: `IMG_${id}.jpg`, ...extra }) as PhotoPoint;

const travel = (id: string, startDate: string, endDate: string | null, canPost = true) =>
  ({ id, startDate, endDate, canPost }) as TravelSummary;

describe('clusterPhotos', () => {
  it('maakt van foto’s in tijdsvolgorde plaatsen, met de mediaan als punt', () => {
    const clusters = clusterPhotos([
      photo('3', '2026-07-07T18:00:00Z', 60.5, 8.5),
      photo('1', '2026-07-07T10:00:00Z', 60.4, 8.4),
      photo('2', '2026-07-07T10:05:00Z', 60.4004, 8.4004),
      photo('4', '2026-07-07T10:09:00Z', 60.4002, 8.4002),
    ]);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]).toMatchObject({ lat: 60.4002, lng: 8.4002, count: 3, from: 'IMG_1.jpg' });
    expect(clusters[1]).toMatchObject({ lat: 60.5, lng: 8.5, count: 1, from: 'IMG_3.jpg' });
  });

  it('houdt dezelfde plek apart als je er later terugkomt (A, B, A = drie plaatsen)', () => {
    const clusters = clusterPhotos([
      photo('1', '2026-07-07T09:00:00Z', 60.4, 8.4),
      photo('2', '2026-07-07T12:00:00Z', 60.5, 8.5),
      photo('3', '2026-07-07T15:00:00Z', 60.4, 8.4),
    ]);
    expect(clusters.map((c) => c.lat)).toEqual([60.4, 60.5, 60.4]);
  });

  it('gebruikt 500 m als grens', () => {
    // 0.004 degrees of latitude is about 445 m, 0.006 about 667 m.
    expect(
      clusterPhotos([
        photo('1', '2026-07-07T09:00:00Z', 60, 8),
        photo('2', '2026-07-07T09:01:00Z', 60.004, 8),
      ]),
    ).toHaveLength(1);
    expect(
      clusterPhotos([
        photo('1', '2026-07-07T09:00:00Z', 60, 8),
        photo('2', '2026-07-07T09:01:00Z', 60.006, 8),
      ]),
    ).toHaveLength(2);
  });

  it('slaat foto’s zonder GPS over, neemt de plaatsnaam van Immich mee en kan met niets overweg', () => {
    expect(clusterPhotos([])).toEqual([]);
    expect(clusterPhotos([photo('1', '2026-07-07T09:00:00Z', null, null)])).toEqual([]);
    const [c] = clusterPhotos([
      photo('1', '2026-07-07T09:00:00Z', 60.4, 8.4),
      photo('2', '2026-07-07T09:01:00Z', 60.4, 8.4, { place: 'Geilo, Noorwegen' }),
    ]);
    expect(c!.name).toBe('Geilo, Noorwegen');
  });

  it('zet foto’s zonder tijd achteraan', () => {
    const clusters = clusterPhotos([
      photo('a', null, 61, 9),
      photo('b', '2026-07-07T09:00:00Z', 60, 8),
    ]);
    expect(clusters.map((c) => c.lat)).toEqual([60, 61]);
  });
});

describe('suggesties', () => {
  const travels = [
    travel('lofoten', '2026-07-04', '2026-07-16'),
    travel('vorig', '2026-06-01', null),
    travel('alleen-lezen', '2026-07-01', '2026-07-31', false),
  ];

  it('kiest de reis waarin de foto valt (de recentst begonnen), en geen reis waarin je niet mag schrijven', () => {
    expect(travelFor('2026-07-07T12:00:00', travels)).toBe('lofoten');
    expect(travelFor('2026-06-20T12:00:00', travels)).toBe('vorig');
    expect(travelFor('2025-01-01T12:00:00', travels)).toBeNull();
  });

  it('vult reis, tijd en plaatsen in uit twee foto’s', () => {
    const s = suggestFromPhotos(
      [photo('2', '2026-07-07T15:30:00', 60.9, 8.9), photo('1', '2026-07-07T10:15:00', 60.4, 8.4)],
      travels,
    );
    expect(s.takenAt).toBe('2026-07-07T10:15:00');
    expect(s.travelId).toBe('lofoten');
    expect(s.places).toHaveLength(2);
  });

  const s = suggestFromPhotos(
    [photo('1', '2026-07-07T10:15:00', 60.4, 8.4), photo('2', '2026-07-07T15:30:00', 60.9, 8.9)],
    travels,
  );
  const empty = { travelId: '', date: '2026-07-08T12:00', locations: [] };

  it('past alles toe op een leeg formulier', () => {
    expect(suggestionPatch(s, {}, empty, false)).toEqual({
      travelId: 'lofoten',
      takenAt: '2026-07-07T10:15:00',
      places: s.places,
    });
  });

  it('overschrijft nooit wat de reiziger zelf aanpaste', () => {
    expect(suggestionPatch(s, { travel: true, date: true, places: true }, empty, false)).toEqual(
      {},
    );
    expect(suggestionPatch(s, { date: true }, empty, false)).toEqual({
      travelId: 'lofoten',
      places: s.places,
    });
  });

  it('laat bestaande plaatsen met rust, tenzij ze zelf een eerdere suggestie waren', () => {
    const withPlace = { ...empty, travelId: 'lofoten', locations: [{ lat: 1, lng: 2 }] };
    expect(suggestionPatch(s, {}, withPlace, false).places).toBeUndefined();
    expect(suggestionPatch(s, {}, withPlace, true).places).toEqual(s.places);
    // Same travel already chosen: nothing to change there.
    expect(suggestionPatch(s, {}, withPlace, false).travelId).toBeUndefined();
  });

  it('doet niets zonder bruikbare foto’s', () => {
    const none = suggestFromPhotos([photo('1', null, null, null)], travels);
    expect(suggestionPatch(none, {}, empty, false)).toEqual({});
  });
});

describe('placeName', () => {
  it('geeft een gekozen zoekresultaat zijn eigen titel, anders het eerste deel van het label', () => {
    expect(placeName({ title: 'Pizzeria Roma', name: 'Pizzeria Roma, Gent, België' })).toBe(
      'Pizzeria Roma',
    );
    expect(placeName({ name: 'Gent, Oost-Vlaanderen, België' })).toBe('Gent');
    // An empty title is no title.
    expect(placeName({ title: '', name: 'Gent, België' })).toBe('Gent');
  });

  it('knipt af op 120 tekens, zoals de editor het veld begrenst', () => {
    expect(placeName({ name: 'x'.repeat(300) })).toHaveLength(120);
  });
});
