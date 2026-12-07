import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { GeocodeResult } from '@travelsteps/shared';
import { api } from '../api';
import { useT } from '../i18n';
import { placeName } from '../lib/places';
import { createSearcher, type SearchState } from '../lib/searcher';
import { SearchIcon } from './icons';

export interface Bias {
  lat: number;
  lng: number;
}

interface Props {
  /** Search while typing (OpenRouteService key); otherwise only on the Zoek button or Enter. */
  autocomplete: boolean;
  online: boolean;
  /** Where results should be near, read when a search goes out (never required). */
  bias: () => Bias | null;
  onPick: (result: GeocodeResult) => void;
  /** Shown as a small button next to Zoek (for "another place": close the search again). */
  onCancel?: () => void;
  autoFocus?: boolean;
}

const IDLE: SearchState<GeocodeResult> = { status: 'idle', query: '', results: [] };

/**
 * "Zoek een plaats of adres": an ARIA combobox. With autocomplete it starts at 3 characters
 * after a 300 ms pause, aborts requests that are overtaken and shows at most 6 results; without
 * it (public Nominatim, which forbids autocomplete) it searches once on Zoek or Enter.
 */
export function PlaceSearch({ autocomplete, online, bias, onPick, onCancel, autoFocus }: Props) {
  const msg = useT();
  const id = useId();
  const [text, setText] = useState('');
  const [state, setState] = useState<SearchState<GeocodeResult>>(IDLE);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const biasRef = useRef(bias);
  biasRef.current = bias;

  const searcher = useMemo(
    () =>
      createSearcher<GeocodeResult>({
        delayMs: 300,
        minChars: autocomplete ? 3 : 2,
        load: async (query, signal) => {
          const near = biasRef.current();
          const params = new URLSearchParams({ q: query });
          if (near) {
            params.set('lat', String(Math.round(near.lat * 1e4) / 1e4));
            params.set('lng', String(Math.round(near.lng * 1e4) / 1e4));
          }
          const path = autocomplete ? 'suggest' : 'search';
          const r = await api<{ results: GeocodeResult[] }>(`/routing/${path}?${params}`, {
            signal,
          });
          return r.results.slice(0, 6);
        },
        onState: (s) => {
          setState(s);
          setActive(-1);
          setOpen(s.status !== 'idle');
        },
      }),
    [autocomplete],
  );
  useEffect(() => () => searcher.cancel(), [searcher]);

  function pick(result: GeocodeResult) {
    searcher.cancel();
    setText('');
    setState(IDLE);
    setOpen(false);
    onPick(result);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const n = state.results.length;
    if (e.key === 'ArrowDown' && n > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (a + 1) % n);
    } else if (e.key === 'ArrowUp' && n > 0) {
      e.preventDefault();
      setActive((a) => (a <= 0 ? n - 1 : a - 1));
    } else if (e.key === 'Enter') {
      // Never submit the post form from here.
      e.preventDefault();
      const chosen = state.results[active];
      if (open && chosen) pick(chosen);
      else searcher.submit(text);
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (onCancel) {
        onCancel();
      }
    }
  }

  const listId = `${id}-list`;
  const status =
    state.status === 'loading'
      ? msg.locations.searchLoading
      : state.status === 'error'
        ? msg.locations.searchError
        : state.status === 'ready'
          ? msg.locations.searchCount(state.results.length)
          : '';

  return (
    <div className="place-search">
      <label className="field-label" htmlFor={`${id}-input`}>
        {msg.locations.searchLabel}
      </label>
      <div className="loc-search">
        <input
          id={`${id}-input`}
          ref={input}
          role="combobox"
          aria-expanded={open && state.status === 'ready' && state.results.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
          aria-describedby={`${id}-hint`}
          value={text}
          // Only set by callers that opened the search because the user asked for it.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus={autoFocus}
          onChange={(e) => {
            setText(e.target.value);
            if (autocomplete) searcher.input(e.target.value);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setOpen(false)}
          onFocus={() => state.status === 'ready' && setOpen(true)}
          placeholder={online ? undefined : msg.locations.searchOffline}
          disabled={!online}
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className="btn btn-small btn-secondary"
          onClick={() => searcher.submit(text)}
          disabled={!online || text.trim().length < (autocomplete ? 3 : 2)}
        >
          <SearchIcon />
          {msg.locations.search}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-small" onClick={onCancel}>
            {msg.common.cancel}
          </button>
        )}
      </div>
      <span id={`${id}-hint`} className="field-hint">
        {autocomplete ? msg.locations.searchHintAuto : msg.locations.searchHintManual}
      </span>
      <div className="sr-only" role="status" aria-live="polite">
        {status}
      </div>
      {open && state.status === 'ready' && (
        <ul
          id={listId}
          role="listbox"
          aria-label={msg.locations.searchResults}
          className="place-results"
        >
          {state.results.length === 0 && (
            <li className="muted place-none">{msg.locations.noResults}</li>
          )}
          {state.results.map((r, i) => (
            <li
              key={`${r.lat},${r.lng},${i}`}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'place-result active' : 'place-result'}
              // mousedown, not click: the input would lose focus and close the list first.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(r);
              }}
            >
              <span className={`place-kind place-kind-${r.kind ?? 'place'}`}>
                {msg.locations.kinds[r.kind ?? 'place']}
              </span>
              <span className="place-text">
                <strong>{placeName(r)}</strong>
                {r.context && <span className="muted">{r.context}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {state.status === 'error' && <p className="alert alert-error">{msg.locations.searchError}</p>}
    </div>
  );
}
