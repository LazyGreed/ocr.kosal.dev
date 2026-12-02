import { expect, test } from "@playwright/test";
import {
  clearWorkspace,
  fixturePath,
  getVisibleRecognizedLines,
  triggerRecognizeAndWait,
  uploadEmptyWorkspaceFile,
  waitForWorkspaceLoaded,
} from "./helpers";

test.describe("All Advertised File Formats & Edge Cases", () => {
  test("single-frame image formats decode and recognize text", async ({ page }) => {
    await page.goto("/");

    const singleFormats = [
      { file: "tests/fixtures/generated/sample.jpg", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.png", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.webp", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.bmp", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.gif", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.avif", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.tiff", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.heic", expectedSub: "FORMAT FIXTURE" },
      { file: "tests/fixtures/generated/sample.svg", expectedSub: "CLEAN SVG" },
    ];

    for (const item of singleFormats) {
      await uploadEmptyWorkspaceFile(page, fixturePath(item.file));
      await waitForWorkspaceLoaded(page);
      const { lines } = await triggerRecognizeAndWait(page, "page");
      const joined = lines.join(" ").toUpperCase();
      expect(joined, `Expected "${item.expectedSub}" for ${item.file}, got "${joined}"`).toContain(
        item.expectedSub
      );
      await clearWorkspace(page);
    }
  });

  test("animated.gif exposes explicit frame switcher and recognizes distinct frames", async ({
    page,
  }) => {
    await page.goto("/");
    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/animated.gif"));
    await waitForWorkspaceLoaded(page);

    await expect(page.locator("span:visible", { hasText: "Frame 1 / 3" }).first()).toBeVisible();
    const f1 = await triggerRecognizeAndWait(page, "page");
    expect(f1.lines.join(" ").toUpperCase()).toContain("ALPHA");

    await page.locator('button[aria-label="Next frame"]:visible').first().click();
    await expect(page.locator("span:visible", { hasText: "Frame 2 / 3" }).first()).toBeVisible();
    const f2 = await triggerRecognizeAndWait(page, "page");
    expect(f2.lines.join(" ").toUpperCase()).toContain("BETA");

    await page.locator('button[aria-label="Next frame"]:visible').first().click();
    await expect(page.locator("span:visible", { hasText: "Frame 3 / 3" }).first()).toBeVisible();
    const f3 = await triggerRecognizeAndWait(page, "page");
    expect(f3.lines.join(" ").toUpperCase()).toContain("GAMMA");
  });

  test("multipage.tiff exposes page switcher and recognizes both pages", async ({
    page,
  }) => {
    await page.goto("/");
    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/multipage.tiff"));
    await waitForWorkspaceLoaded(page);

    await expect(page.locator("span:visible", { hasText: "Page 1 / 2" }).first()).toBeVisible();
    const p1 = await triggerRecognizeAndWait(page, "page");
    expect(p1.lines.join(" ").toUpperCase()).toContain("ONE");

    await page.locator('button[aria-label="Next page"]:visible').first().click();
    await expect(page.locator("span:visible", { hasText: "Page 2 / 2" }).first()).toBeVisible();
    const p2 = await triggerRecognizeAndWait(page, "page");
    expect(p2.lines.join(" ").toUpperCase()).toContain("TWO");
  });

  test("xss-attack.svg sanitizes scripts, handlers, and external URLs without firing or leaking", async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    page.on("request", (req) => {
      const url = req.url();
      if (
        !url.startsWith("http://127.0.0.1:4173") &&
        !url.startsWith("blob:") &&
        !url.startsWith("data:")
      ) {
        externalRequests.push(url);
      }
    });

    await page.addInitScript(() => {
      (window as unknown as { __xssFired?: boolean }).__xssFired = false;
      window.alert = () => {
        (window as unknown as { __xssFired?: boolean }).__xssFired = true;
      };
    });

    await page.goto("/");
    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/xss-attack.svg"));
    await waitForWorkspaceLoaded(page);

    const { lines } = await triggerRecognizeAndWait(page, "page");
    expect(lines.join(" ").toUpperCase()).toContain("SVG SANITIZER TEST");

    const xssFired = await page.evaluate(
      () => (window as unknown as { __xssFired?: boolean }).__xssFired
    );
    expect(xssFired).toBe(false);
    expect(externalRequests).toEqual([]);
  });

  test("digital, scanned, and multi-page Khmer PDFs render and recognize locally", async ({
    page,
  }) => {
    await page.goto("/");

    // Digital PDF
    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/digital.pdf"));
    await waitForWorkspaceLoaded(page);
    const digital = await triggerRecognizeAndWait(page, "page");
    expect(digital.lines.join(" ").toLowerCase()).toContain("digital pdf");
    await clearWorkspace(page);

    // Scanned PDF
    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/scanned.pdf"));
    await waitForWorkspaceLoaded(page);
    const scanned = await triggerRecognizeAndWait(page, "page");
    expect(scanned.lines.join(" ").toUpperCase()).toContain("SCANNED PDF");
    await clearWorkspace(page);

    // Real 2-page Khmer PDF
    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/real/khmer-two-pages.pdf")
    );
    await waitForWorkspaceLoaded(page);
    await expect(page.locator("span:visible", { hasText: "Page 1 / 2" }).first()).toBeVisible();

    await page.locator('button:visible:has-text("Recognize All")').first().click();
    await expect(page.locator("span:visible", { hasText: "Page 2 / 2" }).first()).toBeVisible({
      timeout: 60_000,
    });
    await expect(
      page.locator('span.uppercase:visible', { hasText: /^completed$/i }).first()
    ).toBeVisible({ timeout: 60_000 });

    const page2Lines = await getVisibleRecognizedLines(page);
    expect(page2Lines.length).toBeGreaterThan(0);

    await page.locator('button[aria-label="Previous page"]:visible').first().click();
    await expect(page.locator("span:visible", { hasText: "Page 1 / 2" }).first()).toBeVisible();
    const page1Lines = await getVisibleRecognizedLines(page);
    expect(page1Lines.length).toBeGreaterThan(0);
  });

  test("encrypted.pdf prompts PasswordDialog, rejects wrong password, unlocks with ocr-test-pass, and malformed.pdf fails gracefully", async ({
    page,
  }) => {
    await page.goto("/");

    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/encrypted.pdf"));
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Unlock Password-Protected PDF");

    const pwInput = dialog.locator('input[type="password"]');
    await pwInput.fill("wrong-password");
    await dialog.getByRole("button", { name: "Unlock PDF" }).click();
    await expect(dialog.locator('[role="alert"]')).toContainText("Incorrect password");

    await pwInput.fill("ocr-test-pass");
    await dialog.getByRole("button", { name: "Unlock PDF" }).click();
    await expect(dialog).toBeHidden();

    await waitForWorkspaceLoaded(page);
    const unlocked = await triggerRecognizeAndWait(page, "page");
    expect(unlocked.lines.join(" ").toLowerCase()).toContain("digital pdf");

    await clearWorkspace(page);

    // Malformed PDF shows alert without crashing and allows subsequent valid upload
    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/malformed.pdf"));
    await expect(page.locator('[role="alert"]:visible').first()).toBeVisible();

    await uploadEmptyWorkspaceFile(page, fixturePath("tests/fixtures/generated/sample.png"));
    await waitForWorkspaceLoaded(page);
  });
});
