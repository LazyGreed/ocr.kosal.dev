import fs from "node:fs";
import zlib from "node:zlib";

export interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Minimal synchronous PNG decoder for Node unit/parity tests (no external deps).
 * Supports 8-bit grayscale (0), RGB (2), indexed palette (3), gray+alpha (4), RGBA (6).
 */
export function decodePngFile(filePath: string): DecodedPng {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) {
      throw new Error(`Invalid PNG signature in ${filePath}`);
    }
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;

    if (type === "IHDR") {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      const interlace = buf[dataStart + 12];
      if (bitDepth !== 8 || interlace !== 0) {
        throw new Error(
          `Unsupported PNG format (bitDepth=${bitDepth}, interlace=${interlace}) in ${filePath}`
        );
      }
    } else if (type === "PLTE") {
      palette = new Uint8Array(buf.subarray(dataStart, dataEnd));
    } else if (type === "tRNS") {
      trns = new Uint8Array(buf.subarray(dataStart, dataEnd));
    } else if (type === "IDAT") {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }

    offset = dataEnd + 4; // skip CRC
  }

  const channelsMap: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsMap[colorType];
  if (!channels) {
    throw new Error(`Unsupported PNG colorType=${colorType} in ${filePath}`);
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const rowBytes = width * channels;
  const raw = new Uint8Array(height * rowBytes);

  for (let y = 0; y < height; y++) {
    const srcRow = y * (rowBytes + 1);
    const filter = inflated[srcRow];
    const dstRow = y * rowBytes;
    const prevRow = (y - 1) * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const filtByte = inflated[srcRow + 1 + x];
      const left = x >= channels ? raw[dstRow + x - channels] : 0;
      const up = y > 0 ? raw[prevRow + x] : 0;
      const upLeft = y > 0 && x >= channels ? raw[prevRow + x - channels] : 0;

      let recon = filtByte;
      if (filter === 1) recon = (filtByte + left) & 0xff;
      else if (filter === 2) recon = (filtByte + up) & 0xff;
      else if (filter === 3) recon = (filtByte + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (filtByte + paethPredictor(left, up, upLeft)) & 0xff;
      else if (filter !== 0) {
        throw new Error(`Unsupported PNG filter ${filter} in ${filePath}`);
      }
      raw[dstRow + x] = recon;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const totalPixels = width * height;

  if (colorType === 6) {
    rgba.set(raw);
  } else if (colorType === 2) {
    for (let i = 0, s = 0, d = 0; i < totalPixels; i++, s += 3, d += 4) {
      rgba[d] = raw[s];
      rgba[d + 1] = raw[s + 1];
      rgba[d + 2] = raw[s + 2];
      rgba[d + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let i = 0, d = 0; i < totalPixels; i++, d += 4) {
      const g = raw[i];
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let i = 0, s = 0, d = 0; i < totalPixels; i++, s += 2, d += 4) {
      const g = raw[s];
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = raw[s + 1];
    }
  } else if (colorType === 3 && palette) {
    for (let i = 0, d = 0; i < totalPixels; i++, d += 4) {
      const idx = raw[i];
      rgba[d] = palette[idx * 3];
      rgba[d + 1] = palette[idx * 3 + 1];
      rgba[d + 2] = palette[idx * 3 + 2];
      rgba[d + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }

  return { width, height, rgba };
}
