import { afterEach, describe, expect, it, vi } from "vitest";
import {
  serializeToJson,
  serializeToTxt,
  triggerFileDownload,
  type DocumentExportInput,
} from "../../../src/export/serializers.ts";

const KHMER_STACKED = "ស្ត្រីខ្មែរ គ្រឹះស្ថានហិរញ្ញវត្ថុ";

function makeSampleExportInput(multiPage = true): DocumentExportInput {
  return {
    exportedAt: "2026-12-02T05:00:00.000Z",
    model: {
      recognizer: {
        id: "rec_v6",
        version: 6,
        architecture: "CNN-BiLSTM-CTC",
        sha256: "284da32e50b923b18286efe2c72cee6b6423a99e793a005fa7f4896179edb9a6",
      },
      detector: {
        id: "detector",
        version: "dbnet-v1",
        sha256: "69d10a2f151e0561e7e6c948ff0207a5fb84789fa6a4591d1d08138e3d82f1f9",
      },
      vocab: {
        size: 509,
        ctcClasses: 511,
        sha256: "034420de3d76301836cab8ade26c87d11c15104ac5df8861a8c4428a9279a93e",
      },
    },
    document: {
      name: "khmer-contract.pdf",
      format: "pdf",
      pageCount: multiPage ? 2 : 1,
    },
    pages: multiPage
      ? [
          {
            pageIndex: 1,
            label: "Page 2 / 2",
            width: 1200,
            height: 1600,
            rotation: 0,
            executionProvider: "wasm",
            durationMs: 145,
            lines: [
              {
                id: "p2-l1",
                order: 0,
                polygon: [
                  [10, 20],
                  [200, 20],
                  [200, 50],
                  [10, 50],
                ],
                originalText: "Total: $450.00",
                text: "Total: $450.00",
                confidence: 0.99,
              },
            ],
          },
          {
            pageIndex: 0,
            label: "Page 1 / 2",
            width: 1200,
            height: 1600,
            rotation: 0,
            executionProvider: "wasm",
            durationMs: 210,
            lines: [
              {
                id: "p1-l2",
                order: 1,
                polygon: [
                  [10, 80],
                  [300, 80],
                  [300, 120],
                  [10, 120],
                ],
                originalText: "Invoice #2026",
                text: "Invoice #2026-FIXED",
                confidence: 0.94,
              },
              {
                id: "p1-l1",
                order: 0,
                polygon: [
                  [10, 10],
                  [300, 10],
                  [300, 55],
                  [10, 55],
                ],
                originalText: KHMER_STACKED,
                text: KHMER_STACKED,
                confidence: 0.98,
              },
            ],
          },
        ]
      : [
          {
            pageIndex: 0,
            label: "Page 1",
            width: 595,
            height: 64,
            rotation: 0,
            executionProvider: "wasm",
            durationMs: 32,
            lines: [
              {
                id: "l1",
                order: 0,
                polygon: [
                  [0, 0],
                  [595, 0],
                  [595, 64],
                  [0, 64],
                ],
                originalText: KHMER_STACKED,
                text: KHMER_STACKED,
                confidence: 0.979,
              },
            ],
          },
        ],
  };
}

describe("Export serializers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("serializes UTF-8 TXT preserving reading order, multi-page headers, and exact Khmer Unicode", () => {
    const multiTxt = serializeToTxt(makeSampleExportInput(true));
    expect(multiTxt).toBe(
      `--- Page 1 (Page 1 / 2) ---\n${KHMER_STACKED}\nInvoice #2026-FIXED\n\n--- Page 2 (Page 2 / 2) ---\nTotal: $450.00`
    );

    const singleTxt = serializeToTxt(makeSampleExportInput(false));
    expect(singleTxt).toBe(KHMER_STACKED);
  });

  it("serializes schema 1.0.0 JSON with model provenance, edit tracking, and confidenceUncalibrated=true", () => {
    const raw = serializeToJson(makeSampleExportInput(true));
    const parsed = JSON.parse(raw);

    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(parsed.exportedAt).toBe("2026-12-02T05:00:00.000Z");
    expect(parsed.model.recognizer.sha256).toBe(
      "284da32e50b923b18286efe2c72cee6b6423a99e793a005fa7f4896179edb9a6"
    );
    expect(parsed.model.detector.sha256).toBe(
      "69d10a2f151e0561e7e6c948ff0207a5fb84789fa6a4591d1d08138e3d82f1f9"
    );
    expect(parsed.model.vocab).toEqual({
      size: 509,
      ctcClasses: 511,
      sha256: "034420de3d76301836cab8ade26c87d11c15104ac5df8861a8c4428a9279a93e",
    });
    expect(parsed.document).toEqual({
      name: "khmer-contract.pdf",
      format: "pdf",
      pageCount: 2,
    });

    expect(parsed.pages).toHaveLength(2);
    expect(parsed.pages[0].pageIndex).toBe(0);
    expect(parsed.pages[0].lines[0]).toMatchObject({
      id: "p1-l1",
      order: 0,
      originalText: KHMER_STACKED,
      text: KHMER_STACKED,
      edited: false,
      confidence: 0.98,
      confidenceUncalibrated: true,
    });
    expect(parsed.pages[0].lines[1]).toMatchObject({
      id: "p1-l2",
      order: 1,
      originalText: "Invoice #2026",
      text: "Invoice #2026-FIXED",
      edited: true,
      confidence: 0.94,
      confidenceUncalibrated: true,
    });
    expect(parsed.pages[1].lines[0].confidenceUncalibrated).toBe(true);
  });

  it("triggers download and immediately revokes blob object URL", () => {
    const createSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/mock-export");
    const revokeSpy = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    triggerFileDownload("hello", "out.txt", "text/plain;charset=utf-8");

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith("blob:http://localhost/mock-export");
  });
});
