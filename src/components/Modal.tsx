"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalProps {
  open?: boolean;
  isOpen?: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export default function Modal({
  open,
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
}: ModalProps) {
  const [mounted, setMounted] = useState(false);
  const isVisible = (open ?? isOpen) ?? true;
  const titleId = useId();
  const subtitleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    const panel = dialog.current;
    if (!isVisible || !mounted || !panel) return;

    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    panel.focus({ preventScroll: true });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close.current();
      }
      if (event.key !== "Tab" || !panel) return;
      const controls = Array.from(panel.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], [tabindex]"))
        .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      const active = document.activeElement;
      if (!first || active === panel || !panel.contains(active) || active === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last ?? panel : first ?? panel).focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [isVisible, mounted]);

  if (!isVisible || !mounted) return null;

  const modalNode = (
    <div
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined} tabIndex={-1}>
        <div className="modal-header">
          <div>
            <h3 id={titleId}>{title}</h3>
            {subtitle && (
              <p id={subtitleId} style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "2px" }}>
                {subtitle}
              </p>
            )}
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Close modal">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );

  return createPortal(modalNode, document.body);
}
