import fs from "node:fs";
import { expect, test } from "@playwright/test";
import {
  clearWorkspace,
  fixturePath,
  getVisibleRecognizedLines,
  triggerRecognizeAndWait,
  uploadEmptyWorkspaceFile,
  waitForWorkspaceLoaded,
} from "./helpers";

test.describe("Interactive OCR Workspace, Editing, Undo/Redo, Export & Cancel", () => {
  test("supports drag-drop upload, clipboard paste, line selection sync, edit, vertex drag + re-run, add/delete, reorder, undo/redo, copy, export, and clear", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");

    // 1. Simulated drag-and-drop upload
    const mixedBytes = Array.from(
      fs.readFileSync(fixturePath("tests/fixtures/generated/page-mixed.png"))
    );
    await page.evaluate((bytes) => {
      const dropzone = document.querySelector(".border-dashed");
      if (!dropzone) throw new Error("Dropzone not found");
      const file = new File([new Uint8Array(bytes)], "dropped-page.png", {
        type: "image/png",
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      const dropEvent = new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      });
      dropzone.dispatchEvent(dropEvent);
    }, mixedBytes);

    await waitForWorkspaceLoaded(page);
    await expect(page.locator("text=dropped-page.png").first()).toBeVisible();

    // 2. Simulated clipboard paste event adds second document
    const khmerLineBytes = Array.from(
      fs.readFileSync(fixturePath("tests/fixtures/generated/line-khmer.png"))
    );
    await page.evaluate((bytes) => {
      const file = new File([new Uint8Array(bytes)], "pasted-line.png", {
        type: "image/png",
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      window.dispatchEvent(pasteEvent);
    }, khmerLineBytes);

    await expect(page.locator("text=pasted-line.png").first()).toBeVisible();
    // Remove second tab so dropped-page.png remains clean single active doc
    await page
      .locator('button[aria-label="Remove pasted-line.png"]:visible')
      .first()
      .click();

    // 3. Run OCR on dropped-page.png
    const { lines: initialLines } = await triggerRecognizeAndWait(page, "page");
    expect(initialLines.length).toBeGreaterThanOrEqual(4);

    // 4. Line selection sync (clicking polygon selects line & vice versa)
    const svg = page.locator('svg[aria-label="Text line bounding polygons"]:visible').first();
    const polygons = svg.locator("polygon");
    await expect(polygons).toHaveCount(initialLines.length);

    // Click polygon 3 (index 2)
    await polygons.nth(2).dispatchEvent("pointerdown");
    await expect(polygons.nth(2)).toHaveAttribute("stroke", "#485BFF");
    const lineListItems = page.locator(
      'ol[aria-label="Recognized text lines"]:visible > li'
    );
    await expect(lineListItems.nth(2)).toHaveClass(/border-cobalt/);

    // Click line 1 in results list -> polygon 0 selected with 8 straight-line handles
    await lineListItems.nth(0).click();
    await expect(polygons.nth(0)).toHaveAttribute("stroke", "#485BFF");
    const handles = svg.locator("rect[data-handle]");
    await expect(handles).toHaveCount(8);

    // 5. Straight-line bottom edge resize ([data-handle="s"]) + Re-recognize line 1
    const parsePolygonPoints = async () => {
      const attr = await polygons.nth(0).getAttribute("points");
      if (!attr) throw new Error("Missing polygon points");
      return attr.trim().split(/\s+/).map((pair) => {
        const [x, y] = pair.split(",").map(Number);
        return { x, y };
      });
    };
    const beforePts = await parsePolygonPoints();
    const beforeHeight = Math.abs(beforePts[3].y - beforePts[0].y);

    const southHandle = svg.locator('rect[data-handle="s"]');
    const handleBox = await southHandle.boundingBox();
    expect(handleBox).not.toBeNull();
    if (handleBox) {
      await page.mouse.move(
        handleBox.x + handleBox.width / 2,
        handleBox.y + handleBox.height / 2
      );
      await page.mouse.down();
      await page.mouse.move(
        handleBox.x + handleBox.width / 2 + 12,
        handleBox.y + handleBox.height / 2 + 14,
        { steps: 4 }
      );
      await page.mouse.up();
    }

    const afterPts = await parsePolygonPoints();
    const [p0, p1, p2, p3] = afterPts;
    expect(p0.y).toBe(p1.y);
    expect(p2.y).toBe(p3.y);
    expect(p0.x).toBe(p3.x);
    expect(p1.x).toBe(p2.x);
    const afterHeight = Math.abs(p3.y - p0.y);
    expect(afterHeight).toBeGreaterThan(beforeHeight);

    await page
      .locator('button[aria-label="Re-recognize line 1"]:visible')
      .first()
      .click();
    await expect(
      page.locator('button[aria-label="Re-recognize line 1"]:visible').first()
    ).toBeEnabled({ timeout: 30_000 });

    // 6. Add new polygon ("Add Line") and then delete it
    const countBeforeAdd = await polygons.count();
    await page.locator('button:visible:has-text("Add Line")').first().click();
    const svgBox = await svg.boundingBox();
    expect(svgBox).not.toBeNull();
    if (svgBox) {
      const x1 = svgBox.x + svgBox.width * 0.15;
      const y1 = svgBox.y + svgBox.height * 0.85;
      const x2 = svgBox.x + svgBox.width * 0.65;
      const y2 = svgBox.y + svgBox.height * 0.94;
      await page.mouse.move(x1, y1);
      await page.mouse.down();
      await page.mouse.move(x2, y2, { steps: 5 });
      await page.mouse.up();
    }
    await expect(polygons).toHaveCount(countBeforeAdd + 1);
    await expect(lineListItems).toHaveCount(countBeforeAdd + 1);

    await page
      .locator(`button[aria-label="Delete line ${countBeforeAdd + 1}"]:visible`)
      .first()
      .click();
    await expect(lineListItems).toHaveCount(countBeforeAdd);

    // 7. Text edit + Edited badge + Reorder + Undo/Redo (buttons and Ctrl+Z / Ctrl+Shift+Z)
    const line1Input = page
      .locator('ol[aria-label="Recognized text lines"]:visible textarea')
      .first();
    const originalLine1Text = await line1Input.inputValue();
    const editedLine1Text = `${originalLine1Text} [VERIFIED]`;
    await line1Input.fill(editedLine1Text);
    await expect(lineListItems.first()).toContainText("Edited");

    // Blur textarea so global Ctrl+Z / Ctrl+Shift+Z applies to workspace history
    await line1Input.evaluate((el) => (el as HTMLTextAreaElement).blur());
    await page.keyboard.press("Control+z");
    await expect(line1Input).toHaveValue(originalLine1Text);
    await page.keyboard.press("Control+Shift+z");
    await expect(line1Input).toHaveValue(editedLine1Text);

    // Move line 1 down, then undo via toolbar button, then redo via toolbar button
    await page
      .locator('button[aria-label="Move line 1 down"]:visible')
      .first()
      .click();
    const linesAfterMove = await getVisibleRecognizedLines(page);
    expect(linesAfterMove[1]).toBe(editedLine1Text);

    await page.locator('button[aria-label="Undo edit"]:visible').first().click();
    const linesAfterUndo = await getVisibleRecognizedLines(page);
    expect(linesAfterUndo[0]).toBe(editedLine1Text);

    await page.locator('button[aria-label="Redo edit"]:visible').first().click();
    const linesAfterRedo = await getVisibleRecognizedLines(page);
    expect(linesAfterRedo[1]).toBe(editedLine1Text);

    // Undo move back so line 1 is in position 0 with edited text
    await page.locator('button[aria-label="Undo edit"]:visible').first().click();

    // 8. Copy Line 1 & Copy Page
    await page.locator('button[aria-label="Copy line 1"]:visible').first().click();
    const copiedLine = await page.evaluate(() => navigator.clipboard.readText());
    expect(copiedLine).toBe(editedLine1Text);

    await page.locator('button:visible:has-text("Copy Page")').first().click();
    const copiedPage = await page.evaluate(() => navigator.clipboard.readText());
    expect(copiedPage).toContain(editedLine1Text);

    // 9. Export UTF-8 TXT & JSON and inspect contents
    const [txtDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('button:visible:has-text("TXT")').first().click(),
    ]);
    const txtPath = await txtDownload.path();
    expect(txtPath).not.toBeNull();
    const txtContent = fs.readFileSync(txtPath!, "utf8");
    expect(txtContent).toContain("ព្រះរាជាណាចក្រ");
    expect(txtContent).toContain("[VERIFIED]");

    const [jsonDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('button:visible:has-text("JSON")').first().click(),
    ]);
    const jsonPath = await jsonDownload.path();
    expect(jsonPath).not.toBeNull();
    const jsonPayload = JSON.parse(fs.readFileSync(jsonPath!, "utf8")) as {
      schemaVersion: string;
      model: {
        recognizer: { sha256: string };
        detector: { sha256: string };
        vocab: { sha256: string };
      };
      pages: Array<{
        lines: Array<{
          originalText: string;
          text: string;
          edited: boolean;
          confidenceUncalibrated: boolean;
        }>;
      }>;
    };

    expect(jsonPayload.schemaVersion).toBe("1.0.0");
    expect(jsonPayload.model.recognizer.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(jsonPayload.model.detector.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(jsonPayload.model.vocab.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(jsonPayload.pages[0].lines[0].edited).toBe(true);
    expect(jsonPayload.pages[0].lines[0].text).toBe(editedLine1Text);
    expect(jsonPayload.pages[0].lines[0].originalText).not.toBe(editedLine1Text);
    expect(jsonPayload.pages[0].lines[0].confidenceUncalibrated).toBe(true);
    expect(jsonPayload.pages[0].lines[0].originalText).toContain("ព្រះរាជាណាចក្រ");

    // 10. Clear resets workspace cleanly
    await clearWorkspace(page);
    await expect(page.locator("h1")).toContainText("Text,");
  });

  test("mid-job Cancel stops active OCR and retains partial recognized lines", async ({
    page,
  }) => {
    // Use single-threaded WASM so 32-line recognition yields cleanly across lines for deterministic mid-job cancel
    await page.goto("/?threads=1");
    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/real/khmer-dense.png")
    );
    await waitForWorkspaceLoaded(page);

    // Attach MutationObserver before starting OCR so Cancel is clicked the instant >= 2 partial lines render
    await page.evaluate(() => {
      const win = window;
      win.__cancelClicked = false;
      const tryClickCancel = () => {
        if (win.__cancelClicked) return true;
        const list = Array.from(
          document.querySelectorAll('ol[aria-label="Recognized text lines"]')
        ).find((el) => el.offsetParent !== null);
        if (!list || list.querySelectorAll("textarea").length < 2) return false;
        const cancelBtn = Array.from(document.querySelectorAll("button")).find(
          (b) => b.offsetParent !== null && b.textContent?.trim() === "Cancel"
        );
        if (cancelBtn) {
          win.__cancelClicked = true;
          cancelBtn.click();
          return true;
        }
        return false;
      };
      const observer = new MutationObserver(() => {
        if (tryClickCancel()) {
          observer.disconnect();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });

    await page.locator('button:visible:has-text("Recognize Page")').first().click();

    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { __cancelClicked?: boolean }).__cancelClicked
          ),
        { timeout: 30_000 }
      )
      .toBe(true);

    await expect(
      page.locator('span.uppercase:visible', { hasText: /^cancelled$/i }).first()
    ).toBeVisible({ timeout: 15_000 });

    const retainedCount = (await getVisibleRecognizedLines(page)).length;
    expect(retainedCount).toBeGreaterThanOrEqual(2);
    expect(retainedCount).toBeLessThan(32);
  });

  test("Take Photo opens Camera Capture modal dialog and closes cleanly on Escape", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Take Photo" }).click();

    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Camera Capture" })
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Use File Picker" })
    ).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });

  test("switching Detector Profile on a recognized page immediately re-runs OCR with the new preset", async ({
    page,
  }) => {
    await page.goto("/");
    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/page-mixed.png")
    );
    await waitForWorkspaceLoaded(page);

    const { lines: initialLines } = await triggerRecognizeAndWait(page, "page");
    expect(initialLines).toHaveLength(5);
    await expect(
      page.locator("span:visible", { hasText: "· FTC Standard" }).first()
    ).toBeVisible();

    const presetTrigger = page
      .locator('button[aria-label="Detector preset"]:visible')
      .first();
    await presetTrigger.click();
    await page.getByRole("option", { name: "Khmer Coeng Safe" }).click();

    await expect(
      page.locator("span:visible", { hasText: "· Khmer Coeng Safe" }).first()
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      page.locator("span.uppercase:visible", { hasText: /^completed$/i }).first()
    ).toBeVisible({ timeout: 60_000 });

    const lineListItems = page.locator(
      'ol[aria-label="Recognized text lines"]:visible > li'
    );
    await expect(lineListItems).toHaveCount(4, { timeout: 60_000 });
    const updatedLines = await getVisibleRecognizedLines(page);
    expect(updatedLines).toHaveLength(4);
    expect(updatedLines[0]).toBe("ព្រះរាជាណាចក្រកម្ពុជា");
  });
});
