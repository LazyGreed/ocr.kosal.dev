import * as ort from "onnxruntime-web";
import type {
  BBox,
  DetectedLine,
  OcrPageResult,
  OcrProgressEvent,
  Quad,
  RecognizedLine,
} from "../engine/types";
import { detectLines } from "../engine/detection/detector";
import { bboxToQuad, quadToBBox } from "../engine/preprocessing/rectify";
import {
  OcrCancelledError,
  recognizeCrop,
  recognizeQuad,
} from "../engine/recognition/recognizer";
import { ModelLoadError } from "../engine/runtime/manifest";
import { configureOrtEnv, OcrSessionManager } from "../engine/runtime/session";
import type { WorkerRequest, WorkerResponse } from "./protocol";

const workerScope = globalThis as unknown as {
  postMessage: (msg: WorkerResponse, transfer?: Transferable[]) => void;
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<WorkerRequest>) => void
  ) => void;
  location?: { origin?: string };
};

if (workerScope.location?.origin) {
  ort.env.wasm.wasmPaths = `${workerScope.location.origin}/runtime/ort/`;
} else {
  configureOrtEnv();
}

const sessionManager = new OcrSessionManager();
const cancelledJobs = new Set<string>();

function post(msg: WorkerResponse): void {
  workerScope.postMessage(msg);
}

function emitProgress(
  requestId: string,
  jobId: string,
  event: OcrProgressEvent
): void {
  post({ type: "progress", requestId, jobId, event });
}

function makeCancelledError(): OcrCancelledError {
  return new OcrCancelledError("OCR job cancelled");
}

