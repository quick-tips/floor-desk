"""Shared helpers for the Quicktron log-dump scripts (Python stdlib only).

Not a command: the other scripts in this folder import it. Each script starts with

    sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

because `python -I` leaves the script's own folder off sys.path. That folder is the skill's
scripts folder, never the dump. Do not name a script after a stdlib module (it would shadow it).

What lives here: finding the dump folders (Dump), reading plain and .gz logs safely
(open_text), timestamps and the UTC offset, time windows over rotated files (iter_window),
the vendor error dictionary (code_info), known noise (KNOWN_NOISE), message normalisation.
"""

import collections
import datetime as dt
import glob
import gzip
import json
import os
import re
import sys
import zlib

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

UTC = dt.timezone.utc
FUTURE = (
    {}
)  # path -> date in its name, for log files dated after the collection (Dump.is_future)
RX_NAME_DATE = re.compile(r"(20\d\d)-(\d\d)-(\d\d)")
# pm2_agent logs in time order ("latest" sorts before "previous"); Dump.files drops the repeats
PM2_LOGS = ("nav_client/pm2_agent_previous/*.log", "nav_client/pm2_agent*/*.log")

# --------------------------------------------------------------------------- dump


class Dump:
    def __init__(self, path):
        path = os.path.abspath(path)
        cands = [path]
        for _ in range(2):  # zip extraction often nests the folder twice
            nxt = []
            for c in cands:
                try:
                    nxt += [
                        os.path.join(c, d)
                        for d in sorted(os.listdir(c))
                        if os.path.isdir(os.path.join(c, d))
                    ]
                except OSError:
                    pass
            cands += nxt
        self.inner = next(
            (
                c
                for c in cands
                if os.path.isdir(os.path.join(c, "nav_client"))
                or os.path.isdir(os.path.join(c, "nav_process"))
            ),
            None,
        )
        if not self.inner:
            sys.exit(
                "No folder containing nav_client/ or nav_process/ found under " + path
            )
        self.outer = os.path.dirname(self.inner)
        m = re.search(
            r"(\d{1,3}(?:\.\d{1,3}){3})_(\d{12})", os.path.basename(self.inner)
        )
        self.ip = m.group(1) if m else "?"
        self.collected = dt.datetime.strptime(m.group(2), "%y%m%d%H%M%S") if m else None
        mo = re.search(
            r"(\d{1,3}(?:\.\d{1,3}){3})_(\d{12})", os.path.basename(self.outer)
        )
        self.requested = (
            dt.datetime.strptime(mo.group(2), "%y%m%d%H%M%S") if mo else None
        )
        self._offset = None

    def p(self, *parts):
        return os.path.join(self.inner, *parts)

    def files(self, *globs):
        out, seen = [], set()
        for g in globs:
            for f in sorted(glob.glob(os.path.join(self.inner, g))):
                if (
                    f not in seen
                    and os.path.isfile(f)
                    and os.path.getsize(f) > 0
                    and not self.is_future(f)
                ):
                    seen.add(f)
                    out.append(f)
        return out

    def is_future(self, f):
        """True for a log file whose name dates it more than 2 days after the collection: left over
        from a robot clock jump (the robot's log cleanup keeps it, as it looks new). The scripts leave
        it out, as it would stretch every time span; it is listed in FUTURE, with one warning.
        """
        if not self.collected:
            return False
        m = RX_NAME_DATE.search(os.path.basename(f))
        if not m:
            return False
        try:
            t = dt.datetime(*map(int, m.groups()))
        except ValueError:
            return False
        if t <= self.collected + dt.timedelta(days=2):
            return False
        if not FUTURE:
            sys.stderr.write(
                "[warn] left out log files dated after the collection (%s), e.g. %s: a robot clock jump\n"
                % (self.collected.date(), os.path.relpath(f, self.inner))
            )
        FUTURE[f] = t
        return True

    def nav(self, module):
        """Files of a nav_process module: rotated nav_process/<module>_gz/*.gz, then the current .log."""
        return self.files(
            "nav_process/%s_gz/*.gz" % module, "nav_process/%s.log" % module
        )

    # local time = utc + offset (hours)
    @property
    def offset_h(self):
        if self._offset is None:
            self._offset = detect_offset(self)
        return self._offset

    def unix_to_local(self, ts):
        if ts > 1e12:
            ts /= 1000.0
        return dt.datetime.fromtimestamp(ts, UTC).replace(tzinfo=None) + dt.timedelta(
            hours=self.offset_h
        )

    def parse_when(self, s):
        s = s.strip()
        for fmt in (
            "%Y-%m-%d %H:%M:%S.%f",
            "%Y-%m-%d %H:%M:%S",
            "%Y-%m-%dT%H:%M:%S",
            "%Y-%m-%d %H:%M",
        ):
            try:
                return dt.datetime.strptime(s, fmt)
            except ValueError:
                pass
        base = (self.collected or dt.datetime.now()).date()
        for fmt in ("%H:%M:%S.%f", "%H:%M:%S", "%H:%M"):
            try:
                t = dt.datetime.strptime(s, fmt).time()
                return dt.datetime.combine(base, t)
            except ValueError:
                pass
        sys.exit("Cannot parse time: " + s)

    def parse_end(self, start, s):
        """End of a window: a time, or "+SECONDS" after start."""
        if s.startswith("+"):
            return start + dt.timedelta(seconds=float(s[1:]))
        return self.parse_when(s)


