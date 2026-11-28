#!/usr/bin/env python3
"""Check that the scripts still find the key facts of the worked examples.

    python -I selftest.py [--library DIR] [--only ref,c56,m5] [-v]

Runs the scripts on the dumps of the worked examples (references/case_*.md) and checks that each
output contains the expected facts (regexes), that the script exits 0 and prints no traceback.
The dumps are looked up by folder name in --library (default: the Robot Log Analyzer library,
%APPDATA%/robot-log-analyzer/library); missing dumps are skipped, not failed. Exit code 1 when a
check fails. Run it after changing a script, and add a check for each new finding a script
should keep producing. About 30-60 s.
"""
import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I leaves this folder off sys.path

import argparse
import concurrent.futures
import re
import subprocess
import time

HERE = os.path.dirname(os.path.abspath(__file__))

# case -> dump folder names (first one found in the library is used)
DUMPS = {
    "ref": ["172.25.40.133_261122112400", "172.25.40.133_261122112500"],  # MOC002301 arc turn (M5)
    "c56": ["172.25.40.165_261123132022"],                                # QSH000007 bin take (C56)
    "m5": ["172.25.40.149_261117064500"],                                 # MOC002102 CE loop + homing (M5)
    "m100_143": ["10.0.2.143_261127114700"],                              # silent stall: MoveL 5093-5096 never started (M100)
    "m100_131": ["10.0.2.131_261128092933"],                              # silent stall: stuck at 98.07% + no link drop (M100)
    "m100_154": ["10.0.2.154_261128093620"],                              # MOC002520 obstacle EMC dynamic side-entry (M100)
}

