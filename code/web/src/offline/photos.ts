import { useEffect, useMemo, useState } from 'react';
import { UPLOAD_MAX_BYTES, UPLOAD_TYPES, type UploadResult } from '@travelsteps/shared';
import { ApiError, apiUpload, errorMessage } from '../api';
import { messages } from '../i18n/store';
import { mediaUrl } from '../lib/format';
import { db, newPostId, useLiveQuery, withTimeout, type LocalPhoto } from './db';

/** Photos taken in the app: kept on the device until they are in Immich and their step is out. */

const READ_TIMEOUT_MS = 2000;

export class PhotoRefused extends Error {}

/** Checks a file before it is stored; throws a message the traveller can read. */
export function checkPhotoFile(file: File): void {
  const m = messages().photos;
  const type = file.type.toLowerCase();
  // Some phones give HEIC files an empty type; those are checked again on the server.
  if (type && !(UPLOAD_TYPES as readonly string[]).includes(type))
    throw new PhotoRefused(m.badType);
  if (file.size > UPLOAD_MAX_BYTES) throw new PhotoRefused(m.tooLarge);
  if (file.size === 0) throw new PhotoRefused(m.badType);
}

let persistAsked = false;
/** Asks the browser not to throw the stored photos away (iOS can for a site that is not installed). */
function askPersistence(): void {
  if (persistAsked) return;
  persistAsked = true;
  void navigator.storage?.persist?.().catch(() => undefined);
}

/** Stores a photo from the camera or the file chooser and starts uploading it. Returns its id. */
export async function addLocalPhoto(
  file: File,
  position?: { lat: number; lng: number },
): Promise<string> {
  checkPhotoFile(file);
  const id = newPostId();
  askPersistence();
  await db.photos.put({
    id,
    blob: file,
    name: file.name || 'foto.jpg',
    takenAt: new Date(file.lastModified || Date.now()).toISOString(),
    ...(position ? { lat: position.lat, lng: position.lng } : {}),
    status: 'pending',
    createdAt: Date.now(),
  });
  void uploadLocalPhoto(id);
  return id;
}

const inFlight = new Map<string, Promise<string | null>>();

/**
 * Uploads one stored photo to the traveller's Immich; resolves with its asset id, or null when
 * that is not possible now (offline, server trouble: stays pending; refused: status "error").
 * Calling it again while it runs gives the same promise, so a photo is never sent twice at once.
 */
export function uploadLocalPhoto(id: string): Promise<string | null> {
  const running = inFlight.get(id);
  if (running) return running;
  const job = doUpload(id).finally(() => inFlight.delete(id));
  inFlight.set(id, job);
  return job;
}

async function doUpload(id: string): Promise<string | null> {
  const row = await db.photos.get(id);
  if (!row) return null;
  if (row.assetId) return row.assetId;
  if (!navigator.onLine) return null;
  await db.photos.update(id, { status: 'uploading', error: undefined });
  try {
    const result = await apiUpload<UploadResult>('/immich/upload', row.blob, {
      'x-file-name': encodeURIComponent(row.name),
      'x-taken-at': row.takenAt,
    });
    await db.photos.update(id, { assetId: result.asset.id, status: 'pending', error: undefined });
    return result.asset.id;
  } catch (err) {
    // No connection, server trouble or too many requests: try again later. The rest (no right to
    // upload, not a photo, too large) will not get better by itself.
    const retry =
      err instanceof ApiError && (err.status === 0 || err.status === 429 || err.status >= 500);
    await db.photos.update(id, {
      status: retry ? 'pending' : 'error',
      error: retry ? undefined : errorMessage(err),
    });
    if (err instanceof ApiError && err.status === 401) throw err;
    return null;
  }
}

/** Uploads every photo that is waiting (called when the connection returns). */
export async function uploadPendingPhotos(): Promise<void> {
  if (!navigator.onLine) return;
  const rows = await db.photos.filter((p) => !p.assetId && p.status === 'pending').toArray();
  for (const row of rows) await uploadLocalPhoto(row.id).catch(() => undefined);
}

/** Try again after an error (for example once the key has the upload permission). */
export async function retryLocalPhoto(id: string): Promise<void> {
  await db.photos.update(id, { status: 'pending', error: undefined });
  await uploadLocalPhoto(id).catch(() => undefined);
}

