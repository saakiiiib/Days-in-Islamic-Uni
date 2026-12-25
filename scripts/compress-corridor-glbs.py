#!/usr/bin/env python3
"""Offline Step 8B-compatible GLB compressor for BongoBoltu corridor assets.

Applies:
  - Image deduplication by raw SHA-256
  - WebP texture compression via EXT_texture_webp (zero runtime WASM/decoder)
  - Normal quantization (VEC3 FLOAT32 -> VEC3 normalized INT8, 4-byte stride)
    via KHR_mesh_quantization while keeping POSITION & TEXCOORD_0 strictly FLOAT32
  - Preserves all node names (COL_*, Floor_*, Highway_Shoulder*, Diana_*) and
    all PBR/material extensions (KHR_materials_*, KHR_texture_transform)
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import struct
import sys
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

GLB_MAGIC = 0x46546C67
JSON_CHUNK_TYPE = 0x4E4F534A
BIN_CHUNK_TYPE = 0x004E4942

DEFAULT_DONOR_DIR = Path("/home/hatch/workspace/BongoBoltu/public/assets/models")
DEFAULT_OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "assets" / "models"
TARGETS = (
    ("main-gate.glb", 4_716_204, 1024, 512, 74),
    ("main-gate-surroundings.glb", 9_364_080, 1024, 512, 70),
    ("diana-chattar.glb", 5_565_352, 1024, 512, 72),
)

TILING_TEX_TOKENS = (
    "alpona",
    "highway",
    "asphalt",
    "grass",
    "concrete",
    "brick",
    "dirt",
    "bark",
    "shoulder",
    "rough",
    "normal",
    "foliage",
)

COMPONENT_SIZES = {
    5120: 1,  # BYTE
    5121: 1,  # UNSIGNED_BYTE
    5122: 2,  # SHORT
    5123: 2,  # UNSIGNED_SHORT
    5125: 4,  # UNSIGNED_INT
    5126: 4,  # FLOAT
}
TYPE_COUNTS = {
    "SCALAR": 1,
    "VEC2": 2,
    "VEC3": 3,
    "VEC4": 4,
    "MAT2": 4,
    "MAT3": 9,
    "MAT4": 16,
}


def read_glb(path: Path) -> tuple[dict[str, Any], bytes]:
    data = path.read_bytes()
    magic, version, total_len = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC or version != 2 or total_len != len(data):
        raise ValueError(f"{path}: invalid GLB v2 header")
    json_len, json_type = struct.unpack_from("<II", data, 12)
    if json_type != JSON_CHUNK_TYPE:
        raise ValueError(f"{path}: missing JSON chunk")
    gltf = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    bin_off = 20 + json_len
    bin_data = b""
    if bin_off + 8 <= len(data):
        bin_len, bin_type = struct.unpack_from("<II", data, bin_off)
        if bin_type != BIN_CHUNK_TYPE:
            raise ValueError(f"{path}: invalid BIN chunk")
        bin_data = data[bin_off + 8 : bin_off + 8 + bin_len]
    return gltf, bin_data


def pad4(buf: bytearray, fill: bytes = b"\x00") -> None:
    rem = len(buf) & 3
    if rem:
        buf.extend(fill * (4 - rem))


def collect_normal_texture_indices(gltf: dict[str, Any]) -> set[int]:
    normal_imgs: set[int] = set()
    textures = gltf.get("textures", [])
    for mat in gltf.get("materials", []):
        nt = mat.get("normalTexture")
        if not nt:
            continue
        tex_idx = nt.get("index")
        if tex_idx is None or tex_idx >= len(textures):
            continue
        tex = textures[tex_idx]
        src = tex.get("source")
        if src is None:
            src = tex.get("extensions", {}).get("EXT_texture_webp", {}).get("source")
        if isinstance(src, int):
            normal_imgs.add(src)
    return normal_imgs


def encode_webp(raw: bytes, max_dim: int, quality: int) -> tuple[bytes, bool]:
    with Image.open(io.BytesIO(raw)) as img:
        has_alpha = img.mode in ("RGBA", "LA", "PA") or (
            img.mode == "P" and "transparency" in img.info
        )
        if has_alpha:
            rgba = img.convert("RGBA")
            alpha_min = int(np.asarray(rgba)[:, :, 3].min())
            if alpha_min >= 255:
                work = rgba.convert("RGB")
                has_alpha = False
            else:
                work = rgba
        else:
            work = img.convert("RGB")

        w, h = work.size
        if max(w, h) > max_dim:
            scale = max_dim / float(max(w, h))
            nw = max(1, int(round(w * scale)))
            nh = max(1, int(round(h * scale)))
            work = work.resize((nw, nh), Image.Resampling.LANCZOS)

        out = io.BytesIO()
        work.save(
            out,
            format="WEBP",
            lossless=False,
            quality=quality,
            method=6,
        )
        return out.getvalue(), has_alpha


def extract_accessor_bytes(
    gltf: dict[str, Any], bin_data: bytes, acc_idx: int
) -> tuple[bytes, int]:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    comp_size = COMPONENT_SIZES[acc["componentType"]]
    ncomp = TYPE_COUNTS[acc["type"]]
    elem_size = comp_size * ncomp
    count = acc["count"]
    stride = bv.get("byteStride", elem_size)
    base_off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)

    if stride == elem_size:
        end = base_off + count * elem_size
        return bin_data[base_off:end], elem_size

    out = bytearray(count * elem_size)
    for i in range(count):
        src_start = base_off + i * stride
        dst_start = i * elem_size
        out[dst_start : dst_start + elem_size] = bin_data[src_start : src_start + elem_size]
    return bytes(out), elem_size


def quantize_normals_i8(raw_f32: bytes, count: int) -> tuple[bytes, list[int], list[int]]:
    arr = np.frombuffer(raw_f32, dtype="<f4").reshape(count, 3).astype(np.float64)
    lens = np.linalg.norm(arr, axis=1, keepdims=True)
    safe = lens > 1e-8
    normed = np.where(safe, arr / np.where(safe, lens, 1.0), np.array([0.0, 1.0, 0.0]))
    q = np.clip(np.rint(normed * 127.0), -127, 127).astype(np.int8)
    packed = np.zeros((count, 4), dtype=np.int8)
    packed[:, :3] = q
    mins = [int(q[:, k].min()) for k in range(3)]
    maxs = [int(q[:, k].max()) for k in range(3)]
    return packed.tobytes(), mins, maxs


def compress_glb(
    src_path: Path,
    dst_path: Path,
    hero_max_dim: int,
    tiling_max_dim: int,
    base_quality: int,
) -> dict[str, Any]:
    gltf, bin_data = read_glb(src_path)
    old_bvs = gltf.get("bufferViews", [])
    old_images = gltf.get("images", [])
    old_textures = gltf.get("textures", [])
    old_accessors = gltf.get("accessors", [])

    normal_acc_indices: set[int] = set()
    non_normal_acc_indices: set[int] = set()
    buffer_targets: dict[int, int] = {}

    for mesh in gltf.get("meshes", []):
        for prim in mesh.get("primitives", []):
            attrs = prim.get("attributes", {})
            for name, acc_idx in attrs.items():
                if name == "NORMAL":
                    normal_acc_indices.add(acc_idx)
                else:
                    non_normal_acc_indices.add(acc_idx)
                buffer_targets[acc_idx] = 34962  # ARRAY_BUFFER
            if "indices" in prim:
                idx = prim["indices"]
                non_normal_acc_indices.add(idx)
                buffer_targets[idx] = 34963  # ELEMENT_ARRAY_BUFFER

    quantizable_normals = {
        idx
        for idx in normal_acc_indices - non_normal_acc_indices
        if old_accessors[idx].get("type") == "VEC3"
        and old_accessors[idx].get("componentType") == 5126
        and "sparse" not in old_accessors[idx]
        and "bufferView" in old_accessors[idx]
    }

    # Pool geometry chunks into shared bufferViews per (target, byteStride) to cut JSON bloat
    pooled_chunks: dict[tuple[int | None, int | None], bytearray] = {}

    def append_pooled(payload: bytes, target: int | None, byte_stride: int | None = None) -> tuple[tuple[int | None, int | None], int]:
        key = (target, byte_stride)
        buf = pooled_chunks.setdefault(key, bytearray())
        pad4(buf)
        offset = len(buf)
        buf.extend(payload)
        pad4(buf)
        return key, offset

    new_accessors: list[dict[str, Any]] = []
    acc_pool_refs: list[tuple[tuple[int | None, int | None], int] | None] = []
    quantized_count = 0
    for acc_idx, acc in enumerate(old_accessors):
        if "bufferView" not in acc:
            new_accessors.append(dict(acc))
            acc_pool_refs.append(None)
            continue
        raw_bytes, _ = extract_accessor_bytes(gltf, bin_data, acc_idx)
        target = buffer_targets.get(acc_idx)
        acc_copy = {k: v for k, v in acc.items() if k not in ("bufferView", "byteOffset")}

        if acc_idx in quantizable_normals:
            q_bytes, q_min, q_max = quantize_normals_i8(raw_bytes, acc["count"])
            pool_key, rel_off = append_pooled(q_bytes, 34962, 4)
            acc_copy["componentType"] = 5120
            acc_copy["normalized"] = True
            acc_copy["min"] = q_min
            acc_copy["max"] = q_max
            quantized_count += 1
        else:
            pool_key, rel_off = append_pooled(raw_bytes, target, None)
        acc_pool_refs.append((pool_key, rel_off))
        new_accessors.append(acc_copy)

    # Flush pooled geometry bufferViews cleanly
    new_bin = bytearray()
    new_bvs: list[dict[str, Any]] = []
    pool_key_to_bv: dict[tuple[int | None, int | None], int] = {}
    for key, payload in pooled_chunks.items():
        target, byte_stride = key
        pad4(new_bin)
        offset = len(new_bin)
        new_bin.extend(payload)
        pad4(new_bin)
        bv_entry: dict[str, Any] = {
            "buffer": 0,
            "byteOffset": offset,
            "byteLength": len(payload),
        }
        if target is not None:
            bv_entry["target"] = target
        if byte_stride is not None:
            bv_entry["byteStride"] = byte_stride
        pool_key_to_bv[key] = len(new_bvs)
        new_bvs.append(bv_entry)

    for acc_idx, ref in enumerate(acc_pool_refs):
        if ref is None:
            continue
        pool_key, rel_off = ref
        new_accessors[acc_idx]["bufferView"] = pool_key_to_bv[pool_key]
        if rel_off:
            new_accessors[acc_idx]["byteOffset"] = rel_off

    def append_image_bv(payload: bytes) -> int:
        pad4(new_bin)
        offset = len(new_bin)
        new_bin.extend(payload)
        pad4(new_bin)
        new_bvs.append({
            "buffer": 0,
            "byteOffset": offset,
            "byteLength": len(payload),
        })
        return len(new_bvs) - 1

    # Deduplicate and compress images to WebP (keep signage/plaque crisp at hero_max_dim)
    normal_img_indices = collect_normal_texture_indices(gltf)
    raw_hash_to_new_img: dict[str, int] = {}
    old_to_new_img: dict[int, int] = {}
    new_images: list[dict[str, Any]] = []
    deduped_images = 0

    for old_idx, im in enumerate(old_images):
        if "bufferView" not in im:
            raise ValueError(f"{src_path}: image {old_idx} is not embedded")
        old_bv = old_bvs[im["bufferView"]]
        off = old_bv.get("byteOffset", 0)
        raw_img = bin_data[off : off + old_bv["byteLength"]]
        digest = hashlib.sha256(raw_img).hexdigest()
        is_normal = old_idx in normal_img_indices
        img_name_lower = (im.get("name") or "").lower()
        is_hero_text = any(k in img_name_lower for k in ("signboard", "plaque", "sign"))
        max_dim = hero_max_dim if is_hero_text else (
            tiling_max_dim if (is_normal or any(tok in img_name_lower for tok in TILING_TEX_TOKENS)) else hero_max_dim
        )
        cache_key = f"{digest}:n{int(is_normal)}:d{max_dim}"
        if cache_key in raw_hash_to_new_img:
            old_to_new_img[old_idx] = raw_hash_to_new_img[cache_key]
            deduped_images += 1
            continue

        q = min(84, base_quality + 8) if is_normal else (84 if is_hero_text else base_quality)
        webp_bytes, has_alpha = encode_webp(raw_img, max_dim, q)
        if has_alpha and not is_normal:
            webp_bytes, _ = encode_webp(raw_img, max_dim, max(q, 78))

        bv_idx = append_image_bv(webp_bytes)
        new_im: dict[str, Any] = {
            "mimeType": "image/webp",
            "bufferView": bv_idx,
        }
        if "name" in im:
            new_im["name"] = im["name"]
        new_idx = len(new_images)
        new_images.append(new_im)
        raw_hash_to_new_img[cache_key] = new_idx
        old_to_new_img[old_idx] = new_idx

    # Update textures to reference EXT_texture_webp (matching Step 8B format)
    new_textures: list[dict[str, Any]] = []
    for tex in old_textures:
        old_src = tex.get("source")
        if old_src is None:
            old_src = tex.get("extensions", {}).get("EXT_texture_webp", {}).get("source")
        ntex: dict[str, Any] = {}
        if "sampler" in tex:
            ntex["sampler"] = tex["sampler"]
        if "name" in tex:
            ntex["name"] = tex["name"]
        exts = {k: v for k, v in tex.get("extensions", {}).items() if k != "EXT_texture_webp"}
        if old_src is not None:
            exts["EXT_texture_webp"] = {"source": old_to_new_img[old_src]}
        if exts:
            ntex["extensions"] = exts
        new_textures.append(ntex)

    # Update extensionsUsed / extensionsRequired cleanly
    used = list(gltf.get("extensionsUsed", []))
    required = list(gltf.get("extensionsRequired", []))
    if new_images:
        if "EXT_texture_webp" not in used:
            used.append("EXT_texture_webp")
        if "EXT_texture_webp" not in required:
            required.append("EXT_texture_webp")
    if quantized_count > 0:
        if "KHR_mesh_quantization" not in used:
            used.append("KHR_mesh_quantization")
        if "KHR_mesh_quantization" not in required:
            required.append("KHR_mesh_quantization")

    gltf["accessors"] = new_accessors
    gltf["bufferViews"] = new_bvs
    gltf["images"] = new_images
    gltf["textures"] = new_textures
    gltf["buffers"] = [{"byteLength": len(new_bin)}]
    if used:
        gltf["extensionsUsed"] = used
    if required:
        gltf["extensionsRequired"] = required

    # Verify structural sanity before writing
    for idx, acc in enumerate(gltf["accessors"]):
        if "bufferView" not in acc:
            continue
        bv = gltf["bufferViews"][acc["bufferView"]]
        comp_size = COMPONENT_SIZES[acc["componentType"]]
        ncomp = TYPE_COUNTS[acc["type"]]
        elem_size = comp_size * ncomp
        stride = bv.get("byteStride", elem_size)
        end = acc.get("byteOffset", 0) + (acc["count"] - 1) * stride + elem_size if acc["count"] > 0 else 0
        if end > bv["byteLength"]:
            raise AssertionError(f"{src_path}: accessor {idx} exceeds bufferView {acc['bufferView']} ({end} > {bv['byteLength']})")

    json_bytes = bytearray(json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    pad4(json_bytes, b" ")
    pad4(new_bin, b"\x00")

    total_len = 12 + 8 + len(json_bytes) + 8 + len(new_bin)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    with dst_path.open("wb") as f:
        f.write(struct.pack("<III", GLB_MAGIC, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), JSON_CHUNK_TYPE))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(new_bin), BIN_CHUNK_TYPE))
        f.write(new_bin)

    raw_bytes_total = src_path.stat().st_size
    out_bytes_total = dst_path.stat().st_size
    return {
        "name": dst_path.name,
        "raw_bytes": raw_bytes_total,
        "out_bytes": out_bytes_total,
        "ratio": out_bytes_total / raw_bytes_total,
        "images_in": len(old_images),
        "images_out": len(new_images),
        "deduped_images": deduped_images,
        "quantized_normals": quantized_count,
        "extensions_required": required,
    }


def main() -> int:
    donor_dir = Path(os.environ.get("DONOR_MODELS_DIR", DEFAULT_DONOR_DIR))
    out_dir = Path(os.environ.get("OUT_MODELS_DIR", DEFAULT_OUT_DIR))
    results = []
    for name, expected_raw, hero_max_dim, tiling_max_dim, quality in TARGETS:
        src = donor_dir / name
        if not src.exists():
            print(f"ERROR: missing donor GLB {src}", file=sys.stderr)
            return 1
        actual_raw = src.stat().st_size
        if actual_raw != expected_raw:
            print(f"WARN: {name} raw size {actual_raw} != expected {expected_raw}", file=sys.stderr)
        res = compress_glb(src, out_dir / name, hero_max_dim, tiling_max_dim, quality)
        results.append(res)
        print(
            f"{res['name']}: {res['raw_bytes']:,} -> {res['out_bytes']:,} B "
            f"({res['ratio']*100:.1f}%, imgs {res['images_in']}->{res['images_out']} "
            f"deduped={res['deduped_images']}, qNormals={res['quantized_normals']}, "
            f"req={res['extensions_required']})"
        )
    mg_raw = results[0]["raw_bytes"] + results[1]["raw_bytes"]
    mg_out = results[0]["out_bytes"] + results[1]["out_bytes"]
    all_raw = sum(r["raw_bytes"] for r in results)
    all_out = sum(r["out_bytes"] for r in results)
    print(f"Main Gate + Surroundings: {mg_raw:,} -> {mg_out:,} B ({mg_out/mg_raw*100:.1f}%)")
    print(f"All 3 Corridor GLBs:      {all_raw:,} -> {all_out:,} B ({all_out/all_raw*100:.1f}%)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
