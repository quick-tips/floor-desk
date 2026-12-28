#!/usr/bin/env python3
"""Everything the modules logged in a time window, merged in time order. Use it to see what
happened around a fault without grepping module by module.

    python -I window.py <dump> <start> <end | +seconds> [options]
    python -I window.py <dump> --modules            # list the modules found in this dump

    --new [60]        only messages NOT seen in the 60 s before the window: what changed (start here).
                      It also hides a normal message that just runs too long (a retry loop that
                      times out): check the plain window, or --grep that step, for those.
    --module a,b      only these modules: a module name (substring) or a top-level folder of the dump
                      (camera_server_ipu, nav_client); a skipped state dump only when named itself
    --exclude a,b     leave these modules out
    --grep RX         only lines matching the regex (-i: ignore case)
    --level warn      only warnings and errors (--level error: errors only). Many key events
                      (signals, state changes) are logged at info level, so do not start with this.
    --keep 1          show a repeated message this many times, then only count it (0 = show all)
    --width 240       cut lines to this many characters (0 = no cut)
    --noise           keep known-noise lines (dropped and counted by default)
    --all             include the periodic state dumps (see below)
    --limit 300       most lines to print (the middle is cut); --out FILE writes all lines there

Each output line: local time, module, level (W/E when warning/error), the message without its
timestamp prefix, and [xN, last time] when the same message repeats in the window ("same" =
equal apart from numbers and ids; another fault code, signal name or 0/1 direction is another message).
Periodic state dumps are skipped unless --all or named in --module: nav_info, agv_location
(use timeline.py), system_pd_heartbeat (report.py fault inventory), nav_hmi, report_error, and
motion_control_chip `status_update` lines.
Times are robot-local log time, "HH:MM:SS[.fff]" (date = collection date) or "YYYY-MM-DD HH:MM:SS".
Keep windows short (seconds to a few minutes); add --grep or --module for longer ones.
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import collections
import datetime as dt
import re

from agvcommon import (
    DEFAULT_YEAR,
    Dump,
    fmt_dt,
    fmt_t,
    head_lines,
    keep_tokens,
    name_ts,
    noise_tag,
    norm_msg,
    open_text,
    parse_ts_any,
)

# --------------------------------------------------------------------------- modules

SKIP_EXT = {
    ".json",
    ".sh",
    ".bash",
    ".toml",
    ".csv",
    ".webp",
    ".jpg",
    ".jpeg",
    ".png",
    ".bmp",
    ".pgm",
    ".yaml",
    ".yml",
    ".tar",
    ".zst",
    ".zip",
    ".bin",
    ".pcd",
    ".db",
    ".md",
    ".py",
    ".lua",
}
SKIP_DIRS = {"map", "param", "version", "config", "start_sh", "merge_log_tools"}

# label -> (regex of the lines to skip, or None for the whole module; why / what to use instead)
STATE_DUMPS = {
    "nav_info": (None, "robot context snapshots every 0.1 s: use timeline.py"),
    "agv_location": (None, "pose every 0.1 s: use timeline.py"),
    "system_pd_heartbeat": (
        None,
        "RCS heartbeat every 0.1-0.2 s: report.py has its fault codes",
    ),
    "nav_hmi": (None, "HMI JSON state"),
    "report_error": (None, "millions of empty 'code: , msg:' lines"),
    "motion_control_chip": (re.compile(r"status_update"), "MCU status JSON at 20 Hz"),
    "mcu_recv_serial": (None, "raw MCU serial buffer (task CPU load)"),
}
# spdlog tags that only repeat the module name
TAG_ALIASES = {"mcu_logger": {"mcu_logger_H"}, "oa_detect_result": {"oa_detect"}}
# glog 'W' is used for ordinary info lines in these modules
GLOG_W_IS_INFO = {"camera_server", "fusion_server"}


def module_label(parts, fname):
    stem = fname.split(".")[0]
    top = parts[0] if parts else ""
    if not parts:
        return stem
    if top == "nav_process":
        if len(parts) == 1:
            return stem
        return parts[1][:-3] if parts[1].endswith("_gz") else parts[1]
    if top == "nav_client":
        if len(parts) == 1:
            return "nav_client"
        return "pm2_agent" if parts[1].startswith("pm2_agent") else parts[1]
    if top == "camera_server_ipu":
        return "camera_err" if len(parts) > 1 and parts[1] == "err" else "camera_server"
    if top == "mcu_logger":
        return "mcu_logger" if stem == "default" else "mcu_" + stem
    if top in ("lidar_driver", "obstacle_driver_logs"):
        return stem
    return top


def top_folders(d, files):
    """The dump's top-level folders that hold these files (e.g. camera_server_ipu for camera_server)."""
    out = set()
    for f in files:
        rel = os.path.relpath(f.path, d.inner).split(os.sep)
        if len(rel) > 1:
            out.add(rel[0])
    return out


