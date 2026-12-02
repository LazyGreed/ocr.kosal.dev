import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { Play, Square, Copy, Trash2 } from "lucide-react";
import {
  DETECTOR_PRESETS,
  type DetectorPresetId,
  type ExecutionProvider,
  type ModelManifest,
  type OcrMode,
  type Quad,
} from "./engine/types";
import { OcrCancelledError } from "./engine/recognition/recognizer";
import { ModelLoadError } from "./engine/runtime/manifest";
import {
  serializeToJson,
  serializeToTxt,
  triggerFileDownload,
} from "./export/serializers";
import {
  extractFilesFromClipboard,
  loadDocument,
} from "./formats/loader";
import { PasswordRequiredError } from "./formats/types";
import {
  clearOfflineCaches,
  getOfflineStatus,
  provisionOfflineBundle,
  registerServiceWorker,
  type OfflineProvisionProgress,
  type OfflineStatus,
} from "./offline/cacheManager";
import { OcrClient } from "./workers/ocrClient";
import {
  createDefaultPageState,
  createInitialWorkspaceState,
  FramePreviewCache,
  workspaceReducer,
} from "./workspace/store";
import { buildDocumentExportInput } from "./workspace/exportAdapter";
import type { FrameCacheEntry, WorkspaceDocument } from "./workspace/types";
import { Header } from "./components/Header";
import { Footer } from "./components/Footer";
import { EmptyWorkspace } from "./components/EmptyWorkspace";
import { DocumentCanvas } from "./components/DocumentCanvas";
import { ResultsPanel } from "./components/ResultsPanel";
import { SplitWorkspace } from "./components/SplitWorkspace";
import { PasswordDialog } from "./components/PasswordDialog";
import { PageRangeDialog } from "./components/PageRangeDialog";
import { OfflineDialog } from "./components/OfflineDialog";
import { PrivacyDialog } from "./components/PrivacyDialog";
import { CameraDialog } from "./components/CameraDialog";

const WORKSPACE_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

