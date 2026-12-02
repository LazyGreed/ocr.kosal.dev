import { afterEach, describe, expect, it, vi } from "vitest";
import { DETECTOR_PRESETS } from "../../../src/engine";
import { OcrCancelledError } from "../../../src/engine/recognition/recognizer";
import {
  computeSha256Hex,
  fetchManifest,
  loadRecognizerModel,
  ModelLoadError,
  verifySha256,
} from "../../../src/engine/runtime/manifest";
import type { ModelManifest } from "../../../src/engine/types";
import { OcrClient } from "../../../src/workers/ocrClient";
import type { WorkerRequest, WorkerResponse } from "../../../src/workers/protocol";

const SAMPLE_MANIFEST: ModelManifest = {
  schema_version: 1,
  bundle_version: "test-bundle",
  generated_at: "2026-12-02T00:00:00Z",
  contracts: {
    detector: {
      inputs: [{ name: "x", shape: ["1", "3", "h", "w"], type: "tensor(float)" }],
      outputs: [{ name: "sigmoid_0.tmp_0", shape: ["1", "1", "h", "w"], type: "tensor(float)" }],
      max_side_len: 960,
      min_size: 3,
      det_db_thresh: 0.3,
      det_db_box_thresh: 0.5,
      det_db_unclip_ratio: 3.0,
      mean: [0.485, 0.456, 0.406],
      std: [0.229, 0.224, 0.225],
      channel_order: "RGB",
    },
    recognizer: {
      inputs: [{ name: "images", shape: ["1", "1", "64", "width"], type: "tensor(float)" }],
      outputs: [{ name: "logits", shape: ["1", "T", "511"], type: "tensor(float)" }],
      model_version: 6,
      in_channels: 1,
      img_h: 64,
      img_w: 1280,
      downsample_stride: 4,
      norm_mean: [0.5],
      norm_std: [0.5],
      vocab_size: 509,
      ctc_classes: 511,
      ctc_offset: 2,
      blank_id: 0,
      pad_id: 1,
    },
  },
  artifacts: {
    detector: {
      file: "detector.onnx",
      url: "/models/detector.onnx",
      bytes: 4,
      sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      redistributable: true,
      license: "Apache-2.0",
    },
    rec_v6: {
      file: "rec_v6.onnx",
      url: "/models/rec_v6.onnx",
      bytes: 4,
      sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      redistributable: false,
      license: "local-only",
    },
    vocab_v3: {
      file: "vocab_v3.json",
      url: "/models/vocab_v3.json",
      bytes: 2,
      sha256: "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
      redistributable: true,
      license: "project-vocab",
    },
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("manifest verification and model loading", () => {
  it("computes SHA-256 and rejects mismatched buffers", async () => {
    const bytes = new TextEncoder().encode("test");
    const hex = await computeSha256Hex(bytes);
    expect(hex).toBe("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08");
    await expect(verifySha256(bytes, hex, "test.bin")).resolves.toBeUndefined();
    await expect(verifySha256(bytes, "0000", "test.bin")).rejects.toThrowError(
      ModelLoadError
    );
  });

  it("handles 404 MODEL_NOT_FOUND and custom rec_v6.onnx ArrayBuffer override", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("manifest.json")) {
          return new Response(JSON.stringify(SAMPLE_MANIFEST), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      })
    );

    const manifest = await fetchManifest("/models/manifest.json", "https://ocr.test");
    await expect(
      loadRecognizerModel(manifest, undefined, "https://ocr.test")
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });

    // Matching override buffer -> no warning, isCustom=false
    const matching = new TextEncoder().encode("test").buffer;
    const loadedMatch = await loadRecognizerModel(manifest, matching);
    expect(loadedMatch.isCustom).toBe(false);
    expect(loadedMatch.warning).toBeUndefined();

    // Non-matching custom override -> warns cleanly without throwing
    const custom = new TextEncoder().encode("custom-weights").buffer;
    const loadedCustom = await loadRecognizerModel(manifest, custom);
    expect(loadedCustom.isCustom).toBe(true);
    expect(loadedCustom.warning).toContain("differs from manifest");
  });
});

class MockWorker {
  private listeners = new Map<string, Set<(ev: Event) => void>>();
  public terminated = false;
  public lastCancelledJobId: string | null = null;
  public lastRunRequest: Extract<WorkerRequest, { type: "run" }> | null = null;

  addEventListener(type: string, cb: (ev: Event) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(cb);
  }

  removeEventListener(type: string, cb: (ev: Event) => void): void {
    this.listeners.get(type)?.delete(cb);
  }

  private emit(msg: WorkerResponse): void {
    const ev = new MessageEvent("message", { data: msg });
    for (const cb of this.listeners.get("message") ?? []) {
      cb(ev);
    }
  }

  postMessage(req: WorkerRequest): void {
    if (req.type === "cancel") {
      this.lastCancelledJobId = req.jobId;
      return;
    }

    queueMicrotask(() => {
      if (req.type === "init") {
        this.emit({
          type: "init-result",
          requestId: req.requestId,
          status: {
            state: "ready",
            provider: "wasm",
            webgpuSupported: false,
            manifestLoaded: true,
            detectorLoaded: true,
            recognizerLoaded: true,
            usingCustomRecognizer: false,
          },
        });
      } else if (req.type === "run") {
        this.lastRunRequest = req;
        this.emit({
          type: "progress",
          requestId: req.requestId,
          jobId: req.jobId,
          event: {
            stage: "recognizing",
            completedLines: 1,
            totalLines: 1,
            elapsedMs: 12,
            provider: "wasm",
            message: "Recognized 1 / 1 lines",
          },
        });
        if (this.lastCancelledJobId === req.jobId) {
          this.emit({ type: "cancelled", requestId: req.requestId, jobId: req.jobId });
        } else {
          this.emit({
            type: "run-result",
            requestId: req.requestId,
            jobId: req.jobId,
            result: {
              text: "OK",
              confidence: 0.99,
              lines: [],
              boxes: [],
              elapsedMs: 15,
              provider: "wasm",
              mode: req.mode,
              width: req.width,
              height: req.height,
            },
          });
        }
      } else if (req.type === "dispose") {
        this.emit({ type: "disposed", requestId: req.requestId });
      }
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe("OcrClient worker wrapper", () => {
  it("runs init, forwards progress, supports cancellation via AbortSignal, and disposes", async () => {
    const mockWorker = new MockWorker();
    const client = new OcrClient(() => mockWorker as unknown as Worker);

    const status = await client.init();
    expect(status.state).toBe("ready");

    const progressStages: string[] = [];
    const rgba = new Uint8ClampedArray(16 * 16 * 4).fill(255);
    const khmerPreset = DETECTOR_PRESETS.find((p) => p.id === "khmer-coeng-safe");
    expect(khmerPreset).toBeDefined();

    const res = await client.runOcr(rgba, 16, 16, {
      mode: "line-only",
      detectorOptions: khmerPreset?.options,
      onProgress: (ev) => progressStages.push(ev.stage),
    });
    expect(res.text).toBe("OK");
    expect(progressStages).toEqual(["recognizing"]);
    expect(mockWorker.lastRunRequest?.detectorOptions).toEqual(khmerPreset?.options);

    const controller = new AbortController();
    const pending = client.runOcr(rgba, 16, 16, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrowError(OcrCancelledError);

    await client.dispose();
    expect(mockWorker.terminated).toBe(true);
  });
});
