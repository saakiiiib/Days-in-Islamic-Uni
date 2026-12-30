#!/usr/bin/env python3
"""Thicken and enrich the 2026 Main Gate Kalima calligraphy texture.

Uses PIL + numpy (no scipy/cv2) to apply a gentle circular morphological
dilation with anti-aliased edge smoothing and the rich #f6cb15 gold palette
observed in the 2026 Daily Sangram / MTV Bangla reference photos.

Backup the source texture first if running in-place, or pass --input/--output.
"""
from __future__ import annotations

import argparse
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter


def dilate_alpha(alpha: np.ndarray, radius: float = 2.6) -> np.ndarray:
    """Smooth circular morphological dilation via max of shifted float images."""
    a = alpha.astype(np.float32) / 255.0
    h, w = a.shape
    r_int = int(np.ceil(radius))
    out = a.copy()
    for dy in range(-r_int, r_int + 1):
        for dx in range(-r_int, r_int + 1):
            dist = np.hypot(dx, dy)
            if dist == 0 or dist > radius:
                continue
            # Slight sub-pixel falloff at outer rim keeps curves natural.
            weight = 1.0 if dist <= radius - 0.65 else max(0.0, (radius - dist) / 0.65)
            shifted = np.zeros_like(a)
            y0_s, y1_s = max(0, -dy), min(h, h - dy)
            x0_s, x1_s = max(0, -dx), min(w, w - dx)
            y0_d, y1_d = max(0, dy), min(h, h + dy)
            x0_d, x1_d = max(0, dx), min(w, w + dx)
            shifted[y0_d:y1_d, x0_d:x1_d] = a[y0_s:y1_s, x0_s:x1_s] * weight
            np.maximum(out, shifted, out=out)
    # Gentle blur + crisp smoothstep yields clean anti-aliased edges for mipmapping.
    img_blur = Image.fromarray(np.clip(out * 255.0, 0, 255).astype(np.uint8), mode='L')
    img_blur = img_blur.filter(ImageFilter.GaussianBlur(radius=0.85))
    b = np.asarray(img_blur, dtype=np.float32) / 255.0
    edge = np.clip((b - 0.24) / 0.34, 0.0, 1.0)
    smooth = edge * edge * (3.0 - 2.0 * edge)
    return smooth


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', default='public/assets/textures/main-gate-kalima-2026.png')
    parser.add_argument('--output', default='public/assets/textures/main-gate-kalima-2026.png')
    parser.add_argument('--radius', type=float, default=3.8)
    args = parser.parse_args()

    src_path = Path(args.input)
    img = Image.open(src_path).convert('RGBA')
    arr = np.asarray(img, dtype=np.float32)
    orig_alpha = arr[:, :, 3].copy()
    # Clean stray clipped artifact far right past the trailing lam-alif (gap 1963..2031).
    if orig_alpha.shape[1] >= 2048 and orig_alpha[:, 1985:2015].max() < 20 and orig_alpha[:, 2025:].max() > 100:
        orig_alpha[:, 2010:] = 0.0
    orig_fill = float((orig_alpha > 100).mean())

    new_alpha = dilate_alpha(orig_alpha, radius=args.radius)
    # Re-center cropped glyph bounds with subtle horizontal margin so edges never clip.
    ys, xs = np.where(new_alpha > 0.15)
    if xs.size > 0 and ys.size > 0:
        h, w = new_alpha.shape
        x0, x1 = int(xs.min()), int(xs.max()) + 1
        y0, y1 = max(0, int(ys.min()) - 2), min(h, int(ys.max()) + 3)
        crop_a = new_alpha[y0:y1, x0:x1]
        crop_o = (orig_alpha[y0:y1, x0:x1] / 255.0)
        target_w = min(w - 28, crop_a.shape[1])
        target_h = min(h - 6, crop_a.shape[0])
        scale = min(target_w / crop_a.shape[1], target_h / crop_a.shape[0])
        rw, rh = max(1, int(round(crop_a.shape[1] * scale))), max(1, int(round(crop_a.shape[0] * scale)))
        rs_a = np.asarray(Image.fromarray(np.clip(crop_a * 255, 0, 255).astype(np.uint8), 'L').resize((rw, rh), Image.LANCZOS), np.float32) / 255.0
        rs_o = np.asarray(Image.fromarray(np.clip(crop_o * 255, 0, 255).astype(np.uint8), 'L').resize((rw, rh), Image.LANCZOS), np.float32) / 255.0
        new_alpha = np.zeros((h, w), np.float32)
        orig_norm = np.zeros((h, w), np.float32)
        ox = (w - rw) // 2
        oy = (h - rh) // 2
        new_alpha[oy:oy + rh, ox:ox + rw] = rs_a
        orig_norm[oy:oy + rh, ox:ox + rw] = rs_o
    else:
        orig_norm = orig_alpha / 255.0
    new_fill = float((new_alpha > 0.4).mean())

    h, w = new_alpha.shape
    # Rich #f6cb15 gold core with subtle vertical sheen and warm #b88408 rim
    # so letters pop against both bright sky and the real dark Araucaria pine behind.
    y_norm = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    core_r = 250.0 - 12.0 * y_norm
    core_g = 212.0 - 18.0 * y_norm
    core_b = 28.0 - 10.0 * y_norm

    rim = np.clip((new_alpha - orig_norm * 0.7) / 0.65, 0.0, 1.0)
    r = core_r * (1.0 - 0.14 * rim)
    g = core_g * (1.0 - 0.22 * rim)
    b = core_b * (1.0 - 0.40 * rim)

    out = np.zeros((h, w, 4), dtype=np.uint8)
    out[:, :, 0] = np.clip(r, 0, 255).astype(np.uint8)
    out[:, :, 1] = np.clip(g, 0, 255).astype(np.uint8)
    out[:, :, 2] = np.clip(b, 0, 255).astype(np.uint8)
    out[:, :, 3] = np.clip(new_alpha * 255.0, 0, 255).astype(np.uint8)

    # Zero-bleed RGB fill in transparent border pixels stops mipmap dark fringes.
    opaque_mask = out[:, :, 3] <= 12
    out[opaque_mask, 0] = 246
    out[opaque_mask, 1] = 203
    out[opaque_mask, 2] = 21

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(out, mode='RGBA').save(out_path, optimize=True)
    print(f'Kalima thickened: {src_path} -> {out_path} ({w}x{h}) fill {orig_fill:.3f} -> {new_fill:.3f}')


if __name__ == '__main__':
    main()
