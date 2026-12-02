import {
  clampDimensions,
  createDocumentId,
  createWhiteCanvas,
  releaseCanvas,
} from "./rgba.ts";
import {
  DecodedFrame,
  FrameRequestOptions,
  LoadedDocument,
  MalformedDocumentError,
} from "./types.ts";

const MAX_SVG_SIDE = 4096;
const DEFAULT_SVG_WIDTH = 512;
const DEFAULT_SVG_HEIGHT = 512;

const DANGEROUS_ELEMENTS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "audio",
  "video",
  "link",
  "meta",
  "base",
  "animate",
  "animatetransform",
  "animatemotion",
  "set",
  "handler",
]);

const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_FRAGMENT_RE = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;

export interface SanitizedSvgResult {
  svgText: string;
  width: number;
  height: number;
}

function isSafeResourceUrl(rawValue: string): boolean {
  const trimmed = rawValue.trim();
  if (!trimmed) return false;
  if (SAFE_FRAGMENT_RE.test(trimmed)) return true;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) return true;
  return false;
}

function decodeCssEscapes(input: string): string {
  // Collapse CSS comments and decode simple hex/char escapes before inspecting schemes
  const withoutComments = input.replace(/\/\*[\s\S]*?\*\//g, "");
  return withoutComments.replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex, ch) => {
    if (ch) return ch;
    const cp = Number.parseInt(hex, 16);
    if (!Number.isFinite(cp) || cp === 0 || cp > 0x10ffff) return "";
    return String.fromCodePoint(cp);
  });
}

function sanitizeCssText(cssText: string): string {
  const decoded = decodeCssEscapes(cssText);
  // Strip @import rules and legacy script bindings
  let cleaned = decoded
    .replace(/@import\b[^;]*(;|$)/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "none")
    .replace(/-moz-binding\s*:[^;]*(;|$)/gi, "");

  cleaned = cleaned.replace(/url\s*\(([^)]*)\)/gi, (match, innerRaw: string) => {
    const inner = innerRaw.trim().replace(/^['"]|['"]$/g, "").trim();
    if (isSafeResourceUrl(inner)) {
      return match;
    }
    return "none";
  });

  return cleaned.trim();
}

function parseSvgLength(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith("%")) return null;
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|in|cm|mm)?$/i.exec(
    trimmed
  );
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = (match[2] ?? "px").toLowerCase();
  let scaled: number;
  switch (unit) {
    case "px":
      scaled = num;
      break;
    case "pt":
      scaled = (num * 96) / 72;
      break;
    case "pc":
      scaled = (num * 96) / 6;
      break;
    case "in":
      scaled = num * 96;
      break;
    case "cm":
      scaled = (num * 96) / 2.54;
      break;
    case "mm":
      scaled = (num * 96) / 25.4;
      break;
    default:
      scaled = num;
      break;
  }
  return Number.isFinite(scaled) && scaled > 0 ? scaled : null;
}

function extractSvgDimensions(root: Element): { width: number; height: number } {
  const rawViewBox = root.getAttribute("viewBox");
  let vbWidth: number | null = null;
  let vbHeight: number | null = null;
  if (rawViewBox) {
    const parts = rawViewBox
      .trim()
      .split(/[\s,]+/)
      .map((part) => Number(part));
    if (
      parts.length === 4 &&
      parts.every((n) => Number.isFinite(n)) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      vbWidth = parts[2];
      vbHeight = parts[3];
    }
  }

  const attrWidth = parseSvgLength(root.getAttribute("width"));
  const attrHeight = parseSvgLength(root.getAttribute("height"));

  let width: number;
  let height: number;
  if (attrWidth && attrHeight) {
    width = attrWidth;
    height = attrHeight;
  } else if (attrWidth && vbWidth && vbHeight) {
    const scaledHeight = (attrWidth / vbWidth) * vbHeight;
    if (Number.isFinite(scaledHeight) && scaledHeight > 0) {
      width = attrWidth;
      height = scaledHeight;
    } else {
      width = vbWidth;
      height = vbHeight;
    }
  } else if (attrHeight && vbWidth && vbHeight) {
    const scaledWidth = (attrHeight / vbHeight) * vbWidth;
    if (Number.isFinite(scaledWidth) && scaledWidth > 0) {
      width = scaledWidth;
      height = attrHeight;
    } else {
      width = vbWidth;
      height = vbHeight;
    }
  } else if (vbWidth && vbHeight) {
    width = vbWidth;
    height = vbHeight;
  } else {
    width = attrWidth ?? DEFAULT_SVG_WIDTH;
    height = attrHeight ?? DEFAULT_SVG_HEIGHT;
  }

  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    width = DEFAULT_SVG_WIDTH;
    height = DEFAULT_SVG_HEIGHT;
  }

  return clampDimensions(width, height, MAX_SVG_SIDE, 1);
}

