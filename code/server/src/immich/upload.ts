import { UPLOAD_TYPES } from '@travelsteps/shared';

/** Compares the first bytes of a file with the image type it claims to be. */
export function sniffImage(data: Buffer): (typeof UPLOAD_TYPES)[number] | null {
  if (data.length < 12) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (data.toString('ascii', 4, 8) === 'ftyp') {
    // HEIC and HEIF share a container; the brand tells them apart but Immich takes either.
    return /^(heic|heix|hevc|hevx|mif1|msf1)/.test(data.toString('ascii', 8, 12))
      ? 'image/heic'
      : null;
  }
  return null;
}

/** A claimed `image/heif` is fine for an `image/heic` file and the other way round. */
export function sameImageType(claimed: string, sniffed: string): boolean {
  const family = (t: string) => (t === 'image/heif' ? 'image/heic' : t);
  return family(claimed) === family(sniffed);
}

/** The original file name from the header: no path, no control characters, at most 120 chars. */
export function cleanFileName(raw: unknown, fallback: string): string {
  let name = fallback;
  if (typeof raw === 'string' && raw) {
    try {
      name = decodeURIComponent(raw);
    } catch {
      name = raw;
    }
  }
  const printable = [...(name.split(/[\\/]/).pop() ?? '')].filter((c) => {
    const code = c.charCodeAt(0);
    return code > 31 && code !== 127;
  });
  name = printable.join('').trim();
  return (name || fallback).slice(-120);
}

/** The capture time from the header (ISO text or epoch milliseconds); `fallback` when unusable. */
export function parseTakenAt(raw: unknown, fallback: Date): Date {
  if (typeof raw !== 'string' || !raw) return fallback;
  const d = new Date(/^\d{10,}$/.test(raw) ? Number(raw) : raw);
  const t = d.getTime();
  // Phones with a wrong clock: anything before 2000 or after tomorrow is not a capture time.
  return Number.isFinite(t) && t > Date.UTC(2000, 0, 1) && t < fallback.getTime() + 86_400_000
    ? d
    : fallback;
}
