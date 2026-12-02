import type {
  DetectorOptions,
  EngineStatus,
  ExecutionProvider,
  OcrMode,
  OcrPageResult,
  OcrProgressEvent,
  Quad,
  RecognizedLine,
} from "../engine/types";

export interface WorkerInitOptions {
  preferredProvider?: ExecutionProvider;
  recModelOverride?: ArrayBuffer;
  manifestUrl?: string;
  baseUrl?: string;
  wasmBaseUrl?: string;
  numThreads?: number;
}

export interface RunDocumentOcrPayload {
  type: "run";
  requestId: string;
  jobId: string;
  rgbaBuffer: ArrayBuffer;
  width: number;
  height: number;
  mode: OcrMode;
  customQuads?: Quad[];
  detectorOptions?: DetectorOptions;
}

export type WorkerRequest =
  | {
      type: "init";
      requestId: string;
      options?: WorkerInitOptions;
    }
  | RunDocumentOcrPayload
  | {
      type: "recognize-line";
      requestId: string;
      jobId: string;
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
      quad: Quad;
      lineId?: string;
    }
  | {
      type: "cancel";
      jobId: string;
    }
  | {
      type: "status";
      requestId: string;
    }
  | {
      type: "dispose";
      requestId: string;
    };

export type WorkerResponse =
  | {
      type: "init-result";
      requestId: string;
      status: EngineStatus;
    }
  | {
      type: "status-result";
      requestId: string;
      status: EngineStatus;
    }
  | {
      type: "progress";
      requestId: string;
      jobId: string;
      event: OcrProgressEvent;
    }
  | {
      type: "run-result";
      requestId: string;
      jobId: string;
      result: OcrPageResult;
    }
  | {
      type: "line-result";
      requestId: string;
      jobId: string;
      line: RecognizedLine;
    }
  | {
      type: "cancelled";
      requestId: string;
      jobId: string;
    }
  | {
      type: "disposed";
      requestId: string;
    }
  | {
      type: "error";
      requestId: string;
      jobId?: string;
      message: string;
      code?: string;
    };
