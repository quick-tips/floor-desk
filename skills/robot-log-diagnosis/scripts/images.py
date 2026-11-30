#!/usr/bin/env python3
"""Camera frames in a time window (down/up camera), with the pose and code from each file name.

    python -I images.py <dump> <start> <end | +seconds>

Open the listed .webp files with the Read tool. status 2 = decoded, 0 = not decoded
(non-zero camX/camY on an undecoded frame = a partial code candidate).
Times are robot-local log time, "HH:MM:SS[.fff]" (date = collection date) or "YYYY-MM-DD HH:MM:SS".
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import datetime as dt
import re

from agvcommon import Dump, fmt_t

# down_image_webp file name:
# <seq>_<status>_<?>_<camX>_<camY>_<camYaw>_<a.b.barcodeId>_<YYYYMMDD>_<HH.MM.SS.mmm>_<robotX>_<robotY>_<robotYaw>.webp
RX_IMG = re.compile(
    r"^([\d.]+)_(\d)_(\d)_([\d.-]+)_([\d.-]+)_([\d.-]+)_\d+\.\d+\.(\d+)_(\d{8})_(\d\d)\.(\d\d)\.(\d\d)\.(\d{3})_([\d-]+)_([\d-]+)_([\d.-]+)\.(webp|jpg|png)$"
)


def image_index(d):
    out = []
    for sub in (
        "down_image_webp",
        "down_image_jpg",
        "down_image",
        "up_image_webp",
        "up_image_jpg",
        "up_image",
    ):
        folder = d.p("camera_server_ipu", sub)
        if not os.path.isdir(folder):
            continue
        for f in os.listdir(folder):
            m = RX_IMG.match(f)
            if not m:
                continue
            g = m.groups()
            t = dt.datetime.strptime(
                g[7] + g[8] + g[9] + g[10] + g[11], "%Y%m%d%H%M%S%f"
            )
            out.append(
                {
                    "t": t,
                    "status": int(g[1]),
                    "camx": float(g[3]) / 1000,
                    "camy": float(g[4]) / 1000,
                    "camyaw": float(g[5]),
                    "id": int(g[6]),
                    "rx": float(g[12]) / 1000,
                    "ry": float(g[13]) / 1000,
                    "ryaw": float(g[14]),
                    "path": os.path.join(folder, f),
                    "cam": "up" if sub.startswith("up") else "down",
                }
            )
    out.sort(key=lambda r: r["t"])
    return out


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start")
    ap.add_argument("end", help="end time, or +SECONDS after start")
    args = ap.parse_args()
    d = Dump(args.dump)
    a = d.parse_when(args.start)
    b = d.parse_end(a, args.end)
    imgs = [x for x in image_index(d) if a <= x["t"] <= b]
    print(
        "%d frames. status 2 = decoded (camX/camY = pose computed from code), 0 = not decoded (non-zero camX/camY = partial candidate)."
        % len(imgs)
    )
    print(
        "Orientation (down camera, verified on one robot): image bottom = robot forward, image right = robot left, ~1.5 px/mm, ~21x16 cm field of view."
    )
    for x in imgs:
        print(
            "%s %s st=%d id=%-6s robot(%.3f, %.3f, %.1f°) cam(%.3f, %.3f, %.1f°) %s"
            % (
                fmt_t(x["t"]),
                x["cam"],
                x["status"],
                x["id"] or "-",
                x["rx"],
                x["ry"],
                x["ryaw"],
                x["camx"],
                x["camy"],
                x["camyaw"],
                x["path"],
            )
        )


if __name__ == "__main__":
    main()