# (case, script, args, [regexes that must all appear in stdout; "stderr:<regex>" checks stderr])
CHECKS = [
    ("ref", "report.py", ["--no-errors"], [r"MOC002301", r"ENDS on point 10657 which has NO code value",
                                           r"Pe position too low", r"dis_barcode .* reached 4\.37 m", r"Code 6318 WAS read before"]),
    ("ref", "qr.py", ["6316", "6317", "6318"], [r"=== barcode 6318\nvision_record reads: 4"]),
    ("ref", "mcu.py", ["11:24:05", "11:24:07", "--every", "5"], [r"PushError .*0x2301", r"Pe position too low"]),
    ("ref", "window.py", ["11:24:03", "+6", "--new"], [r"add error:MOC002301"]),
    ("ref", "stall.py", [], [r"No silent stalls"]),

    ("c56", "report.py", ["--no-errors"], [r"QSH000007"]),
    ("c56", "actions.py", [], [r"FAILED\s+WorkbinArmTake\s+NfhFwpVjmo9FTpeZ_y-_J\s+err QSH000007.*arm_stretch margin 3 mm",
                               r"no arm_stretch axis_stop", r"arm_stretch axis_stop in 77/77"]),
    ("c56", "bt.py", ["13:16:11.8", "13:16:32"], [r"CheckCanSignal\s+FAILURE\s+x855 until 13:16:30\.825",
                                                  r"ExecSubTree subtree \[WorkbinArmTake\] status: \[FAILURE\]"]),
    ("c56", "signals.py", ["13:16:11.8", "+20"], [r"clamp_beam_sensor_state\s+0 -> 1"]),
    ("c56", "axis.py", ["13:16:15.5", "13:16:32"], [r"# arm_stretch: .*pos -0\.0021 -> 0\.8782", r"io arm_stretch_zero 1 -> 0"]),
    ("c56", "window.py", ["13:16:15", "13:16:32", "--new"], [r"event name: ArmTakeFailed", r"report_error_code:QSH000007"]),
    ("c56", "params.py", ["axis", "arm_stretch"], [r"current_threshold 35 A", r"homeSensor: arm_stretch_zero"]),
    ("c56", "errors.py", ["--module", "nav_default"], [r"chassis spline move dis.*noise"]),

    ("m5", "report.py", ["--no-errors"], [r"NAV050084", r"MOC002102"]),
    ("m5", "errors.py", ["--module", "nav_qcan"], [r"stderr:damaged file, read up to the damage: .*nav_qcan_2026-11-05_225938\.gz",
                                                  r"front_panel_version.*noise"]),
    ("m5", "window.py", ["2026-11-17 05:39:53", "+3", "--new"], [r"CE_BTN_4_INACT InActive", r"add error:MOC002102"]),
    ("m5", "signals.py", ["2026-11-17 06:50:27", "+12"], [r"wait io tray_lift_limit\s+0 \(first seen\)",
                                                          r"io\s+tray_lift_limit\s+0 -> 1", r"TrayZeroPositionAct\s+Active"]),
    ("m5", "bt.py", ["2026-11-17 06:50:27", "+4"], [r"AxisHome\s+FAILURE\s+took 0\.95 s", r"IsTrayHome\s+FAILURE"]),
    ("m5", "axis.py", ["2026-11-17 06:50:28.5", "+10"], [r"I\s+15\.98 A .*peak current", r"tray_lift errors: 0x2102 \(MOC002102\)",
                                                         r"io tray_lift_limit 0 -> 1"]),
    ("m5", "axis.py", ["2026-11-17 06:30:00", "+1", "--axis", "wheel"], [r"left_wheel .*rpm\s+734\.0/\s+0\.0 .*drv -1"]),
    ("m5", "axis.py", ["2026-11-17 06:50:29.5", "+0.6", "--source", "mcu", "--axis", "tray_lift"], [r"I\s+16\.00 A"]),
    ("m5", "params.py", ["signal", "tray_lift_limit"], [r"frame 2, byte 5, mask 64 \(0x40\)", r"homeSensor of axis tray_lift"]),
    ("m5", "params.py", ["signal", "CE_BTN_5"], [r"reg 17, mask 32 \(0x20\)", r"script onCE_BTN_5_INACT"]),
    ("m5", "params.py", ["show", "/system/nav/basic.axis.tray_lift.home_velocity"], [r"^0\.02$"]),
    ("m5", "actions.py", ["--no-axes"], [r"FAILED\s+Newadsorption\s+\S+\s+err QSH000008"]),
    ("m5", "mcu.py", ["2026-11-17 06:30:00", "+0.3", "--every", "50"], [r"x=1701\.\d+ y=3002\.\d+"]),
    ("m5", "online.py", [], [r"_close_socket_clean"]),

    ("m100_143", "stall.py", [], [r"Silent stall 1: 2026-11-27 11:34:55 .* standing 1261 s",
                                  r"PowerSwitch InActive at 11:55:59\.469, then cancelled \(CancelAction\) at 11:55:59\.883",
                                  r"MoveL id 5093", r"MoveL id 5096"]),
    ("m100_143", "report.py", ["--no-errors"], [r"Asked for \(outer folder\): 2026-11-27 11:47:00",
                                                r"\| STALL \| err \| Silent stall: standing 1261 s",
                                                r"### Silent stalls \(no error code\)",
                                                r"decode events: success 141785, failed 104595.*insufficient contrast 11054",
                                                r"attachment reference code"]),
    ("m100_143", "online.py", [], [r"15 RCS socket drop\(s\) \(_close_socket_clean\) and 16 recv-null reconnect\(s\)",
                                   r"2026-11-27 11:55:28\s+utils\s+QS request: unregister"]),
    ("m100_143", "qr.py", ["8325"], [r"conf 0 offset \(.*mm.*camera offset"]),

    ("m100_131", "stall.py", [], [r"Silent stall 1: 2026-11-28 07:21:04 .* standing 479 s",
                                  r"cancelled \(CancelAction\) at 07:29:04\.118",
                                  r"path 16438 move x23895", r"cmd_cmpl_pct=0\.980739"]),
    ("m100_131", "report.py", ["--no-errors"], [r"Asked for \(outer folder\): 2026-11-28 09:29:33",
                                                r"Large unrotated log files \(> 200 MB\): `camera_server_ipu/err/camera_server_err` \(809 MB\)",
                                                r"\| STALL \| err \| Silent stall: standing 479 s",
                                                r"decode events: success 0, failed 10464.*E-level log only"]),
    ("m100_131", "online.py", [], [r"0 RCS socket drops in logs",
                                   r"ethUSB0\s+\(10\.0\.2\.131\)\s+RX pkt=\d+\s+err=0\s+drop=0"]),
    ("m100_131", "timeline.py", ["07:19:00", "07:21:10", "--step", "2.0"], [r"nav_info bar_code stayed fixed at 387 while the robot moved 50\.\d m"]),

    ("m100_154", "stall.py", [], [r"No silent stalls"]),
    ("m100_154", "report.py", ["--no-errors"], [r"\| fusion_server \| 2026-11-28 09:21:20 \| .* \| 52\.1 \|",
                                                r"start emc stop at 09:34:31\.168: cur_speed=1\.04 m/s, agv_2_barrer_dis=0\.35 m, soft_dis=1\.55 m",
                                                r"Live obstacle bbox before fault: x=\[0\.72, 6\.72\] m",
                                                r"entered from the side \(dynamic object\)",
                                                r"While stopped, Found Barrier moved",
                                                r"EMC flush throttled",
                                                r"OBSEMC_NEED_RESET_LOCATION",
                                                r"CheckBarcodeMode=-",
                                                r"decode events: success 83209, failed 46549.*insufficient contrast 6915"]),
    ("m100_154", "online.py", [], [r"0 RCS socket drops in logs", r"VOS command: TrayPutDown"]),
    ("m100_154", "errors.py", ["--module", "fusion_server"], [r"Barcode error: barcode not in map, status=N.*noise"]),
]


