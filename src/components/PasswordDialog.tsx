import { useEffect, useId, useState } from "react";
import { ModalDialog } from "./ModalDialog";

export interface PasswordDialogProps {
  open: boolean;
  fileName: string;
  errorMessage?: string;
  submitting?: boolean;
  onSubmit: (password: string) => void;
  onDismiss: () => void;
}

export function PasswordDialog({
  open,
  fileName,
  errorMessage,
  submitting = false,
  onSubmit,
  onDismiss,
}: PasswordDialogProps) {
  const [password, setPassword] = useState("");
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  useEffect(() => {
    if (!open) {
      setPassword("");
    }
  }, [open, fileName]);

  return (
    <ModalDialog
      open={open}
      onDismiss={() => {
        setPassword("");
        onDismiss();
      }}
      title="Unlock Password-Protected PDF"
      closedBy="closerequest"
      maxWidthClass="max-w-md"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!password || submitting) return;
          onSubmit(password);
        }}
        className="flex flex-col gap-4"
      >
        <p id={hintId} className="text-sm text-graphite">
          Enter the local password for{" "}
          <span className="font-mono text-xs text-ink">{fileName}</span>. Your
          password is used only in browser memory and is never stored or
          transmitted.
        </p>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={inputId}
            className="text-xs font-medium uppercase tracking-wider text-graphite"
          >
            PDF Password
          </label>
          <input
            id={inputId}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={errorMessage ? `${hintId} ${errorId}` : hintId}
            aria-invalid={errorMessage ? "true" : undefined}
            autoComplete="off"
            autoFocus
            required
            className="min-h-11 w-full border border-rules bg-paper-alt px-3 py-2 font-mono text-sm text-ink focus:border-cobalt"
          />
          {errorMessage ? (
            <p id={errorId} role="alert" className="text-xs font-medium text-danger">
              {errorMessage}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rules pt-3">
          <button
            type="button"
            onClick={() => {
              setPassword("");
              onDismiss();
            }}
            className="min-h-10 border border-rules bg-paper px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-paper-alt"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!password || submitting}
            className="min-h-10 border border-ink bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep disabled:opacity-50"
          >
            {submitting ? "Unlocking..." : "Unlock PDF"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