class LogFile:
    def __init__(self, path, first):
        self.path, self.first = path, first
        self.next_first = None  # first timestamp of the next file of the same series

    @property
    def series(self):
        """Files of one series share their name apart from the digits (date, hour, rotation)."""
        return os.path.dirname(self.path), re.sub(
            r"[\d_.-]+", "", os.path.basename(self.path)
        )


def discover(d):
    """label -> [LogFile] in time order. A file counts as a log if one of its first lines has a
    timestamp; files without any are returned separately."""
    mods, untimed = collections.defaultdict(list), collections.defaultdict(list)
    for dp, dn, fn in os.walk(d.inner):
        dn[:] = sorted(
            x
            for x in dn
            if x not in SKIP_DIRS
            and not x.endswith(("_image_webp", "_image_jpg", "_image", "_png"))
            and "image" not in x.lower()
        )
        parts = (
            []
            if os.path.normpath(dp) == os.path.normpath(d.inner)
            else os.path.relpath(dp, d.inner).split(os.sep)
        )
        for f in sorted(fn):
            p = os.path.join(dp, f)
            ext = os.path.splitext(f)[1].lower()
            if (
                ext in SKIP_EXT
                or f == "result.json"
                or os.path.getsize(p) == 0
                or d.is_future(p)
            ):
                continue
            label = module_label(parts, f)
            first = None
            for line in head_lines(p, 40):
                first = parse_ts_any(line, d)
                if first:
                    break
            (mods if first else untimed)[label].append(LogFile(p, first))
    for fs in mods.values():
        fs.sort(key=lambda x: (x.first, x.path))
        by_series = collections.defaultdict(list)
        for f in fs:
            by_series[f.series].append(f)
        for ser in by_series.values():
            for f, nxt in zip(ser, ser[1:]):
                f.next_first = nxt.first
    return dict(sorted(mods.items())), dict(sorted(untimed.items()))


def may_overlap(lf, start, end):
    """False when a file certainly holds no line inside [start, end]. File names are not trusted
    for hourly logs (ctx-2026-11-23-12.log can run into 13:xx); the next file of the same series
    starting before the window is."""
    if lf.first > end + dt.timedelta(seconds=2):
        return False
    if lf.next_first is not None and lf.next_first < start - dt.timedelta(seconds=2):
        return False
    t = name_ts(
        lf.path
    )  # rotated *_YYYY-MM-DD_HHMMSS.gz: named by rotation (= last line) time
    if t is not None and t < start - dt.timedelta(seconds=1):
        return False
    return True


# --------------------------------------------------------------------------- lines

