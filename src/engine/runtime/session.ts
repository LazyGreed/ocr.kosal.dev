import * as ort from "onnxruntime-web";
import type { EngineStatus, ExecutionProvider, ModelManifest } from "../types";
import {
  fetchAndVerifyDetectorModel,
  fetchAndVerifyVocab,
  fetchManifest,
  loadRecognizerModel,
} from "./manifest";

interface NavigatorGpuLike {
  gpu?: {
    requestAdapter: () => Promise<unknown | null>;
  };
}

export interface SessionInitOptions {
  manifestUrl?: string;
  baseUrl?: string;
  wasmBaseUrl?: string;
  preferredProvider?: ExecutionProvider;
  recModelOverride?: ArrayBuffer | Uint8Array;
  numThreads?: number;
}

/**
 * Configure ONNX Runtime Web WASM paths and thread count safely for the
 * current execution context (cross-origin isolated vs unisolated).
 */
export function configureOrtEnv(wasmBaseUrl?: string, numThreads?: number): void {
  const defaultPrefix =
    typeof self !== "undefined" && self.location?.origin
      ? `${self.location.origin}/runtime/ort/`
      : "/runtime/ort/";

  ort.env.wasm.wasmPaths = wasmBaseUrl ?? defaultPrefix;
  ort.env.wasm.simd = true;

  const isIsolated =
    typeof globalThis !== "undefined" &&
    Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated);
  const hwThreads =
    typeof navigator !== "undefined" && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  const requestedThreads =
    numThreads !== undefined && Number.isFinite(numThreads) && numThreads >= 1
      ? Math.trunc(numThreads)
      : hwThreads;
  ort.env.wasm.numThreads = isIsolated
    ? Math.min(Math.max(1, requestedThreads), 8)
    : 1;
}

/**
 * Probe whether WebGPU is available and can acquire an adapter.
 */
export async function probeWebGpu(): Promise<boolean> {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as unknown as NavigatorGpuLike;
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== "function") {
    return false;
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    return adapter != null;
  } catch {
    return false;
  }
}

async function smokeTestDetector(session: ort.InferenceSession): Promise<void> {
  const inputName = session.inputNames[0] ?? "x";
  const outputName = session.outputNames[0] ?? "sigmoid_0.tmp_0";
  const dummy = new ort.Tensor("float32", new Float32Array(3 * 32 * 32), [1, 3, 32, 32]);
  let out: ort.Tensor | undefined;
  try {
    const res = await session.run({ [inputName]: dummy });
    out = res[outputName] ?? res[session.outputNames[0]];
    if (out) await out.getData();
  } finally {
    dummy.dispose();
    out?.dispose();
  }
}

async function smokeTestRecognizer(session: ort.InferenceSession): Promise<void> {
  const inputName = session.inputNames[0] ?? "images";
  const outputName = session.outputNames[0] ?? "logits";
  const dummy = new ort.Tensor("float32", new Float32Array(64 * 64), [1, 1, 64, 64]);
  let out: ort.Tensor | undefined;
  try {
    const res = await session.run({ [inputName]: dummy });
    out = res[outputName] ?? res[session.outputNames[0]];
    if (out) await out.getData();
  } finally {
    dummy.dispose();
    out?.dispose();
  }
}

async function createSessionWithFallback(
  modelBytes: Uint8Array,
  preferredProvider: ExecutionProvider,
  smokeTest: (session: ort.InferenceSession) => Promise<void>,
  label: string
): Promise<{ session: ort.InferenceSession; provider: ExecutionProvider }> {
  if (preferredProvider === "webgpu") {
    const hasGpu = await probeWebGpu();
    if (hasGpu) {
      let gpuSession: ort.InferenceSession | undefined;
      try {
        gpuSession = await ort.InferenceSession.create(modelBytes, {
          executionProviders: ["webgpu"],
          graphOptimizationLevel: "all",
        });
        await smokeTest(gpuSession);
        return { session: gpuSession, provider: "webgpu" };
      } catch (err) {
        console.warn(
          `[ocr-engine] WebGPU failed for ${label}; falling back to WASM FP32.`,
          err
        );
        if (gpuSession) {
          await gpuSession.release().catch(() => undefined);
        }
      }
    }
  }

  const wasmSession = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  return { session: wasmSession, provider: "wasm" };
}

/**
 * Manages cached ONNX Runtime sessions, manifest/vocab loading, WebGPU probe &
 * WASM fallback, and clean resource disposal.
 */