def default_libraries():
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return []
    base = os.path.join(appdata, "robot-log-analyzer")
    dirs = []
    p = os.path.join(base, "library")
    if os.path.isdir(p):
        dirs.append(p)
    libs = os.path.join(base, "libraries")
    if os.path.isdir(libs):
        for sub in sorted(os.listdir(libs)):
            sp = os.path.join(libs, sub)
            if os.path.isdir(sp):
                dirs.append(sp)
    return dirs


def find_dump(libraries, names):
    for lib in libraries:
        for n in names:
            p = os.path.join(lib, n)
            if os.path.isdir(p):
                return p
            # also allow one level of site subfolders under an explicit --library
            try:
                for sub in sorted(os.listdir(lib)):
                    sp = os.path.join(lib, sub, n)
                    if os.path.isdir(sp):
                        return sp
            except OSError:
                pass
    return None


def run(check, dump, verbose):
    case, script, args, expects = check
    cmd = [sys.executable, "-I", os.path.join(HERE, script), dump] + args
    t0 = time.time()
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    problems = []
    if p.returncode != 0:
        problems.append("exit code %d" % p.returncode)
    if "Traceback" in p.stderr:
        problems.append("traceback: " + p.stderr.strip().splitlines()[-1][:200])
    for rx in expects:
        text = p.stdout
        if rx.startswith("stderr:"):  # expectation on the warnings instead of the output
            rx, text = rx[len("stderr:"):], p.stderr
        m = re.search(rx, text, re.M)
        if not m:
            problems.append("missing /%s/" % rx)
        elif verbose:
            line = text[text.rfind("\n", 0, m.start()) + 1:].split("\n", 1)[0]
            print("    %s %s: %s" % (case, script, line[:160]))
    return check, cmd, problems, time.time() - t0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--library", help="folder holding the dumps (by folder name; default: library + libraries/*)")
    ap.add_argument("--only", help="comma list of cases: " + ",".join(DUMPS))
    ap.add_argument("-v", "--verbose", action="store_true", help="print the matching lines")
    args = ap.parse_args()
    libs = [args.library] if args.library else default_libraries()
    libs = [p for p in libs if p and os.path.isdir(p)]
    if not libs:
        sys.exit("No library folder found: pass --library <folder with the dumps>.")
    only = set(args.only.split(",")) if args.only else set(DUMPS)
    dumps = {c: find_dump(libs, names) for c, names in DUMPS.items() if c in only}
    todo = [c for c in CHECKS if dumps.get(c[0])]
    skipped = sorted({c for c in only if not dumps.get(c)})
    print("selftest: %d checks on %s%s" % (len(todo), ", ".join("%s=%s" % (c, os.path.basename(p)) for c, p in dumps.items() if p),
                                           "; skipped (dump not found): " + ", ".join(skipped) if skipped else ""))
    t0 = time.time()
    failed = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 4)) as ex:
        futs = [ex.submit(run, c, dumps[c[0]], args.verbose) for c in todo]
        for f in concurrent.futures.as_completed(futs):
            (case, script, sargs, _), cmd, problems, secs = f.result()
            label = "%-4s %-11s %s" % (case, script, " ".join(sargs))[:70]
            if problems:
                failed += 1
                print("FAIL %s (%.0f s)" % (label, secs))
                for pr in problems:
                    print("     " + pr)
                print("     rerun: python -I %s" % " ".join('"%s"' % x if " " in x else x for x in cmd[2:]))
            else:
                print("ok   %s (%.0f s)" % (label, secs))
    print("%d passed, %d failed, %d case(s) skipped (%.0f s)" % (len(todo) - failed, failed, len(skipped), time.time() - t0))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
