import type { SupportedFormat } from "../formats/types.ts";

export interface ExportLineInput {
  id: string;
  order: number;
  polygon: Array<[number, number]>;
  originalText: string;
  text: string;
  edited?: boolean;
  confidence: number;
}

export interface ExportPageInput {
  pageIndex: number;
  label: string;
  width: number;
  height: number;
  rotation: number;
  executionProvider: string;
  durationMs: number;
  lines: ExportLineInput[];
}

export interface ExportModelMetadata {
  recognizer: {
    id: string;
    version: string | number;
    architecture: string;
    sha256: string;
  };
  detector: {
    id: string;
    version: string | number;
    sha256: string;
  };
  vocab: {
    size: number;
    ctcClasses: number;
    sha256: string;
  };
}

export interface DocumentExportInput {
  exportedAt?: string;
  model: ExportModelMetadata;
  document: {
    name: string;
    format: SupportedFormat | string;
    pageCount: number;
  };
  pages: ExportPageInput[];
}

export interface SerializedExportLine {
  id: string;
  order: number;
  polygon: Array<[number, number]>;
  originalText: string;
  text: string;
  edited: boolean;
  confidence: number;
  confidenceUncalibrated: true;
}

export interface SerializedExportJson {
  schemaVersion: "1.0.0";
  exportedAt: string;
  model: ExportModelMetadata;
  document: {
    name: string;
    format: string;
    pageCount: number;
  };
  pages: Array<{
    pageIndex: number;
    label: string;
    width: number;
    height: number;
    rotation: number;
    executionProvider: string;
    durationMs: number;
    lines: SerializedExportLine[];
  }>;
}

function sortLinesByReadingOrder(lines: ExportLineInput[]): ExportLineInput[] {
  return [...lines].sort((a, b) => a.order - b.order);
}

/**
 * Serializes OCR pages and lines to UTF-8 plain text while preserving exact
 * reading order, line breaks, and Khmer Unicode code points verbatim.
 */
export function serializeToTxt(docExportInput: DocumentExportInput): string {
  const pages = [...docExportInput.pages].sort(
    (a, b) => a.pageIndex - b.pageIndex
  );
  const isMultiPage = pages.length > 1 || docExportInput.document.pageCount > 1;

  const chunks: string[] = [];
  for (const page of pages) {
    const orderedLines = sortLinesByReadingOrder(page.lines);
    const body = orderedLines.map((line) => line.text).join("\n");
    if (isMultiPage) {
      const headerLabel = page.label
        ? `Page ${page.pageIndex + 1} (${page.label})`
        : `Page ${page.pageIndex + 1}`;
      chunks.push(`--- ${headerLabel} ---\n${body}`);
    } else {
      chunks.push(body);
    }
  }

  return chunks.join("\n\n");
}

/**
 * Serializes OCR results to schema v1.0.0 JSON with full model provenance,
 * original vs edited text, and explicit uncalibrated confidence markers.
 */
export function serializeToJson(docExportInput: DocumentExportInput): string {
  const pages = [...docExportInput.pages]
    .sort((a, b) => a.pageIndex - b.pageIndex)
    .map((page) => ({
      pageIndex: page.pageIndex,
      label: page.label,
      width: page.width,
      height: page.height,
      rotation: page.rotation,
      executionProvider: page.executionProvider,
      durationMs: page.durationMs,
      lines: sortLinesByReadingOrder(page.lines).map((line) => ({
        id: line.id,
        order: line.order,
        polygon: line.polygon.map(([x, y]): [number, number] => [x, y]),
        originalText: line.originalText,
        text: line.text,
        edited: line.edited ?? line.text !== line.originalText,
        confidence: line.confidence,
        confidenceUncalibrated: true as const,
      })),
    }));

  const payload: SerializedExportJson = {
    schemaVersion: "1.0.0",
    exportedAt: docExportInput.exportedAt ?? new Date().toISOString(),
    model: {
      recognizer: { ...docExportInput.model.recognizer },
      detector: { ...docExportInput.model.detector },
      vocab: { ...docExportInput.model.vocab },
    },
    document: {
      name: docExportInput.document.name,
      format: docExportInput.document.format,
      pageCount: docExportInput.document.pageCount,
    },
    pages,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Triggers a client-side file download via an ephemeral Blob URL and revokes
 * the object URL immediately in `finally`.
 */
export function triggerFileDownload(
  content: string,
  fileName: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  try {
    anchor.href = url;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}
