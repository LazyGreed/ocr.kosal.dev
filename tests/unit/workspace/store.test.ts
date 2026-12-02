import { describe, expect, it, vi } from "vitest";
import {
  DETECTOR_PRESETS,
  type OcrPageResult,
  type Quad,
  type RecognizedLine,
} from "../../../src/engine/types";
import type { DecodedFrame, LoadedDocument } from "../../../src/formats/types";
import {
  createInitialWorkspaceState,
  FramePreviewCache,
  workspaceReducer,
} from "../../../src/workspace/store";

function makeMockDoc(id = "doc-1", name = "sample.png"): LoadedDocument {
  const frame: DecodedFrame = {
    width: 400,
    height: 120,
    rgba: new Uint8ClampedArray(400 * 120 * 4).fill(255),
    label: "PNG",
    frameIndex: 0,
  };
  return {
    id,
    name,
    mimeType: "image/png",
    format: "png",
    pageCount: 1,
    isAnimatedOrMultiPage: false,
    defaultMode: "document",
    getFrame: vi.fn(async () => frame),
    dispose: vi.fn(),
  };
}

function makeQuad(x0: number, y0: number, x1: number, y1: number): Quad {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function makeLine(id: string, text: string, y0: number): RecognizedLine {
  const quad = makeQuad(10, y0, 300, y0 + 24);
  return {
    id,
    text,
    confidence: 0.96,
    quad,
    bbox: { x: 10, y: y0, w: 290, h: 24 },
    tileCount: 1,
  };
}

describe("Workspace store & undo/redo", () => {
  it("supports undo and redo across text edits, quad updates, line add/delete, and line reorder", () => {
    const doc = makeMockDoc();
    let state = createInitialWorkspaceState();
    state = workspaceReducer(state, { type: "ADD_DOCUMENTS", docs: [doc] });

    const ocrResult: OcrPageResult = {
      text: "សួស្តី\nHello",
      confidence: 0.96,
      lines: [makeLine("line-1", "សួស្តី", 10), makeLine("line-2", "Hello", 50)],
      boxes: [
        { x: 10, y: 10, w: 290, h: 24 },
        { x: 10, y: 50, w: 290, h: 24 },
      ],
      elapsedMs: 42,
      provider: "wasm",
      mode: "document",
      width: 400,
      height: 120,
    };

    state = workspaceReducer(state, {
      type: "COMPLETE_PAGE_OCR",
      docId: doc.id,
      pageIndex: 0,
      result: ocrResult,
    });

    // 1. Edit text while preserving originalText
    state = workspaceReducer(state, {
      type: "UPDATE_LINE_TEXT",
      docId: doc.id,
      pageIndex: 0,
      lineId: "line-1",
      text: "សួស្តីកម្ពុជា",
    });
    expect(state.documents[0].pages[0].lines[0].originalText).toBe("សួស្តី");
    expect(state.documents[0].pages[0].lines[0].text).toBe("សួស្តីកម្ពុជា");

    // 2. Commit polygon vertex edit
    const originalQuad = state.documents[0].pages[0].lines[0].quad;
    const updatedQuad = makeQuad(12, 14, 320, 42);
    state = workspaceReducer(state, {
      type: "PREVIEW_LINE_QUAD",
      docId: doc.id,
      pageIndex: 0,
      lineId: "line-1",
      quad: updatedQuad,
    });
    state = workspaceReducer(state, {
      type: "COMMIT_LINE_QUAD",
      docId: doc.id,
      pageIndex: 0,
      lineId: "line-1",
      quad: updatedQuad,
      previousQuad: originalQuad,
    });
    expect(state.documents[0].pages[0].lines[0].quad).toEqual(updatedQuad);
    expect(state.documents[0].pages[0].lines[0].bbox).toEqual({
      x: 12,
      y: 14,
      w: 308,
      h: 28,
    });

    // 3. Add a custom line
    state = workspaceReducer(state, {
      type: "ADD_LINE",
      docId: doc.id,
      pageIndex: 0,
      lineId: "line-3",
      quad: makeQuad(20, 80, 220, 104),
    });
    expect(state.documents[0].pages[0].lines).toHaveLength(3);
    expect(state.selectedLineId).toBe("line-3");

    // 4. Reorder line 2 -> 0
    state = workspaceReducer(state, {
      type: "MOVE_LINE",
      docId: doc.id,
      pageIndex: 0,
      fromIndex: 2,
      toIndex: 0,
    });
    expect(state.documents[0].pages[0].lines.map((l) => l.id)).toEqual([
      "line-3",
      "line-1",
      "line-2",
    ]);
    expect(state.documents[0].pages[0].lines.map((l) => l.order)).toEqual([
      0, 1, 2,
    ]);

    // 5. Delete line-2
    state = workspaceReducer(state, {
      type: "DELETE_LINE",
      docId: doc.id,
      pageIndex: 0,
      lineId: "line-2",
    });
    expect(state.documents[0].pages[0].lines.map((l) => l.id)).toEqual([
      "line-3",
      "line-1",
    ]);

    // Undo all 5 edits back to original
    state = workspaceReducer(state, { type: "UNDO" }); // undo delete
    expect(state.documents[0].pages[0].lines.map((l) => l.id)).toEqual([
      "line-3",
      "line-1",
      "line-2",
    ]);

    state = workspaceReducer(state, { type: "UNDO" }); // undo reorder
    expect(state.documents[0].pages[0].lines.map((l) => l.id)).toEqual([
      "line-1",
      "line-2",
      "line-3",
    ]);

    state = workspaceReducer(state, { type: "UNDO" }); // undo add
    expect(state.documents[0].pages[0].lines).toHaveLength(2);

    state = workspaceReducer(state, { type: "UNDO" }); // undo quad edit
    expect(state.documents[0].pages[0].lines[0].quad).toEqual(originalQuad);

    state = workspaceReducer(state, { type: "UNDO" }); // undo text edit
    expect(state.documents[0].pages[0].lines[0].text).toBe("សួស្តី");
    expect(state.past).toHaveLength(0);
    expect(state.future).toHaveLength(5);

    // Redo all 5 edits
    for (let i = 0; i < 5; i++) {
      state = workspaceReducer(state, { type: "REDO" });
    }
    expect(state.documents[0].pages[0].lines.map((l) => l.id)).toEqual([
      "line-3",
      "line-1",
    ]);
    expect(state.documents[0].pages[0].lines[1].text).toBe("សួស្តីកម្ពុជា");
    expect(state.documents[0].pages[0].lines[1].quad).toEqual(updatedQuad);
  });

  it("retains streamed partial lines when page OCR is cancelled", () => {
    const doc = makeMockDoc();
    let state = createInitialWorkspaceState();
    state = workspaceReducer(state, { type: "ADD_DOCUMENTS", docs: [doc] });
    state = workspaceReducer(state, {
      type: "START_PAGE_OCR",
      docId: doc.id,
      pageIndex: 0,
    });

    const partial = makeLine("line-0", "ក្រសួងសេដ្ឋកិច្ច", 12);
    state = workspaceReducer(state, {
      type: "PAGE_OCR_PROGRESS",
      docId: doc.id,
      pageIndex: 0,
      event: {
        stage: "recognizing",
        completedLines: 1,
        totalLines: 4,
        elapsedMs: 110,
        provider: "wasm",
        message: "Recognized 1 / 4 lines",
        partialLine: partial,
      },
    });
    expect(state.documents[0].pages[0].status).toBe("partial");
    expect(state.documents[0].pages[0].lines).toHaveLength(1);

    state = workspaceReducer(state, {
      type: "CANCEL_PAGE_OCR",
      docId: doc.id,
      pageIndex: 0,
    });
    expect(state.documents[0].pages[0].status).toBe("cancelled");
    expect(state.documents[0].pages[0].lines).toHaveLength(1);
    expect(state.documents[0].pages[0].lines[0].text).toBe("ក្រសួងសេដ្ឋកិច្ច");
  });

  it("clears workspace state and revokes cached frame object URLs", async () => {
    const doc = makeMockDoc("doc-cache");
    let state = createInitialWorkspaceState();
    state = workspaceReducer(state, { type: "ADD_DOCUMENTS", docs: [doc] });

    const createSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/frame-1");
    const revokeSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      putImageData: vi.fn(),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(["png"], { type: "image/png" }));
    });

    try {
      const cache = new FramePreviewCache();
      const wsDoc = state.documents[0];
      const entry = await cache.getOrLoad(wsDoc, 0);
      expect(entry.previewUrl).toBe("blob:http://localhost/frame-1");
      expect(createSpy).toHaveBeenCalledTimes(1);

      cache.revokeAll();
      expect(revokeSpy).toHaveBeenCalledWith("blob:http://localhost/frame-1");

      state = workspaceReducer(state, { type: "CLEAR_ALL" });
      expect(state.documents).toHaveLength(0);
      expect(state.activeDocId).toBeNull();
      expect(state.past).toHaveLength(0);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toBlob = origToBlob;
      vi.restoreAllMocks();
    }
  });

  it("exposes DETECTOR_PRESETS and preserves SET_DETECTOR_PRESET across CLEAR_ALL", () => {
    expect(DETECTOR_PRESETS.map((p) => p.id)).toEqual([
      "ftc-standard",
      "khmer-coeng-safe",
      "high-res-dense",
      "tight-split",
    ]);

    let state = createInitialWorkspaceState();
    expect(state.detectorPreset).toBe("ftc-standard");

    state = workspaceReducer(state, {
      type: "SET_DETECTOR_PRESET",
      preset: "khmer-coeng-safe",
    });
    expect(state.detectorPreset).toBe("khmer-coeng-safe");

    const khmerPreset = DETECTOR_PRESETS.find(
      (p) => p.id === state.detectorPreset
    );
    expect(khmerPreset?.options.mergeOrphanMarks).toBe(true);

    state = workspaceReducer(state, { type: "CLEAR_ALL" });
    expect(state.detectorPreset).toBe("khmer-coeng-safe");
  });
});
