import { useId, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";

export interface SplitWorkspaceProps {
  sourcePane: ReactNode;
  resultsPane: ReactNode;
  mobileStickyBar: ReactNode;
  activeMobileTab?: "source" | "results";
  onMobileTabChange?: (tab: "source" | "results") => void;
  lineCount?: number;
}

const TAB_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function SplitWorkspace({
  sourcePane,
  resultsPane,
  mobileStickyBar,
  activeMobileTab: controlledTab,
  onMobileTabChange,
  lineCount = 0,
}: SplitWorkspaceProps) {
  const [internalTab, setInternalTab] = useState<"source" | "results">("source");
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = onMobileTabChange ?? setInternalTab;
  const shouldReduceMotion = useReducedMotion();

  const [splitPercent, setSplitPercent] = useState(52);
  const desktopContainerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number } | null>(null);

  const sourceTabId = useId();
  const resultsTabId = useId();
  const sourcePanelId = useId();
  const resultsPanelId = useId();

  const clampSplit = (pct: number) => Math.max(28, Math.min(72, pct));

  const updateSplitFromClientX = (clientX: number) => {
    const container = desktopContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPercent(clampSplit(Math.round(pct)));
  };

  return (
    <div className="flex flex-1 flex-col min-h-0">
      {/* Mobile (<768px): Tabbed view + sticky bottom action strip */}
      <div className="flex flex-1 flex-col min-h-0 md:hidden">
        <div
          role="tablist"
          aria-label="Workspace views"
          className="grid grid-cols-2 border-b border-rules bg-paper-alt"
        >
          <button
            id={sourceTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === "source"}
            aria-controls={sourcePanelId}
            tabIndex={activeTab === "source" ? 0 : -1}
            onClick={() => setActiveTab("source")}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                setActiveTab("results");
              }
            }}
            className={`relative min-h-11 px-3 py-2 text-xs font-semibold uppercase tracking-wider ${
              activeTab === "source"
                ? "bg-paper text-ink"
                : "text-graphite"
            }`}
          >
            <span>Source</span>
            {activeTab === "source" ? (
              <motion.span
                layoutId="mobile-tab-indicator"
                transition={{
                  duration: shouldReduceMotion ? 0.01 : 0.18,
                  ease: TAB_EASE,
                }}
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-0.5 bg-cobalt"
              />
            ) : null}
          </button>
          <button
            id={resultsTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === "results"}
            aria-controls={resultsPanelId}
            tabIndex={activeTab === "results" ? 0 : -1}
            onClick={() => setActiveTab("results")}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                setActiveTab("source");
              }
            }}
            className={`relative min-h-11 border-l border-rules px-3 py-2 text-xs font-semibold uppercase tracking-wider ${
              activeTab === "results"
                ? "bg-paper text-ink"
                : "text-graphite"
            }`}
          >
            <span>
              Recognized Text{lineCount > 0 ? ` (${lineCount})` : ""}
            </span>
            {activeTab === "results" ? (
              <motion.span
                layoutId="mobile-tab-indicator"
                transition={{
                  duration: shouldReduceMotion ? 0.01 : 0.18,
                  ease: TAB_EASE,
                }}
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-0.5 bg-cobalt"
              />
            ) : null}
          </button>
        </div>

        <div
          id={sourcePanelId}
          role="tabpanel"
          aria-labelledby={sourceTabId}
          hidden={activeTab !== "source"}
          className={
            activeTab === "source" ? "flex flex-1 flex-col min-h-[60vh]" : ""
          }
        >
          {sourcePane}
        </div>

        <div
          id={resultsPanelId}
          role="tabpanel"
          aria-labelledby={resultsTabId}
          hidden={activeTab !== "results"}
          className={
            activeTab === "results" ? "flex flex-1 flex-col min-h-[60vh]" : ""
          }
        >
          {resultsPane}
        </div>

        <div className="sticky bottom-0 z-20 border-t border-rules bg-paper px-3 py-2">
          {mobileStickyBar}
        </div>
      </div>

      {/* Tablet (768px - 1023px): Balanced stacked workspace */}
      <div className="hidden flex-1 flex-col min-h-0 md:flex lg:hidden">
        <div className="flex h-[52vh] min-h-[340px] flex-col border-b border-rules">
          {sourcePane}
        </div>
        <div className="flex min-h-[360px] flex-1 flex-col">{resultsPane}</div>
      </div>

      {/* Desktop (>=1024px): Left source + accessible separator + Right results */}
      <div
        ref={desktopContainerRef}
        className="hidden h-[calc(100vh-8.25rem)] min-h-[540px] w-full flex-row lg:flex"
      >
        <div
          className="flex h-full min-w-0 flex-col"
          style={{ width: `${splitPercent}%` }}
        >
          {sourcePane}
        </div>

        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize source and recognized text panes"
          aria-valuemin={28}
          aria-valuemax={72}
          aria-valuenow={splitPercent}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              setSplitPercent((p) => clampSplit(p - 2));
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              setSplitPercent((p) => clampSplit(p + 2));
            } else if (e.key === "Home") {
              e.preventDefault();
              setSplitPercent(28);
            } else if (e.key === "End") {
              e.preventDefault();
              setSplitPercent(72);
            }
          }}
          onPointerDown={(e) => {
            e.preventDefault();
            dragRef.current = { pointerId: e.pointerId };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (dragRef.current?.pointerId === e.pointerId) {
              updateSplitFromClientX(e.clientX);
            }
          }}
          onPointerUp={(e) => {
            if (dragRef.current?.pointerId === e.pointerId) {
              dragRef.current = null;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }
          }}
          className="group flex w-2 shrink-0 cursor-col-resize items-center justify-center border-x border-rules bg-paper-alt transition-colors hover:bg-rules focus-visible:bg-cobalt"
        >
          <span
            aria-hidden="true"
            className="h-10 w-0.5 bg-graphite group-hover:bg-ink group-focus-visible:bg-paper"
          />
        </div>

        <div
          className="flex h-full min-w-0 flex-1 flex-col"
          style={{ width: `${100 - splitPercent}%` }}
        >
          {resultsPane}
        </div>
      </div>
    </div>
  );
}
