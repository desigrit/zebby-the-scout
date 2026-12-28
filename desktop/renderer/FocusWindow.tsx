import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

// Native modal dialogs make the rest of the document inert. Keep floating
// menus and their submenus in the same top layer as the control that opened them.
const PopupHost = createContext<HTMLDialogElement | null>(null);
export const usePopupHost = () => useContext(PopupHost);

type Props = {
  title: string;
  kind: "application" | "board";
  busy: boolean;
  onClose: () => void;
  onDismiss: () => void;
  children: ReactNode;
};

export default function FocusWindow({ title, kind, busy, onClose, onDismiss, children }: Props) {
  const id = useId();
  const [host, setHost] = useState<HTMLDialogElement | null>(null);
  const startOutside = useRef(false);

  useLayoutEffect(() => {
    if (!host) return;
    host.showModal();
    host.querySelector<HTMLElement>("[data-first-field]")?.focus({ preventScroll: true });
    return () => host.close();
  }, [host]);

  return <dialog ref={setHost} className={`focus-window focus-${kind}`} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}
    onPointerDown={event => { startOutside.current = event.target === event.currentTarget; }}
    onClick={event => {
      if (!busy && startOutside.current && event.target === event.currentTarget) onDismiss();
      startOutside.current = false;
    }}>
    <PopupHost.Provider value={host}>
      <div className="focus-surface">
        <header className="focus-header">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-button" aria-label={kind === "application" ? "Close form" : "Close editor"}
            onClick={onClose} disabled={busy}><X size={18} aria-hidden="true" /></button>
        </header>
        {children}
      </div>
    </PopupHost.Provider>
  </dialog>;
}