RX_P_SPD = re.compile(
    r"^\[\d{4}-\d\d-\d\d [\d:.]+\]\s*(?:\[([^\]]+)\]\s*)?(?:\[(trace|debug|info|warning|warn|error|critical)\]\s*)?"
)
RX_P_GLOG = re.compile(r"^([IWEDF])(?:\d{8}|\d{4}) [\d:.]+\s+(?:\d+\s+)?(?::\]\s*)?")
RX_P_PM2 = re.compile(r"^\d{4}-\d\d-\d\d [\d:.]+ [+-]\d\d:\d\d:\s*")
RX_P_QDEV = re.compile(
    r"^\d\d-\d\d-\d\d [\d:.]+\([+-]?[\d.]+h\)\s+(TRACE|DEBUG|INFO|WARN|ERROR)?\s*"
)
RX_P_ROS = re.compile(
    r"^(?:\x1b\[[0-9;]*m)?\[\s*(DEBUG|INFO|WARN|ERROR|FATAL)\s*\]\s*\[[\d.]+\]:\s*"
)
RX_ANSI = re.compile(r"\x1b\[[0-9;]*m")
RX_MCU_SRC = re.compile(r"^\[McuSaveLogNode\.cc:\d+\]\s*")
RANK = {
    "trace": 0,
    "debug": 0,
    "D": 0,
    "DEBUG": 0,
    "TRACE": 0,
    "info": 1,
    "I": 1,
    "INFO": 1,
    "warning": 2,
    "warn": 2,
    "W": 2,
    "WARN": 2,
    "error": 3,
    "critical": 3,
    "E": 3,
    "F": 3,
    "ERROR": 3,
    "FATAL": 3,
}


RX_IDS = (
    re.compile(r"\b\d+#[A-Za-z0-9_-]{6,}"),  # nav action ids: 28#n7XAyJ19j2Vq3thrWRydH
    re.compile(
        r"\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{12,}\b"
    ),  # long random ids
    re.compile(r"(?:\b[0-9A-Fa-f]{2}\b\s*){3,}"),
)  # CAN payload bytes: 01 40 00 6F 00 A8 FF EA


def msg_key(text):
    """Text that is equal for the 'same' message: numbers and ids replaced, but not what makes it
    another message (keep_tokens: fault codes, signal names, 0 -> 1 against 1 -> 0)."""
    s = keep_tokens(text[:600])
    for rx in RX_IDS:
        s = rx.sub("ID", s)
    return RX_NUM_LIST.sub("N...", norm_msg(s))


RX_NUM_LIST = re.compile(r"N(?:\s*[,;|]\s*N)+")  # "N, N, N" lists of any length


def render(label, line):
    """(level rank 0-3, message without the timestamp prefix)."""
    lvl, text = None, line
    m = RX_P_SPD.match(line)
    if m:
        tag, lvl = m.group(1), m.group(2)
        text = line[m.end() :]
        if tag and tag != label and tag not in TAG_ALIASES.get(label, ()):
            text = "[%s] %s" % (tag, text)
        if label == "mcu_logger":
            text = RX_MCU_SRC.sub("", text)
            if "LOG_ERROR" in text:
                lvl = "error"
            elif "LOG_WARN" in text:
                lvl = "warn"
    else:
        for rx in (RX_P_GLOG, RX_P_PM2, RX_P_QDEV, RX_P_ROS):
            m = rx.match(line)
            if m:
                lvl = m.group(1) if m.groups() else None
                text = line[m.end() :]
                break
        if lvl == "W" and label in GLOG_W_IS_INFO:
            lvl = "I"
    text = RX_ANSI.sub("", text).rstrip()
    return RANK.get(lvl, 1), text


# --------------------------------------------------------------------------- window


def read_window(d, mods, start, end, args):
    """Read [start, end] of every module (plus the --new baseline before start).
    Returns the kept lines and the counters for the summary."""
    slack = dt.timedelta(seconds=2)
    base_start = start - dt.timedelta(seconds=args.new) if args.new else start
    grep = re.compile(args.grep, re.I if args.ignore_case else 0) if args.grep else None
    kept, counts, last_t, noise = [], collections.Counter(), {}, collections.Counter()
    per_module, routine, seq = collections.Counter(), collections.Counter(), 0
    for label, files in mods.items():
        skip_rx = (
            STATE_DUMPS[label][0]
            if label in STATE_DUMPS and not args.state_ok(label)
            else None
        )
        baseline = set()
        for lf in files:
            if not may_overlap(lf, base_start, end):
                continue
            last = None
            with open_text(lf.path) as fh:
                for line in fh:
                    t = parse_ts_any(line, d)
                    if t is None:
                        if last is None:
                            continue
                        t = last  # continuation line (multi-line MCU blobs, tracebacks)
                    else:
                        last = t
                    if t < base_start:
                        continue
                    if t > end:
                        if t > end + slack:
                            break
                        continue
                    line = line.rstrip("\n")
                    if t >= start:
                        args.in_window += 1
                    if skip_rx is not None and skip_rx.search(line):
                        continue
                    if grep and not grep.search(line):
                        continue
                    rank, text = render(label, line)
                    if rank < args.min_rank:
                        continue
                    key = msg_key(text)
                    if t < start:  # --new baseline: remember what is routine
                        baseline.add(key)
                        continue
                    if not args.noise:
                        why = noise_tag(key)
                        if why:
                            noise[(label, why)] += 1
                            continue
                    if key in baseline:
                        routine[label] += 1
                        continue
                    k = (label, key)
                    counts[k] += 1
                    per_module[label] += 1
                    last_t[k] = t
                    if args.keep == 0 or counts[k] <= args.keep:
                        seq += 1
                        kept.append((t, seq, label, rank, text, k, counts[k]))
    kept.sort(key=lambda r: (r[0], r[1]))
    return kept, counts, last_t, noise, per_module, routine


