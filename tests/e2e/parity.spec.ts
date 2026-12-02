import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { computeCer, computeGraphemeCer } from "../../src/engine/decoding/ctc";
import {
  clearWorkspace,
  fixturePath,
  triggerRecognizeAndWait,
  uploadEmptyWorkspaceFile,
  waitForWorkspaceLoaded,
} from "./helpers";

interface GoldenSingleLine {
  size: [number, number];
  scaled_width_at_h64: number;
  tile_count: number;
  pytorch: { text: string; confidence: number };
  onnx: { text: string; confidence: number };
}

interface GoldenDoc {
  pytorch: {
    text: string;
    confidence: number;
    lines: Array<{ text: string; confidence: number }>;
  };
  onnx: {
    text: string;
    confidence: number;
    lines: Array<{ text: string; confidence: number }>;
  };
}

interface ParityGolden {
  single_line_ocr: Record<string, GoldenSingleLine>;
  document_ocr: Record<string, GoldenDoc>;
}

const golden = JSON.parse(
  fs.readFileSync(fixturePath("tests/fixtures/parity-golden.json"), "utf8")
) as ParityGolden;

test.describe("Browser WASM FP32 Parity vs PyTorch & Python ONNX Golden", () => {
  test("full-page real fixtures (khmer-page.png & khmer-dense.png) match golden parity", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    await page.getByRole("radio", { name: "Full Page" }).click();

    for (const relPath of [
      "tests/fixtures/real/khmer-page.png",
      "tests/fixtures/real/khmer-dense.png",
    ]) {
      const expected = golden.document_ocr[relPath];
      expect(expected).toBeDefined();

      await uploadEmptyWorkspaceFile(page, fixturePath(relPath));
      await waitForWorkspaceLoaded(page);

      const { lines } = await triggerRecognizeAndWait(page, "page");
      const fullText = lines.join("\n");

      const cerOnnx = computeCer(expected.onnx.text, fullText);
      const gcerOnnx = computeGraphemeCer(expected.onnx.text, fullText);
      const cerTorch = computeCer(expected.pytorch.text, fullText);
      const gcerTorch = computeGraphemeCer(expected.pytorch.text, fullText);

      console.log(
        `[e2e-doc] ${path.basename(relPath)}: lines=${lines.length}/${expected.onnx.lines.length} ` +
          `vs_onnx(cer=${cerOnnx.toFixed(4)}, gcer=${gcerOnnx.toFixed(4)}) ` +
          `vs_pytorch(cer=${cerTorch.toFixed(4)}, gcer=${gcerTorch.toFixed(4)})`
      );

      expect(lines.length).toBe(expected.onnx.lines.length);
      expect(lines.length).toBe(expected.pytorch.lines.length);
      expect(cerOnnx).toBeLessThanOrEqual(0.025);
      expect(gcerOnnx).toBeLessThanOrEqual(0.035);
      expect(cerTorch).toBeLessThanOrEqual(0.025);
      expect(gcerTorch).toBeLessThanOrEqual(0.035);

      await clearWorkspace(page);
    }

    expect(consoleErrors).toEqual([]);
  });

  test("cropped-line synthetic fixtures match golden parity in Cropped Line mode", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    await page.getByRole("radio", { name: "Cropped Line" }).click();

    for (const [relPath, expected] of Object.entries(golden.single_line_ocr)) {
      await uploadEmptyWorkspaceFile(page, fixturePath(relPath));
      await waitForWorkspaceLoaded(page);

      const { lines } = await triggerRecognizeAndWait(page, "line");
      expect(lines.length).toBe(1);
      const actualText = lines[0];

      const cerOnnx = computeCer(expected.onnx.text, actualText);
      const gcerOnnx = computeGraphemeCer(expected.onnx.text, actualText);
      const cerTorch = computeCer(expected.pytorch.text, actualText);
      const gcerTorch = computeGraphemeCer(expected.pytorch.text, actualText);

      console.log(
        `[e2e-line] ${path.basename(relPath)}: vs_onnx(cer=${cerOnnx.toFixed(4)}, gcer=${gcerOnnx.toFixed(4)}) ` +
          `vs_pytorch(cer=${cerTorch.toFixed(4)}, gcer=${gcerTorch.toFixed(4)})`
      );

      expect(cerOnnx).toBe(0);
      expect(gcerOnnx).toBe(0);
      expect(cerTorch).toBe(0);
      expect(gcerTorch).toBe(0);

      await clearWorkspace(page);
    }

    expect(consoleErrors).toEqual([]);
  });
});