function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel !== "undefined") {
    return new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function handleRun(
  req: Extract<WorkerRequest, { type: "run" }>
): Promise<void> {
  const {
    requestId,
    jobId,
    rgbaBuffer,
    width,
    height,
    mode,
    customQuads,
    detectorOptions,
  } = req;
  const startedAt = performance.now();
  const provider = sessionManager.getActiveProvider();
  const manifest = sessionManager.getManifest();
  const idToToken = sessionManager.getIdToToken();
  const isCancelled = () => cancelledJobs.has(jobId);

  const rgba = new Uint8ClampedArray(rgbaBuffer);
  sessionManager.setRunningState(true);

  try {
    if (isCancelled()) throw makeCancelledError();

    if (mode === "line-only") {
      emitProgress(requestId, jobId, {
        stage: "recognizing",
        completedLines: 0,
        totalLines: 1,
        elapsedMs: performance.now() - startedAt,
        provider,
        message: "Recognizing line...",
      });

      if (isCancelled()) throw makeCancelledError();

      const recSession = sessionManager.getRecognizerSession();
      const rec = await recognizeCrop(recSession, idToToken, rgba, width, height, {
        downsampleStride: manifest.contracts.recognizer.downsample_stride,
        isCancelled,
      });

      const bbox: BBox = { x: 0, y: 0, w: width, h: height };
      const line: RecognizedLine = {
        id: "line-0",
        text: rec.text,
        confidence: rec.confidence,
        bbox,
        quad: bboxToQuad(bbox),
        tileCount: rec.tileCount,
      };
      const elapsedMs = performance.now() - startedAt;

      emitProgress(requestId, jobId, {
        stage: "complete",
        completedLines: 1,
        totalLines: 1,
        elapsedMs,
        provider,
        message: "Recognition complete.",
        partialLine: line,
      });

      const result: OcrPageResult = {
        text: line.text,
        confidence: line.text.trim() ? line.confidence : 0,
        lines: line.text.trim() ? [line] : [],
        boxes: [bbox],
        elapsedMs,
        provider,
        mode,
        width,
        height,
      };
      post({ type: "run-result", requestId, jobId, result });
      return;
    }

    // Document mode
    let detectedLines: DetectedLine[];
    if (customQuads && customQuads.length > 0) {
      detectedLines = customQuads.map((quad: Quad, idx: number) => ({
        id: `line-${idx}`,
        quad,
        bbox: quadToBBox(quad),
        score: 1.0,
      }));
    } else {
      emitProgress(requestId, jobId, {
        stage: "detecting",
        completedLines: 0,
        totalLines: 0,
        elapsedMs: performance.now() - startedAt,
        provider,
        message: "Detecting text lines...",
      });

      if (isCancelled()) throw makeCancelledError();

      const detSession = sessionManager.getDetectorSession();
      const detCfg = manifest.contracts.detector;
      detectedLines = await detectLines(detSession, rgba, width, height, {
        maxSide: detectorOptions?.maxSide ?? detCfg.max_side_len,
        thresh: detectorOptions?.thresh ?? detCfg.det_db_thresh,
        boxThresh: detectorOptions?.boxThresh ?? detCfg.det_db_box_thresh,
        minSize: detectorOptions?.minSize ?? detCfg.min_size,
        unclipRatio: detectorOptions?.unclipRatio ?? detCfg.det_db_unclip_ratio,
        padXFrac: detectorOptions?.padXFrac ?? 0,
        padYFrac: detectorOptions?.padYFrac ?? 0,
        mergeOrphanMarks: detectorOptions?.mergeOrphanMarks ?? false,
      });
    }

    const totalLines = detectedLines.length;
    emitProgress(requestId, jobId, {
      stage: "recognizing",
      completedLines: 0,
      totalLines,
      elapsedMs: performance.now() - startedAt,
      provider,
      message:
        totalLines === 0
          ? "No text lines detected."
          : `Recognizing 0 / ${totalLines} lines...`,
    });

    const recSession = sessionManager.getRecognizerSession();
    const stride = manifest.contracts.recognizer.downsample_stride;
    const recognizedLines: RecognizedLine[] = [];
    let confSum = 0;

    for (let i = 0; i < totalLines; i++) {
      if (isCancelled()) throw makeCancelledError();

      const det = detectedLines[i];
      const rec = await recognizeQuad(
        recSession,
        idToToken,
        rgba,
        width,
        height,
        det.quad,
        {
          downsampleStride: stride,
          isCancelled,
        }
      );

      const nonEmpty = rec.text.trim().length > 0;
      const recognized: RecognizedLine = {
        id: det.id,
        text: rec.text,
        confidence: rec.confidence,
        quad: det.quad,
        bbox: det.bbox,
        tileCount: rec.tileCount,
      };
      if (nonEmpty) {
        recognizedLines.push(recognized);
        confSum += rec.confidence;
      }

      emitProgress(requestId, jobId, {
        stage: "recognizing",
        completedLines: i + 1,
        totalLines,
        elapsedMs: performance.now() - startedAt,
        provider,
        message: `Recognized ${i + 1} / ${totalLines} lines`,
        partialLine: nonEmpty ? recognized : undefined,
      });

      // Yield to the worker macrotask queue so incoming cancel messages are delivered mid-job
      if (i + 1 < totalLines) {
        await yieldToEventLoop();
      }
    }

    const elapsedMs = performance.now() - startedAt;
    emitProgress(requestId, jobId, {
      stage: "complete",
      completedLines: totalLines,
      totalLines,
      elapsedMs,
      provider,
      message: "OCR complete.",
    });

    const result: OcrPageResult = {
      text: recognizedLines.map((l) => l.text).join("\n"),
      confidence: recognizedLines.length > 0 ? confSum / recognizedLines.length : 0,
      lines: recognizedLines,
      boxes: detectedLines.map((d) => d.bbox),
      elapsedMs,
      provider,
      mode,
      width,
      height,
    };

    post({ type: "run-result", requestId, jobId, result });
  } catch (err) {
    if (err instanceof OcrCancelledError || isCancelled()) {
      emitProgress(requestId, jobId, {
        stage: "cancelled",
        completedLines: 0,
        totalLines: 0,
        elapsedMs: performance.now() - startedAt,
        provider,
        message: "OCR cancelled.",
      });
      post({ type: "cancelled", requestId, jobId });
      return;
    }
    throw err;
  } finally {
    cancelledJobs.delete(jobId);
    sessionManager.setRunningState(false);
  }
}

async function handleRecognizeLine(
  req: Extract<WorkerRequest, { type: "recognize-line" }>
): Promise<void> {
  const { requestId, jobId, rgbaBuffer, width, height, quad, lineId } = req;
  const isCancelled = () => cancelledJobs.has(jobId);
  const rgba = new Uint8ClampedArray(rgbaBuffer);
  const manifest = sessionManager.getManifest();
  const idToToken = sessionManager.getIdToToken();
  const recSession = sessionManager.getRecognizerSession();

  sessionManager.setRunningState(true);
  try {
    if (isCancelled()) throw makeCancelledError();
    const rec = await recognizeQuad(recSession, idToToken, rgba, width, height, quad, {
      downsampleStride: manifest.contracts.recognizer.downsample_stride,
      isCancelled,
    });
    const line: RecognizedLine = {
      id: lineId ?? `line-${jobId}`,
      text: rec.text,
      confidence: rec.confidence,
      quad,
      bbox: quadToBBox(quad),
      tileCount: rec.tileCount,
    };
    post({ type: "line-result", requestId, jobId, line });
  } catch (err) {
    if (err instanceof OcrCancelledError || isCancelled()) {
      post({ type: "cancelled", requestId, jobId });
      return;
    }
    throw err;
  } finally {
    cancelledJobs.delete(jobId);
    sessionManager.setRunningState(false);
  }
}

workerScope.addEventListener("message", (event) => {
  const req = event.data;

  if (req.type === "cancel") {
    cancelledJobs.add(req.jobId);
    return;
  }

  void (async () => {
    try {
      switch (req.type) {
        case "init": {
          const status = await sessionManager.init(req.options);
          post({ type: "init-result", requestId: req.requestId, status });
          break;
        }
        case "status": {
          post({
            type: "status-result",
            requestId: req.requestId,
            status: sessionManager.getStatus(),
          });
          break;
        }
        case "run": {
          await handleRun(req);
          break;
        }
        case "recognize-line": {
          await handleRecognizeLine(req);
          break;
        }
        case "dispose": {
          await sessionManager.dispose();
          post({ type: "disposed", requestId: req.requestId });
          break;
        }
      }
    } catch (err) {
      const code = err instanceof ModelLoadError ? err.code : undefined;
      const message = err instanceof Error ? err.message : String(err);
      const jobId = "jobId" in req ? req.jobId : undefined;
      post({
        type: "error",
        requestId: req.requestId,
        jobId,
        message,
        code,
      });
    }
  })();
});