# --------------------------------------------------------------------------- reading files

# path -> error, for .gz files that ended early (truncated by a reboot or a cut-off copy).
# Their lines up to the damage are still read. report.py lists them under Data coverage.
DAMAGED = {}


class _SafeGzip:
    """Iterate a .gz log and stop quietly at a truncated or corrupt end instead of crashing."""

    def __init__(self, path):
        self.path = path
        self.fh = gzip.open(path, "rt", encoding="utf-8", errors="replace")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        try:
            self.fh.close()
        except Exception:
            pass

    def __iter__(self):
        try:
            for line in self.fh:
                yield line.replace("\x00", "") if "\x00" in line else line
        except (EOFError, zlib.error, OSError) as e:  # gzip.BadGzipFile is an OSError
            if self.path not in DAMAGED:
                DAMAGED[self.path] = "%s: %s" % (type(e).__name__, e)
                sys.stderr.write(
                    "[warn] damaged file, read up to the damage: %s (%s)\n"
                    % (self.path, DAMAGED[self.path])
                )


class _Text:
    """A plain log file without NUL bytes: mcu_logger/default.log can hold serial garbage (\\x00) that
    would make saved script output look like a binary file to other tools."""

    def __init__(self, path):
        self.fh = open(path, encoding="utf-8", errors="replace")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.fh.close()

    def __iter__(self):
        for line in self.fh:
            yield line.replace("\x00", "") if "\x00" in line else line

    def read(self, *a):
        return self.fh.read(*a).replace("\x00", "")


def open_text(path):
    if path.endswith(".gz"):
        return _SafeGzip(path)
    return _Text(path)


# --------------------------------------------------------------------------- timestamps

RX_SPD = re.compile(r"^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?\]")
RX_GLOG = re.compile(r"^[IWEDF](\d{4})(\d\d)(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?")
RX_PM2 = re.compile(
    r"^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))? [+-]\d\d:\d\d:"
)
RX_GLOG_NOYEAR = re.compile(r"^[IWEF](\d\d)(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?")
DEFAULT_YEAR = [dt.datetime.now().year]


def parse_ts(line):
    if not line:
        return None
    c = line[0]
    m = None
    if c == "[":
        m = RX_SPD.match(line)
    elif c in "IWEDF":
        m = RX_GLOG.match(line)
        if not m:
            m2 = RX_GLOG_NOYEAR.match(line)
            if m2:
                mo, d, h, mi, s, frac = m2.groups()
                return dt.datetime(
                    DEFAULT_YEAR[0],
                    int(mo),
                    int(d),
                    int(h),
                    int(mi),
                    int(s),
                    int((frac or "0")[:6].ljust(6, "0")),
                )
    elif c.isdigit():
        m = RX_PM2.match(line)
    if not m:
        return None
    y, mo, d, h, mi, s, frac = m.groups()
    return dt.datetime(
        int(y),
        int(mo),
        int(d),
        int(h),
        int(mi),
        int(s),
        int((frac or "0")[:6].ljust(6, "0")),
    )