/** Waits (briefly, best effort) until Immich can show the photo, so the new step has a picture. */
async function waitForThumbnail(assetId: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(mediaUrl(assetId, 'thumbnail'), { credentials: 'same-origin' });
      await res.body?.cancel();
      if (res.ok) return;
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/**
 * A list of photo ids with every stored (local) id replaced by its Immich asset id, uploading
 * what is not there yet. Duplicates are removed. Throws an ApiError: status 0 when the upload has
 * to wait for a connection, 4xx when Immich refused the photo.
 */
export async function resolvePhotoIds(ids: readonly string[]): Promise<string[]> {
  const rows = await withTimeout(
    db.photos.bulkGet([...ids]),
    READ_TIMEOUT_MS,
    ids.map(() => undefined),
  );
  const out: string[] = [];
  for (const [i, id] of ids.entries()) {
    let assetId: string = id;
    if (rows[i]) {
      const wasUploaded = Boolean(rows[i]!.assetId);
      const uploaded = await uploadLocalPhoto(id);
      if (!uploaded) {
        const latest = await db.photos.get(id);
        if (latest?.status === 'error') {
          throw new ApiError(400, 'PHOTO_UPLOAD', latest.error ?? messages().errors.generic, true);
        }
        // Offline or the server is busy: the step has to wait for its photos.
        throw new ApiError(0, 'NETWORK', messages().errors.network);
      }
      assetId = uploaded;
      if (!wasUploaded) await waitForThumbnail(assetId);
    }
    if (!out.includes(assetId)) out.push(assetId);
  }
  return out;
}

/** Removes the stored copies once their step is published (or the draft is thrown away). */
export async function forgetLocalPhotos(ids: readonly string[]): Promise<void> {
  await db.photos.bulkDelete([...ids]).catch((err: unknown) => console.warn('Photos kept', err));
}

/** Drops stored photos that no draft or queued step refers to any more (after two weeks). */
export async function cleanupLocalPhotos(): Promise<void> {
  try {
    const [drafts, outbox, photos] = await Promise.all([
      db.drafts.toArray(),
      db.outbox.toArray(),
      db.photos.toArray(),
    ]);
    const used = new Set([...drafts, ...outbox].flatMap((d) => d.input.photos ?? []));
    const cutoff = Date.now() - 14 * 86_400_000;
    const stale = photos.filter((p) => !used.has(p.id) && p.createdAt < cutoff).map((p) => p.id);
    if (stale.length) await db.photos.bulkDelete(stale);
  } catch (err) {
    console.warn('Stored photos could not be cleaned up', err);
  }
}

export interface LocalPhotoView {
  /** Preview from the stored file; stays valid until the component goes away. */
  url: string;
  status: LocalPhoto['status'];
  error?: string;
  assetId?: string;
  takenAt: string;
  lat?: number;
  lng?: number;
  name: string;
}

/**
 * The stored photos among the ids, live: preview, upload state and (when known) position and
 * time. Ids that are Immich assets simply are not in the map.
 */
export function useLocalPhotos(ids: readonly string[]): Map<string, LocalPhotoView> {
  const key = ids.join(',');
  const rows = useLiveQuery(
    async () => (await db.photos.bulkGet([...ids])).filter((r): r is LocalPhoto => !!r),
    [key],
  );
  const [urls, setUrls] = useState<Map<string, string>>(new Map());

  // One object URL per stored file, released when the photo or the component goes.
  const stored = rows?.map((r) => r.id).join(',');
  useEffect(() => {
    const next = new Map<string, string>();
    for (const row of rows ?? []) next.set(row.id, URL.createObjectURL(row.blob));
    setUrls(next);
    return () => next.forEach((url) => URL.revokeObjectURL(url));
  }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => {
    const map = new Map<string, LocalPhotoView>();
    for (const row of rows ?? []) {
      const url = urls.get(row.id);
      if (!url) continue;
      map.set(row.id, {
        url,
        status: row.status,
        error: row.error,
        assetId: row.assetId,
        takenAt: row.takenAt,
        lat: row.lat,
        lng: row.lng,
        name: row.name,
      });
    }
    return map;
  }, [rows, urls]);
}
