import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { LibraryPhoto } from '@travelsteps/shared';
import { api, errorMessage } from '../api';
import { ALL_TRAVELS, useBlog, withTraveller } from '../blog/BlogContext';
import { EmptyState } from '../components/EmptyState';
import { Alert } from '../components/Field';
import { PhotoIcon, PlayIcon } from '../components/icons';
import { SkeletonGrid } from '../components/Skeleton';
import { Lightbox } from '../components/Gallery';
import { usePageTitle } from '../components/PageTitle';
import { Slideshow } from '../components/Slideshow';
import { DayBadge } from '../components/Step';
import { useT } from '../i18n';
import { formatDay, mediaUrl } from '../lib/format';
import { groupBySteps, slideshowOrder } from '../lib/library';
import { localDay } from '../lib/travel';

type GroupBy = 'stap' | 'datum';

interface Group {
  key: string;
  /** Indexes into the flat photo list. */
  items: number[];
  /** The step of a "per stap" group; a "per datum" group has a day label instead. */
  first?: LibraryPhoto;
  label?: string;
}

const dayOf = (iso: string) => localDay(new Date(iso));

export function LibraryPage() {
  const msg = useT();
  usePageTitle(msg.library.title);
  // The travel and diary come from the context bar in the header.
  const { selected, travelId, allTravels } = useBlog();
  const [params, setParams] = useSearchParams();
  const groupBy: GroupBy = params.get('per') === 'datum' ? 'datum' : 'stap';
  const [all, setAll] = useState<LibraryPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setAll(null);
    setOpen(null);
    setPlaying(false);
    api<{ photos: LibraryPhoto[] }>(`/library?${withTraveller(new URLSearchParams(), selected)}`)
      .then((r) => setAll(r.photos))
      .catch((err) => setError(errorMessage(err)));
  }, [selected]);

  const photos = useMemo(
    () => all?.filter((p) => travelId === ALL_TRAVELS || p.travelId === travelId) ?? null,
    [all, travelId],
  );

  const groups = useMemo((): Group[] => {
    if (groupBy === 'stap') {
      return groupBySteps(photos ?? []).map((g) => ({ key: g.postId, items: g.items, first: g.first }));
    }
    const map = new Map<string, Group>();
    (photos ?? []).forEach((p, i) => {
      const key = dayOf(p.date);
      const g = map.get(key) ?? { key, label: formatDay(key), items: [] };
      g.items.push(i);
      map.set(key, g);
    });
    return [...map.values()];
  }, [photos, groupBy]);

  const ids = useMemo(() => (photos ?? []).map((p) => p.assetId), [photos]);
  const slides = useMemo(() => slideshowOrder(photos ?? []), [photos]);

  return (
    <section className="page">
      <div className="library-toolbar">
        <div className="segmented" role="group" aria-label={msg.library.groupBy}>
          {(['stap', 'datum'] as const).map((g) => (
            <button
              key={g}
              type="button"
              className={groupBy === g ? 'active' : ''}
              aria-pressed={groupBy === g}
              onClick={() => setParams(g === 'stap' ? {} : { per: g }, { replace: true })}
            >
              {g === 'stap' ? msg.library.byStep : msg.library.byDate}
            </button>
          ))}
        </div>
        {slides.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={() => setPlaying(true)}>
            <PlayIcon />
            {msg.library.slideshow}
          </button>
        )}
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {photos === null && !error && <SkeletonGrid />}
      {photos?.length === 0 && <EmptyState icon={<PhotoIcon />} text={msg.library.empty} />}
      {groups.map((g) => (
        <div key={g.key} className="library-group">
          <h2 className="library-head">
            {g.first ? (
              <>
                <DayBadge
                  travel={allTravels?.find((t) => t.id === g.first!.travelId) ?? null}
                  date={g.first.date}
                />
                <Link to={`/post/${g.first.postId}`}>{g.first.postTitle}</Link>
                {travelId === ALL_TRAVELS && <span className="muted">{g.first.travelName}</span>}
              </>
            ) : (
              g.label
            )}
            <span className="muted">· {msg.timeline.photos(g.items.length)}</span>
          </h2>
          <div className="library-grid">
            {g.items.map((i) => {
              const p = photos![i]!;
              return (
                <button
                  key={`${p.postId}-${p.assetId}`}
                  type="button"
                  className="library-thumb"
                  onClick={() => setOpen(i)}
                  aria-label={msg.library.openPhoto(p.postTitle)}
                >
                  <img src={mediaUrl(p.assetId, 'thumbnail')} alt="" loading="lazy" />
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {open !== null && photos && (
        <Lightbox
          photos={ids}
          start={open}
          alt={msg.library.title}
          canDownload={(i) => photos[i]?.canDownloadOriginal === true}
          onClose={() => setOpen(null)}
          extra={(i) => {
            const p = photos[i];
            return p ? (
              <Link to={`/post/${p.postId}`} className="lightbox-link">
                {p.postTitle}
              </Link>
            ) : null;
          }}
        />
      )}
      {playing && <Slideshow slides={slides} onClose={() => setPlaying(false)} />}
    </section>
  );
}