function AppShell() {
  const shouldReduceMotion = useReducedMotion();
  const [state, dispatch] = useReducer(
    workspaceReducer,
    undefined,
    createInitialWorkspaceState
  );

  const ocrClientRef = useRef<OcrClient | null>(null);
  const customRecBufferRef = useRef<ArrayBuffer | undefined>(undefined);
  const abortControllerRef = useRef<AbortController | null>(null);
  const frameCacheRef = useRef<FramePreviewCache>(new FramePreviewCache());
  const manifestRef = useRef<ModelManifest | null>(null);
  const docsRef = useRef<WorkspaceDocument[]>([]);

  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dragOverlayActive, setDragOverlayActive] = useState(false);
  const [busyOcr, setBusyOcr] = useState(false);

  const [frameEntry, setFrameEntry] = useState<FrameCacheEntry | null>(null);
  const [frameLoading, setFrameLoading] = useState(false);
  const [frameError, setFrameError] = useState<string | null>(null);

  const [pendingPassword, setPendingPassword] = useState<{
    file: File;
    remainingFiles: File[];
    errorMessage?: string;
    submitting: boolean;
  } | null>(null);

  const [pageRangeOpen, setPageRangeOpen] = useState(false);
  const [offlineDialogOpen, setOfflineDialogOpen] = useState(false);
  const [privacyDialogOpen, setPrivacyDialogOpen] = useState(false);
  const [cameraDialogOpen, setCameraDialogOpen] = useState(false);

  const [offlineStatus, setOfflineStatus] = useState<OfflineStatus | null>(
    null
  );
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineProgress, setOfflineProgress] =
    useState<OfflineProvisionProgress | null>(null);
  const [offlineActionError, setOfflineActionError] = useState<string | null>(
    null
  );
  const [verifiedSha256, setVerifiedSha256] = useState<Record<
    string,
    string
  > | null>(null);

  const [mobileTab, setMobileTab] = useState<"source" | "results">("source");

  useEffect(() => {
    docsRef.current = state.documents;
  }, [state.documents]);

  const refreshOfflineStatus = useCallback(async () => {
    try {
      const status = await getOfflineStatus();
      setOfflineStatus(status);
    } catch {
      // Ignore environments without Cache Storage
    }
  }, []);

  // Register Service Worker, check offline status, and fetch manifest metadata
  useEffect(() => {
    void registerServiceWorker().catch(() => null);
    void refreshOfflineStatus();

    if (typeof fetch === "function") {
      fetch("/models/manifest.json")
        .then((res) => (res.ok ? (res.json() as Promise<ModelManifest>) : null))
        .then((manifest) => {
          if (manifest) manifestRef.current = manifest;
        })
        .catch(() => undefined);
    }

    const frameCache = frameCacheRef.current;
    return () => {
      abortControllerRef.current?.abort();
      frameCache.revokeAll();
      for (const doc of docsRef.current) {
        doc.loadedDoc.dispose();
      }
      void ocrClientRef.current?.dispose().catch(() => undefined);
    };
  }, [refreshOfflineStatus]);

  const activeDoc = useMemo(
    () => state.documents.find((d) => d.id === state.activeDocId) ?? null,
    [state.documents, state.activeDocId]
  );

  const activePage = useMemo(() => {
    if (!activeDoc) return null;
    return (
      activeDoc.pages[state.activePageIndex] ??
      createDefaultPageState(
        state.activePageIndex,
        state.executionProvider,
        activeDoc.format === "gif" && activeDoc.isAnimatedOrMultiPage
          ? `Frame ${state.activePageIndex + 1} / ${activeDoc.pageCount}`
          : `Page ${state.activePageIndex + 1}`
      )
    );
  }, [activeDoc, state.activePageIndex, state.executionProvider]);

  // Decode and cache current page/frame lazily
  useEffect(() => {
    if (!activeDoc) {
      setFrameEntry(null);
      setFrameError(null);
      setFrameLoading(false);
      return;
    }

    let cancelled = false;
    const cached = frameCacheRef.current.get(
      activeDoc.id,
      state.activePageIndex
    );
    if (cached) {
      setFrameEntry(cached);
      setFrameError(null);
      setFrameLoading(false);
      dispatch({
        type: "SET_FRAME_METADATA",
        docId: activeDoc.id,
        pageIndex: state.activePageIndex,
        width: cached.frame.width,
        height: cached.frame.height,
        label: cached.frame.label,
      });
      return;
    }

    setFrameLoading(true);
    setFrameError(null);
    frameCacheRef.current
      .getOrLoad(activeDoc, state.activePageIndex)
      .then((entry) => {
        if (cancelled) return;
        setFrameEntry(entry);
        setFrameLoading(false);
        dispatch({
          type: "SET_FRAME_METADATA",
          docId: activeDoc.id,
          pageIndex: state.activePageIndex,
          width: entry.frame.width,
          height: entry.frame.height,
          label: entry.frame.label,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setFrameLoading(false);
        setFrameError(
          err instanceof Error ? err.message : "Failed to decode page."
        );
      });

    return () => {
      cancelled = true;
    };
  }, [activeDoc, state.activePageIndex]);

  const getOrCreateClient = useCallback(() => {
    if (!ocrClientRef.current) {
      ocrClientRef.current = new OcrClient();
    }
    return ocrClientRef.current;
  }, []);

  const requestedThreads = useMemo(() => {
    if (typeof window === "undefined") return undefined;
    const raw = new URLSearchParams(window.location.search).get("threads");
    if (!raw) return undefined;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 8) return undefined;
    return parsed;
  }, []);

  const ensureEngineReady = useCallback(
    async (
      preferredProvider: ExecutionProvider = state.executionProvider,
      recModelOverride?: ArrayBuffer
    ) => {
      const client = getOrCreateClient();
      const bufferToUse = recModelOverride ?? customRecBufferRef.current;

      const needsInit =
        state.engineStatus.state !== "ready" ||
        state.engineStatus.provider !== preferredProvider ||
        Boolean(recModelOverride);

      if (!needsInit) {
        return client;
      }

      dispatch({
        type: "SET_ENGINE_STATUS",
        status: { ...state.engineStatus, state: "loading", error: undefined },
      });

      try {
        performance.mark?.("ocr:init-start");
        const status = await client.init({
          preferredProvider,
          recModelOverride: bufferToUse,
          numThreads: requestedThreads,
        });
        performance.mark?.("ocr:init-end");
        try {
          performance.measure?.("ocr:init", "ocr:init-start", "ocr:init-end");
        } catch {
          // Ignore environments without full User Timing API
        }
        dispatch({ type: "SET_ENGINE_STATUS", status });
        return client;
      } catch (err) {
        if (
          err instanceof ModelLoadError &&
          err.code === "MODEL_NOT_FOUND" &&
          (err.artifact === "rec_v6" || /rec_v6\.onnx/i.test(err.message))
        ) {
          dispatch({ type: "SET_CUSTOM_REC_MISSING", missing: true });
        }
        const message = err instanceof Error ? err.message : String(err);
        dispatch({
          type: "SET_ENGINE_STATUS",
          status: {
            ...state.engineStatus,
            state: "error",
            error: message,
          },
        });
        throw err;
      }
    },
    [
      getOrCreateClient,
      requestedThreads,
      state.engineStatus,
      state.executionProvider,
    ]
  );

  const loadFiles = useCallback(
    async (files: File[], explicitPassword?: string) => {
      if (files.length === 0) return;
      setLoadingFiles(true);
      setLoadError(null);
      const loadedBatch = [];

      try {
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          try {
            const doc = await loadDocument(file, {
              password: i === 0 ? explicitPassword : undefined,
            });
            loadedBatch.push(doc);
          } catch (err) {
            if (err instanceof PasswordRequiredError) {
              if (loadedBatch.length > 0) {
                dispatch({ type: "ADD_DOCUMENTS", docs: loadedBatch });
              }
              setPendingPassword({
                file,
                remainingFiles: files.slice(i + 1),
                errorMessage:
                  err.code === "INCORRECT_PASSWORD"
                    ? "Incorrect password. Please try again."
                    : undefined,
                submitting: false,
              });
              setLoadingFiles(false);
              return;
            }
            setLoadError(
              err instanceof Error
                ? err.message
                : `Failed to load "${file.name}".`
            );
          }
        }

        if (loadedBatch.length > 0) {
          dispatch({ type: "ADD_DOCUMENTS", docs: loadedBatch });
          setPendingPassword(null);
        }
      } finally {
        setLoadingFiles(false);
      }
    },
    []
  );

  // Global clipboard paste handler for images/files
  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent) => {
      const files = extractFilesFromClipboard(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      void loadFiles(files);
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [loadFiles]);

  const handlePasteButtonClick = useCallback(async () => {
    setLoadError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.read !== "function"
    ) {
      setLoadError(
        "Clipboard read API is unavailable here. Press Ctrl+V (Cmd+V) to paste an image directly."
      );
      return;
    }

    try {
      const items = await navigator.clipboard.read();
      const imageFiles: File[] = [];
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = imageType.split("/")[1]?.split("+")[0] || "png";
          imageFiles.push(
            new File([blob], `pasted-image.${ext}`, { type: imageType })
          );
        }
      }
      if (imageFiles.length === 0) {
        setLoadError("No image found on the clipboard.");
        return;
      }
      await loadFiles(imageFiles);
    } catch {
      setLoadError(
        "Clipboard access was denied. Press Ctrl+V (Cmd+V) to paste an image directly."
      );
    }
  }, [loadFiles]);

  const handleLoadCustomRecFile = useCallback(
    async (file: File) => {
      setLoadError(null);
      try {
        const buf = await file.arrayBuffer();
        customRecBufferRef.current = buf;
        await ensureEngineReady(state.executionProvider, buf);
        dispatch({ type: "SET_CUSTOM_REC_MISSING", missing: false });
        dispatch({
          type: "SET_ANNOUNCEMENT",
          message: `Loaded local recognizer weights (${file.name}).`,
        });
      } catch (err) {
        setLoadError(
          err instanceof Error
            ? err.message
            : "Failed to load local rec_v6.onnx file."
        );
      }
    },
    [ensureEngineReady, state.executionProvider]
  );

  const runPageOcrInternal = useCallback(
    async (
      doc: WorkspaceDocument,
      pageIndex: number,
      signal: AbortSignal,
      batchCounts?: { completedPages: number; totalPages: number },
      overridePreset?: DetectorPresetId
    ) => {
      dispatch({ type: "START_PAGE_OCR", docId: doc.id, pageIndex });
      try {
        const client = await ensureEngineReady();
        const entry = await frameCacheRef.current.getOrLoad(doc, pageIndex);
        dispatch({
          type: "SET_FRAME_METADATA",
          docId: doc.id,
          pageIndex,
          width: entry.frame.width,
          height: entry.frame.height,
          label: entry.frame.label,
        });

        let detectMarked = false;
        let recStartMarked = false;
        const activePresetId = overridePreset ?? state.detectorPreset;
        const selectedPreset =
          DETECTOR_PRESETS.find((p) => p.id === activePresetId) ??
          DETECTOR_PRESETS[0];
        performance.mark?.("ocr:page-start");
        const result = await client.runOcr(
          entry.frame.rgba,
          entry.frame.width,
          entry.frame.height,
          {
            mode: state.mode,
            detectorOptions: selectedPreset.options,
            signal,
            onProgress: (event) => {
              if (!detectMarked && event.stage === "detecting") {
                detectMarked = true;
                performance.mark?.("ocr:detect-start");
              }
              if (!recStartMarked && event.stage === "recognizing") {
                recStartMarked = true;
                performance.mark?.("ocr:rec-start");
                if (detectMarked) {
                  try {
                    performance.measure?.(
                      "ocr:detect",
                      "ocr:detect-start",
                      "ocr:rec-start"
                    );
                  } catch {
                    // Ignore missing mark
                  }
                }
              }
              if (event.stage === "complete") {
                performance.mark?.("ocr:page-end");
                try {
                  if (recStartMarked) {
                    performance.measure?.(
                      "ocr:recognize",
                      "ocr:rec-start",
                      "ocr:page-end"
                    );
                  }
                  performance.measure?.(
                    "ocr:page",
                    "ocr:page-start",
                    "ocr:page-end"
                  );
                } catch {
                  // Ignore missing mark
                }
              }
              dispatch({
                type: "PAGE_OCR_PROGRESS",
                docId: doc.id,
                pageIndex,
                event,
                completedPages: batchCounts?.completedPages,
                totalPages: batchCounts?.totalPages,
              });
            },
          }
        );

        dispatch({
          type: "COMPLETE_PAGE_OCR",
          docId: doc.id,
          pageIndex,
          result,
        });
      } catch (err) {
        if (err instanceof OcrCancelledError || signal.aborted) {
          dispatch({ type: "CANCEL_PAGE_OCR", docId: doc.id, pageIndex });
          throw new OcrCancelledError();
        }
        const message = err instanceof Error ? err.message : String(err);
        dispatch({
          type: "ERROR_PAGE_OCR",
          docId: doc.id,
          pageIndex,
          error: message,
        });
        throw err;
      }
    },
    [ensureEngineReady, state.detectorPreset, state.mode]
  );

  const handleRecognizeCurrentPage = useCallback(
    async (overridePreset?: DetectorPresetId) => {
      if (!activeDoc || busyOcr) return;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setBusyOcr(true);
      try {
        await runPageOcrInternal(
          activeDoc,
          state.activePageIndex,
          controller.signal,
          undefined,
          overridePreset
        );
      } catch {
        // Handled inside runPageOcrInternal
      } finally {
        abortControllerRef.current = null;
        setBusyOcr(false);
      }
    },
    [activeDoc, busyOcr, runPageOcrInternal, state.activePageIndex]
  );

  const handleRecognizeIndices = useCallback(
    async (indices: number[]) => {
      if (!activeDoc || busyOcr || indices.length === 0) return;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setBusyOcr(true);
      dispatch({
        type: "SET_BATCH_PROGRESS",
        batch: {
          active: true,
          completedPages: 0,
          totalPages: indices.length,
        },
      });

      try {
        for (let i = 0; i < indices.length; i++) {
          if (controller.signal.aborted) break;
          const idx = indices[i];
          dispatch({ type: "SET_ACTIVE_PAGE", pageIndex: idx });
          dispatch({
            type: "SET_BATCH_PROGRESS",
            batch: {
              active: true,
              completedPages: i,
              totalPages: indices.length,
            },
          });
          await runPageOcrInternal(activeDoc, idx, controller.signal, {
            completedPages: i,
            totalPages: indices.length,
          });
        }
      } catch {
        // Cancellation or per-page error already recorded
      } finally {
        dispatch({ type: "SET_BATCH_PROGRESS", batch: null });
        abortControllerRef.current = null;
        setBusyOcr(false);
      }
    },
    [activeDoc, busyOcr, runPageOcrInternal]
  );

  const handleRerecognizeLine = useCallback(
    async (lineId: string) => {
      if (!activeDoc || !activePage || busyOcr) return;
      const target = activePage.lines.find((l) => l.id === lineId);
      if (!target) return;

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setBusyOcr(true);
      try {
        const client = await ensureEngineReady();
        const entry = await frameCacheRef.current.getOrLoad(
          activeDoc,
          state.activePageIndex
        );
        const recognized = await client.recognizeLine(
          entry.frame.rgba,
          entry.frame.width,
          entry.frame.height,
          target.quad,
          { lineId: target.id, signal: controller.signal }
        );
        dispatch({
          type: "REPLACE_RECOGNIZED_LINE",
          docId: activeDoc.id,
          pageIndex: state.activePageIndex,
          lineId: target.id,
          recognized,
        });
      } catch (err) {
        if (!(err instanceof OcrCancelledError)) {
          dispatch({
            type: "SET_ANNOUNCEMENT",
            message:
              err instanceof Error
                ? `Line recognition failed: ${err.message}`
                : "Line recognition failed.",
          });
        }
      } finally {
        abortControllerRef.current = null;
        setBusyOcr(false);
      }
    },
    [
      activeDoc,
      activePage,
      busyOcr,
      ensureEngineReady,
      state.activePageIndex,
    ]
  );

  const handleCancelOcr = useCallback(() => {
    abortControllerRef.current?.abort();
    ocrClientRef.current?.cancel();
  }, []);

  const handleRemoveDocument = useCallback(
    (docId: string) => {
      const target = state.documents.find((d) => d.id === docId);
      frameCacheRef.current.revokeForDocument(docId);
      target?.loadedDoc.dispose();
      dispatch({ type: "REMOVE_DOCUMENT", docId });
    },
    [state.documents]
  );

  const handleClearAll = useCallback(() => {
    abortControllerRef.current?.abort();
    ocrClientRef.current?.cancel();
    frameCacheRef.current.revokeAll();
    for (const doc of state.documents) {
      doc.loadedDoc.dispose();
    }
    setFrameEntry(null);
    setFrameError(null);
    setLoadError(null);
    dispatch({ type: "CLEAR_ALL" });
  }, [state.documents]);

  // Global keyboard shortcuts (Undo, Redo, Line navigation, Escape draw mode)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inTextInput =
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        if (inTextInput) return;
        e.preventDefault();
        if (e.shiftKey) {
          dispatch({ type: "REDO" });
        } else {
          dispatch({ type: "UNDO" });
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        if (inTextInput) return;
        e.preventDefault();
        dispatch({ type: "REDO" });
        return;
      }

      if (e.key === "Escape" && state.drawLineMode) {
        dispatch({ type: "SET_DRAW_LINE_MODE", enabled: false });
        return;
      }

      if (
        !inTextInput &&
        !(target instanceof HTMLButtonElement) &&
        !(target instanceof HTMLSelectElement) &&
        activePage &&
        activePage.lines.length > 0 &&
        (e.key === "ArrowDown" || e.key === "ArrowUp")
      ) {
        e.preventDefault();
        const currIdx = activePage.lines.findIndex(
          (l) => l.id === state.selectedLineId
        );
        const nextIdx =
          currIdx === -1
            ? 0
            : e.key === "ArrowDown"
              ? Math.min(activePage.lines.length - 1, currIdx + 1)
              : Math.max(0, currIdx - 1);
        dispatch({
          type: "SELECT_LINE",
          lineId: activePage.lines[nextIdx].id,
        });
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePage, state.drawLineMode, state.selectedLineId]);

  const handleSelectProvider = useCallback(
    async (provider: ExecutionProvider) => {
      dispatch({ type: "SET_EXECUTION_PROVIDER", provider });
      if (state.engineStatus.state === "ready") {
        try {
          await ensureEngineReady(provider);
        } catch {
          // Handled in ensureEngineReady
        }
      }
    },
    [ensureEngineReady, state.engineStatus.state]
  );

  const handleCopyPage = useCallback(async () => {
    if (!activeDoc || !activePage) return;
    const exportInput = buildDocumentExportInput(activeDoc, manifestRef.current, [
      state.activePageIndex,
    ]);
    const text = serializeToTxt({
      ...exportInput,
      document: { ...exportInput.document, pageCount: 1 },
    });
    await navigator.clipboard?.writeText(text);
    dispatch({
      type: "SET_ANNOUNCEMENT",
      message: "Copied current page text to clipboard.",
    });
  }, [activeDoc, activePage, state.activePageIndex]);

  const handleCopyAll = useCallback(async () => {
    if (!activeDoc) return;
    const exportInput = buildDocumentExportInput(activeDoc, manifestRef.current);
    const text = serializeToTxt(exportInput);
    await navigator.clipboard?.writeText(text);
    dispatch({
      type: "SET_ANNOUNCEMENT",
      message: "Copied all recognized pages to clipboard.",
    });
  }, [activeDoc]);

  const handleExportTxt = useCallback(() => {
    if (!activeDoc) return;
    const exportInput = buildDocumentExportInput(activeDoc, manifestRef.current);
    const content = serializeToTxt(exportInput);
    const stem = activeDoc.name.replace(/\.[^.]+$/, "") || "ocr-export";
    triggerFileDownload(content, `${stem}.txt`, "text/plain;charset=utf-8");
  }, [activeDoc]);

  const handleExportJson = useCallback(() => {
    if (!activeDoc) return;
    const exportInput = buildDocumentExportInput(activeDoc, manifestRef.current);
    const content = serializeToJson(exportInput);
    const stem = activeDoc.name.replace(/\.[^.]+$/, "") || "ocr-export";
    triggerFileDownload(
      content,
      `${stem}.ocr.json`,
      "application/json;charset=utf-8"
    );
  }, [activeDoc]);

  const handleProvisionOffline = useCallback(async () => {
    setOfflineBusy(true);
    setOfflineActionError(null);
    setOfflineProgress({
      completed: 0,
      total: 1,
      currentAsset: "/models/manifest.json",
    });
    try {
      const result = await provisionOfflineBundle((progress) => {
        setOfflineProgress(progress);
      });
      setOfflineStatus(result);
      setVerifiedSha256(result.verifiedSha256);
      if (result.error) {
        setOfflineActionError(result.error);
      }
    } catch (err) {
      setOfflineActionError(
        err instanceof Error ? err.message : "Offline provisioning failed."
      );
    } finally {
      setOfflineBusy(false);
      setOfflineProgress(null);
    }
  }, []);

  const handleClearOffline = useCallback(async () => {
    setOfflineBusy(true);
    setOfflineActionError(null);
    setVerifiedSha256(null);
    try {
      await clearOfflineCaches();
      await refreshOfflineStatus();
    } catch (err) {
      setOfflineActionError(
        err instanceof Error ? err.message : "Failed to clear offline caches."
      );
    } finally {
      setOfflineBusy(false);
    }
  }, [refreshOfflineStatus]);

  return (
      <div className="flex min-h-screen flex-col bg-paper text-ink">
        <a
          href="#main-content"
          className="visually-hidden fixed left-3 top-3 z-50 border border-ink bg-ink px-3 py-2 text-xs font-semibold text-paper"
        >
          Skip to workspace
        </a>

        <div aria-live="polite" className="visually-hidden">
          {state.announcement}
        </div>

        <Header
          executionProvider={state.executionProvider}
          engineStatus={state.engineStatus}
          offlineStatus={offlineStatus}
          onSelectProvider={(p) => void handleSelectProvider(p)}
          onOpenOffline={() => {
            void refreshOfflineStatus();
            setOfflineDialogOpen(true);
          }}
          onOpenPrivacy={() => setPrivacyDialogOpen(true)}
        />

        <main
          id="main-content"
          tabIndex={-1}
          onDragOver={(e) => {
            if (!activeDoc) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (!dragOverlayActive) setDragOverlayActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragOverlayActive(false);
            }
          }}
          onDrop={(e) => {
            if (!activeDoc) return;
            e.preventDefault();
            setDragOverlayActive(false);
            const files = Array.from(e.dataTransfer.files);
            if (files.length > 0) void loadFiles(files);
          }}
          className="relative flex flex-1 flex-col min-h-0"
        >
          {dragOverlayActive && activeDoc ? (
            <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center border-2 border-dashed border-cobalt bg-paper/90">
              <p className="border border-ink bg-paper px-5 py-3 font-mono text-sm font-semibold text-ink">
                Drop files to add to OCR queue
              </p>
            </div>
          ) : null}

          <AnimatePresence mode="wait" initial={false}>
            {!activeDoc || !activePage ? (
              <motion.div
                key="empty-workspace"
                initial={
                  shouldReduceMotion ? false : { opacity: 0, y: 6 }
                }
                animate={{ opacity: 1, y: 0 }}
                exit={
                  shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }
                }
                transition={{
                  duration: shouldReduceMotion ? 0.01 : 0.22,
                  ease: WORKSPACE_EASE,
                }}
                className="flex flex-1 flex-col min-h-0"
              >
                <EmptyWorkspace
                  mode={state.mode}
                  detectorPreset={state.detectorPreset}
                  loadingFiles={loadingFiles}
                  loadError={loadError}
                  offlineStatus={offlineStatus}
                  customRecMissing={state.customRecMissing}
                  onModeChange={(mode: OcrMode) =>
                    dispatch({ type: "SET_MODE", mode })
                  }
                  onDetectorPresetChange={(preset: DetectorPresetId) =>
                    dispatch({ type: "SET_DETECTOR_PRESET", preset })
                  }
                  onFilesSelected={(files) => void loadFiles(files)}
                  onOpenCamera={() => setCameraDialogOpen(true)}
                  onPasteButtonClick={handlePasteButtonClick}
                  onOpenOffline={() => {
                    void refreshOfflineStatus();
                    setOfflineDialogOpen(true);
                  }}
                  onLoadCustomRecFile={handleLoadCustomRecFile}
                />
              </motion.div>
            ) : (
              <motion.div
                key="active-workspace"
                initial={
                  shouldReduceMotion ? false : { opacity: 0, y: 6 }
                }
                animate={{ opacity: 1, y: 0 }}
                exit={
                  shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }
                }
                transition={{
                  duration: shouldReduceMotion ? 0.01 : 0.22,
                  ease: WORKSPACE_EASE,
                }}
                className="flex flex-1 flex-col min-h-0"
              >
                <h1 className="visually-hidden">
                  OCR Workspace: {activeDoc.name}
                </h1>

                {loadError ? (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-2 border-b border-danger bg-paper-alt px-4 py-2 text-xs text-danger"
                  >
                    <span>{loadError}</span>
                    <button
                      type="button"
                      onClick={() => setLoadError(null)}
                      className="inline-flex min-h-11 items-center font-mono underline md:min-h-0"
                    >
                      Dismiss
                    </button>
                  </div>
                ) : null}

                <SplitWorkspace
                  activeMobileTab={mobileTab}
                  onMobileTabChange={setMobileTab}
                  lineCount={activePage.lines.length}
                  sourcePane={
                    <DocumentCanvas
                      documents={state.documents}
                      activeDoc={activeDoc}
                      activePage={activePage}
                      activePageIndex={state.activePageIndex}
                      frameEntry={frameEntry}
                      frameLoading={frameLoading}
                      frameError={frameError}
                      selectedLineId={state.selectedLineId}
                      showOverlay={state.showOverlay}
                      drawLineMode={state.drawLineMode}
                      busyOcr={busyOcr}
                      onSelectDocument={(docId) =>
                        dispatch({ type: "SET_ACTIVE_DOCUMENT", docId })
                      }
                      onRemoveDocument={handleRemoveDocument}
                      onAddFiles={(files) => void loadFiles(files)}
                      onOpenCamera={() => setCameraDialogOpen(true)}
                      onSelectPage={(pageIndex) =>
                        dispatch({ type: "SET_ACTIVE_PAGE", pageIndex })
                      }
                      onOpenPageRange={() => setPageRangeOpen(true)}
                      onRotatePage={() =>
                        dispatch({
                          type: "ROTATE_PAGE",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                        })
                      }
                      onToggleOverlay={() =>
                        dispatch({
                          type: "SET_SHOW_OVERLAY",
                          show: !state.showOverlay,
                        })
                      }
                      onToggleDrawLineMode={() =>
                        dispatch({
                          type: "SET_DRAW_LINE_MODE",
                          enabled: !state.drawLineMode,
                        })
                      }
                      onSelectLine={(lineId) =>
                        dispatch({ type: "SELECT_LINE", lineId })
                      }
                      onPreviewLineQuad={(lineId, quad: Quad) =>
                        dispatch({
                          type: "PREVIEW_LINE_QUAD",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                          lineId,
                          quad,
                        })
                      }
                      onCommitLineQuad={(
                        lineId,
                        quad: Quad,
                        previousQuad: Quad
                      ) =>
                        dispatch({
                          type: "COMMIT_LINE_QUAD",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                          lineId,
                          quad,
                          previousQuad,
                        })
                      }
                      onAddLine={(quad: Quad) =>
                        dispatch({
                          type: "ADD_LINE",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                          quad,
                        })
                      }
                      onDeleteSelectedLine={() => {
                        if (!state.selectedLineId) return;
                        dispatch({
                          type: "DELETE_LINE",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                          lineId: state.selectedLineId,
                        });
                      }}
                      onRerecognizeSelectedLine={() => {
                        if (state.selectedLineId) {
                          void handleRerecognizeLine(state.selectedLineId);
                        }
                      }}
                    />
                  }
                  resultsPane={
                    <ResultsPanel
                      activeDoc={activeDoc}
                      activePage={activePage}
                      activePageIndex={state.activePageIndex}
                      selectedLineId={state.selectedLineId}
                      mode={state.mode}
                      detectorPreset={state.detectorPreset}
                      executionProvider={state.executionProvider}
                      canUndo={state.past.length > 0}
                      canRedo={state.future.length > 0}
                      busyOcr={busyOcr}
                      batchProgress={state.batchProgress}
                      customRecMissing={state.customRecMissing}
                      onModeChange={(mode) => dispatch({ type: "SET_MODE", mode })}
                      onDetectorPresetChange={(preset) => {
                        dispatch({ type: "SET_DETECTOR_PRESET", preset });
                        if (
                          state.mode === "document" &&
                          !busyOcr &&
                          activePage.status !== "idle"
                        ) {
                          void handleRecognizeCurrentPage(preset);
                        }
                      }}
                      onRecognizePage={() => void handleRecognizeCurrentPage()}
                      onRecognizeRange={() => setPageRangeOpen(true)}
                      onRecognizeAll={() =>
                        void handleRecognizeIndices(
                          Array.from({ length: activeDoc.pageCount }, (_, i) => i)
                        )
                      }
                      onCancelOcr={handleCancelOcr}
                      onUndo={() => dispatch({ type: "UNDO" })}
                      onRedo={() => dispatch({ type: "REDO" })}
                      onCopyPage={handleCopyPage}
                      onCopyAll={handleCopyAll}
                      onExportTxt={handleExportTxt}
                      onExportJson={handleExportJson}
                      onClearAll={handleClearAll}
                      onSelectLine={(lineId) =>
                        dispatch({ type: "SELECT_LINE", lineId })
                      }
                      onUpdateLineText={(lineId, text) =>
                        dispatch({
                          type: "UPDATE_LINE_TEXT",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                          lineId,
                          text,
                        })
                      }
                      onRerecognizeLine={(lineId) =>
                        void handleRerecognizeLine(lineId)
                      }
                      onMoveLine={(fromIndex, toIndex) =>
                        dispatch({
                          type: "MOVE_LINE",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                          fromIndex,
                          toIndex,
                        })
                      }
                      onDeleteLine={(lineId) =>
                        dispatch({
                          type: "DELETE_LINE",
                          docId: activeDoc.id,
                          pageIndex: state.activePageIndex,
                          lineId,
                        })
                      }
                      onLoadCustomRecFile={handleLoadCustomRecFile}
                    />
                  }
                  mobileStickyBar={
                    <div className="flex items-center justify-between gap-2">
                      {busyOcr ? (
                        <button
                          type="button"
                          onClick={handleCancelOcr}
                          className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 border border-danger bg-danger px-3 text-xs font-semibold text-paper"
                        >
                          <Square className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Cancel OCR</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileTab("results");
                            void handleRecognizeCurrentPage();
                          }}
                          className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 border border-ink bg-ink px-3 text-xs font-semibold text-paper"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {state.mode === "line-only"
                              ? "Recognize Line"
                              : "Recognize Page"}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={activePage.lines.length === 0}
                        onClick={() => void handleCopyPage()}
                        aria-label="Copy recognized page text"
                        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper-alt px-3 text-xs font-medium text-ink disabled:opacity-40"
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={handleClearAll}
                        aria-label="Clear workspace"
                        className="inline-flex min-h-11 min-w-11 items-center justify-center border border-rules bg-paper-alt px-3 text-xs font-medium text-danger"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  }
                />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <Footer onOpenPrivacy={() => setPrivacyDialogOpen(true)} />

        <PasswordDialog
          open={Boolean(pendingPassword)}
          fileName={pendingPassword?.file.name ?? ""}
          errorMessage={pendingPassword?.errorMessage}
          submitting={pendingPassword?.submitting ?? false}
          onSubmit={(password) => {
            if (!pendingPassword) return;
            const { file, remainingFiles } = pendingPassword;
            setPendingPassword((prev) =>
              prev ? { ...prev, submitting: true, errorMessage: undefined } : null
            );
            void loadFiles([file, ...remainingFiles], password);
          }}
          onDismiss={() => {
            const remaining = pendingPassword?.remainingFiles ?? [];
            setPendingPassword(null);
            if (remaining.length > 0) {
              void loadFiles(remaining);
            }
          }}
        />

        {activeDoc ? (
          <PageRangeDialog
            open={pageRangeOpen}
            pageCount={activeDoc.pageCount}
            unitLabel={
              activeDoc.format === "gif" && activeDoc.isAnimatedOrMultiPage
                ? "frame"
                : "page"
            }
            onRunRange={(indices) => {
              setPageRangeOpen(false);
              void handleRecognizeIndices(indices);
            }}
            onDismiss={() => setPageRangeOpen(false)}
          />
        ) : null}

        <OfflineDialog
          open={offlineDialogOpen}
          status={offlineStatus}
          loading={offlineBusy}
          provisionProgress={offlineProgress}
          actionError={offlineActionError}
          verifiedSha256={verifiedSha256}
          onRefresh={refreshOfflineStatus}
          onProvision={handleProvisionOffline}
          onClearCache={handleClearOffline}
          onDismiss={() => setOfflineDialogOpen(false)}
        />

        <PrivacyDialog
          open={privacyDialogOpen}
          onDismiss={() => setPrivacyDialogOpen(false)}
        />

        <CameraDialog
          open={cameraDialogOpen}
          onCapture={(file) => void loadFiles([file])}
          onDismiss={() => setCameraDialogOpen(false)}
        />
      </div>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AppShell />
    </MotionConfig>
  );
}

export default App;
