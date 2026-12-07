import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ImmichAsset } from '@travelsteps/shared';
import { api } from '../api';
import { db } from '../offline/db';
import type { LocalPhotoView } from '../offline/photos';
import type { PhotoPoint } from './places';

/** Only the first photos feed the suggestions: enough to know the day, and few requests. */
const MAX_PHOTOS = 12;
/** Immich reads a new file's EXIF a little later: ask again a few times. */
const POLL_MS = 2000;
const POLLS = 5;

/** Immich has read the file's EXIF once it knows the picture size. */
const hasExif = (a: ImmichAsset) => a.width !== null;

/**
 * Time, position and place of the first photos of a step, from Immich or (for a photo taken
 * in the app that is not in Immich yet, or has no EXIF yet) from the phone.
 */
export function usePhotoPoints(ids: string[], local: Map<string, LocalPhotoView>): PhotoPoint[] {
  const [assets, setAssets] = useState<Record<string, ImmichAsset>>({});
  const started = useRef(new Set<string>());
  const mounted = useRef(true);
  const localRef = useRef(local);
  localRef.current = local;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** The Immich asset behind a photo: itself, or the upload of a photo taken in the app. */
  const assetOf = (id: string): string | null => {
    const stored = local.get(id);
    return stored ? (stored.assetId ?? null) : id;
  };

  const load = useCallback((assetId: string, attempt: number) => {
    api<{ asset: ImmichAsset }>(`/immich/assets/${assetId}`)
      .then(({ asset }) => {
        if (!mounted.current) return;
        setAssets((a) => ({ ...a, [assetId]: asset }));
        const taken = [...localRef.current.values()].some((l) => l.assetId === assetId);
        if (taken && !hasExif(asset) && attempt < POLLS) {
          window.setTimeout(() => load(assetId, attempt + 1), POLL_MS);
        }
      })
      .catch(() => undefined);
  }, []);

  const wanted = ids.slice(0, MAX_PHOTOS).map(assetOf);
  const key = wanted.join(',');
  useEffect(() => {
    for (const assetId of wanted) {
      if (!assetId || started.current.has(assetId)) continue;
      started.current.add(assetId);
      // A photo taken just now is not in the stored-photos map for a moment: its id is no asset.
      void db.photos.get(assetId).then((row) => (row ? undefined : load(assetId, 1)));
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(
    () =>
      ids.slice(0, MAX_PHOTOS).map((id): PhotoPoint => {
        const stored = local.get(id);
        const asset = assets[stored?.assetId ?? id];
        const exif = asset ? hasExif(asset) : false;
        const gps = asset?.lat != null && asset.lng != null;
        return {
          id,
          takenAt: (exif ? asset!.takenAt : null) ?? stored?.takenAt ?? asset?.takenAt ?? null,
          lat: gps ? asset!.lat : (stored?.lat ?? null),
          lng: gps ? asset!.lng : (stored?.lng ?? null),
          place: asset?.place ?? null,
          fileName: stored?.name ?? asset?.fileName ?? null,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ids.slice(0, MAX_PHOTOS).join(','), local, assets],
  );
}