# qdevice_rs logs (error_mapper, log_extractor, audio_proxy, msg_broker) print UTC plus the local
# offset: "26-11-17 12:48:46.954(-6h)" = 06:48:46.954 local.
RX_QDEV = re.compile(
    r"^(\d\d)-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)(?:\.(\d+))?\(([+-]?\d+(?:\.\d+)?)h\)"
)
# ROS-style lines (camera_server_ipu/err): "\x1b[31m[ERROR] [1795542969.387152379]: ..." (unix UTC).
RX_ROS = re.compile(
    r"^(?:\x1b\[[0-9;]*m)?\[\s*(?:DEBUG|INFO|WARN|ERROR|FATAL)\s*\]\s*\[(\d{10}\.\d+)\]"
)


def parse_ts_any(line, d):
    """parse_ts plus the qdevice and ROS formats, all as robot-local time (needs the Dump for ROS)."""
    t = parse_ts(line)
    if t is not None or not line:
        return t
    m = RX_QDEV.match(line)
    if m:
        y, mo, dd, h, mi, s, frac, off = m.groups()
        t = dt.datetime(
            2000 + int(y),
            int(mo),
            int(dd),
            int(h),
            int(mi),
            int(s),
            int((frac or "0")[:6].ljust(6, "0")),
        )
        return t + dt.timedelta(hours=float(off))
    m = RX_ROS.match(line)
    if m:
        return d.unix_to_local(float(m.group(1)))
    return None


RX_NAME_TS = re.compile(r"(\d{4})-(\d\d)-(\d\d)[_-](\d\d)(\d\d)(\d\d)")


def name_ts(path):
    m = RX_NAME_TS.search(os.path.basename(path))
    if not m:
        return None
    return dt.datetime(*map(int, m.groups()))


def window_files(files, start, end):
    """Rotated *_YYYY-MM-DD_HHMMSS.gz files are named by rotation (= end) time.
    Keep files that can contain [start, end]; always keep un-timestamped files."""
    keep, passed_end = [], False
    for f in files:
        t = name_ts(f)
        if t is None:
            keep.append(f)
            continue
        if passed_end:
            continue
        if t >= start - dt.timedelta(seconds=1):
            keep.append(f)
            if t >= end:
                passed_end = True
    return keep


def iter_window(files, start, end, carry=False):
    """Yield (ts, line) for lines whose timestamp is inside [start, end].
    carry=True: lines without a timestamp inherit the previous one (multi-line logs)."""
    for f in window_files(files, start, end):
        last = None
        with open_text(f) as fh:
            for line in fh:
                t = parse_ts(line)
                if t is None:
                    if not carry or last is None:
                        continue
                    t = last
                else:
                    last = t
                if t < start:
                    continue
                if t > end:
                    if name_ts(f) is None and not carry:
                        continue
                    break
                yield t, line.rstrip("\n")


def tail_lines(path, n=50):
    if path.endswith(".gz"):
        dq = collections.deque(maxlen=n)
        with open_text(path) as fh:
            for line in fh:
                dq.append(line)
        return list(dq)
    with open(path, "rb") as fh:
        fh.seek(0, 2)
        size = fh.tell()
        fh.seek(max(0, size - 200000))
        return fh.read().decode("utf-8", "replace").splitlines()[-n:]


def head_lines(path, n=50):
    out = []
    with open_text(path) as fh:
        for line in fh:
            out.append(line)
            if len(out) >= n:
                break
    return out


def first_last_ts(files):
    first = last = None
    for f in files:
        for line in head_lines(f, 80):
            t = parse_ts(line)
            if t:
                first = t if first is None or t < first else first
                break
    for f in files:
        if f.endswith(".gz") and len(files) > 3:
            t = name_ts(f)
            if t:
                last = t if last is None or t > last else last
                continue
        for line in reversed(tail_lines(f, 80)):
            t = parse_ts(line)
            if t:
                last = t if last is None or t > last else last
                break
    return first, last


def fmt_t(t):
    return t.strftime("%H:%M:%S.%f")[:-3] if t else "-"


def fmt_dt(t):
    return t.strftime("%Y-%m-%d %H:%M:%S") if t else "-"


