#!/usr/bin/env python3
"""Export fintech-ocr recognition v6 checkpoint to ONNX and package model manifest."""

from __future__ import annotations

import os

os.environ.setdefault("OMP_NUM_THREADS", "4")
os.environ.setdefault("MKL_NUM_THREADS", "4")

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil
import sys

UPSTREAM_ROOT = Path(os.environ.get("FINTECH_OCR_ROOT", "/home/k/OCR/fintech-ocr"))
if str(UPSTREAM_ROOT) not in sys.path:
    sys.path.insert(0, str(UPSTREAM_ROOT))

import numpy as np
import onnxruntime as ort
import torch

from fintech_ocr.cli.commands.export import export as ftc_export
from fintech_ocr.cli.commands.export import export_onnx as ftc_export_onnx
from fintech_ocr.cli.commands.export import export_support as ftc_export_support


REPO_ROOT = Path(__file__).resolve().parents[2]
MODELS_DIR = REPO_ROOT / "public" / "models"

SOURCE_REC_CHECKPOINT = UPSTREAM_ROOT / "models" / "rec" / "v6" / "model.safetensors"
SOURCE_REC_VOCAB = UPSTREAM_ROOT / "models" / "rec" / "v6" / "vocab_v3.json"
SOURCE_REC_META = UPSTREAM_ROOT / "models" / "rec" / "v6" / "model_meta.json"
SOURCE_DET_ONNX = UPSTREAM_ROOT / "fintech_ocr" / "detector" / "detector.onnx"
SOURCE_DET_META = UPSTREAM_ROOT / "models" / "detector_meta.json"

DEST_REC_ONNX = MODELS_DIR / "rec_v6.onnx"
DEST_DET_ONNX = MODELS_DIR / "detector.onnx"
DEST_VOCAB = MODELS_DIR / "vocab_v3.json"
DEST_REC_META = MODELS_DIR / "rec_v6_meta.json"
DEST_MANIFEST = MODELS_DIR / "manifest.json"

PARITY_WIDTHS = (256, 640, 1280)
PARITY_RTOL = 1e-3
PARITY_ATOL = 1e-4


def sanitize_upstream_path(path: Path | str, upstream_root: Path = UPSTREAM_ROOT) -> str:
    resolved = Path(path).resolve()
    root = upstream_root.resolve()
    try:
        rel = resolved.relative_to(root)
        return f"fintech-ocr/{rel.as_posix()}"
    except ValueError:
        return Path(path).name


def sha256_and_size(path: Path) -> tuple[str, int]:
    h = hashlib.sha256()
    total = 0
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
            total += len(chunk)
    return h.hexdigest(), total


def build_export_args(opset: int) -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    ftc_export.add_args(parser)
    return parser.parse_args(
        [
            "--model",
            str(SOURCE_REC_CHECKPOINT),
            "--output-dir",
            str(MODELS_DIR),
            "--device",
            "cpu",
            "--ort-device",
            "cpu",
            "--precision",
            "fp32",
            "--dynamic-width",
            "--opset",
            str(opset),
            "--input-name",
            "images",
            "--output-name",
            "logits",
            "--ort-intra-op-threads",
            "4",
            "--ort-inter-op-threads",
            "1",
        ]
    )


def verify_multi_width_parity(
    wrapper: torch.nn.Module,
    onnx_path: Path,
    *,
    channels: int,
    height: int,
) -> dict[str, dict[str, object]]:
    session_opts = ort.SessionOptions()
    session_opts.intra_op_num_threads = 4
    session_opts.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(onnx_path),
        sess_options=session_opts,
        providers=["CPUExecutionProvider"],
    )
    input_name = session.get_inputs()[0].name
    output_name = session.get_outputs()[0].name

    rng = np.random.default_rng(42)
    results: dict[str, dict[str, object]] = {}

    for width in PARITY_WIDTHS:
        arr = rng.standard_normal((1, channels, height, width), dtype=np.float32)
        tensor = torch.from_numpy(arr)
        with torch.inference_mode(), ftc_export_support._disable_mha_fastpath():
            torch_out = wrapper(tensor).detach().cpu().numpy()
        ort_out = np.asarray(session.run([output_name], {input_name: arr})[0])
        if torch_out.shape != ort_out.shape:
            raise RuntimeError(
                f"Shape mismatch at width={width}: torch={torch_out.shape}, ort={ort_out.shape}"
            )
        max_abs_diff = float(np.max(np.abs(torch_out - ort_out)))
        passed = bool(
            np.allclose(torch_out, ort_out, rtol=PARITY_RTOL, atol=PARITY_ATOL)
        )
        results[str(width)] = {
            "input_shape": [1, channels, height, width],
            "output_shape": list(ort_out.shape),
            "max_abs_diff": max_abs_diff,
            "rtol": PARITY_RTOL,
            "atol": PARITY_ATOL,
            "passed": passed,
        }
        if not passed:
            raise RuntimeError(
                f"PyTorch vs ONNX parity failed at width={width}: max_abs_diff={max_abs_diff:.6g}"
            )

    return results


