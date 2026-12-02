export interface FooterProps {
  onOpenPrivacy: () => void;
}

export function Footer({ onOpenPrivacy }: FooterProps) {
  return (
    <footer className="border-t border-rules bg-paper">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-graphite sm:px-6">
        <div className="flex flex-wrap items-center gap-2 font-mono">
          <span className="font-semibold text-ink">OCR.</span>
          <span aria-hidden="true">/</span>
          <span>FTC V6 (Conv-SE CTC + DBNet)</span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <a
            href="https://kosal.dev"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center transition-colors hover:text-ink md:min-h-0"
          >
            kosal.dev
          </a>
          <a
            href="https://github.com/LazyGreed/fintech-ocr"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center transition-colors hover:text-ink md:min-h-0"
          >
            fintech-ocr
          </a>
          <a
            href="https://github.com/LazyGreed/ocr.kosal.dev"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center transition-colors hover:text-ink md:min-h-0"
          >
            ocr.kosal.dev
          </a>
          <button
            type="button"
            onClick={onOpenPrivacy}
            className="inline-flex min-h-11 items-center underline-offset-2 transition-colors hover:text-ink hover:underline md:min-h-0"
          >
            Privacy &amp; Licensing
          </button>
        </div>
      </div>
    </footer>
  );
}
