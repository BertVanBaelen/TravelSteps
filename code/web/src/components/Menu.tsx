import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useDismiss } from './Sheet';

interface Props {
  /** Content of the trigger button. */
  trigger: ReactNode;
  label: string;
  /** Content above the items that is not part of the menu (e.g. who is signed in). */
  head?: ReactNode;
  triggerClassName?: string;
  panelClassName?: string;
  /** Menu items (links/buttons with role="menuitem"); clicking one closes the menu. */
  children: ReactNode;
}

/**
 * Button that opens a menu panel. Focus moves to the first item on open, arrow keys move between
 * the items and Escape closes the menu and gives focus back to the button.
 */
export function Menu({ trigger, label, head, triggerClassName, panelClassName, children }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  function close(giveFocusBack: boolean) {
    setOpen(false);
    if (giveFocusBack) button.current?.focus();
  }
  // Escape gives focus back to the button; a press outside leaves it where the user put it.
  useDismiss(open, ref, close);

  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  function onKeyDown(e: KeyboardEvent) {
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    if (items.length === 0) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (e.key === 'ArrowDown') next = (i + 1) % items.length;
    else if (e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next !== null) {
      e.preventDefault();
      items[next]!.focus();
    }
  }

  return (
    <div className="menu" ref={ref}>
      <button
        ref={button}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open && (
        // Closes after an item was used; keys reach the items, which are real links and buttons.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div
          className={`menu-panel${panelClassName ? ` ${panelClassName}` : ''}`}
          ref={panel}
          onClick={() => setOpen(false)}
        >
          {head}
          <div role="menu" tabIndex={-1} aria-label={label} onKeyDown={onKeyDown}>
            {children}
          </div>
        </div>
      )}
    </div>
  );
}
