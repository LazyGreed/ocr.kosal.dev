#!/usr/bin/env python3
"""Copy real fixtures, generate synthetic OCR & format fixtures, and dump PyTorch vs ONNX parity golden data."""

from __future__ import annotations

import os

os.environ.setdefault("OMP_NUM_THREADS", "4")
os.environ.setdefault("MKL_NUM_THREADS", "4")

import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
from typing import Any

UPSTREAM_ROOT = Path(os.environ.get("FINTECH_OCR_ROOT", "/home/k/OCR/fintech-ocr"))
if str(UPSTREAM_ROOT) not in sys.path:
    sys.path.insert(0, str(UPSTREAM_ROOT))

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import pillow_heif
import torch

from fintech_ocr.inference.core import OCR
from fintech_ocr.inference.detector_backends import (
    OnnxDBDetector,
    _unclip_polygon,
    sort_boxes_reading_order,
)
from fintech_ocr.inference.onnx_runtime import OnnxOCR
from fintech_ocr.recognition.khnormal import khnormal, normalize as kh_normalize

REPO_ROOT = Path(__file__).resolve().parents[2]
REAL_DIR = REPO_ROOT / "tests" / "fixtures" / "real"
GEN_DIR = REPO_ROOT / "tests" / "fixtures" / "generated"
GOLDEN_PATH = REPO_ROOT / "tests" / "fixtures" / "parity-golden.json"

UPSTREAM_FIXTURES_DIR = UPSTREAM_ROOT / "tests" / "service" / "load" / "fixtures"
REC_CHECKPOINT = UPSTREAM_ROOT / "models" / "rec" / "v6" / "model.safetensors"
REC_ONNX = REPO_ROOT / "public" / "models" / "rec_v6.onnx"
REC_VOCAB = REPO_ROOT / "public" / "models" / "vocab_v3.json"
DET_ONNX = REPO_ROOT / "public" / "models" / "detector.onnx"

KHMER_FONT_PATH = UPSTREAM_ROOT / "fonts" / "khmer" / "KhmerOS.ttf"
if not KHMER_FONT_PATH.exists():
    KHMER_FONT_PATH = Path("/usr/share/fonts/noto/NotoSansKhmer-Regular.ttf")

LATIN_FONT_PATH = Path("/usr/share/fonts/noto/NotoSans-Regular.ttf")
if not LATIN_FONT_PATH.exists():
    LATIN_FONT_PATH = Path("/usr/share/fonts/TTF/DejaVuSans.ttf")


def sanitize_upstream_path(path: Path | str, upstream_root: Path = UPSTREAM_ROOT) -> str:
    resolved = Path(path).resolve()
    root = upstream_root.resolve()
    try:
        rel = resolved.relative_to(root)
        return f"fintech-ocr/{rel.as_posix()}"
    except ValueError:
        return Path(path).name


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def load_font(path: Path, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(path), size=size)


def render_line_image(
    text: str,
    *,
    font_path: Path,
    font_size: int = 34,
    padding_x: int = 20,
    padding_y: int = 12,
    bg_color: tuple[int, int, int] = (255, 255, 255),
    fg_color: tuple[int, int, int] = (18, 20, 22),
    target_height: int | None = None,
    min_width: int | None = None,
) -> Image.Image:
    font = load_font(font_path, font_size)
    probe = Image.new("RGB", (16, 16), bg_color)
    draw = ImageDraw.Draw(probe)
    bbox = draw.textbbox((0, 0), text, font=font)
    text_w = max(1, int(bbox[2] - bbox[0]))
    text_h = max(1, int(bbox[3] - bbox[1]))

    width = max(text_w + padding_x * 2, min_width or 0)
    height = target_height if target_height is not None else (text_h + padding_y * 2)

    img = Image.new("RGB", (width, height), bg_color)
    draw = ImageDraw.Draw(img)
    x = padding_x - int(bbox[0])
    y = (height - text_h) // 2 - int(bbox[1])
    draw.text((x, y), text, font=font, fill=fg_color)
    return img


