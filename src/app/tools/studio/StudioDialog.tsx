import { type ReactNode, useLayoutEffect, useRef } from "react";

interface Props {
  className: string;
  title: string;
  panel?: string;
  dismiss: () => void;
  children: ReactNode;
}

/** Native close is dispatched in a later task. Keep the page inert until
 * React installs the new route, so Esc followed by a paste cannot race it. */
export function StudioDialog({ className, title, panel, dismiss, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = ref.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={className}
      data-panel={panel}
      onCancel={(event) => {
        if (event.target !== event.currentTarget || event.defaultPrevented) return;
        event.preventDefault();
        dismiss();
      }}
    >
      {children}
    </dialog>
  );
}
