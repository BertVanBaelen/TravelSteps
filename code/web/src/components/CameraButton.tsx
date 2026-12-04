import { useRef, useState } from 'react';
import { useT } from '../i18n';
import { useMediaQuery } from '../lib/useMedia';
import { PhotoRefused, addLocalPhoto } from '../offline/photos';
import { Alert } from './Field';
import { ImageAddIcon } from './icons';

type Fix = Promise<{ lat: number; lng: number } | undefined>;

/** A quick position fix; never waits long and never fails (a refusal is fine). */
function positionFix(): Fix {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(undefined);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(undefined),
      { maximumAge: 60_000, timeout: 5_000 },
    );
  });
}

/**
 * "Foto maken": the phone's own camera (full resolution, HDR, EXIF) through a file input. On a
 * computer the same button is "Foto uploaden" and opens the file chooser. A photo is stored
 * on the device at once and uploaded to the traveller's Immich in the background.
 */
export function CameraButton({
  disabled,
  onAdded,
}: {
  disabled?: boolean;
  onAdded: (ids: string[]) => void;
}) {
  const msg = useT();
  const camera = useMediaQuery('(pointer: coarse)');
  const input = useRef<HTMLInputElement>(null);
  const fix = useRef<Fix>(Promise.resolve(undefined));
  const [error, setError] = useState<string | null>(null);

  function open() {
    setError(null);
    // Asked when the camera opens, so the place is known by the time the photo arrives.
    if (camera) fix.current = positionFix();
    input.current?.click();
  }

  async function chosen(files: FileList | null) {
    const list = Array.from(files ?? []);
    if (input.current) input.current.value = '';
    if (list.length === 0) return;
    const position = camera ? await fix.current : undefined;
    const ids: string[] = [];
    for (const file of list) {
      try {
        ids.push(await addLocalPhoto(file, position));
      } catch (err) {
        setError(err instanceof PhotoRefused ? err.message : msg.photos.failed);
      }
    }
    if (ids.length > 0) onAdded(ids);
  }

  return (
    <>
      <button type="button" className="btn btn-primary" onClick={open} disabled={disabled}>
        <ImageAddIcon />
        {camera ? msg.photos.take : msg.photos.upload}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        // A phone camera returns one photo per press; a computer can choose several.
        {...(camera ? { capture: 'environment' as const } : { multiple: true })}
        hidden
        onChange={(e) => void chosen(e.target.files)}
      />
      {error && <Alert kind="error">{error}</Alert>}
    </>
  );
}