def render_mixed_line(
    segments: list[tuple[str, Path]],
    *,
    font_size: int = 32,
    padding_x: int = 20,
    target_height: int = 64,
    bg_color: tuple[int, int, int] = (255, 255, 255),
    fg_color: tuple[int, int, int] = (18, 20, 22),
    min_width: int | None = None,
) -> Image.Image:
    probe = Image.new("RGB", (16, 16), bg_color)
    draw = ImageDraw.Draw(probe)
    measured: list[tuple[str, ImageFont.FreeTypeFont, tuple[int, int, int, int], int]] = []
    total_w = 0
    max_ascent_h = 0
    for seg_text, fpath in segments:
        font = load_font(fpath, font_size)
        bbox = draw.textbbox((0, 0), seg_text, font=font)
        adv = int(round(draw.textlength(seg_text, font=font)))
        measured.append((seg_text, font, bbox, adv))
        total_w += adv
        max_ascent_h = max(max_ascent_h, int(bbox[3] - bbox[1]))

    width = max(total_w + padding_x * 2, min_width or 0)
    img = Image.new("RGB", (width, target_height), bg_color)
    draw = ImageDraw.Draw(img)
    cursor_x = padding_x
    baseline_y = max(4, (target_height - max_ascent_h) // 2)
    for seg_text, font, bbox, adv in measured:
        draw.text((cursor_x, baseline_y - int(bbox[1]) // 2), seg_text, font=font, fill=fg_color)
        cursor_x += adv
    return img


def copy_real_fixtures() -> list[Path]:
    REAL_DIR.mkdir(parents=True, exist_ok=True)
    copied: list[Path] = []
    for name in ("khmer-page.png", "khmer-dense.png", "khmer-two-pages.pdf"):
        src = UPSTREAM_FIXTURES_DIR / name
        if not src.is_file():
            raise FileNotFoundError(f"Missing real fixture: {src}")
        dst = REAL_DIR / name
        shutil.copy2(src, dst)
        copied.append(dst)
    return copied


def build_minimal_digital_pdf(lines: list[str]) -> bytes:
    """Create a minimal valid PDF 1.4 with embedded Helvetica text operators."""
    content_parts = ["BT", "/F1 16 Tf", "50 740 Td", "22 TL"]
    for idx, line in enumerate(lines):
        escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        if idx == 0:
            content_parts.append(f"({escaped}) Tj")
        else:
            content_parts.append(f"T* ({escaped}) Tj")
    content_parts.append("ET")
    stream = "\n".join(content_parts).encode("latin-1")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        (
            f"5 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream\nendobj\n"
        ),
    ]
    return assemble_pdf(objects)


def build_minimal_scanned_pdf(img: Image.Image) -> bytes:
    """Create a minimal valid PDF 1.4 containing only a JPEG image XObject (no text operators)."""
    rgb = img.convert("RGB")
    buf = io.BytesIO()
    rgb.save(buf, format="JPEG", quality=92)
    jpeg_bytes = buf.getvalue()
    iw, ih = rgb.size

    content = f"q\n{iw} 0 0 {ih} 40 620 cm\n/Im0 Do\nQ\n".encode("ascii")
    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            b"/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
        ),
        (
            f"4 0 obj\n<< /Type /XObject /Subtype /Image /Width {iw} /Height {ih} "
            f"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode "
            f"/Length {len(jpeg_bytes)} >>\nstream\n".encode("ascii")
            + jpeg_bytes
            + b"\nendstream\nendobj\n"
        ),
        (
            f"5 0 obj\n<< /Length {len(content)} >>\nstream\n".encode("ascii")
            + content
            + b"\nendstream\nendobj\n"
        ),
    ]
    return assemble_pdf(objects)


def assemble_pdf(objects: list[bytes]) -> bytes:
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    out.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(out)