def detect_offset(d):
    # 1) pm2 lines carry an explicit offset ("2026-11-22 06:00:01.498 -06:00:")
    for f in d.files(*PM2_LOGS):
        for line in head_lines(f, 20):
            m = re.match(
                r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)? ([+-])(\d\d):(\d\d):", line
            )
            if m:
                sign = -1 if m.group(1) == "-" else 1
                return sign * (int(m.group(2)) + int(m.group(3)) / 60.0)
    # 2) fusion "pub: <unix>" lines or camera "timestamp_ms=" lines vs the log prefix
    for f, rx in (
        (
            d.files(
                "fusion_server/fusion_server_gz/*.gz",
                "fusion_server/default.log",
                "fusion_server/latest.log",
            ),
            r"pub: (\d{10}\.\d+)",
        ),
        (
            d.files("camera_server_ipu/info_gz/*.gz", "camera_server_ipu/info.log"),
            r"timestamp_ms=(\d{13})",
        ),
    ):
        for ff in f[-1:]:
            for line in head_lines(ff, 400):
                m = re.search(rx, line)
                t = parse_ts(line)
                if m and t:
                    u = float(m.group(1))
                    u = u / 1000.0 if u > 1e12 else u
                    utc = dt.datetime.fromtimestamp(u, UTC).replace(tzinfo=None)
                    return round((t - utc).total_seconds() / 900.0) * 0.25
    return 0.0


# --------------------------------------------------------------------------- error codes

_ERRDICT = None


def error_dict(d):
    global _ERRDICT
    if _ERRDICT is not None:
        return _ERRDICT
    codes = {}
    for f in (os.path.join(d.outer, "params-v9.json"), d.p("param", "default.json")):
        if not os.path.isfile(f):
            continue
        try:
            j = json.load(open(f, encoding="utf-8"))
        except Exception:
            continue
        for k, v in j.items():
            if isinstance(v, dict) and isinstance(v.get("error_codes"), dict):
                for c, e in v["error_codes"].items():
                    desc, sol = e.get("description", {}), e.get("solution", {})
                    codes[c] = {
                        "level": e.get("level"),
                        "device": e.get("device_name"),
                        "en": desc.get("en-us"),
                        "zh": desc.get("zh-cn"),
                        "solution_en": sol.get("en-us"),
                    }
        if codes:
            break
    if not codes:
        sys.stderr.write(
            "[warn] no error dictionary in this dump (params-v9.json / param/default.json): "
            "codes are shown without vendor text\n"
        )
    _ERRDICT = codes
    return codes


def code_info(d, code):
    e = error_dict(d).get(code)
    if not e:
        return "?", "(not in error dictionary)", ""
    return (
        e.get("level") or "?",
        e.get("en") or e.get("zh") or "",
        e.get("solution_en") or "",
    )


# --------------------------------------------------------------------------- messages

