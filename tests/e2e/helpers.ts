import path from "node:path";
import { expect, type Page } from "@playwright/test";

export const REPO_ROOT = path.resolve(process.cwd());

export function fixturePath(relPath: string): string {
  return path.join(REPO_ROOT, relPath);
}

export async function uploadEmptyWorkspaceFile(
  page: Page,
  filePaths: string | string[]
): Promise<void> {
  const input = page.locator('input[aria-label="Choose files for OCR"]');
  await input.setInputFiles(filePaths);
}

export async function waitForWorkspaceLoaded(page: Page): Promise<void> {
  await expect(
    page.locator('button:visible:has-text("Recognize Page"), button:visible:has-text("Recognize Line")').first()
  ).toBeVisible();
  await expect(
    page.locator('svg[aria-label="Text line bounding polygons"]:visible').first()
  ).toBeVisible();
}

export async function triggerRecognizeAndWait(
  page: Page,
  mode: "page" | "line" = "page"
): Promise<{ lines: string[]; durationText: string; providerText: string }> {
  const buttonLabel = mode === "line" ? "Recognize Line" : "Recognize Page";
  await page.locator(`button:visible:has-text("${buttonLabel}")`).first().click();

  const statusBadge = page.locator('span.uppercase:visible', { hasText: /^completed$/i }).first();
  await expect(statusBadge).toBeVisible({ timeout: 60_000 });

  const lines = await getVisibleRecognizedLines(page);
  const statusBarText = await page
    .locator('ol[aria-label="Recognized text lines"]:visible')
    .locator("xpath=ancestor::div[2]")
    .innerText()
    .catch(() => "");

  const durationMatch = statusBarText.match(/(\d+\s*ms)/);
  const providerMatch = statusBarText.match(/(WASM FP32|WebGPU)/);

  return {
    lines,
    durationText: durationMatch?.[1] ?? "",
    providerText: providerMatch?.[1] ?? "",
  };
}

export async function getVisibleRecognizedLines(page: Page): Promise<string[]> {
  const textareas = page.locator(
    'ol[aria-label="Recognized text lines"]:visible textarea'
  );
  const count = await textareas.count();
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(await textareas.nth(i).inputValue());
  }
  return out;
}

export async function clearWorkspace(page: Page): Promise<void> {
  await page.locator('button:visible:has-text("Clear")').first().click();
  await expect(
    page.locator('input[aria-label="Choose files for OCR"]')
  ).toBeAttached();
}
