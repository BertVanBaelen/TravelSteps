import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryPhoto } from '@travelsteps/shared';
import { useBlog } from '../blog/BlogContext';
import { useT } from '../i18n';
import { mediaUrl } from '../lib/format';
import { ChevronLeft, ChevronRight, CloseIcon, PauseIcon, PlayIcon } from './icons';
import { DayBadge } from './Step';

const SLIDE_MS = 5000;

/**
 * "Diavoorstelling": full screen, the photo with the day and step title under it. Plays on by
 * itself every 5 s and stops at the last photo. Previous / play-pause / next / close are real
 * buttons; arrow keys, space and Esc work, so does a swipe.
 */
export function Slideshow({ slides, onClose }: { slides: LibraryPhoto[]; onClose: () => void }) {
  const msg = useT();
  const { allTravels } = useBlog();
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(true);
  /** Which way the traveller is going: a photo that cannot load (offline) is skipped that way. */
  const dir = useRef(1);
  const root = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const touchX = useRef<number | null>(null);
  const last = slides.length - 1;

  const step = useCallback(
    (d: number) => {
      dir.current = d;
      setI((v) => Math.min(last, Math.max(0, v + d)));
    },
    [last],
  );

  const toggle = () => {
    if (!playing && i === last) {
      dir.current = 1;
      setI(0);
    }
    setPlaying(!playing);
  };
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => (i < last ? step(1) : setPlaying(false)), SLIDE_MS);
    return () => window.clearTimeout(timer);
  }, [playing, i, last, step]);

  // Only the next photo is fetched ahead.
  useEffect(() => {
    if (i < last) new Image().src = mediaUrl(slides[i + 1]!.assetId, 'preview');
  }, [i, last, slides]);

  // Focus moves in when it opens and back when it closes; the page behind does not scroll.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    playButton.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      before?.focus();
    };
  }, []);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === ' ' && !(e.target as Element).closest?.('button')) {
        e.preventDefault();
        toggleRef.current();
      } else if (e.key === 'Tab') {
        // Keep the focus inside the slideshow.
        const buttons = [...(root.current?.querySelectorAll('button') ?? [])];
        const edge = buttons[e.shiftKey ? 0 : buttons.length - 1];
        if (buttons.length > 0 && document.activeElement === edge) {
          e.preventDefault();
          buttons[e.shiftKey ? buttons.length - 1 : 0]!.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step]);

  const p = slides[i];
  if (!p) return null;
  const travel = allTravels?.find((t) => t.id === p.travelId) ?? null;

  return (
    <div
      ref={root}
      className="slideshow"
      role="dialog"
      aria-modal="true"
      aria-label={msg.library.slideshow}
      onTouchStart={(e) => (touchX.current = e.touches[0]!.clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0]!.clientX - touchX.current;
        if (Math.abs(dx) > 50) step(dx > 0 ? -1 : 1);
        touchX.current = null;
      }}
    >
      <div className="slideshow-stage">
        <img
          key={i}
          src={mediaUrl(p.assetId, 'preview')}
          alt={`${p.postTitle} – ${msg.post.photoOf(i + 1, slides.length)}`}
          draggable={false}
          onError={() => {
            if (dir.current > 0 ? i < last : i > 0) step(dir.current);
          }}
        />
      </div>
      {/* Read out while paused; while it plays every 5 s that would never stop. */}
      <div className="slideshow-caption" aria-live={playing ? 'off' : 'polite'}>
        <DayBadge travel={travel} date={p.date} />
        <strong>{p.postTitle}</strong>
        <span className="muted">
          {i + 1} / {slides.length}
        </span>
      </div>
      <div className="slideshow-controls">
        <button type="button" onClick={() => step(-1)} aria-disabled={i === 0}>
          <ChevronLeft />
          {msg.common.previous}
        </button>
        <button type="button" ref={playButton} onClick={toggle}>
          {playing ? <PauseIcon /> : <PlayIcon />}
          {playing ? msg.library.pause : msg.library.play}
        </button>
        <button type="button" onClick={() => step(1)} aria-disabled={i === last}>
          <ChevronRight />
          {msg.common.next}
        </button>
        <button type="button" onClick={onClose}>
          <CloseIcon />
          {msg.common.close}
        </button>
      </div>
    </div>
  );
}
