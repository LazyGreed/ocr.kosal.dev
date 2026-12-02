import type { ModelManifest } from "../types";

export type ModelErrorCode =
  | "MANIFEST_FETCH_FAILED"
  | "MANIFEST_INVALID"
  | "MODEL_NOT_FOUND"
  | "FETCH_FAILED"
  | "SHA256_MISMATCH"
  | "VOCAB_INVALID";

export class ModelLoadError extends Error {
  readonly code: ModelErrorCode;
  readonly artifact?: string;

  constructor(code: ModelErrorCode, message: string, artifact?: string) {
    super(message);
    this.name = "ModelLoadError";
    this.code = code;
    this.artifact = artifact;
  }
}

export async function computeSha256Hex(
  data: ArrayBuffer | Uint8Array
): Promise<string> {
  const bytes =
    data instanceof Uint8Array ? data : new Uint8Array(data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy.buffer);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export async function verifySha256(
  data: ArrayBuffer | Uint8Array,
  expectedSha256: string,
  label: string
): Promise<void> {
  const actual = await computeSha256Hex(data);
  if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new ModelLoadError(
      "SHA256_MISMATCH",
      `SHA-256 mismatch for ${label}: expected ${expectedSha256}, got ${actual}`,
      label
    );
  }
}

function resolveArtifactUrl(url: string, baseUrl?: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (baseUrl) {
    return new URL(url, baseUrl).toString();
  }
  if (typeof self !== "undefined" && self.location?.origin) {
    return new URL(url, self.location.origin).toString();
  }
  return url;
}

async function fetchArrayBuffer(
  url: string,
  label: string,
  baseUrl?: string
): Promise<Uint8Array> {
  const resolved = resolveArtifactUrl(url, baseUrl);
  let response: Response;
  try {
    response = await fetch(resolved);
  } catch (err) {
    throw new ModelLoadError(
      "FETCH_FAILED",
      `Network error fetching ${label} from ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
      label
    );
  }

  if (response.status === 404) {
    throw new ModelLoadError(
      "MODEL_NOT_FOUND",
      `${label} was not found at ${resolved} (HTTP 404).`,
      label
    );
  }
  if (!response.ok) {
    throw new ModelLoadError(
      "FETCH_FAILED",
      `Failed to fetch ${label} from ${resolved}: HTTP ${response.status}`,
      label
    );
  }

  const buf = await response.arrayBuffer();
  return new Uint8Array(buf);
}

export async function fetchManifest(
  manifestUrl = "/models/manifest.json",
  baseUrl?: string
): Promise<ModelManifest> {
  const resolved = resolveArtifactUrl(manifestUrl, baseUrl);
  let response: Response;
  try {
    response = await fetch(resolved);
  } catch (err) {
    throw new ModelLoadError(
      "MANIFEST_FETCH_FAILED",
      `Network error fetching model manifest from ${resolved}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!response.ok) {
    throw new ModelLoadError(
      "MANIFEST_FETCH_FAILED",
      `Failed to fetch model manifest from ${resolved}: HTTP ${response.status}`
    );
  }

  const parsed = (await response.json()) as Partial<ModelManifest>;
  if (
    !parsed ||
    !parsed.artifacts?.detector?.url ||
    !parsed.artifacts?.rec_v6?.url ||
    !parsed.artifacts?.vocab_v3?.url ||
    !parsed.contracts?.detector ||
    !parsed.contracts?.recognizer
  ) {
    throw new ModelLoadError(
      "MANIFEST_INVALID",
      "Model manifest is missing required contracts or artifact metadata."
    );
  }
  return parsed as ModelManifest;
}

export function buildIdToToken(vocabMap: Record<string, number>): string[] {
  let maxId = -1;
  for (const id of Object.values(vocabMap)) {
    if (!Number.isInteger(id) || id < 0) {
      throw new ModelLoadError("VOCAB_INVALID", `Invalid vocab token ID: ${id}`);
    }
    if (id > maxId) maxId = id;
  }
  const idToToken = new Array<string>(maxId + 1).fill("");
  for (const [token, id] of Object.entries(vocabMap)) {
    idToToken[id] = token;
  }
  return idToToken;
}

export async function fetchAndVerifyVocab(
  manifest: ModelManifest,
  baseUrl?: string
): Promise<string[]> {
  const artifact = manifest.artifacts.vocab_v3;
  const bytes = await fetchArrayBuffer(artifact.url, artifact.file, baseUrl);
  await verifySha256(bytes, artifact.sha256, artifact.file);
  const text = new TextDecoder("utf-8").decode(bytes);
  const parsed = JSON.parse(text) as Record<string, number>;
  return buildIdToToken(parsed);
}

export async function fetchAndVerifyDetectorModel(
  manifest: ModelManifest,
  baseUrl?: string
): Promise<Uint8Array> {
  const artifact = manifest.artifacts.detector;
  const bytes = await fetchArrayBuffer(artifact.url, artifact.file, baseUrl);
  await verifySha256(bytes, artifact.sha256, artifact.file);
  return bytes;
}

export interface LoadedRecognizerModel {
  bytes: Uint8Array;
  isCustom: boolean;
  warning?: string;
}

export async function loadRecognizerModel(
  manifest: ModelManifest,
  overrideBuffer?: ArrayBuffer | Uint8Array,
  baseUrl?: string
): Promise<LoadedRecognizerModel> {
  const artifact = manifest.artifacts.rec_v6;

  if (overrideBuffer !== undefined) {
    const bytes =
      overrideBuffer instanceof Uint8Array
        ? overrideBuffer
        : new Uint8Array(overrideBuffer);
    const actualSha = await computeSha256Hex(bytes);
    if (actualSha.toLowerCase() === artifact.sha256.toLowerCase()) {
      return { bytes, isCustom: false };
    }
    return {
      bytes,
      isCustom: true,
      warning: `User-supplied rec_v6.onnx SHA-256 (${actualSha.slice(0, 12)}...) differs from manifest (${artifact.sha256.slice(0, 12)}...). Proceeding with custom model.`,
    };
  }

  const bytes = await fetchArrayBuffer(artifact.url, artifact.file, baseUrl);
  await verifySha256(bytes, artifact.sha256, artifact.file);
  return { bytes, isCustom: false };
}
