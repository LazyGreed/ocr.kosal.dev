import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "../../../src/App";
import { ArchivalSelect } from "../../../src/components/ArchivalSelect";
import { CameraDialog } from "../../../src/components/CameraDialog";
import { DETECTOR_PRESETS } from "../../../src/engine/types";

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

  it("opens custom archival Runtime listbox and closes on Escape", async () => {
    render(<App />);

    const trigger = screen.getByRole("button", {
      name: "Runtime execution provider",
    });
    expect(trigger).toHaveAttribute("aria-haspopup", "listbox");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    const listbox = screen.getByRole("listbox", {
      name: "Runtime execution provider",
    });
    await waitFor(() => {
      expect(listbox).toBeVisible();
    });

    const wasmOption = screen.getByRole("option", { name: "WASM FP32" });
    const webgpuOption = screen.getByRole("option", { name: "WebGPU" });
    expect(wasmOption).toHaveAttribute("aria-selected", "true");
    expect(webgpuOption).toHaveAttribute("aria-selected", "false");

    fireEvent.keyDown(listbox, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("listbox", { name: "Runtime execution provider" })
      ).not.toBeInTheDocument();
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();
  });

  it("supports full keyboard navigation in ArchivalSelect and Detector Profile options", async () => {
    const onChange = vi.fn();
    render(
      <ArchivalSelect
        ariaLabel="Detector preset"
        label="Detector Profile"
        value="ftc-standard"
        options={DETECTOR_PRESETS.map((p) => ({
          value: p.id,
          label: p.label,
          description: p.description,
        }))}
        onChange={onChange}
      />
    );

    const trigger = screen.getByRole("button", { name: "Detector preset" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const listbox = await screen.findByRole("listbox", {
      name: "Detector preset",
    });
    const opt0 = screen.getByRole("option", { name: "FTC Standard" });
    const opt1 = screen.getByRole("option", { name: "Khmer Coeng Safe" });
    const opt3 = screen.getByRole("option", { name: "Tight Line Split" });
    expect(opt0).toHaveFocus();

    fireEvent.keyDown(opt0, { key: "ArrowDown" });
    expect(opt1).toHaveFocus();

    fireEvent.keyDown(opt1, { key: "End" });
    expect(opt3).toHaveFocus();

    fireEvent.keyDown(opt3, { key: "Home" });
    expect(opt0).toHaveFocus();

    fireEvent.keyDown(opt0, { key: "ArrowUp" });
    expect(opt3).toHaveFocus();

    fireEvent.keyDown(opt3, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("tight-split");
    await waitFor(() => {
      expect(listbox).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it("opens CameraDialog, stops MediaStream tracks on dismiss, and shows honest fallback on error", async () => {
    const stopSpy = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopSpy }],
    } as unknown as MediaStream;
    const getUserMedia = vi.fn(async () => fakeStream);
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia },
      configurable: true,
    });

    const onCapture = vi.fn();
    const onDismiss = vi.fn();

    const { rerender } = render(
      <CameraDialog open={true} onCapture={onCapture} onDismiss={onDismiss} />
    );

    await waitFor(() => {
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.getByRole("heading", { name: "Camera Capture" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Use File Picker" })
    ).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(stopSpy).toHaveBeenCalled();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // Permission denied fallback still keeps Use File Picker and Close usable
    getUserMedia.mockRejectedValueOnce(
      new DOMException("Permission denied", "NotAllowedError")
    );
    rerender(
      <CameraDialog open={false} onCapture={onCapture} onDismiss={onDismiss} />
    );
    rerender(
      <CameraDialog open={true} onCapture={onCapture} onDismiss={onDismiss} />
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/permission was denied/i);
    expect(
      screen.getByRole("button", { name: "Use File Picker" })
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
  });
});