def fmt_line(r, width, labw, counts, last_t):
    t, _, label, rank, text, k, nth = r
    if width and len(text) > width:
        text = text[: width - 1] + "…"
    rep = (
        "  [x%d, last %s]" % (counts[k], fmt_t(last_t[k]))
        if nth == 1 and counts[k] > 1
        else ""
    )
    return "%s %-*s %s %s%s" % (
        fmt_t(t),
        labw,
        label,
        {2: "W", 3: "E"}.get(rank, " "),
        text,
        rep,
    )


def parse_end(d, start, s):
    return d.parse_end(start, s)


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start", nargs="?")
    ap.add_argument("end", nargs="?", help="end time, or +SECONDS after start")
    ap.add_argument(
        "--modules",
        action="store_true",
        help="list the modules found in this dump and exit",
    )
    ap.add_argument(
        "--module",
        help="comma-separated module names (substring match) or top-level folders to include",
    )
    ap.add_argument(
        "--exclude", help="comma-separated module names to leave out (substring match)"
    )
    ap.add_argument("--grep", help="only lines matching this regex")
    ap.add_argument(
        "-i", "--ignore-case", action="store_true", help="case-insensitive --grep"
    )
    ap.add_argument(
        "--level",
        choices=("warn", "error"),
        help="only warnings+errors, or only errors",
    )
    ap.add_argument(
        "--new",
        type=float,
        nargs="?",
        const=60.0,
        default=0.0,
        metavar="SECONDS",
        help="hide messages already seen in the SECONDS (default 60) before the window: shows what changed",
    )
    ap.add_argument(
        "--keep",
        type=int,
        default=1,
        help="show each repeated message this many times (0 = all)",
    )
    ap.add_argument(
        "--width",
        type=int,
        default=240,
        help="cut lines to this many characters (0 = no cut)",
    )
    ap.add_argument("--noise", action="store_true", help="keep known-noise lines")
    ap.add_argument(
        "--all", action="store_true", help="include the periodic state dumps"
    )
    ap.add_argument(
        "--limit", type=int, default=300, help="most lines to print (middle is cut)"
    )
    ap.add_argument(
        "--out", help="write all lines to this file; print only the summary"
    )
    args = ap.parse_args()

    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    mods, untimed = discover(d)

    if args.modules:
        print(
            "Modules in %s (first timestamp of the earliest file; * = skipped by default, see --help):"
            % d.inner
        )
        for label, files in mods.items():
            mb = sum(os.path.getsize(f.path) for f in files) / 1e6
            print(
                "  %s %-24s %4d files %8.1f MB  from %s"
                % (
                    (
                        "*"
                        if label in STATE_DUMPS and STATE_DUMPS[label][0] is None
                        else " "
                    ),
                    label,
                    len(files),
                    mb,
                    fmt_dt(files[0].first),
                )
            )
        if untimed:
            print(
                "Files without timestamps (not read): "
                + ", ".join("%s (%d)" % (k, len(v)) for k, v in untimed.items())
            )
        return
    if not args.start or not args.end:
        ap.error("give <start> and <end> (or --modules)")

    start = d.parse_when(args.start)
    end = parse_end(d, start, args.end)
    if end < start:
        sys.exit("end is before start")
    inc = (
        [x.strip() for x in args.module.split(",") if x.strip()] if args.module else []
    )
    exc = (
        [x.strip() for x in args.exclude.split(",") if x.strip()]
        if args.exclude
        else []
    )
    tops = {k: top_folders(d, v) for k, v in mods.items()}

    def named(x, label):
        # a module label (substring) or a top-level folder of the dump (camera_server_ipu, nav_client)
        return x in label or x in tops[label]

    if inc:
        for x in inc:
            if not any(named(x, k) for k in mods):
                sys.stderr.write(
                    "# --module %r matches no module in this dump (--modules lists them)\n"
                    % x
                )
        mods = {k: v for k, v in mods.items() if any(named(x, k) for x in inc)}
    if exc:
        mods = {k: v for k, v in mods.items() if not any(named(x, k) for x in exc)}
    args.state_ok = lambda label: args.all or any(x in label for x in inc)
    skipped = sorted(
        k
        for k in mods
        if k in STATE_DUMPS and STATE_DUMPS[k][0] is None and not args.state_ok(k)
    )
    mods = {k: v for k, v in mods.items() if k not in skipped}
    args.min_rank = {"warn": 2, "error": 3}.get(args.level, 0)
    args.in_window = 0

    kept, counts, last_t, noise, per_module, routine = read_window(
        d, mods, start, end, args
    )

    labw = max([len(r[2]) for r in kept] + [10])
    out = [fmt_line(r, args.width, labw, counts, last_t) for r in kept]
    head = (
        "# window %s .. %s robot-local (UTC%+g h); %d lines from %d modules, %d shown%s"
        % (
            fmt_dt(start) + start.strftime(".%f")[:4],
            fmt_t(end),
            d.offset_h,
            sum(per_module.values()),
            len(per_module),
            len(out),
            (
                " (each message %s, repeats counted as [xN, last time])"
                % ("once" if args.keep == 1 else "at most %d times" % args.keep)
                if args.keep
                else ""
            ),
        )
    )
    summary = []
    if routine:
        summary.append(
            "# hidden by --new %g: %d lines whose message already appeared in the %g s before the window (%s)"
            % (
                args.new,
                sum(routine.values()),
                args.new,
                ", ".join("%s %d" % kv for kv in routine.most_common()),
            )
        )
    if noise:
        summary.append(
            "# dropped known noise (--noise keeps it): "
            + "; ".join(
                "%d %s (%s)" % (n, label, why)
                for (label, why), n in noise.most_common()
            )
        )
    if skipped:
        summary.append(
            "# skipped state dumps (--all or --module to include): "
            + ", ".join(skipped)
        )
    if not per_module and args.in_window:
        summary.append(
            "# None of the %d lines in this window passed the filters (--grep/--level/--new/--module, noise)."
            % args.in_window
        )
    elif not per_module:
        firsts = [f.first for fs in mods.values() for f in fs]
        summary.append(
            "# No lines in this window. Times without a date use the collection date (%s); log files here start between %s and %s."
            % (
                d.collected.date() if d.collected else "?",
                fmt_dt(min(firsts)) if firsts else "-",
                fmt_dt(max(firsts)) if firsts else "-",
            )
        )

    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write("\n".join([head] + out + summary) + "\n")
        print(head)
        print("# all lines written to %s" % os.path.abspath(args.out))
        print(
            "# per module: "
            + ", ".join("%s %d" % kv for kv in per_module.most_common())
        )
        print("\n".join(summary))
        return
    print(head)
    if len(out) > args.limit:
        half = args.limit // 2
        out = (
            out[:half]
            + [
                "# ... %d lines cut: narrow the window, add --grep/--module, or use --out"
                % (len(out) - 2 * half)
            ]
            + out[-half:]
        )
    if out:
        print("\n".join(out))
    if summary:
        print("\n".join(summary))


if __name__ == "__main__":
    main()
