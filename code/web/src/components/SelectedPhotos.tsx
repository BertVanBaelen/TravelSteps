import { useState } from 'react';
import { useT } from '../i18n';
import { mediaUrl } from '../lib/format';
import { useOnline } from '../offline/db';
import { retryLocalPhoto, useLocalPhotos, type LocalPhotoView } from '../offline/photos';
import { Alert } from './Field';
import { ChevronLeft, ChevronRight } from './icons';

/** Upload state of a photo taken in the app. */
function StateChip({ photo, online }: { photo: LocalPhotoView; online: boolean }) {
  const msg = useT();
  if (photo.assetId)
    return <span className="photo-state photo-state-done">{msg.photos.uploaded}</span>;
  if (photo.status === 'error') {
    return <span className="photo-state photo-state-error">{msg.photos.notAdded}</span>;
  }
  const waiting = photo.status !== 'uploading' && !online;
  return <span className="photo-state">{waiting ? msg.photos.waiting : msg.photos.uploading}</span>;
}

/**
 * Ordered list of chosen photos; reorder by drag-and-drop or arrows. First photo = cover.
 * A photo taken in the app shows from the stored file, with its upload state.
 */
export function SelectedPhotos({
  photos,
  onChange,
}: {
  photos: string[];
  onChange: (ids: string[]) => void;
}) {
  const msg = useT();
  const online = useOnline();
  const local = useLocalPhotos(photos);
  const [dragging, setDragging] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= photos.length || from === to) return;
    const next = [...photos];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next);
  };

  if (photos.length === 0) return <p className="muted">{msg.editor.noPhotos}</p>;

  const refused = photos.filter((id) => local.get(id)?.status === 'error');

  return (
    <>
      <ol className="selected-photos">
        {photos.map((id, i) => {
          const stored = local.get(id);
          return (
            <li
              key={id}
              draggable
              onDragStart={() => setDragging(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragging !== null) move(dragging, i);
                setDragging(null);
              }}
              onDragEnd={() => setDragging(null)}
              className={dragging === i ? 'dragging' : ''}
            >
              <img
                src={stored ? stored.url : mediaUrl(id, 'thumbnail')}
                alt=""
                loading="lazy"
                draggable={false}
              />
              {i === 0 && <span className="cover-badge">{msg.editor.cover}</span>}
              {stored && <StateChip photo={stored} online={online} />}
              <div className="photo-tools">
                <button
                  type="button"
                  onClick={() => move(i, i - 1)}
                  disabled={i === 0}
                  aria-label={msg.editor.moveLeft}
                >
                  <ChevronLeft />
                </button>
                <button
                  type="button"
                  onClick={() => onChange(photos.filter((x) => x !== id))}
                  aria-label={msg.editor.removePhoto}
                >
                  ×
                </button>
                <button
                  type="button"
                  onClick={() => move(i, i + 1)}
                  disabled={i === photos.length - 1}
                  aria-label={msg.editor.moveRight}
                >
                  <ChevronRight />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {refused.map((id) => (
        <Alert key={id} kind="error">
          {local.get(id)!.error}{' '}
          <button type="button" className="btn-text" onClick={() => void retryLocalPhoto(id)}>
            {msg.photos.retry}
          </button>
        </Alert>
      ))}
    </>
  );
}