def main() -> int:
    torch.set_num_threads(4)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    for src in (SOURCE_REC_CHECKPOINT, SOURCE_REC_VOCAB, SOURCE_REC_META, SOURCE_DET_ONNX):
        if not src.is_file():
            raise FileNotFoundError(f"Missing required upstream file: {src}")

    ftc_export._disable_tf32()
    base_args = build_export_args(opset=18)
    ocr, resolved_model_path, use_external_data = ftc_export._load_model_for_export(
        str(SOURCE_REC_CHECKPOINT), "cpu", base_args
    )
    height, width = ftc_export._resolve_export_shapes(base_args, ocr)
    channels = int(getattr(ocr.cfg, "IN_CHANNELS", 1))

    wrapper, dummy_input, dynamic_axes_arg = ftc_export._build_export_wrapper_and_input(
        ocr, base_args, "cpu", height, width
    )

    opset_used = None
    constant_folding = True
    export_notes: list[str] = []
    last_error: Exception | None = None

    for candidate_opset in (18, 21):
        args = build_export_args(opset=candidate_opset)
        try:
            if DEST_REC_ONNX.exists():
                DEST_REC_ONNX.unlink()
            constant_folding, export_notes = ftc_export._export_onnx_with_retry(
                wrapper,
                dummy_input,
                DEST_REC_ONNX,
                args,
                dynamic_axes_arg,
                use_external_data,
            )
            opset_used = candidate_opset
            break
        except Exception as exc:
            last_error = exc
            print(f"Export with opset={candidate_opset} failed: {exc}")

    if opset_used is None:
        raise RuntimeError(f"ONNX export failed for opsets 18 and 21: {last_error}")

    print(f"Exported {DEST_REC_ONNX} with opset={opset_used}")

    # Run upstream verification and multi-width parity check
    ok, verification = ftc_export._verify_onnx_export(
        wrapper, dummy_input, DEST_REC_ONNX, build_export_args(opset=opset_used), "cpu"
    )
    if not ok:
        raise RuntimeError(f"Upstream ONNX verification failed: {verification}")

    parity_results = verify_multi_width_parity(
        wrapper, DEST_REC_ONNX, channels=channels, height=height
    )
    for w_key, info in parity_results.items():
        print(
            f"Parity width={w_key}: output={info['output_shape']} max_abs_diff={info['max_abs_diff']:.6g} PASS"
        )

    # Copy redistributable & sidecar artifacts
    shutil.copy2(SOURCE_DET_ONNX, DEST_DET_ONNX)
    shutil.copy2(SOURCE_REC_VOCAB, DEST_VOCAB)
    shutil.copy2(SOURCE_REC_META, DEST_REC_META)

    # Smoke-test detector.onnx in CPUExecutionProvider
    det_session = ort.InferenceSession(
        str(DEST_DET_ONNX), providers=["CPUExecutionProvider"]
    )
    det_inputs = [
        {"name": i.name, "shape": [str(d) for d in i.shape], "type": i.type}
        for i in det_session.get_inputs()
    ]
    det_outputs = [
        {"name": o.name, "shape": [str(d) for d in o.shape], "type": o.type}
        for o in det_session.get_outputs()
    ]
    det_dummy = np.zeros((1, 3, 64, 64), dtype=np.float32)
    det_out = det_session.run([det_outputs[0]["name"]], {det_inputs[0]["name"]: det_dummy})[0]
    print(f"Detector smoke check: output shape={tuple(det_out.shape)}")

    det_meta = {}
    if SOURCE_DET_META.is_file():
        det_meta = json.loads(SOURCE_DET_META.read_text(encoding="utf-8")).get("config", {})

    rec_session = ort.InferenceSession(
        str(DEST_REC_ONNX), providers=["CPUExecutionProvider"]
    )
    rec_inputs = [
        {"name": i.name, "shape": [str(d) for d in i.shape], "type": i.type}
        for i in rec_session.get_inputs()
    ]
    rec_outputs = [
        {"name": o.name, "shape": [str(d) for d in o.shape], "type": o.type}
        for o in rec_session.get_outputs()
    ]

    artifacts = {}
    for key, path, redistributable, lic in (
        ("detector", DEST_DET_ONNX, True, "Apache-2.0"),
        ("rec_v6", DEST_REC_ONNX, True, "Apache-2.0"),
        ("vocab_v3", DEST_VOCAB, True, "project-vocab"),
        ("rec_v6_meta", DEST_REC_META, True, "project-metadata"),
    ):
        digest, size = sha256_and_size(path)
        artifacts[key] = {
            "file": path.name,
            "url": f"/models/{path.name}",
            "bytes": size,
            "sha256": digest,
            "redistributable": redistributable,
            "license": lic,
        }

    manifest = {
        "schema_version": 1,
        "bundle_version": "2026.12.02-v6",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source_checkpoint": sanitize_upstream_path(resolved_model_path),
        "licensing": {
            "detector": {
                "license": "Apache-2.0",
                "redistributable": True,
                "notice": "DBNet line detector from kiri-ocr (Apache-2.0).",
            },
            "rec_v6": {
                "license": "Apache-2.0",
                "redistributable": True,
                "notice": (
                    "FTC V6 recognizer weights (C4b+FTZ), trained on open fonts "
                    "and public data without citation requirement; distributed under Apache-2.0."
                ),
            },
        },
        "export": {
            "precision": "fp32",
            "opset": opset_used,
            "dynamic_width": True,
            "dynamic_batch": False,
            "constant_folding": constant_folding,
            "notes": export_notes,
            "upstream_verification": verification,
            "multi_width_parity": parity_results,
        },
        "contracts": {
            "detector": {
                "inputs": det_inputs,
                "outputs": det_outputs,
                "max_side_len": int(det_meta.get("max_side_len", 960)),
                "min_size": int(det_meta.get("min_size", 3)),
                "det_db_thresh": float(det_meta.get("det_db_thresh", 0.3)),
                "det_db_box_thresh": float(det_meta.get("det_db_box_thresh", 0.5)),
                "det_db_unclip_ratio": float(det_meta.get("det_db_unclip_ratio", 3.0)),
                "mean": list(det_meta.get("mean", [0.485, 0.456, 0.406])),
                "std": list(det_meta.get("std", [0.229, 0.224, 0.225])),
                "channel_order": "RGB",
            },
            "recognizer": {
                "inputs": rec_inputs,
                "outputs": rec_outputs,
                "model_version": int(getattr(ocr.cfg, "MODEL_VERSION", 6)),
                "in_channels": channels,
                "img_h": int(height),
                "img_w": int(width),
                "downsample_stride": int(getattr(ocr.cfg, "downsample_stride", 4)),
                "norm_mean": [float(v) for v in getattr(ocr.cfg, "NORM_MEAN", [0.5])],
                "norm_std": [float(v) for v in getattr(ocr.cfg, "NORM_STD", [0.5])],
                "vocab_size": len(ocr.tokenizer.token_to_id),
                "ctc_classes": int(ocr.tokenizer.ctc_classes),
                "ctc_offset": int(ocr.tokenizer.ctc_offset),
                "blank_id": int(ocr.tokenizer.blank_id),
                "pad_id": int(ocr.tokenizer.pad_id),
            },
        },
        "artifacts": artifacts,
    }

    DEST_MANIFEST.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    print(f"Wrote manifest: {DEST_MANIFEST}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