# known-noise patterns: present on healthy robots / not causal by themselves
# Matched against normalised messages (numbers -> N, hex -> H) as well as raw lines.
KNOWN_NOISE = [
    (
        r"front_panel_version|back_panel_version",
        "nav_qcan register-read timeouts for panel version (chronic, cosmetic)",
    ),
    (r"can_data_name not find", "nav_qcan unknown CAN key (cosmetic)"),
    (
        r"get docker versions failed",
        "pm2 agent cannot run 'sudo docker ps' (monitoring only)",
    ),
    (r"report_error.*code: , msg:", "report_error.log is spammed with empty entries"),
    (r"R2000Detect.*getData wait", "obstacle R2000 detector latency stats"),
    (
        r"get (string|bool|int|double) not exist, return default",
        "missing optional parameter keys",
    ),
    (r"Disabled Point|Reg behavior", "nav_map load-time info"),
    (
        r"dictionary changed size during iteration",
        "nav_client action_monitor Python race (benign)",
    ),
    (
        r"odom delay , propagation failed|jump threhold",
        "fusion_server verbose EKF info",
    ),
    (r"is_need_save_image_|camera_pipeline_.*summary", "camera pipeline stats"),
    (r"DecToVpeek failed, fallback", "planner speed-profile fallback (info)"),
    (
        r"Missing or invalid MNB_flag field",
        "nav_default missing MNB_flag (seen on healthy runs)",
    ),
    # seen on healthy C56 and M100 runs
    (
        r"chassis spline move dis",
        "nav_default logs every chassis adjust move at [error] level (C56/M100: ~10/min while working)",
    ),
    (
        r"capability action:\w+ ref lang data not found",
        "missing translation text for a capability (cosmetic)",
    ),
    (
        r"can_data_name = (healthPercent|tempreture\w*|realPower|cycleCnt|pcb_tempreture|dc_dc_tempreture|bms_tempreture)\b",
        "nav_qcan battery/BMS telemetry register timeouts (chronic on C56/M100; telemetry only, not motion)",
    ),
    (
        r"JumpIdle_InstantCheck",
        "MCU position-jump check, fires on normal axis moves (C56/M100); matters only with a position error",
    ),
    (
        r"md disable flag",
        "MCU command while the drive is disabled: manual error reset / drive off (C56/M100); odd only outside a reset",
    ),
    (
        r"JumpIdle_DriftCheck.*drift overflow",
        "MCU drift check while the drive is disabled during an error reset (C56/M100); outside a reset check brake/backlash",
    ),
    (
        r"Files in /app/\.versions folder|File: \S+\.toml, App:|\[Versions\] - package name|\[Upgrade\] - get cbox ps versions:|\[Versions\] - get cbox new package versions",
        "pm2 agent version polling (matches 'error' only through the package name error_mapper)",
    ),
    (
        r"\[Disk\]\[Command\].*report_error_|pm(?:\d+|N)_agent_error\.log",
        "pm2 agent log-cleanup/command text (matches 'error' only through filename)",
    ),
    (r"\[Ping\] - ping box ips error", "pm2 agent box-ping check (monitoring only)"),
    # seen on M100 (nav_process 356_00_429_01, fusion_server 356_01_vos6004, camera_server_ipu 356_01_12_01)
    (
        r"Received duplicate messages, not processing!!",
        "system_tcp RCS periodic resend (~every 10 s, benign)",
    ),
    (
        r"get nav@is_mapping_mode not exist",
        "nav_default optional mapping-mode check (M100, cosmetic)",
    ),
    (
        r"\[Reset\] Scene config V(?:\d+|N) not enabled, skip",
        "nav_led unused scene config warning (cosmetic)",
    ),
    (
        r"Barcode error: barcode not in map, status=(?:6|N)\b|last_sent_barcode_: (?:-\d+|N)\b",
        "fusion_server status=6 normal-pass message logged at E level (M100)",
    ),
    (r"zmq read timeout", "fusion_server ZMQ polling timeout (M100, routine)"),
    (
        r"Invalid barcode parameters - side_length_pix:",
        "camera_server_ipu M100 localizer debug logged at E level",
    ),
    (
        r"CircleRegionDetection\.cc.*(?:idx_start:|obj_barcode_\.size\(\):)",
        "camera_server_ipu M100 circle-detector debug logged at E level",
    ),
    (
        r"dm(?:\d+|N)_localizer\.cpp.*detect circles end",
        "camera_server_ipu M100 localizer debug logged at E level",
    ),
    (
        r"QuicktronDecoder\.cc.*(?:Row (?:\d+|N): x_check=|X channel:|Y channel:)",
        "camera_server_ipu M100 decoder channel dump logged at E level",
    ),
    # M100 FlashHoldMC 356_00_110_00: repeated ~100 Hz for as long as any e-stop is active (obstacle EMC
    # MOC002520, bumper MOC002521, e-stop button) on three robots; a consequence, not a separate fault
    (
        r"track error happend, errType:(?:0|N)\b",  # serial garbage can eat the "traj-"
        "MCU repeats this while an e-stop / bumper / obstacle EMC is active (M100)",
    ),
    (
        r"odomAvailability emc stop flag set to",
        "MCU repeats this while an e-stop / bumper / obstacle EMC is active (M100)",
    ),
    # nav_default at every boot (M100, C56): one line per code in the dictionary, all at once
    (
        r"\[ContextSetData\] type:bool key:(?:MOC|NAV|QSH|CAM|UWB|OBS)[0-9A-FN]+ set to (?:true|false)",
        "nav_default loads one flag per error code at boot: the code name here is not an occurrence",
    ),
    # M5F at every boot and while idle, on healthy robots too (seen on four M5F, 2026-12)
    (
        r"is_ql_tray_lift_disable\.h:(?:\d+|N)\] Failed to get axis info for axis: tray_lift",
        "nav_default asks for the tray_lift axis before the MCU is up (M5F boot)",
    ),
    (
        r"possible EventEmitter memory leak detected",
        "nav_default script listeners registered at boot (cosmetic)",
    ),
    (
        r"connect touch screen error:'PanelManage' object has no attribute 'ID'",
        "nav_client touch_panel polling on a robot without a touch screen",
    ),
    (
        r"parse_io_config (?:\d+|N)\] IO \S+ don't have key 'filter_cnt'",
        "MCU IO config without the optional filter_cnt at boot (cosmetic)",
    ),
    # every model, on healthy robots too (38 dumps, 2026-11/12)
    (
        r"SensorThread_(?:diagnostic|filter)\.cpp:(?:\d+|N)\] \[DIAG\]",
        "obstacle runs its filters again when a scan has no hit; its nearest=(0,0,0) is always zero",
    ),
    (
        r"helper \| actionId not in cache",
        "nav_client reply-cache miss, twice per RCS action (cosmetic)",
    ),
    (
        r"\[IsObstacleExist\] cur oa_status is EMC_STOP or ms is error",
        "oa_detect_result repeats this for as long as an e-stop or MCU error is active",
    ),
    (
        r"checkDirectoryExists error:ENOENT|getLowerInfo error: Error: ENOENT",
        "pm2 agent looks for folders and files this model does not have",
    ),
    (
        r"^\s*(?:dsp_\w+|\w+_frames|\w+_mm|\w+_error_deg|wrong_decoded_ids|image_samples|map_revision|pass_id):"
        r"|message_type: 'ipu_quality",
        "pm2 agent camera statistics (M5F; 'failed' and 'error' are only field names)",
    ),
    (r"audio name \w+ not found", "nav_default sound file missing (cosmetic)"),
    (
        r"workbin_nav_set_blackboard\.h:(?:\d+|N)\] param: \w+ has an? empty or invalid value",
        "nav_default optional action parameter left empty (C56)",
    ),
    (r"getLatency error", "nav_hmi cannot measure the RCS delay (M5F, all the time)"),
]