def generate_all_fixtures() -> tuple[list[Path], list[Path], list[Path]]:
    GEN_DIR.mkdir(parents=True, exist_ok=True)
    single_line_paths: list[Path] = []
    document_paths: list[Path] = []
    format_paths: list[Path] = []

    # 1. Single-line OCR fixtures
    line_khmer = render_line_image(
        "ព្រះរាជាណាចក្រកម្ពុជា",
        font_path=KHMER_FONT_PATH,
        font_size=34,
        target_height=64,
    )
    p = GEN_DIR / "line-khmer.png"
    line_khmer.save(p)
    single_line_paths.append(p)

    line_english = render_line_image(
        "Invoice #2026-0419 Total: $1,280.50 USD",
        font_path=LATIN_FONT_PATH,
        font_size=32,
        target_height=64,
    )
    p = GEN_DIR / "line-english.png"
    line_english.save(p)
    single_line_paths.append(p)

    line_mixed = render_mixed_line(
        [
            ("លេខវិក្កយបត្រ ", KHMER_FONT_PATH),
            ("INV-2026-0088 ", LATIN_FONT_PATH),
            ("ចំនួនទឹកប្រាក់ ", KHMER_FONT_PATH),
            ("$450.00", LATIN_FONT_PATH),
        ],
        font_size=30,
        target_height=64,
    )
    p = GEN_DIR / "line-mixed.png"
    line_mixed.save(p)
    single_line_paths.append(p)

    line_stacked = render_line_image(
        "ស្ត្រីខ្មែរ គ្រឹះស្ថានហិរញ្ញវត្ថុ ប្រព័ន្ធបច្ចេកវិទ្យា",
        font_path=KHMER_FONT_PATH,
        font_size=30,
        target_height=64,
    )
    p = GEN_DIR / "line-khmer-stacked.png"
    line_stacked.save(p)
    single_line_paths.append(p)

    overlong_1600_text = (
        "BANK STATEMENT 2026-12-02 REF #A9948210045 - "
        "Customer Account Balance $98,765.43 USD - "
        "Phnom Penh Branch Settlement Verified OK"
    )
    line_1600 = render_line_image(
        overlong_1600_text,
        font_path=LATIN_FONT_PATH,
        font_size=28,
        target_height=64,
        min_width=1600,
    )
    if line_1600.width < 1600:
        canvas = Image.new("RGB", (1600, 64), (255, 255, 255))
        canvas.paste(line_1600, (0, 0))
        line_1600 = canvas
    p = GEN_DIR / "line-overlong-1600.png"
    line_1600.save(p)
    single_line_paths.append(p)

    overlong_4400_text = " ".join(
        [
            f"ENTRY {i:02d}: REF-2026-{1000 + i} AMOUNT ${120 + i * 7}.50 USD"
            for i in range(1, 7)
        ]
    )
    line_4400 = render_line_image(
        overlong_4400_text,
        font_path=LATIN_FONT_PATH,
        font_size=28,
        target_height=64,
        min_width=4400,
    )
    if line_4400.width < 4400:
        canvas = Image.new("RGB", (4400, 64), (255, 255, 255))
        canvas.paste(line_4400, (0, 0))
        line_4400 = canvas
    p = GEN_DIR / "line-overlong-4400.png"
    line_4400.save(p)
    single_line_paths.append(p)

    line_dark = render_line_image(
        "Dark Mode Receipt #4021",
        font_path=LATIN_FONT_PATH,
        font_size=32,
        target_height=64,
        bg_color=(18, 20, 24),
        fg_color=(244, 244, 238),
    )
    p = GEN_DIR / "line-dark-bg.png"
    line_dark.save(p)
    single_line_paths.append(p)

    line_lowres = render_line_image(
        "LOWRES 24PX OCR",
        font_path=LATIN_FONT_PATH,
        font_size=14,
        padding_x=10,
        padding_y=3,
        target_height=24,
    )
    p = GEN_DIR / "line-lowres.png"
    line_lowres.save(p)
    single_line_paths.append(p)

    base_rot = render_line_image(
        "Rotated Check #88412",
        font_path=LATIN_FONT_PATH,
        font_size=30,
        padding_x=28,
        padding_y=24,
        target_height=96,
    )
    line_rot = base_rot.rotate(5, resample=Image.Resampling.BICUBIC, expand=True, fillcolor=(255, 255, 255))
    p = GEN_DIR / "line-rotated-5deg.png"
    line_rot.save(p)
    single_line_paths.append(p)

    # 2. Full-page synthetic PNG
    page = Image.new("RGB", (920, 420), (255, 255, 255))
    page_lines = [
        render_line_image("ព្រះរាជាណាចក្រកម្ពុជា", font_path=KHMER_FONT_PATH, font_size=32, target_height=64),
        render_line_image("National Bank Payment Receipt 2026", font_path=LATIN_FONT_PATH, font_size=30, target_height=64),
        render_mixed_line(
            [("គណនី ", KHMER_FONT_PATH), ("ACC-884021 ", LATIN_FONT_PATH), ("សមតុល្យ $1,500.00", KHMER_FONT_PATH)],
            font_size=28,
            target_height=64,
        ),
        render_line_image("ស្ត្រីខ្មែរ គ្រឹះស្ថានហិរញ្ញវត្ថុ", font_path=KHMER_FONT_PATH, font_size=30, target_height=64),
    ]
    y_cursor = 36
    for line_img in page_lines:
        page.paste(line_img, (48, y_cursor))
        y_cursor += 90
    p = GEN_DIR / "page-mixed.png"
    page.save(p)
    document_paths.append(p)

    # 3. Format test fixtures
    base_fmt = render_line_image(
        "FORMAT FIXTURE OK 2026",
        font_path=LATIN_FONT_PATH,
        font_size=28,
        target_height=72,
    )
    for name, fmt, save_kwargs in (
        ("sample.jpg", "JPEG", {"quality": 92}),
        ("sample.png", "PNG", {}),
        ("sample.webp", "WEBP", {"quality": 92}),
        ("sample.bmp", "BMP", {}),
        ("sample.gif", "GIF", {}),
        ("sample.avif", "AVIF", {"quality": 85}),
        ("sample.tiff", "TIFF", {}),
    ):
        out = GEN_DIR / name
        base_fmt.save(out, format=fmt, **save_kwargs)
        format_paths.append(out)

    # Animated GIF (3 frames)
    gif_frames = [
        render_line_image(label, font_path=LATIN_FONT_PATH, font_size=28, target_height=72, min_width=360)
        for label in ("FRAME 1 ALPHA", "FRAME 2 BETA", "FRAME 3 GAMMA")
    ]
    anim_gif = GEN_DIR / "animated.gif"
    gif_frames[0].save(
        anim_gif,
        format="GIF",
        save_all=True,
        append_images=gif_frames[1:],
        duration=200,
        loop=0,
    )
    format_paths.append(anim_gif)

    # Multipage TIFF (2 pages)
    tiff_pages = [
        render_line_image("TIFF PAGE ONE", font_path=LATIN_FONT_PATH, font_size=28, target_height=72, min_width=340),
        render_line_image("TIFF PAGE TWO", font_path=LATIN_FONT_PATH, font_size=28, target_height=72, min_width=340),
    ]
    multi_tiff = GEN_DIR / "multipage.tiff"
    tiff_pages[0].save(
        multi_tiff,
        format="TIFF",
        save_all=True,
        append_images=tiff_pages[1:],
    )
    format_paths.append(multi_tiff)

    # HEIC via pillow_heif
    heic_path = GEN_DIR / "sample.heic"
    heif_file = pillow_heif.from_pillow(base_fmt)
    heif_file.save(str(heic_path), quality=90)
    format_paths.append(heic_path)

    # Clean SVG
    clean_svg = GEN_DIR / "sample.svg"
    clean_svg.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="96" viewBox="0 0 520 96">\n'
        '  <rect width="520" height="96" fill="#ffffff" />\n'
        '  <text x="24" y="58" font-family="sans-serif" font-size="28" fill="#111111">CLEAN SVG VECTOR 2026</text>\n'
        "</svg>\n",
        encoding="utf-8",
    )
    format_paths.append(clean_svg)

    # XSS SVG
    xss_svg = GEN_DIR / "xss-attack.svg"
    xss_svg.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="520" height="120" onload="alert(\'xss\')">\n'
        '  <rect width="520" height="120" fill="#ffffff" />\n'
        '  <script>alert("xss-script")</script>\n'
        '  <foreignObject x="10" y="10" width="200" height="40"><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)" /></body></foreignObject>\n'
        '  <image href="https://evil.example/tracker.png" x="0" y="0" width="10" height="10" />\n'
        '  <text x="24" y="84" font-family="sans-serif" font-size="24" fill="#111111">SVG SANITIZER TEST</text>\n'
        "</svg>\n",
        encoding="utf-8",
    )
    format_paths.append(xss_svg)

    # Digital PDF
    digital_pdf = GEN_DIR / "digital.pdf"
    digital_pdf.write_bytes(
        build_minimal_digital_pdf(
            ["Digital PDF Embedded Text 2026", "Line Two Verification"]
        )
    )
    format_paths.append(digital_pdf)

    # Scanned PDF (image-only)
    scanned_img = render_line_image(
        "SCANNED PDF IMAGE OCR 2026",
        font_path=LATIN_FONT_PATH,
        font_size=28,
        target_height=80,
    )
    scanned_pdf = GEN_DIR / "scanned.pdf"
    scanned_pdf.write_bytes(build_minimal_scanned_pdf(scanned_img))
    format_paths.append(scanned_pdf)

    # Encrypted PDF (password: ocr-test-pass)
    encrypted_pdf = GEN_DIR / "encrypted.pdf"
    subprocess.run(
        [
            "gs",
            "-q",
            "-dNOPAUSE",
            "-dBATCH",
            "-sDEVICE=pdfwrite",
            "-sOwnerPassword=ocr-test-pass",
            "-sUserPassword=ocr-test-pass",
            f"-sOutputFile={encrypted_pdf}",
            str(digital_pdf),
        ],
        check=True,
    )
    format_paths.append(encrypted_pdf)

    # Malformed PDF
    malformed_pdf = GEN_DIR / "malformed.pdf"
    malformed_pdf.write_bytes(b"%PDF-1.4\n1 0 obj\n<< /Broken /EOF\n")
    format_paths.append(malformed_pdf)

    return single_line_paths, document_paths, format_paths


