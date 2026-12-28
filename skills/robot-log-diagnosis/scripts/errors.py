#!/usr/bin/env python3
"""Error/warning pattern tally per module over the whole dump: messages are normalised
(numbers and ids replaced) and counted, with first/last time; known noise is tagged.

    python -I errors.py <dump> [--module obstacle] [--top 12]

--module keeps only modules whose name or file pattern contains the text (e.g. nav_qcan,
mcu_logger, obstacle). Lines tagged noise appear on healthy robots too: only care if they
change around the fault. Slow on big dumps (~20-40 s for all modules).
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import collections
import re

from agvcommon import (
    PM2_LOGS,
    Dump,
    fmt_dt,
    fmt_t,
    noise_tag,
    norm_msg,
    open_text,
    parse_ts,
)

ERROR_MODULES = [
    (
        "nav_default",
        ["nav_process/nav_default_gz/*.gz", "nav_process/nav_default.log"],
        r"\[(error|warning|critical)\]",
    ),
    (
        "planner_control",
        ["nav_process/planner_control_gz/*.gz", "nav_process/planner_control.log"],
        r"\[(error|warning|critical)\]",
    ),
    (
        "obstacle",
        ["nav_process/obstacle_gz/*.gz", "nav_process/obstacle.log"],
        r"\[(error|warning|critical)\]",
    ),
    (
        "oa_detect_result",
        ["nav_process/oa_detect_result_gz/*.gz", "nav_process/oa_detect_result.log"],
        r"\[(error|warning|critical)\]|EMC_STOP",
    ),
    (
        "nav_map",
        ["nav_process/nav_map_gz/*.gz", "nav_process/nav_map.log"],
        r"\[(error|warning|critical)\]",
    ),
    (
        "nav_qcan",
        ["nav_process/nav_qcan_gz/*.gz", "nav_process/nav_qcan.log"],
        r"\[(error|warning|critical)\]",
    ),
    (
        "nav_led",
        ["nav_process/nav_led_gz/*.gz", "nav_process/nav_led.log"],
        r"\[(error|warning|critical)\]",
    ),
    (
        "motion_control_chip",
        [
            "nav_process/motion_control_chip_gz/*.gz",
            "nav_process/motion_control_chip.log",
        ],
        r"\[(error|warning|critical)\]",
    ),
    (
        "fusion_server",
        [
            "fusion_server/fusion_server_gz/*.gz",
            "fusion_server/previous.log",
            "fusion_server/latest.log",
            "fusion_server/default.log",
            "fusion_server/error.log",
        ],
        r"^[EF]\d{8}",
    ),
    (
        "camera_server_ipu",
        ["camera_server_ipu/info_gz/*.gz", "camera_server_ipu/info.log"],
        r"^[EF]\d{4,8} ",
    ),
    ("mcu_logger", ["mcu_logger/default.log"], r"LOG_ERROR|LOG_WARN"),
    ("nav_client", ["nav_client/*/*.log"], r"^[EF]\d{8}|Traceback|Exception"),
    ("pm2_agent", PM2_LOGS, r"fail|error|Error"),
]


def scan_errors(d, top=8, only=None):
    res = []
    for name, globs, rx in ERROR_MODULES:
        if only and only not in name and not any(only in g for g in globs):
            continue
        fs = d.files(*globs)
        if not fs:
            continue
        r = re.compile(rx)
        cnt, first, last = collections.Counter(), {}, {}
        for f in fs:
            lastt = None
            with open_text(f) as fh:
                for line in fh:
                    t = parse_ts(line)
                    if t:
                        lastt = t
                    if not r.search(line[:300]):
                        continue
                    k = norm_msg(line)
                    cnt[k] += 1
                    first.setdefault(k, lastt)
                    last[k] = lastt
        res.append((name, cnt, first, last))
    return res


def section_errors(d, w, top=8):
    w("## Error/warning patterns per module")
    w("")
    w(
        "Counts of normalized messages. Lines tagged *noise* are known to appear on healthy robots - do not treat them as causes unless they change around the fault."
    )
    w("")
    for name, cnt, first, last in scan_errors(d, top):
        if not cnt:
            continue
        w("**%s** (%d lines)" % (name, sum(cnt.values())))
        w("")
        for k, v in cnt.most_common(top):
            tag = noise_tag(k)
            w(
                "- %d x `%s` [%s .. %s]%s"
                % (
                    v,
                    k[:170].replace("`", "'"),
                    fmt_dt(first.get(k)),
                    fmt_t(last.get(k)),
                    "  *noise: %s*" % tag if tag else "",
                )
            )
        w("")


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument(
        "--module", help="only modules whose name or file pattern contains this text"
    )
    ap.add_argument("--top", type=int, default=12, help="patterns per module")
    args = ap.parse_args()
    d = Dump(args.dump)
    lines = []
    if args.module:
        for name, cnt, first, last in scan_errors(d, args.top, args.module):
            lines.append("== %s (%d)" % (name, sum(cnt.values())))
            for k, v in cnt.most_common(args.top):
                tag = noise_tag(k)
                lines.append(
                    "%8d  %s  [%s .. %s]%s"
                    % (
                        v,
                        k,
                        fmt_dt(first.get(k)),
                        fmt_t(last.get(k)),
                        "  (noise: %s)" % tag if tag else "",
                    )
                )
        print("\n".join(lines))
    else:
        section_errors(d, lines.append, args.top)
        print("\n".join(lines))


if __name__ == "__main__":
    main()
