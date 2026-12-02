import { ModalDialog } from "./ModalDialog";

export interface PrivacyDialogProps {
  open: boolean;
  onDismiss: () => void;
}

export function PrivacyDialog({ open, onDismiss }: PrivacyDialogProps) {
  return (
    <ModalDialog
      open={open}
      onDismiss={onDismiss}
      title="Privacy, Architecture & Licensing"
      closedBy="any"
      maxWidthClass="max-w-xl"
    >
      <div className="flex flex-col gap-4 text-sm leading-relaxed text-ink">
        <section className="border-b border-rules pb-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-graphite">
            On-Device Execution &amp; Zero Network Egress
          </h2>
          <p className="mt-1.5 text-sm text-ink">
            Every document you drop, paste, or photograph is decoded and
            recognized strictly inside your browser using a dedicated Web Worker
            and ONNX Runtime Web (WASM FP32 or WebGPU). No images, PDFs,
            passwords, or recognized text are uploaded to any server.
          </p>
        </section>

        <section className="border-b border-rules pb-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-graphite">
            Ephemeral Memory Lifecycle
          </h2>
          <p className="mt-1.5 text-sm text-ink">
            Decoded page bitmaps, object URLs, and PDF passwords live only in
            volatile runtime memory for the active session. Selecting{" "}
            <span className="font-mono text-xs">Clear</span> or closing the tab
            immediately disposes document decoders and revokes object URLs.
          </p>
        </section>

        <section className="border-b border-rules pb-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-graphite">
            OCR Architecture: FTC V6 + DBNet
          </h2>
          <p className="mt-1.5 text-sm text-ink">
            Full-page mode uses a DBNet text line detector followed by the{" "}
            <span className="font-mono text-xs">FTC V6</span> recognizer
            (Conv-SE backbone with greedy CTC decoding and Khmer Unicode
            normalization). Confidence values are uncalibrated mean max-softmax
            frame scores useful for relative line review rather than calibrated
            probabilities.
          </p>
        </section>

        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-graphite">
            Model &amp; Asset Licensing
          </h2>
          <ul className="mt-2 flex flex-col gap-2 text-xs text-graphite">
            <li className="border border-rules bg-paper-alt p-2.5 text-ink">
              <span className="font-mono font-semibold">detector.onnx</span>:
              DBNet line detector licensed under{" "}
              <span className="font-mono">Apache-2.0</span> (redistributable).
            </li>
            <li className="border border-rules bg-paper-alt p-2.5 text-ink">
              <span className="font-mono font-semibold">rec_v6.onnx</span>:
              Currently local-only and excluded from public weight distribution
              until training font and corpus license review completes. Public
              deployments without bundled weights support local{" "}
              <span className="font-mono">.onnx</span> side-loading directly in
              your browser.
            </li>
          </ul>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rules pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <a
              href="https://kosal.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-cobalt-deep underline-offset-2 hover:underline"
            >
              kosal.dev
            </a>
            <a
              href="https://github.com/LazyGreed/fintech-ocr"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-cobalt-deep underline-offset-2 hover:underline"
            >
              LazyGreed/fintech-ocr
            </a>
            <a
              href="https://github.com/LazyGreed/ocr.kosal.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-cobalt-deep underline-offset-2 hover:underline"
            >
              LazyGreed/ocr.kosal.dev
            </a>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-10 border border-ink bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep"
          >
            Done
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
