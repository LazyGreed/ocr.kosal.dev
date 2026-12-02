import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "../../../src/App";

function polyfillDialogForJsdom() {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close(
      this: HTMLDialogElement,
      returnValue?: string
    ) {
      if (returnValue !== undefined) {
        this.returnValue = returnValue;
      }
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
}

describe("OCR. UI smoke & editorial accessibility checks", () => {
  beforeEach(() => {
    polyfillDialogForJsdom();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({}), { status: 404 }))
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders editorial empty state, single h1, landmarks, mode toggle, and zero em dashes", () => {
    const { container } = render(<App />);

    // Landmarks
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();

    // Single h1
    const h1s = container.querySelectorAll("h1");
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Text, liberated."
    );

    expect(
      screen.getByText("Private, on-device Khmer and English text recognition.")
    ).toBeInTheDocument();
    expect(screen.getAllByText(/FTC V6/i).length).toBeGreaterThan(0);

    // Zero em dashes anywhere in rendered text
    expect(container.textContent).not.toContain("\u2014");

    // Mode toggle Full Page vs Cropped Line
    const fullPageBtn = screen.getByRole("radio", { name: "Full Page" });
    const croppedLineBtn = screen.getByRole("radio", { name: "Cropped Line" });
    expect(fullPageBtn).toHaveAttribute("aria-checked", "true");
    expect(croppedLineBtn).toHaveAttribute("aria-checked", "false");

    fireEvent.click(croppedLineBtn);
    expect(fullPageBtn).toHaveAttribute("aria-checked", "false");
    expect(croppedLineBtn).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByText(/Cropped Line skips detection/i)
    ).toBeInTheDocument();
  });

  it("opens and closes PrivacyDialog and OfflineDialog cleanly", async () => {
    render(<App />);

    // Open Privacy dialog
    fireEvent.click(screen.getByRole("button", { name: "Privacy" }));
    const privacyTitle = await screen.findByRole("heading", {
      name: "Privacy, Architecture & Licensing",
    });
    const privacyDialog = privacyTitle.closest("dialog");
    expect(privacyDialog).not.toBeNull();
    expect(privacyTitle).toBeVisible();
    expect(privacyDialog).not.toHaveAttribute("role");
    expect(privacyDialog).not.toHaveAttribute("aria-modal");

    // Close Privacy dialog via close button
    fireEvent.click(
      screen.getByRole("button", {
        name: "Close Privacy, Architecture & Licensing",
      })
    );
    await waitFor(() => {
      expect(privacyDialog).not.toHaveAttribute("open");
    });

    // Open Offline dialog
    fireEvent.click(screen.getByRole("button", { name: "Offline Setup" }));
    const offlineTitle = await screen.findByRole("heading", {
      name: "Offline Bundle & Verification",
    });
    const offlineDialog = offlineTitle.closest("dialog");
    expect(offlineDialog).not.toBeNull();
    expect(offlineTitle).toBeVisible();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Close Offline Bundle & Verification",
      })
    );
    await waitFor(() => {
      expect(offlineDialog).not.toHaveAttribute("open");
    });
  });
});
