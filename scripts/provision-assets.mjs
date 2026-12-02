import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const NODE_MODULES = path.join(ROOT, "node_modules");
const PUBLIC_DIR = path.join(ROOT, "public");

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyFileDeterministic(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source asset: ${src}`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function copyDirFiltered(srcDir, destDir, predicate) {
  if (!fs.existsSync(srcDir)) {
    throw new Error(`Missing source directory: ${srcDir}`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const copied = [];
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copied.push(...copyDirFiltered(srcPath, destPath, predicate));
    } else if (entry.isFile() && (!predicate || predicate(entry.name, srcPath))) {
      fs.copyFileSync(srcPath, destPath);
      copied.push(destPath);
    }
  }
  return copied;
}

function provisionFonts() {
  const fontsOutDir = path.join(PUBLIC_DIR, "fonts");
  resetDir(fontsOutDir);

  const specs = [
    {
      pkg: "@fontsource/instrument-sans",
      slug: "instrument-sans",
      family: "Instrument Sans",
      subsets: new Set(["latin"]),
      weights: new Set(["400", "500", "600", "700"]),
      styles: new Set(["normal", "italic"]),
    },
    {
      pkg: "@fontsource/instrument-serif",
      slug: "instrument-serif",
      family: "Instrument Serif",
      subsets: new Set(["latin"]),
      weights: new Set(["400"]),
      styles: new Set(["normal", "italic"]),
    },
    {
      pkg: "@fontsource/ibm-plex-mono",
      slug: "ibm-plex-mono",
      family: "IBM Plex Mono",
      subsets: new Set(["latin"]),
      weights: new Set(["400", "500", "600", "700"]),
      styles: new Set(["normal", "italic"]),
    },
    {
      pkg: "@fontsource/noto-sans-khmer",
      slug: "noto-sans-khmer",
      family: "Noto Sans Khmer",
      subsets: new Set(["khmer", "latin"]),
      weights: new Set(["400", "500", "600", "700"]),
      styles: new Set(["normal"]),
    },
  ];

  const manifest = [];
  let totalFiles = 0;

  for (const spec of specs) {
    const pkgDir = path.join(NODE_MODULES, ...spec.pkg.split("/"));
    const filesDir = path.join(pkgDir, "files");
    const targetDir = path.join(fontsOutDir, spec.slug);
    fs.mkdirSync(targetDir, { recursive: true });

    const licenseSrc = path.join(pkgDir, "LICENSE");
    copyFileDeterministic(licenseSrc, path.join(targetDir, "LICENSE"));
    totalFiles += 1;

    const pattern = new RegExp(
      `^${spec.slug}-([a-z-]+)-(\\d+)-(normal|italic)\\.woff2$`
    );
    const faces = [];
    const entries = fs.readdirSync(filesDir).sort();
    for (const file of entries) {
      const match = file.match(pattern);
      if (!match) continue;
      const [, subset, weight, style] = match;
      if (!spec.subsets.has(subset) || !spec.weights.has(weight) || !spec.styles.has(style)) {
        continue;
      }
      copyFileDeterministic(path.join(filesDir, file), path.join(targetDir, file));
      totalFiles += 1;
      faces.push({
        subset,
        weight: Number(weight),
        style,
        url: `/fonts/${spec.slug}/${file}`,
      });
    }

    if (faces.length === 0) {
      throw new Error(`No WOFF2 font files matched for ${spec.pkg}`);
    }

    manifest.push({
      package: spec.pkg,
      family: spec.family,
      license: `/fonts/${spec.slug}/LICENSE`,
      faces,
    });
  }

  fs.writeFileSync(
    path.join(fontsOutDir, "fonts.json"),
    `${JSON.stringify({ generatedBy: "scripts/provision-assets.mjs", families: manifest }, null, 2)}\n`,
    "utf8"
  );
  return totalFiles + 1;
}

function provisionOrtRuntime() {
  const ortDist = path.join(NODE_MODULES, "onnxruntime-web", "dist");
  const ortOut = path.join(PUBLIC_DIR, "runtime", "ort");
  resetDir(ortOut);

  const copied = copyDirFiltered(ortDist, ortOut, (name) => {
    return /^ort-wasm-simd-threaded.*\.(wasm|mjs)$/.test(name);
  });

  const licenseSrc = path.join(NODE_MODULES, "onnxruntime-web", "LICENSE");
  if (fs.existsSync(licenseSrc)) {
    copyFileDeterministic(licenseSrc, path.join(ortOut, "LICENSE"));
    copied.push(path.join(ortOut, "LICENSE"));
  }

  if (copied.length < 2) {
    throw new Error("Expected onnxruntime-web WASM/MJS runtime files were not found.");
  }
  return copied.length;
}

function provisionPdfjsRuntime() {
  const pdfjsDir = path.join(NODE_MODULES, "pdfjs-dist");
  const pdfjsOut = path.join(PUBLIC_DIR, "runtime", "pdfjs");
  resetDir(pdfjsOut);

  let count = 0;
  copyFileDeterministic(
    path.join(pdfjsDir, "build", "pdf.worker.min.mjs"),
    path.join(pdfjsOut, "pdf.worker.min.mjs")
  );
  count += 1;

  const cmaps = copyDirFiltered(
    path.join(pdfjsDir, "cmaps"),
    path.join(pdfjsOut, "cmaps")
  );
  count += cmaps.length;

  const standardFonts = copyDirFiltered(
    path.join(pdfjsDir, "standard_fonts"),
    path.join(pdfjsOut, "standard_fonts")
  );
  count += standardFonts.length;

  const licenseSrc = path.join(pdfjsDir, "LICENSE");
  if (fs.existsSync(licenseSrc)) {
    copyFileDeterministic(licenseSrc, path.join(pdfjsOut, "LICENSE"));
    count += 1;
  }

  return count;
}

function provisionHeicRuntime() {
  const heicPkg = path.join(NODE_MODULES, "libheif-js");
  const heicWasmDir = path.join(heicPkg, "libheif-wasm");
  const heicOut = path.join(PUBLIC_DIR, "runtime", "heic");
  resetDir(heicOut);

  const files = [
    ["libheif.wasm", path.join(heicWasmDir, "libheif.wasm")],
    ["libheif.js", path.join(heicWasmDir, "libheif.js")],
    ["libheif-bundle.mjs", path.join(heicWasmDir, "libheif-bundle.mjs")],
    ["libheif.d.ts", path.join(heicWasmDir, "libheif.d.ts")],
    ["LICENSE", path.join(heicPkg, "LICENSE")],
  ];

  for (const [name, src] of files) {
    copyFileDeterministic(src, path.join(heicOut, name));
  }
  return files.length;
}

function main() {
  const fontCount = provisionFonts();
  const ortCount = provisionOrtRuntime();
  const pdfjsCount = provisionPdfjsRuntime();
  const heicCount = provisionHeicRuntime();
  console.log(
    `Provisioned self-hosted assets: fonts=${fontCount}, ort=${ortCount}, pdfjs=${pdfjsCount}, heic=${heicCount}`
  );
}

main();
