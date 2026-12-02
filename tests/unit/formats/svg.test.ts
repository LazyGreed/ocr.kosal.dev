import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decodeSvgDocument, sanitizeSvg } from "../../../src/formats/svg.ts";
import { MalformedDocumentError } from "../../../src/formats/types.ts";

const FIXTURES_DIR = path.resolve(process.cwd(), "tests/fixtures/generated");

describe("SVG sanitizer", () => {
  it("keeps valid shapes and dimensions from sample.svg", async () => {
    const raw = fs.readFileSync(path.join(FIXTURES_DIR, "sample.svg"), "utf8");
    const sanitized = sanitizeSvg(raw);

    expect(sanitized.width).toBe(520);
    expect(sanitized.height).toBe(96);
    expect(sanitized.svgText).toContain("<rect");
    expect(sanitized.svgText).toContain("CLEAN SVG VECTOR 2026");

    const doc = await decodeSvgDocument(
      new TextEncoder().encode(raw),
      "sample.svg"
    );
    expect(doc.format).toBe("svg");
    expect(doc.pageCount).toBe(1);
    expect(doc.isAnimatedOrMultiPage).toBe(false);
    doc.dispose();
  });

  it("strips script, onload, foreignObject, and external hrefs from xss-attack.svg", () => {
    const raw = fs.readFileSync(
      path.join(FIXTURES_DIR, "xss-attack.svg"),
      "utf8"
    );
    const sanitized = sanitizeSvg(raw);

    expect(sanitized.svgText).not.toMatch(/<script\b/i);
    expect(sanitized.svgText).not.toMatch(/<foreignObject\b/i);
    expect(sanitized.svgText).not.toMatch(/\bonload\s*=/i);
    expect(sanitized.svgText).not.toMatch(/\bonerror\s*=/i);
    expect(sanitized.svgText).not.toContain("https://evil.example");
    expect(sanitized.svgText).toContain("<rect");
    expect(sanitized.svgText).toContain("SVG SANITIZER TEST");
  });

  it("strips dangerous elements, javascript: hrefs, and external style urls while preserving safe fragments", () => {
    const crafted = `
      <svg xmlns="http://www.w3.org/2000/svg" width="8000" height="4000" onclick="alert(1)">
        <defs>
          <linearGradient id="safeGrad"><stop offset="0%" stop-color="#000"/></linearGradient>
        </defs>
        <animate attributeName="x" from="0" to="10" dur="1s" />
        <a href="javascript:alert(1)"><text x="10" y="20">Bad Link</text></a>
        <use href="#safeGrad" />
        <image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" />
        <image href="data:image/png;base64,iVBORw0KGgo=" />
        <rect width="100" height="100" style="fill: url(#safeGrad); background-image: url(https://evil.test/a.png);" />
      </svg>
    `;

    const sanitized = sanitizeSvg(crafted);

    // Dimensions clamped proportionally so max side <= 4096
    expect(sanitized.width).toBe(4096);
    expect(sanitized.height).toBe(2048);

    expect(sanitized.svgText).not.toMatch(/onclick/i);
    expect(sanitized.svgText).not.toMatch(/<animate\b/i);
    expect(sanitized.svgText).not.toContain("javascript:");
    expect(sanitized.svgText).not.toContain("data:image/svg+xml");
    expect(sanitized.svgText).not.toContain("https://evil.test");
    expect(sanitized.svgText).toContain("#safeGrad");
    expect(sanitized.svgText).toContain("data:image/png;base64,iVBORw0KGgo=");
  });

  it("strips unsafe url(...) in presentation attributes while preserving safe fragment urls", () => {
    const crafted = `
      <svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">
        <defs>
          <linearGradient id="safeGrad"><stop offset="0%" stop-color="#000"/></linearGradient>
        </defs>
        <rect x="0" y="0" width="50" height="50" fill="url(https://evil.example/a.svg#g)" />
        <rect x="10" y="10" width="50" height="50" filter="url(data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)" />
        <rect x="20" y="20" width="50" height="50" stroke="u\\72l(https://evil.example/b.svg#s)" />
        <rect x="30" y="30" width="50" height="50" fill="url(#safeGrad)" />
      </svg>
    `;

    const sanitized = sanitizeSvg(crafted);
    expect(sanitized.svgText).not.toContain("https://evil.example");
    expect(sanitized.svgText).not.toContain("data:image/svg+xml");
    expect(sanitized.svgText).toContain('fill="url(#safeGrad)"');
  });

  it("clamps extreme unit lengths like 1e307in to finite <= 4096 dimensions", () => {
    const hugeInches = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1e307in" height="1e307in"><rect width="10" height="10"/></svg>'
    );
    expect(Number.isFinite(hugeInches.width)).toBe(true);
    expect(Number.isFinite(hugeInches.height)).toBe(true);
    expect(hugeInches.width).toBeGreaterThanOrEqual(1);
    expect(hugeInches.height).toBeGreaterThanOrEqual(1);
    expect(hugeInches.width).toBeLessThanOrEqual(4096);
    expect(hugeInches.height).toBeLessThanOrEqual(4096);

    const hugeViewBoxScale = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1e306in" viewBox="0 0 100 200"><rect width="10" height="10"/></svg>'
    );
    expect(Number.isFinite(hugeViewBoxScale.width)).toBe(true);
    expect(Number.isFinite(hugeViewBoxScale.height)).toBe(true);
    expect(hugeViewBoxScale.width).toBeGreaterThanOrEqual(1);
    expect(hugeViewBoxScale.height).toBeGreaterThanOrEqual(1);
    expect(hugeViewBoxScale.width).toBeLessThanOrEqual(4096);
    expect(hugeViewBoxScale.height).toBeLessThanOrEqual(4096);
  });

  it("rejects malformed SVG XML with MalformedDocumentError", () => {
    expect(() => sanitizeSvg("<svg><rect></svg>")).toThrow(
      MalformedDocumentError
    );
    expect(() => sanitizeSvg("<html><body>Not SVG</body></html>")).toThrow(
      MalformedDocumentError
    );
  });
});