/**
 * Parses and strictly sanitizes untrusted SVG markup, stripping dangerous
 * elements, event handlers, unsafe URLs, and external style references.
 */
export function sanitizeSvg(svgText: string): SanitizedSvgResult {
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") {
    throw new Error("SVG sanitization requires DOMParser and XMLSerializer.");
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, "image/svg+xml");

  const parserErrors = doc.getElementsByTagName("parsererror");
  if (parserErrors.length > 0) {
    throw new MalformedDocumentError("Invalid SVG markup: XML parse failed.");
  }

  const root = doc.documentElement;
  if (!root || root.localName.toLowerCase() !== "svg") {
    throw new MalformedDocumentError("Invalid SVG document: root <svg> element is missing.");
  }

  const allElements = Array.from(doc.getElementsByTagName("*"));
  for (const el of allElements) {
    const tag = el.localName.toLowerCase();
    if (DANGEROUS_ELEMENTS.has(tag)) {
      el.parentNode?.removeChild(el);
      continue;
    }

    if (tag === "style" && el.textContent) {
      el.textContent = sanitizeCssText(el.textContent);
    }

    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const attrNameLower = attr.name.toLowerCase();
      const attrLocalLower = attr.localName.toLowerCase();

      if (attrNameLower.startsWith("on")) {
        el.removeAttributeNode(attr);
        continue;
      }

      if (
        attrLocalLower === "href" ||
        attrLocalLower === "src" ||
        attrNameLower.endsWith(":href")
      ) {
        if (!isSafeResourceUrl(attr.value)) {
          el.removeAttributeNode(attr);
        }
        continue;
      }

      if (attrLocalLower === "style") {
        const sanitizedStyle = sanitizeCssText(attr.value);
        if (sanitizedStyle) {
          el.setAttribute(attr.name, sanitizedStyle);
        } else {
          el.removeAttributeNode(attr);
        }
        continue;
      }

      if (/url\s*\(/i.test(decodeCssEscapes(attr.value))) {
        const sanitizedAttr = sanitizeCssText(attr.value);
        if (sanitizedAttr && sanitizedAttr.toLowerCase() !== "none") {
          el.setAttribute(attr.name, sanitizedAttr);
        } else {
          el.removeAttributeNode(attr);
        }
      }
    }
  }

  const { width, height } = extractSvgDimensions(root);

  if (!root.getAttribute("xmlns")) {
    root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));

  const serialized = new XMLSerializer().serializeToString(root);
  return {
    svgText: serialized,
    width,
    height,
  };
}

async function rasterizeSanitizedSvg(
  sanitized: SanitizedSvgResult,
  options?: FrameRequestOptions
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const target = clampDimensions(
    sanitized.width,
    sanitized.height,
    MAX_SVG_SIDE,
    options?.scale ?? 1
  );

  const blob = new Blob([sanitized.svgText], {
    type: "image/svg+xml;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = "async";
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new MalformedDocumentError("Failed to rasterize sanitized SVG image."));
      el.src = url;
    });

    const { canvas, ctx } = createWhiteCanvas(target.width, target.height);
    try {
      ctx.drawImage(img, 0, 0, target.width, target.height);
      const imageData = ctx.getImageData(0, 0, target.width, target.height);
      return {
        width: target.width,
        height: target.height,
        rgba: imageData.data,
      };
    } finally {
      releaseCanvas(canvas);
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function decodeSvgDocument(
  bytes: Uint8Array,
  name: string,
  mimeType = "image/svg+xml"
): Promise<LoadedDocument> {
  const svgText = new TextDecoder("utf-8").decode(bytes);
  const sanitized = sanitizeSvg(svgText);
  let disposed = false;

  return {
    id: createDocumentId(),
    name,
    mimeType,
    format: "svg",
    pageCount: 1,
    isAnimatedOrMultiPage: false,
    defaultMode: "document",
    async getFrame(index: number, options?: FrameRequestOptions): Promise<DecodedFrame> {
      if (disposed) {
        throw new Error("Document has been disposed.");
      }
      if (index !== 0) {
        throw new RangeError(`SVG frame index ${index} out of bounds (pageCount=1).`);
      }
      const { width, height, rgba } = await rasterizeSanitizedSvg(sanitized, options);
      return {
        width,
        height,
        rgba,
        label: "SVG",
        frameIndex: 0,
      };
    },
    dispose() {
      disposed = true;
    },
  };
}