def inspect_detector_steps(detector: OnnxDBDetector, image_path: Path) -> dict[str, Any]:
    pil_image = Image.open(str(image_path)).convert("RGB")
    rgb_arr = np.asarray(pil_image)
    h, w = rgb_arr.shape[:2]

    scale = min(detector.max_side / max(h, w), 1.0)
    new_h = max(32, round(h * scale / 32) * 32)
    new_w = max(32, round(w * scale / 32) * 32)
    resized = cv2.resize(rgb_arr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)

    det_tensor = resized.astype(np.float32) / 255.0
    det_tensor = (np.transpose(det_tensor, (2, 0, 1)) - detector.mean) / detector.std
    det_tensor = np.expand_dims(det_tensor, axis=0)

    det_out_tensor = detector.session.run(
        [detector.output_name], {detector.input_name: det_tensor}
    )[0]
    prob_map = np.asarray(det_out_tensor)[0, 0]

    bitmap = (prob_map > detector.thresh).astype(np.uint8)
    contours, _ = cv2.findContours(bitmap, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)

    scale_h = h / float(new_h)
    scale_w = w / float(new_w)
    boxes_before_unclip: list[dict[str, Any]] = []
    boxes_after_unclip: list[list[int]] = []
    parsed_boxes: list[tuple[int, int, int, int]] = []

    for contour in contours:
        x_min = int(np.min(contour[:, :, 0]))
        y_min = int(np.min(contour[:, :, 1]))
        x_max = int(np.max(contour[:, :, 0]))
        y_max = int(np.max(contour[:, :, 1]))
        box_w = x_max - x_min
        box_h = y_max - y_min
        if min(box_w, box_h) < detector.min_size:
            continue

        mask = np.zeros((box_h + 1, box_w + 1), dtype=np.uint8)
        cv2.drawContours(mask, [contour], -1, (255,), -1, offset=(-x_min, -y_min))
        prob_roi = prob_map[y_min : y_max + 1, x_min : x_max + 1]
        score = float(cv2.mean(prob_roi, mask=mask)[0])
        if score < detector.box_thresh:
            continue

        boxes_before_unclip.append(
            {
                "resized_xywh": [x_min, y_min, box_w, box_h],
                "score": score,
                "contour_points": int(len(contour)),
            }
        )
        box = _unclip_polygon(contour, detector.unclip_ratio, scale_w, scale_h, w, h)
        if box is not None:
            boxes_after_unclip.append(list(box))
            parsed_boxes.append(box)

    sorted_boxes = [list(b) for b in sort_boxes_reading_order(parsed_boxes)]
    return {
        "original_size": [int(w), int(h)],
        "resized_dims": [int(new_w), int(new_h)],
        "scale_w": float(scale_w),
        "scale_h": float(scale_h),
        "raw_contours_count": int(len(contours)),
        "boxes_before_unclip": boxes_before_unclip,
        "boxes_after_unclip": boxes_after_unclip,
        "sorted_boxes": sorted_boxes,
    }


