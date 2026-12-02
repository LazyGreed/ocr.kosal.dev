import { expect, test, type Page } from "@playwright/test";
import {
  fixturePath,
  triggerRecognizeAndWait,
  uploadEmptyWorkspaceFile,
  waitForWorkspaceLoaded,
} from "./helpers";

async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    scrollWidth,
    `${contextLabel}: horizontal overflow (${scrollWidth} > ${innerWidth})`
  ).toBeLessThanOrEqual(innerWidth);
}

async function assertMobileTouchTargets(page: Page, contextLabel: string): Promise<void> {
  const violations = await page.evaluate(() => {
    const out: string[] = [];
    const controls = Array.from(document.querySelectorAll("button, a[href]"));
    for (const el of controls) {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        rect.width === 0 ||
        rect.height === 0
      ) {
        continue;
      }
      if (el.classList.contains("visually-hidden")) continue;
      if (rect.height < 44) {
        const label =
          el.getAttribute("aria-label") ||
          el.textContent?.trim() ||
          el.tagName;
        out.push(`${label} (${Math.round(rect.width)}x${Math.round(rect.height)})`);
      }
    }
    return out;
  });

  expect(
    violations,
    `${contextLabel}: mobile controls < 44px height: ${violations.join(", ")}`
  ).toEqual([]);
}

test.describe("Responsive Layout & Accessibility", () => {
  test("mobile (375x812) has zero overflow, >= 44px touch targets, and clean OCR flow", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/");

    await assertNoHorizontalOverflow(page, "mobile empty");
    await assertMobileTouchTargets(page, "mobile empty");

    // Open mobile drawer and verify touch targets inside drawer
    await page.getByRole("button", { name: "Open menu" }).click();
    await assertMobileTouchTargets(page, "mobile menu open");
    await page.keyboard.press("Escape");

    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/page-mixed.png")
    );
    await waitForWorkspaceLoaded(page);
    await assertNoHorizontalOverflow(page, "mobile workspace source");
    await assertMobileTouchTargets(page, "mobile workspace source");

    const { lines } = await triggerRecognizeAndWait(page, "page");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    await assertNoHorizontalOverflow(page, "mobile workspace results");
    await assertMobileTouchTargets(page, "mobile workspace results");

    expect(errors).toEqual([]);
  });

  test("tablet (768x1024) has zero horizontal overflow and clean stacked workspace", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/");
    await assertNoHorizontalOverflow(page, "tablet empty");

    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/page-mixed.png")
    );
    await waitForWorkspaceLoaded(page);
    await assertNoHorizontalOverflow(page, "tablet workspace");

    const { lines } = await triggerRecognizeAndWait(page, "page");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    await assertNoHorizontalOverflow(page, "tablet results");

    expect(errors).toEqual([]);
  });

  test("desktop (1280x800) supports keyboard navigation, dialog Escape, and splitter ArrowLeft/ArrowRight", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await assertNoHorizontalOverflow(page, "desktop empty");

    // Keyboard open Privacy dialog via Enter and close via Escape
    const privacyBtn = page.locator('header button:visible:has-text("Privacy")').first();
    await privacyBtn.focus();
    await page.keyboard.press("Enter");
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Keyboard Tab & Space on Cropped Line / Full Page radio
    const croppedRadio = page.getByRole("radio", { name: "Cropped Line" });
    await croppedRadio.focus();
    await page.keyboard.press("Space");
    await expect(croppedRadio).toHaveAttribute("aria-checked", "true");
    await page.getByRole("radio", { name: "Full Page" }).click();

    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/page-mixed.png")
    );
    await waitForWorkspaceLoaded(page);
    await assertNoHorizontalOverflow(page, "desktop workspace");

    // Keyboard resize split pane via ArrowLeft / ArrowRight
    const separator = page.locator('[role="separator"]:visible').first();
    await separator.focus();
    const beforeVal = Number(await separator.getAttribute("aria-valuenow"));
    await page.keyboard.press("ArrowRight");
    const afterRight = Number(await separator.getAttribute("aria-valuenow"));
    expect(afterRight).toBeGreaterThan(beforeVal);
    await page.keyboard.press("ArrowLeft");
    const afterLeft = Number(await separator.getAttribute("aria-valuenow"));
    expect(afterLeft).toBe(beforeVal);

    expect(errors).toEqual([]);
  });
});
