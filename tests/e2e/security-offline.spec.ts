import { expect, test } from "@playwright/test";
import {
  clearWorkspace,
  fixturePath,
  triggerRecognizeAndWait,
  uploadEmptyWorkspaceFile,
  waitForWorkspaceLoaded,
} from "./helpers";

test.describe("Network Isolation, Offline Operation, WASM Fallback & Cleanup", () => {
  test("executes OCR with zero external network egress and zero POST/PUT/beacon requests", async ({
    page,
  }) => {
    const violations: string[] = [];

    await page.route("**/*", async (route) => {
      const req = route.request();
      const url = req.url();
      const method = req.method().toUpperCase();

      const parsed = new URL(url);
      const isLocal =
        parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";

      if (!isLocal) {
        violations.push(`External request blocked: ${method} ${url}`);
        await route.abort();
        return;
      }

      if (method !== "GET" && method !== "HEAD") {
        violations.push(`Non-GET request blocked: ${method} ${url}`);
        await route.abort();
        return;
      }

      await route.continue();
    });

    await page.goto("/");
    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/page-mixed.png")
    );
    await waitForWorkspaceLoaded(page);
    const { lines } = await triggerRecognizeAndWait(page, "page");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(violations).toEqual([]);
  });

  test("provisions SHA-256 verified offline bundle and runs OCR completely offline after reload", async ({
    page,
    context,
  }) => {
    await page.goto("/");

    // Wait for service worker registration
    await page.evaluate(async () => {
      if ("serviceWorker" in navigator) {
        await navigator.serviceWorker.ready;
      }
    });

    // Open Offline Setup dialog and confirm initially not offline ready
    await page.locator('button:visible:has-text("Offline")').first().click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Not Offline Ready");

    // Provision offline bundle
    await dialog.getByRole("button", { name: "Download for Offline Use" }).click();
    await expect(dialog).toContainText(
      "Offline Ready (all required assets verified in Cache Storage)",
      { timeout: 60_000 }
    );
    await expect(dialog).toContainText("SHA-256 Verified Artifacts");
    await expect(dialog).toContainText("/models/rec_v6.onnx");

    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();

    // Switch browser context completely offline and reload
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });

    await expect(page.locator('button:visible:has-text("Offline Ready")').first()).toBeVisible({
      timeout: 20_000,
    });

    await page.getByRole("radio", { name: "Cropped Line" }).click();
    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/line-khmer.png")
    );
    await waitForWorkspaceLoaded(page);

    const { lines } = await triggerRecognizeAndWait(page, "line");
    expect(lines).toEqual(["ព្រះរាជាណាចក្រកម្ពុជា"]);

    await context.setOffline(false);
  });

  test("automatically falls back to WASM FP32 when navigator.gpu is absent", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      try {
        Object.defineProperty(navigator, "gpu", {
          value: undefined,
          configurable: true,
        });
      } catch {
        // Ignore if non-configurable
      }
    });

    await page.goto("/");
    await page
      .getByRole("button", { name: "Runtime execution provider" })
      .click();
    await page.getByRole("option", { name: "WebGPU" }).click();

    await page.getByRole("radio", { name: "Cropped Line" }).click();
    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/line-khmer.png")
    );
    await waitForWorkspaceLoaded(page);

    const { lines, providerText } = await triggerRecognizeAndWait(page, "line");
    expect(lines).toEqual(["ព្រះរាជាណាចក្រកម្ពុជា"]);
    expect(providerText).toBe("WASM FP32");
  });

  test("automatically falls back to WASM FP32 when navigator.gpu.requestAdapter rejects", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "gpu", {
        value: {
          requestAdapter: () =>
            Promise.reject(new Error("Simulated WebGPU adapter failure")),
        },
        configurable: true,
      });
    });

    await page.goto("/");
    await page
      .getByRole("button", { name: "Runtime execution provider" })
      .click();
    await page.getByRole("option", { name: "WebGPU" }).click();

    await page.getByRole("radio", { name: "Cropped Line" }).click();
    await uploadEmptyWorkspaceFile(
      page,
      fixturePath("tests/fixtures/generated/line-khmer.png")
    );
    await waitForWorkspaceLoaded(page);

    const { lines, providerText } = await triggerRecognizeAndWait(page, "line");
    expect(lines).toEqual(["ព្រះរាជាណាចក្រកម្ពុជា"]);
    expect(providerText).toBe("WASM FP32");
  });

  test("multiple upload -> OCR -> Clear cycles run with zero uncaught errors and clean state", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        errors.push(`console.error: ${msg.text()}`);
      }
    });

    await page.goto("/");
    await page.getByRole("radio", { name: "Cropped Line" }).click();

    const fixtures = [
      "tests/fixtures/generated/line-khmer.png",
      "tests/fixtures/generated/line-english.png",
      "tests/fixtures/generated/line-mixed.png",
    ];

    for (const relPath of fixtures) {
      await uploadEmptyWorkspaceFile(page, fixturePath(relPath));
      await waitForWorkspaceLoaded(page);
      const { lines } = await triggerRecognizeAndWait(page, "line");
      expect(lines.length).toBe(1);
      await clearWorkspace(page);
    }

    expect(errors).toEqual([]);
  });
});
