import { useLayoutEffect, useRef, type DialogHTMLAttributes } from 'react';

interface Props extends Omit<DialogHTMLAttributes<HTMLDialogElement>, 'open' | 'onCancel'> {
  /** Called on Escape and, with `backdropClose`, on a click outside the content. */
  onClose: () => void;
  /** Close on a click on the backdrop (the dialog element itself fills the viewport). */
  backdropClose?: boolean;
}

/**
 * Modal dialog on the native <dialog>: showModal() keeps Tab inside, makes the page behind inert,
 * handles Escape and gives focus back to the opener on close.
 *
 * Focus starts on the element marked `data-autofocus`, otherwise on the first focusable element.
 * (React's `autoFocus` runs before the dialog is open, so it cannot be used here.)
 *
 * Mount it only while it is open. The element fills the viewport (`.dialog-backdrop`, `.modal`,
 * `.lightbox` in styles.css), so a click on it is a click outside the content.
 */
export function Modal({ onClose, backdropClose = true, children, ...dialog }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  // A layout effect, so the cleanup runs while the dialog is still attached and focus can return.
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => d.close();
  }, []);

  return (
    // The click is only a pointer shortcut for what Escape (the cancel event) already does.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      {...dialog}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        dialog.onClick?.(e);
        if (backdropClose && e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
