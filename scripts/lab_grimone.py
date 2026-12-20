"""Generate the Col de Grimone profile and camera track offline.

Source: https://cycling.vangestel.online/indoor/videos/france/col-de-grimone-2/
Fred Van Gestel, CC BY-NC-SA 4.0. Use the extracted GPX and video together.
Run from the repository root with numpy, pyproj, scipy, torch and transformers:

ffmpeg -i FR_Col_de_Grimone_Part_2.mp4 -vf fps=2,scale=384:216 -pix_fmt rgb24 -f rawvideo frames.rgb
python scripts/lab_grimone.py FR_Col_de_Grimone_Part_2.gpx frames.rgb

Use ffmpeg -i INPUT -an -vf fps=25 -c:v h264_videotoolbox -b:v 3100k
-g 50 -pix_fmt yuv420p -movflags +faststart grimone.mp4 on macOS.
"""

import argparse
from datetime import datetime
import json
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np
from pyproj import Geod
from scipy.ndimage import gaussian_filter1d, median_filter

LAB = Path("static/lab")


def profile(gpx):
    track = ET.parse(gpx).findall(".//{*}trkpt")
    x, y, h, t = np.array(
        [
            (
                float(i.get("lon")),
                float(i.get("lat")),
                float(i.findtext("{*}ele")),
                datetime.fromisoformat(i.findtext("{*}time")).timestamp(),
            )
            for i in track
        ]
    ).T
    t -= t[0]
    distance = np.r_[
        0, Geod(ellps="WGS84").inv(x[:-1], y[:-1], x[1:], y[1:])[2].cumsum()
    ]
    steps = np.linspace(0, distance[-1], round(distance[-1] / 5) + 1)
    z = np.interp(steps, distance, h)
    grade = gaussian_filter1d(np.gradient(z, steps) * 100, 3)
    return np.column_stack(
        (
            np.interp(steps, distance, x).round(6),
            np.interp(steps, distance, y).round(6),
            z.round(2),
            grade.round(1),
            np.interp(steps, distance, t).round(3),
        )
    )


def road_masks(frames):
    import torch
    from transformers import SegformerForSemanticSegmentation

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    model = (
        SegformerForSemanticSegmentation.from_pretrained(
            "nvidia/segformer-b0-finetuned-cityscapes-1024-1024",
            revision="21b3847fae21ddee674abd31129307b6a1235bd9",
        )
        .eval()
        .to(device)
    )
    assert model.config.id2label[0] == "road"
    mean = torch.tensor([0.485, 0.456, 0.406], device=device)[None, :, None, None]
    std = torch.tensor([0.229, 0.224, 0.225], device=device)[None, :, None, None]
    with torch.inference_mode():
        for i in range(0, len(frames), 16):
            pixels = (
                torch.tensor(frames[i : i + 16], device=device)
                .permute(0, 3, 1, 2)
                .float()
                / 255
            )
            logits = model((pixels - mean) / std).logits
            yield (logits.softmax(1)[:, 0].cpu().numpy() * 255).astype("u1")


def edge(mask, image, y):
    # Combine the semantics of the whole frame with local colour changes.
    # A dirt verge sometimes gets labelled as road by the urban model.
    prob = mask[y - 1 : y + 2].mean(0) / 255
    patch = image[4 * y - 2 : 4 * y + 6].astype(float).reshape(8, 96, 4, 3)
    col = patch.mean((0, 2))
    texture = patch[:, :, :, 1].std(axis=(0, 2))
    color = col / (col.sum(1, keepdims=True) + 1)
    tone = np.linalg.norm(color - color[32:43].mean(0), axis=1)
    pavement = prob * np.clip(
        1.3 - 15 * tone - np.clip((texture - 7) / 21, 0, 0.8), 0.05, 1
    )
    pavement = gaussian_filter1d(pavement, 1.6)
    stop = np.flatnonzero(pavement[43:] < 0.43)
    if not len(stop):
        return np.nan
    i = 43 + stop[0]
    if i <= 45 or i > 92:
        return np.nan
    return (i - (0.43 - pavement[i]) / max(0.001, pavement[i - 1] - pavement[i])) / 96


def smooth(a, fallback):
    valid = np.where(np.isfinite(a))[0]
    if not len(valid):
        return fallback
    filled = np.interp(np.arange(len(a)), valid, a[valid])
    return gaussian_filter1d(median_filter(filled, 3), 1.65, mode="nearest")


def extract(mask, images):
    near, far = np.array(
        [[edge(m, img, row) for m, img in zip(mask, images)] for row in (40, 36)]
    )
    x = smooth(near, 0.65) - 0.136
    ahead = smooth(far, x + 0.11) - 0.11
    # Limit drift when the verge is obscured at junctions.
    baseline = median_filter(x, 21, mode="nearest")
    x = baseline + np.clip(x - baseline, -0.085, 0.085)
    x = gaussian_filter1d(np.clip(x, 0.325, 0.595), 1.15)
    ahead = np.clip(ahead, 0.30, 0.67)
    heading = gaussian_filter1d(np.clip((ahead - x) * 2.7, -0.24, 0.24), 1.35)
    # The summit turnout and parked cars obscure the edge. The camera
    # then turns away from the road to show the summit sign.
    times = (np.arange(len(x)) + 0.5) / 2
    tail = times >= 2719
    x[tail] = np.interp(
        times[tail], [2719, 2723, 2728, 2730, 2733], [0.44, 0.43, 0.42, 0.38, 0.30]
    )
    heading[tail] = np.interp(times[tail], [2719, 2725, 2731], [-0.03, -0.05, -0.16])
    return np.column_stack((x, heading)).round(4)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gpx", type=Path)
    parser.add_argument("frames", type=Path)
    args = parser.parse_args()
    points = profile(args.gpx)
    frames = np.memmap(args.frames, "u1", "r").reshape(-1, 216, 384, 3)
    assert abs(len(frames) / 2 - points[-1, 4]) < 1
    cameras = extract(np.concatenate(list(road_masks(frames))), frames)
    for name, array in [("grimone", points), ("grimone-road", cameras)]:
        (LAB / (name + ".json")).write_text(
            json.dumps(array.tolist(), separators=(",", ":")) + "\n"
        )
