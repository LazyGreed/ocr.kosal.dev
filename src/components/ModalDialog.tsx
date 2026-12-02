import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export interface ModalDialogProps {
  open: boolean;
  onDismiss: () => void;
  title: string;
  closedBy?: "any" | "closerequest" | "none";
  maxWidthClass?: string;
  children: ReactNode;
}

function isOutsideRect(
  clientX: number,
  clientY: number,
  rect: DOMRect
): boolean {
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

export function ModalDialog({
  open,
  onDismiss,
  title,
  closedBy = "any",
  maxWidthClass = "max-w-lg",
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || closedBy !== "any") return;
    if (
      typeof HTMLDialogElement !== "undefined" &&
      "closedBy" in HTMLDialogElement.prototype
    ) {
      return;
    }

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutsideRect(
        e.clientX,
        e.clientY,
        dialog.getBoundingClientRect()
      );
    };
    const onPointerUp = (e: PointerEvent) => {
      if (
        pressedOutside &&
        isOutsideRect(e.clientX, e.clientY, dialog.getBoundingClientRect())
      ) {
        if (typeof dialog.close === "function") {
          dialog.close();
        } else {
          dialog.removeAttribute("open");
          onDismiss();
        }
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [closedBy, onDismiss]);

  const closedByProps = { closedby: closedBy } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...closedByProps}
      onCancel={(e) => {
        if (closedBy === "none") {
          e.preventDefault();
        }
      }}
      onClose={() => {
        const dialog = dialogRef.current;
        if (dialog) {
          dialog.returnValue = "";
        }
        onDismiss();
      }}
      className={`m-auto w-[calc(100vw-2rem)] ${maxWidthClass} border border-rules bg-paper p-0 text-ink open:flex open:flex-col`}
    >
      {open ? (
        <>
          <div className="flex items-center justify-between gap-4 border-b border-rules bg-paper-alt px-5 py-3.5">
            <h1
              id={titleId}
              className="font-sans text-base font-semibold tracking-tight text-ink"
            >
              {title}
            </h1>
            <button
              type="button"
              onClick={() => {
                const dialog = dialogRef.current;
                if (dialog && typeof dialog.close === "function") {
                  dialog.close("close");
                } else {
                  onDismiss();
                }
              }}
              aria-label={`Close ${title}`}
              className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper px-2 text-graphite transition-colors hover:border-ink hover:text-ink md:min-h-9 md:min-w-9"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="max-h-[80vh] overflow-y-auto px-5 py-4">
            {children}
          </div>
        </>
      ) : null}
    </dialog>
  );
}
