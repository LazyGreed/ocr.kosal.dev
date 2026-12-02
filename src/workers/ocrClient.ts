import type {
  DetectorOptions,
  EngineStatus,
  OcrMode,
  OcrPageResult,
  OcrProgressEvent,
  Quad,
  RecognizedLine,
} from "../engine/types";
import { ModelLoadError, type ModelErrorCode } from "../engine/runtime/manifest";
import { OcrCancelledError } from "../engine/recognition/recognizer";
import type { WorkerInitOptions, WorkerRequest, WorkerResponse } from "./protocol";

export interface RunOcrOptions {
  mode?: OcrMode;
  customQuads?: Quad[];
  detectorOptions?: DetectorOptions;
  onProgress?: (event: OcrProgressEvent) => void;
  signal?: AbortSignal;
}

export interface RecognizeLineOptions {
  lineId?: string;
  signal?: AbortSignal;
}

interface PendingRequest<T> {
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
  onProgress?: (event: OcrProgressEvent) => void;
  jobId?: string;
}

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now()}-${idCounter}`;
}

function toTransferableBuffer(data: Uint8ClampedArray | Uint8Array): ArrayBuffer {
  const copy = new Uint8ClampedArray(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

export class OcrClient {
  private worker: Worker | null = null;
  private readonly workerFactory: () => Worker;
  private readonly pending = new Map<string, PendingRequest<unknown>>();
  private activeJobId: string | null = null;

  constructor(workerFactory?: () => Worker) {
    this.workerFactory =
      workerFactory ??
      (() =>
        new Worker(new URL("./ocr.worker.ts", import.meta.url), {
          type: "module",
        }));
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = this.workerFactory();
      this.worker.addEventListener("message", this.handleMessage);
      this.worker.addEventListener("error", this.handleError);
    }
    return this.worker;
  }

  private handleMessage = (event: MessageEvent<WorkerResponse>): void => {
    const msg = event.data;
    if (msg.type === "progress") {
      const req = this.pending.get(msg.requestId);
      req?.onProgress?.(msg.event);
      return;
    }

    const req = this.pending.get(msg.requestId);
    if (!req) return;
    this.pending.delete(msg.requestId);
    if (req.jobId && this.activeJobId === req.jobId) {
      this.activeJobId = null;
    }

    switch (msg.type) {
      case "init-result":
      case "status-result":
        req.resolve(msg.status);
        break;
      case "run-result":
        req.resolve(msg.result);
        break;
      case "line-result":
        req.resolve(msg.line);
        break;
      case "disposed":
        req.resolve(undefined);
        break;
      case "cancelled":
        req.reject(new OcrCancelledError("OCR job cancelled"));
        break;
      case "error":
        if (msg.code) {
          req.reject(new ModelLoadError(msg.code as ModelErrorCode, msg.message));
        } else {
          req.reject(new Error(msg.message));
        }
        break;
    }
  };

  private handleError = (event: ErrorEvent): void => {
    const err = new Error(event.message || "OCR worker encountered an error");
    for (const [id, req] of this.pending.entries()) {
      this.pending.delete(id);
      req.reject(err);
    }
    this.activeJobId = null;
  };

  private sendRequest<T>(
    request: WorkerRequest,
    transfer: Transferable[] = [],
    onProgress?: (event: OcrProgressEvent) => void,
    jobId?: string
  ): Promise<T> {
    const worker = this.ensureWorker();
    const requestId = "requestId" in request ? request.requestId : "";
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: resolve as (v: unknown) => void,
        reject,
        onProgress,
        jobId,
      });
      worker.postMessage(request, transfer);
    });
  }

  async init(options: WorkerInitOptions = {}): Promise<EngineStatus> {
    const requestId = nextId("init");
    const transfer: Transferable[] = [];
    const clonedOptions: WorkerInitOptions = { ...options };
    if (options.recModelOverride) {
      const cloned = options.recModelOverride.slice(0);
      clonedOptions.recModelOverride = cloned;
      transfer.push(cloned);
    }
    return this.sendRequest<EngineStatus>(
      { type: "init", requestId, options: clonedOptions },
      transfer
    );
  }

  async getStatus(): Promise<EngineStatus> {
    const requestId = nextId("status");
    return this.sendRequest<EngineStatus>({ type: "status", requestId });
  }

  async runOcr(
    rgba: Uint8ClampedArray | Uint8Array,
    width: number,
    height: number,
    options: RunOcrOptions = {}
  ): Promise<OcrPageResult> {
    const requestId = nextId("run");
    const jobId = nextId("job");
    const rgbaBuffer = toTransferableBuffer(rgba);
    this.activeJobId = jobId;

    const onAbort = () => {
      this.cancel(jobId);
    };
    if (options.signal) {
      if (options.signal.aborted) {
        this.activeJobId = null;
        throw new OcrCancelledError();
      }
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      return await this.sendRequest<OcrPageResult>(
        {
          type: "run",
          requestId,
          jobId,
          rgbaBuffer,
          width,
          height,
          mode: options.mode ?? "document",
          customQuads: options.customQuads,
          detectorOptions: options.detectorOptions,
        },
        [rgbaBuffer],
        options.onProgress,
        jobId
      );
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
    }
  }

  async recognizeLine(
    rgba: Uint8ClampedArray | Uint8Array,
    width: number,
    height: number,
    quad: Quad,
    options: RecognizeLineOptions = {}
  ): Promise<RecognizedLine> {
    const requestId = nextId("recline");
    const jobId = nextId("job");
    const rgbaBuffer = toTransferableBuffer(rgba);
    this.activeJobId = jobId;

    const onAbort = () => {
      this.cancel(jobId);
    };
    if (options.signal) {
      if (options.signal.aborted) {
        this.activeJobId = null;
        throw new OcrCancelledError();
      }
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      return await this.sendRequest<RecognizedLine>(
        {
          type: "recognize-line",
          requestId,
          jobId,
          rgbaBuffer,
          width,
          height,
          quad,
          lineId: options.lineId,
        },
        [rgbaBuffer],
        undefined,
        jobId
      );
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
    }
  }

  cancel(jobId?: string): void {
    const target = jobId ?? this.activeJobId;
    if (!target || !this.worker) return;
    this.worker.postMessage({ type: "cancel", jobId: target } satisfies WorkerRequest);
  }

  async dispose(): Promise<void> {
    const worker = this.worker;
    if (!worker) return;
    try {
      await this.sendRequest<void>({ type: "dispose", requestId: nextId("dispose") });
    } finally {
      worker.removeEventListener("message", this.handleMessage);
      worker.removeEventListener("error", this.handleError);
      worker.terminate();
      this.worker = null;
      this.activeJobId = null;
      this.pending.clear();
    }
  }
}