def serialize_doc_result(res) -> dict[str, Any]:
    return {
        "text": res.text,
        "confidence": float(res.confidence),
        "boxes": [list(b) for b in res.boxes],
        "lines": [
            {
                "box": list(line.box),
                "text": line.text,
                "confidence": float(line.confidence),
            }
            for line in res.lines
        ],
    }


def build_khnormal_vectors() -> list[dict[str, str]]:
    samples = [
        "ព្រះរាជាណាចក្រកម្ពុជា",
        "ស្ត្រីខ្មែរ",
        "គ្រឹះស្ថានហិរញ្ញវត្ថុ",
        "ប្រព័ន្ធបច្ចេកវិទ្យា",
        "ខ្ញុំទៅផ្សារ",
        # Reordered coeng / vowel / register shifter / diacritic variants
        "\u1780\u17c1\u17d2\u179a",  # vowel before coeng -> coeng before vowel
        "\u179f\u17d2\u178f\u17d2\u179a\u17b8",  # double coeng + vowel
        "\u1780\u17c9\u17b7",  # shifter + vowel -> shifter + vowel canonical
        "\u1780\u17b8\u17c9",  # vowel before shifter
        "\u1780\u17c6\u17b6",  # nikahit + aa
        "\u1780\u17b6\u17c6",  # aa + nikahit
        "\u1794\u17c9\u17bb\u1793\u17d2\u178f\u17c2",
        "\u17a2\u17d2\u1793\u1780\u179f\u17b7\u1780\u17d2\u179f\u17b6",
        "\u1798\u17d2\u178a\u17b6\u1799\u1780\u17d2\u1798\u17c1\u1784",
        "\u17d4\u17d2\u17e1\u17e5",  # lunar date ligature
        "Invoice INV-2026 \u179b\u17c1\u1781 ១២៣៤",
        "  \u1797\u17b6\u179f\u17b6\u200b\u1781\u17d2\u1798\u17c2\u179a  ",  # zero-width space + padding
    ]
    return [
        {
            "input": s,
            "khnormal": khnormal(s),
            "normalize": kh_normalize(s),
        }
        for s in samples
    ]