def noise_tag(s):
    for rx, why in KNOWN_NOISE:
        if re.search(rx, s):
            return why
    return ""


# What tells two messages apart although the rest is equal: fault codes, MCU error numbers, signal
# names (CE_BTN_4 is RESET, CE_BTN_5 is START) and the direction of a 0/1 change. And the lidar driver
# R2000Detect: printed as "RNDetect" it was taken for a second kind of lidar.
RX_KEEP = re.compile(
    r"\b(?:MOC|NAV|QSH|CAM|UWB|OBS|REM|EM)[0-9A-F]{6}\b|(?<=err:)0x[0-9a-fA-F]{4}\b"
    r"|(?<=name : )\w+|(?<=VALUE_UPDATED: )\w+|\b[01] -> [01]\b|\bold:[01] new:[01]\b"
    r"|\bR2000(?=Detect|\])"
)
_HIDE = {ord(c): 0xE000 + i for i, c in enumerate("0123456789xX")}
_SHOW = {v: k for k, v in _HIDE.items()}


def keep_tokens(s):
    """Shield RX_KEEP's matches from the number and id replacement in norm_msg (which shows them again)."""
    return RX_KEEP.sub(lambda m: m.group(0).translate(_HIDE), s)


def norm_msg(s):
    s = keep_tokens(s)
    s = re.sub(r"^\[\d{4}-\d\d-\d\d [^\]]*\]\s*", "", s)
    s = re.sub(r"^[IWEDF]\d{4,8} \d\d:\d\d:\d\d(\.\d+)?\s*(\d+\s+)?", "", s)
    s = re.sub(r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)? [+-]\d\d:\d\d:\s*", "", s)
    s = re.sub(r"0x[0-9a-fA-F]+", "H", s)
    s = re.sub(r"[-+]?\d+(\.\d+)?(e[-+]?\d+)?", "N", s)
    s = re.sub(r"'[A-Za-z0-9_-]{15,}'", "'ID'", s)
    return s.translate(_SHOW).strip()[:200]


def runs(items, key=lambda x: x[1]):
    """Collapse consecutive items with the same key -> (first, last, count)."""
    out = []
    for it in items:
        if out and key(out[-1][1]) == key(it):
            out[-1][1] = it
            out[-1][2] += 1
        else:
            out.append([it, it, 1])
    return out
