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
  const svg = page.locator('svg[aria-label="Text line bounding polygons"]:visible').first();
  await expect(svg).toBeVisible();
  // Wait for AnimatePresence's 0.22s entrance animation and canvas box to stabilize
  await svg.evaluate((el) => {
    return new Promise<void>((resolve) => {
      let stableFrames = 0;
      let prev = "";
      const check = () => {
        const rect = el.getBoundingClientRect();
        let settling = false;
        for (let cur: HTMLElement | null = el as unknown as HTMLElement; cur; cur = cur.parentElement) {
          if (window.getComputedStyle(cur).opacity !== "1") {
            settling = true;
            break;
          }
        }
        const key = `${rect.left},${rect.top},${rect.width},${rect.height}`;
        if (!settling && rect.width > 0 && rect.height > 0 && key === prev) {
          stableFrames += 1;
          if (stableFrames >= 3) {
            resolve();
            return;
          }
        } else {
          stableFrames = 0;
        }
        prev = key;
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
  });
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
