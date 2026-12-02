import type { ModelManifest } from "../engine/types";
import type { DocumentExportInput, ExportModelMetadata } from "../export/serializers";
import type { WorkspaceDocument } from "./types";

const DEFAULT_MODEL_METADATA: ExportModelMetadata = {
  recognizer: {
    id: "rec_v6",
    version: 6,
    architecture: "FTC V6 (Conv-SE CTC)",
    sha256: "unavailable",
  },
  detector: {
    id: "detector",
    version: "dbnet-v1",
    sha256: "unavailable",
  },
  vocab: {
    size: 509,
    ctcClasses: 511,
    sha256: "unavailable",
  },
};

export function manifestToExportModelMetadata(
  manifest: ModelManifest | null
): ExportModelMetadata {
  if (!manifest) {
    return DEFAULT_MODEL_METADATA;
  }
  return {
    recognizer: {
      id: "rec_v6",
      version: manifest.contracts.recognizer.model_version,
      architecture: "FTC V6 (Conv-SE CTC)",
      sha256: manifest.artifacts.rec_v6.sha256,
    },
    detector: {
      id: "detector",
      version: "dbnet-v1",
      sha256: manifest.artifacts.detector.sha256,
    },
    vocab: {
      size: manifest.contracts.recognizer.vocab_size,
      ctcClasses: manifest.contracts.recognizer.ctc_classes,
      sha256: manifest.artifacts.vocab_v3.sha256,
    },
  };
}

export function buildDocumentExportInput(
  doc: WorkspaceDocument,
  manifest: ModelManifest | null,
  pageIndices?: number[]
): DocumentExportInput {
  const indices =
    pageIndices ??
    Object.keys(doc.pages)
      .map((k) => Number(k))
      .sort((a, b) => a - b);

  const pages = indices
    .map((idx) => doc.pages[idx])
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((page) => ({
      pageIndex: page.pageIndex,
      label: page.label,
      width: page.width,
      height: page.height,
      rotation: page.rotation,
      executionProvider: page.executionProvider,
      durationMs: Math.round(page.durationMs),
      lines: page.lines.map((line, orderIdx) => ({
        id: line.id,
        order: orderIdx,
        polygon: line.quad.map((pt): [number, number] => [
          Math.round(pt.x * 100) / 100,
          Math.round(pt.y * 100) / 100,
        ]),
        originalText: line.originalText,
        text: line.text,
        edited: line.text !== line.originalText,
        confidence: line.confidence,
      })),
    }));

  return {
    model: manifestToExportModelMetadata(manifest),
    document: {
      name: doc.name,
      format: doc.format,
      pageCount: doc.pageCount,
    },
    pages,
  };
}