export class OcrSessionManager {
  private manifest: ModelManifest | null = null;
  private idToToken: string[] | null = null;
  private detectorSession: ort.InferenceSession | null = null;
  private recognizerSession: ort.InferenceSession | null = null;
  private provider: ExecutionProvider = "wasm";
  private webgpuSupported = false;
  private usingCustomRecognizer = false;
  private customRecognizerWarning: string | undefined;
  private state: EngineStatus["state"] = "uninitialized";
  private error: string | undefined;

  async init(options: SessionInitOptions = {}): Promise<EngineStatus> {
    this.state = "loading";
    this.error = undefined;

    try {
      configureOrtEnv(options.wasmBaseUrl, options.numThreads);
      this.webgpuSupported = await probeWebGpu();
      const preferred: ExecutionProvider = options.preferredProvider ?? "wasm";

      if (!this.manifest) {
        this.manifest = await fetchManifest(options.manifestUrl, options.baseUrl);
      }

      if (!this.idToToken) {
        this.idToToken = await fetchAndVerifyVocab(this.manifest, options.baseUrl);
      }

      let activeProvider: ExecutionProvider = preferred;

      if (!this.detectorSession || preferred !== this.provider) {
        if (this.detectorSession) {
          await this.detectorSession.release().catch(() => undefined);
          this.detectorSession = null;
        }
        const detBytes = await fetchAndVerifyDetectorModel(this.manifest, options.baseUrl);
        const det = await createSessionWithFallback(
          detBytes,
          preferred,
          smokeTestDetector,
          "detector.onnx"
        );
        this.detectorSession = det.session;
        activeProvider = det.provider;
      }

      if (
        !this.recognizerSession ||
        options.recModelOverride !== undefined ||
        activeProvider !== this.provider
      ) {
        if (this.recognizerSession) {
          await this.recognizerSession.release().catch(() => undefined);
          this.recognizerSession = null;
        }
        const recLoaded = await loadRecognizerModel(
          this.manifest,
          options.recModelOverride,
          options.baseUrl
        );
        this.usingCustomRecognizer = recLoaded.isCustom;
        this.customRecognizerWarning = recLoaded.warning;

        const rec = await createSessionWithFallback(
          recLoaded.bytes,
          activeProvider,
          smokeTestRecognizer,
          "rec_v6.onnx"
        );
        this.recognizerSession = rec.session;
        activeProvider = rec.provider;
      }

      this.provider = activeProvider;
      this.state = "ready";
      return this.getStatus();
    } catch (err) {
      this.state = "error";
      this.error = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  getDetectorSession(): ort.InferenceSession {
    if (!this.detectorSession) {
      throw new Error("Detector session is not initialized.");
    }
    return this.detectorSession;
  }

  getRecognizerSession(): ort.InferenceSession {
    if (!this.recognizerSession) {
      throw new Error("Recognizer session is not initialized.");
    }
    return this.recognizerSession;
  }

  getManifest(): ModelManifest {
    if (!this.manifest) {
      throw new Error("Model manifest is not loaded.");
    }
    return this.manifest;
  }

  getIdToToken(): readonly string[] {
    if (!this.idToToken) {
      throw new Error("Vocabulary is not loaded.");
    }
    return this.idToToken;
  }

  getActiveProvider(): ExecutionProvider {
    return this.provider;
  }

  setRunningState(running: boolean): void {
    if (this.state === "disposed" || this.state === "error") return;
    if (this.detectorSession && this.recognizerSession) {
      this.state = running ? "running" : "ready";
    }
  }

  getStatus(): EngineStatus {
    return {
      state: this.state,
      provider: this.provider,
      webgpuSupported: this.webgpuSupported,
      manifestLoaded: this.manifest !== null,
      detectorLoaded: this.detectorSession !== null,
      recognizerLoaded: this.recognizerSession !== null,
      usingCustomRecognizer: this.usingCustomRecognizer,
      customRecognizerWarning: this.customRecognizerWarning,
      bundleVersion: this.manifest?.bundle_version,
      error: this.error,
    };
  }

  async dispose(): Promise<void> {
    const det = this.detectorSession;
    const rec = this.recognizerSession;
    this.detectorSession = null;
    this.recognizerSession = null;
    this.idToToken = null;
    this.manifest = null;
    this.state = "disposed";
    await Promise.all([
      det?.release().catch(() => undefined),
      rec?.release().catch(() => undefined),
    ]);
  }
}