def main() -> int:
    torch.set_num_threads(4)
    real_paths = copy_real_fixtures()
    single_line_paths, generated_doc_paths, format_paths = generate_all_fixtures()

    real_doc_paths = [p for p in real_paths if p.suffix.lower() == ".png"]
    all_doc_paths = real_doc_paths + generated_doc_paths

    pt_ocr = OCR(
        model_path=str(REC_CHECKPOINT),
        device="cpu",
        decode_method="greedy",
        use_fp16=False,
    )
    onnx_ocr = OnnxOCR(
        onnx_path=REC_ONNX,
        vocab_path=REC_VOCAB,
        device="cpu",
        decode_method="greedy",
    )
    if getattr(onnx_ocr, "config_source", None) != "sidecar":
        raise RuntimeError(
            f"Expected OnnxOCR config_source='sidecar', got {getattr(onnx_ocr, 'config_source', None)!r}"
        )

    detector = OnnxDBDetector(
        model_path=DET_ONNX,
        device="cpu",
        thresh=0.3,
        box_thresh=0.5,
        unclip_ratio=3.0,
    )

    line_results: dict[str, Any] = {}
    for path in single_line_paths:
        rel = str(path.relative_to(REPO_ROOT))
        with Image.open(path) as img:
            pt_text, pt_conf = pt_ocr.recognize_line_image(img, decode_method="greedy")
            onnx_text, onnx_conf, scaled_w, tile_count = onnx_ocr.recognize_line(
                img, decode_method="greedy"
            )
            w, h = img.size
        line_results[rel] = {
            "size": [w, h],
            "sha256": sha256_file(path),
            "scaled_width_at_h64": int(scaled_w),
            "tile_count": int(tile_count),
            "pytorch": {"text": pt_text, "confidence": float(pt_conf)},
            "onnx": {"text": onnx_text, "confidence": float(onnx_conf)},
            "exact_text_match": pt_text == onnx_text,
        }
        print(
            f"Line {path.name}: match={pt_text == onnx_text} tiles={tile_count} "
            f"pt={pt_text!r} onnx={onnx_text!r}"
        )

    doc_results: dict[str, Any] = {}
    for path in all_doc_paths:
        rel = str(path.relative_to(REPO_ROOT))
        det_steps = inspect_detector_steps(detector, path)
        with Image.open(path) as img:
            pt_doc = pt_ocr.recognize_document_image(
                img,
                detector=detector,
                decode_method="greedy",
                rec_batch_size=1,
            )
            onnx_doc = onnx_ocr.recognize_document_image(
                img,
                detector=detector,
                decode_method="greedy",
                rec_batch_size=1,
            )
        doc_results[rel] = {
            "sha256": sha256_file(path),
            "detector_intermediate": det_steps,
            "pytorch": serialize_doc_result(pt_doc),
            "onnx": serialize_doc_result(onnx_doc),
            "exact_text_match": pt_doc.text == onnx_doc.text,
            "line_count_match": len(pt_doc.lines) == len(onnx_doc.lines),
        }
        print(
            f"Doc {path.name}: lines={len(onnx_doc.lines)} match={pt_doc.text == onnx_doc.text} "
            f"resized={det_steps['resized_dims']}"
        )

    format_inventory = {}
    for path in [*real_paths, *format_paths]:
        rel = str(path.relative_to(REPO_ROOT))
        format_inventory[rel] = {
            "bytes": path.stat().st_size,
            "sha256": sha256_file(path),
        }

    golden = {
        "schema_version": 1,
        "rec_checkpoint": sanitize_upstream_path(REC_CHECKPOINT),
        "rec_onnx": str(REC_ONNX.relative_to(REPO_ROOT)),
        "detector_onnx": str(DET_ONNX.relative_to(REPO_ROOT)),
        "detector_params": {
            "thresh": float(detector.thresh),
            "box_thresh": float(detector.box_thresh),
            "unclip_ratio": float(detector.unclip_ratio),
            "max_side": int(detector.max_side),
            "min_size": int(detector.min_size),
            "mean": [float(v) for v in detector.mean.flatten()],
            "std": [float(v) for v in detector.std.flatten()],
        },
        "single_line_ocr": line_results,
        "document_ocr": doc_results,
        "khnormal_vectors": build_khnormal_vectors(),
        "format_fixtures": format_inventory,
    }

    GOLDEN_PATH.write_text(
        json.dumps(golden, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"Wrote golden parity fixtures: {GOLDEN_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
