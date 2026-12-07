import { useState } from 'react';
import type { TransportMode } from '@travelsteps/shared';
import { useT } from '../i18n';
import { ModeIcon } from './ModeIcon';

/** The four everyday ways to continue; train and plane sit behind "Meer". */
const COMMON: TransportMode[] = ['lopen', 'fietsen', 'auto', 'boot'];
const MORE: TransportMode[] = ['trein', 'vliegtuig'];

/** "Hoe ging je verder?": how you got from one place to the next, as 48 px chips. */
export function ModeChips({
  value,
  label,
  onChange,
}: {
  value: TransportMode;
  /** Accessible name of the group ("Vervoer van 1 naar 2"). */
  label: string;
  onChange: (mode: TransportMode) => void;
}) {
  const msg = useT();
  const [more, setMore] = useState(false);
  const shown = more || MORE.includes(value) ? [...COMMON, ...MORE] : COMMON;
  return (
    <div className="mode-chips" role="radiogroup" aria-label={label}>
      {shown.map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={mode === value}
          className={mode === value ? 'mode-chip active' : 'mode-chip'}
          onClick={() => onChange(mode)}
        >
          <ModeIcon mode={mode} />
          {msg.modes[mode]}
        </button>
      ))}
      {!(more || MORE.includes(value)) && (
        <button type="button" className="mode-chip mode-chip-more" onClick={() => setMore(true)}>
          {msg.locations.moreModes}
        </button>
      )}
    </div>
  );
}
