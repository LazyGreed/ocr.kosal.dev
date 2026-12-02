import { useEffect, useId, useState } from "react";
import { Menu, X } from "lucide-react";
import type { EngineStatus, ExecutionProvider } from "../engine/types";
import type { OfflineStatus } from "../offline/cacheManager";
import { ArchivalSelect, type ArchivalSelectOption } from "./ArchivalSelect";

export interface HeaderProps {
  executionProvider: ExecutionProvider;
  engineStatus: EngineStatus;
  offlineStatus: OfflineStatus | null;
  onSelectProvider: (provider: ExecutionProvider) => void;
  onOpenOffline: () => void;
  onOpenPrivacy: () => void;
}

export function Header({
  executionProvider,
  engineStatus,
  offlineStatus,
  onSelectProvider,
  onOpenOffline,
  onOpenPrivacy,
}: HeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const mobileNavId = useId();

  const webgpuDisabled =
    engineStatus.state !== "uninitialized" && !engineStatus.webgpuSupported;

  const providerOptions: ArchivalSelectOption[] = [
    { value: "wasm", label: "WASM FP32", disabled: false },
    {
      value: "webgpu",
      label: webgpuDisabled ? "WebGPU (Unavailable)" : "WebGPU",
      disabled: webgpuDisabled,
    },
  ];

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 4);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  const offlineLabel =
    offlineStatus?.offlineReady === true
      ? "Offline Ready"
      : offlineStatus && offlineStatus.cachedAssets.length > 0
        ? "Offline Partial"
        : "Offline Setup";

  const activeProviderLabel =
    engineStatus.provider === "webgpu" ? "WebGPU" : "WASM FP32";

  return (
    <header
      className={`sticky top-0 z-30 border-b transition-colors duration-150 ${
        scrolled
          ? "border-ink/20 bg-paper/95 backdrop-blur-[2px]"
          : "border-rules bg-paper/90"
      }`}
    >
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-3">
          <a
            href="/"
            className="inline-flex min-h-11 items-center gap-1 font-sans text-xl font-bold tracking-tight text-ink no-underline lg:min-h-10"
          >
            <span>OCR</span>
            <span className="font-serif italic font-normal text-cobalt-deep">
              .
            </span>
          </a>
          <span className="border border-rules bg-paper-alt px-2 py-0.5 font-mono text-xs font-medium tracking-wide text-graphite">
            FTC V6
          </span>
        </div>

        {/* Desktop controls & links */}
        <div className="hidden items-center gap-3 lg:flex">
          <div className="flex min-h-10 items-center gap-2 border border-rules bg-paper-alt px-2.5 py-1">
            <span className="font-mono text-xs uppercase tracking-wider text-graphite">
              Runtime
            </span>
            <ArchivalSelect
              ariaLabel="Runtime execution provider"
              value={executionProvider}
              options={providerOptions}
              onChange={(val) => onSelectProvider(val as ExecutionProvider)}
              align="left"
              menuMinWidthClass="min-w-[200px]"
              variant="inline"
            />
            <span className="border-l border-rules pl-2 font-mono text-xs text-cobalt-deep">
              {engineStatus.state === "loading"
                ? "Loading"
                : engineStatus.state === "running"
                  ? `${activeProviderLabel} Active`
                  : activeProviderLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={onOpenOffline}
            className={`min-h-10 border px-3 py-1 font-mono text-xs transition-colors ${
              offlineStatus?.offlineReady
                ? "border-ink bg-paper text-ink hover:bg-paper-alt"
                : "border-rules bg-paper-alt text-ink hover:border-ink"
            }`}
          >
            {offlineLabel}
          </button>

          <button
            type="button"
            onClick={onOpenPrivacy}
            className="min-h-10 border border-rules bg-paper px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-ink hover:bg-paper-alt"
          >
            Privacy
          </button>

          <nav
            aria-label="Primary"
            className="flex items-center gap-3 border-l border-rules pl-3 text-xs font-medium text-graphite"
          >
            <a
              href="https://kosal.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center py-1 transition-colors hover:text-ink"
            >
              kosal.dev
            </a>
            <a
              href="https://github.com/LazyGreed/fintech-ocr"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center py-1 transition-colors hover:text-ink"
            >
              Engine Repo
            </a>
            <a
              href="https://github.com/LazyGreed/ocr.kosal.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center py-1 transition-colors hover:text-ink"
            >
              App Repo
            </a>
          </nav>
        </div>

        {/* Mobile menu trigger */}
        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-expanded={mobileMenuOpen}
          aria-controls={mobileNavId}
          aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
          className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper-alt text-ink lg:hidden"
        >
          {mobileMenuOpen ? (
            <X className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Menu className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Mobile drawer */}
      {mobileMenuOpen ? (
        <div
          id={mobileNavId}
          className="border-t border-rules bg-paper-alt px-4 py-3 lg:hidden"
        >
          <div className="flex flex-col gap-2.5">
            <div className="flex min-h-11 items-center justify-between border border-rules bg-paper px-3">
              <span className="font-mono text-xs uppercase tracking-wider text-graphite">
                Runtime
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectProvider("wasm");
                    setMobileMenuOpen(false);
                  }}
                  aria-pressed={executionProvider === "wasm"}
                  className={`min-h-11 border px-2.5 font-mono text-xs ${
                    executionProvider === "wasm"
                      ? "border-ink bg-ink text-paper"
                      : "border-rules bg-paper-alt text-ink"
                  }`}
                >
                  WASM FP32
                </button>
                <button
                  type="button"
                  disabled={webgpuDisabled}
                  onClick={() => {
                    onSelectProvider("webgpu");
                    setMobileMenuOpen(false);
                  }}
                  aria-pressed={executionProvider === "webgpu"}
                  className={`min-h-11 border px-2.5 font-mono text-xs disabled:opacity-50 ${
                    executionProvider === "webgpu"
                      ? "border-ink bg-ink text-paper"
                      : "border-rules bg-paper-alt text-ink"
                  }`}
                >
                  WebGPU
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenOffline();
              }}
              className="flex min-h-11 w-full items-center justify-between border border-rules bg-paper px-3 text-left text-sm font-medium text-ink"
            >
              <span>Offline Bundle</span>
              <span className="font-mono text-xs text-graphite">
                {offlineLabel}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenPrivacy();
              }}
              className="flex min-h-11 w-full items-center justify-between border border-rules bg-paper px-3 text-left text-sm font-medium text-ink"
            >
              <span>Privacy &amp; Architecture</span>
              <span className="font-mono text-xs text-graphite">On-Device</span>
            </button>

            <nav
              aria-label="Mobile links"
              className="grid grid-cols-3 gap-2 pt-1 text-center text-xs font-medium"
            >
              <a
                href="https://kosal.dev"
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center justify-center border border-rules bg-paper px-2 text-ink"
              >
                kosal.dev
              </a>
              <a
                href="https://github.com/LazyGreed/fintech-ocr"
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center justify-center border border-rules bg-paper px-2 text-ink"
              >
                Engine
              </a>
              <a
                href="https://github.com/LazyGreed/ocr.kosal.dev"
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center justify-center border border-rules bg-paper px-2 text-ink"
              >
                App Repo
              </a>
            </nav>
          </div>
        </div>
      ) : null}
    </header>
  );
}
