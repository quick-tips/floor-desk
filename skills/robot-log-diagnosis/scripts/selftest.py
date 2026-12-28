#!/usr/bin/env python3
"""Check that the scripts still find the key facts of the incidents the playbooks were built from.

    python -I selftest.py [--library DIR] [--only ref,c56,m5] [-v]

Runs the scripts on the dumps of those incidents (named in DUMPS below) and checks that each
output contains the expected facts (regexes), that the script exits 0 and prints no traceback.
The dumps are looked up by folder name in --library (default: the FloorDesk library,
%APPDATA%/robot-log-analyzer/library); missing dumps are skipped, not failed. Exit code 1 when a
check fails. Run it after changing a script, and add a check for each new finding a script
should keep producing. About 2 min.
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import concurrent.futures
import re
import subprocess
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))

# case -> dump folder names (first one found in the library is used)
DUMPS = {
    "ref": [
        "172.25.40.133_261122112400",
        "172.25.40.133_261122112500",
    ],  # MOC002301 arc turn (M5)
    "c56": ["172.25.40.165_261123132022"],  # QSH000007 bin take (C56)
    "m5": ["172.25.40.149_261117064500"],  # MOC002102 CE loop + homing (M5)
    "m100_143": [
        "10.0.2.143_261127114700"
    ],  # silent stall: MoveL 5093-5096 never started (M100)
    "m100_131": [
        "10.0.2.131_261128092933"
    ],  # silent stall: stuck at 98.07% + no link drop (M100)
    "m100_154": [
        "10.0.2.154_261128093620"
    ],  # MOC002520 obstacle EMC dynamic side-entry (M100)
    "m100_111": [
        "10.0.2.111_261130091920"
    ],  # MOC002521 bumper edge stuck pressed, 4 power cycles (M100)
    "m100_119": [
        "10.0.2.119_261128101833"
    ],  # MOC002520 by the robot's own rack after a guardrail hit (M100)
    "m5f_vision": [
        "10.158.72.105_261207175829"
    ],  # NAV050067 + NAV030022 down-camera check before a rotation, MCU refused the fix (M5F)
    "m5f_estop": [
        "10.158.72.114_261208190644"
    ],  # 700 s warn-level NAV020003 standstill, then MOC002520 from the e-stop button (M5F)
    "m5f_contactor": [
        "10.158.72.128_261208222504"
    ],  # MOC002224 at the end while offline, power cut without shutdown (M5F)
    "m5f_snag": [
        "10.158.72.114_261208235230"
    ],  # NAV050067 after a slot snag; future-dated files from a clock jump; serial garbage in mcu_logger (M5F)
    "m5f_515": [
        "10.158.72.114_261210182737"
    ],  # MOC002515: pulled off its line by a rack snag after an empty pick (M5F)
    "m5f_plc": [
        "10.158.72.101_261209115320"
    ],  # NAV060097 remote e-stop from the site safety PLC, warn level (M5F)
    "m5f_stuck": [
        "10.158.72.105_261211174022"
    ],  # stuck after a remote e-stop: QSH000001 / QSH000005, MOC002520 filtered for hours (M5F)
    "c56v": [
        "10.158.72.135_261209181656"
    ],  # NAV070021 vacuum lost during the pull-back (C56 vacuum variant)
    "c56v_34": [
        "10.158.72.134_261210192134"
    ],  # NAV070021 again; robot unregistered itself after its registration check (C56 vacuum)
    "c56v_35": [
        "10.158.72.135_261211105821"
    ],  # NAV070107 seven times on one order, two slow arm homings (C56 vacuum)
    "c56v_102": [
        "10.158.72.132_261228151051"
    ],  # NAV070102: the slot was empty, the side camera shows it (C56 vacuum)
    "c56v_107": [
        "10.158.72.133_261218102641"
    ],  # NAV070107: load sensor lost the bin on the way; no filtered CAN changes in nav_qcan (C56 vacuum)
    "c56v_late": [
        "10.158.72.135_261211053550"
    ],  # downloaded days later: the logs asked for were gone, the firmware updated (C56 vacuum)
    "m5f_drag": [
        "10.158.72.124_261216090511"
    ],  # MOC002202: a wheel that drags; serial garbage in the MCU error lines (M5F)
    "m5f_hidden": [
        "10.158.72.105_261218182422"
    ],  # QSH000007 only: MOC002520 filtered by a stale remote-stop flag (M5F)
    "m5f_masked": [
        "10.158.72.128_261218172154"
    ],  # MOC002224: drives without power, MOC002102 masked since the boot (M5F)
    "m5f_power": [
        "10.158.72.123_261215191256"
    ],  # power lost while driving, no code (M5F)
    "m5f_loop": [
        "10.158.72.114_261228121500"
    ],  # two robots evading each other for a quarter of an hour, no code (M5F)
    "m5f_charge": [
        "10.158.72.106_261216224916"
    ],  # NAV030041 + NAV030007: moved back 22 mm from one charger (M5F)
    "m5f_reset": [
        "10.158.72.101_261216095036"
    ],  # offline by itself: PLC RESET with no START after a remote stop (M5F)
    "m100_nan": [
        "10.0.2.114_261201145300"
    ],  # MOC002515: NaN in the planner until the restart (M100)
    "m100_shoved": [
        "10.0.2.137_261201225700"
    ],  # bumper pressed by something that pushed the standing robot; waits with a masked code (M100)
}

# (case, script, args, [regexes that must all appear in stdout; "stderr:<regex>" checks stderr; "!<regex>"
#  must NOT appear]). "{tmp}" in args becomes a fresh temporary folder.
CHECKS = [
    (
        "ref",
        "report.py",
        ["--no-errors"],
        [
            r"MOC002301",
            r"ENDS on point 10657 which has NO code value",
            r"Pe position too low",
            r"dis_barcode .* reached 4\.37 m",
            r"Code 6318 WAS read before",
        ],
    ),
    (
        "ref",
        "qr.py",
        ["6316", "6317", "6318"],
        [r"=== barcode 6318\nvision_record reads: 4"],
    ),
    (
        "ref",
        "mcu.py",
        ["11:24:05", "11:24:07", "--every", "5"],
        [r"PushError .*0x2301", r"Pe position too low"],
    ),
    ("ref", "window.py", ["11:24:03", "+6", "--new"], [r"add error:MOC002301"]),
    ("ref", "stall.py", [], [r"No silent stalls"]),
    ("c56", "report.py", ["--no-errors"], [r"QSH000007"]),
    (
        "c56",
        "actions.py",
        [],
        [
            r"FAILED\s+WorkbinArmTake\s+NfhFwpVjmo9FTpeZ_y-_J\s+err QSH000007.*arm_stretch margin 3 mm",
            r"no arm_stretch axis_stop",
            r"arm_stretch axis_stop in 77/77",
        ],
    ),
    (
        "c56",
        "bt.py",
        ["13:16:11.8", "13:16:32"],
        [
            r"CheckCanSignal\s+FAILURE\s+x855 until 13:16:30\.825",
            r"ExecSubTree subtree \[WorkbinArmTake\] status: \[FAILURE\]",
        ],
    ),
    ("c56", "signals.py", ["13:16:11.8", "+20"], [r"clamp_beam_sensor_state\s+0 -> 1"]),
    (
        "c56",
        "axis.py",
        ["13:16:15.5", "13:16:32"],
        [r"# arm_stretch: .*pos -0\.0021 -> 0\.8782", r"io arm_stretch_zero 1 -> 0"],
    ),
    (
        "c56",
        "window.py",
        ["13:16:15", "13:16:32", "--new"],
        [r"event name: ArmTakeFailed", r"report_error_code:QSH000007"],
    ),
    (
        "c56",
        "params.py",
        ["axis", "arm_stretch"],
        [r"current_threshold 35 A", r"homeSensor: arm_stretch_zero"],
    ),
    (
        "c56",
        "errors.py",
        ["--module", "nav_default"],
        [r"chassis spline move dis.*noise"],
    ),
    ("m5", "report.py", ["--no-errors"], [r"NAV050084", r"MOC002102"]),
    (
        "m5",
        "errors.py",
        ["--module", "nav_qcan"],
        [
            r"stderr:damaged file, read up to the damage: .*nav_qcan_2026-11-05_225938\.gz",
            r"front_panel_version.*noise",
        ],
    ),
    (
        "m5",
        "window.py",
        ["2026-11-17 05:39:53", "+3", "--new"],
        [r"CE_BTN_4_INACT InActive", r"add error:MOC002102"],
    ),
    (
        "m5",
        "signals.py",
        ["2026-11-17 06:50:27", "+12"],
        [
            r"wait io tray_lift_limit\s+0 \(first seen\)",
            r"io\s+tray_lift_limit\s+0 -> 1",
            r"TrayZeroPositionAct\s+Active",
        ],
    ),
    (
        "m5",
        "bt.py",
        ["2026-11-17 06:50:27", "+4"],
        [r"AxisHome\s+FAILURE\s+took 0\.95 s", r"IsTrayHome\s+FAILURE"],
    ),
    (
        "m5",
        "axis.py",
        ["2026-11-17 06:50:28.5", "+10"],
        [
            r"I\s+15\.98 A .*peak current",
            r"tray_lift errors: 0x2102 \(MOC002102\)",
            r"io tray_lift_limit 0 -> 1",
        ],
    ),
    (
        "m5",
        "axis.py",
        ["2026-11-17 06:30:00", "+1", "--axis", "wheel"],
        [r"left_wheel .*rpm\s+734\.0/\s+0\.0 .*drv -1"],
    ),
    (
        "m5",
        "axis.py",
        ["2026-11-17 06:50:29.5", "+0.6", "--source", "mcu", "--axis", "tray_lift"],
        [r"I\s+16\.00 A"],
    ),
    (
        "m5",
        "params.py",
        ["signal", "tray_lift_limit"],
        [r"frame 2, byte 5, mask 64 \(0x40\)", r"homeSensor of axis tray_lift"],
    ),
    (
        "m5",
        "params.py",
        ["signal", "CE_BTN_5"],
        [r"reg 17, mask 32 \(0x20\)", r"script onCE_BTN_5_INACT"],
    ),
    (
        "m5",
        "params.py",
        ["show", "/system/nav/basic.axis.tray_lift.home_velocity"],
        [r"^0\.02$"],
    ),
    (
        "m5",
        "actions.py",
        ["--no-axes"],
        [r"FAILED\s+Newadsorption\s+\S+\s+err QSH000008"],
    ),
    (
        "m5",
        "mcu.py",
        ["2026-11-17 06:30:00", "+0.3", "--every", "50"],
        [r"x=1701\.\d+ y=3002\.\d+"],
    ),
    ("m5", "online.py", [], [r"_close_socket_clean"]),
    (
        "m100_143",
        "stall.py",
        [],
        [
            r"Silent stall 1: 2026-11-27 11:34:55 .* standing 1261 s",
            r"PowerSwitch InActive at 11:55:59\.469, then cancelled \(CancelAction\) at 11:55:59\.883",
            r"MoveL id 5093",
            r"MoveL id 5096",
        ],
    ),
    (
        "m100_143",
        "report.py",
        ["--no-errors"],
        [
            r"Asked for \(outer folder\): 2026-11-27 11:47:00",
            r"\| STALL \| err \| Silent stall: standing 1261 s",
            r"### Silent stalls \(no error code\)",
            r"decode events: success 141785, failed 104595.*insufficient contrast 11054",
            r"attachment reference code",
        ],
    ),
    # the 04:38-04:53 reconnects came after a reboot, before the robot registered: idle-socket recycles, not drops
    (
        "m100_143",
        "online.py",
        [],
        [
            r"Verdict: 0 RCS socket drops in logs.*Not counted: 15 socket close\(s\) and 16 recv-null",
            r"2026-11-27 11:55:28\s+utils\s+QS request: unregister",
        ],
    ),
    ("m100_143", "qr.py", ["8325"], [r"conf 0 offset \(.*mm.*camera offset"]),
    (
        "m100_131",
        "stall.py",
        [],
        [
            r"Silent stall 1: 2026-11-28 07:21:04 .* standing 479 s",
            r"cancelled \(CancelAction\) at 07:29:04\.118",
            r"path 16438 move x23895",
            r"cmd_cmpl_pct=0\.980739",
        ],
    ),
    (
        "m100_131",
        "report.py",
        ["--no-errors"],
        [
            r"Asked for \(outer folder\): 2026-11-28 09:29:33",
            r"Large unrotated log files \(> 200 MB\): `camera_server_ipu/err/camera_server_err` \(809 MB\)",
            r"\| STALL \| err \| Silent stall: standing 479 s",
            r"decode events: success 0, failed 10464.*E-level log only",
        ],
    ),
    (
        "m100_131",
        "online.py",
        [],
        [
            r"0 RCS socket drops in logs",
            r"ethUSB0\s+\(10\.0\.2\.131\)\s+RX pkt=\d+\s+err=0\s+drop=0",
        ],
    ),
    (
        "m100_131",
        "timeline.py",
        ["07:19:00", "07:21:10", "--step", "2.0"],
        [r"nav_info bar_code stayed fixed at 387 while the robot moved 50\.\d m"],
    ),
    ("m100_154", "stall.py", [], [r"No silent stalls"]),
    (
        "m100_154",
        "report.py",
        ["--no-errors"],
        [
            r"\| fusion_server \| 2026-11-28 09:21:20 \| .* \| 52\.1 \|",
            r"start emc stop at 09:34:31\.168: cur_speed=1\.04 m/s, agv_2_barrer_dis=0\.35 m, soft_dis=1\.55 m",
            r"Live obstacle bbox before fault: x=\[0\.72, 6\.72\] m",
            r"First obstacle hit at x=1\.44 m, y=-0\.57 m .* entered from the side \(dynamic object\)",
            r"!kept its place in the robot frame",
            r"While stopped, Found Barrier moved",
            r"EMC flush throttled",
            r"OBSEMC_NEED_RESET_LOCATION",
            r"CheckBarcodeMode=-",
            r"decode events: success 83209, failed 46549.*insufficient contrast 6915",
        ],
    ),
    (
        "m100_154",
        "online.py",
        [],
        [r"0 RCS socket drops in logs", r"VOS command: TrayPutDown"],
    ),
    (
        "m100_154",
        "errors.py",
        ["--module", "fusion_server"],
        [r"Barcode error: barcode not in map, status=N.*noise"],
    ),
    (
        "m100_111",
        "report.py",
        ["--no-errors"],
        [
            r"\*\*MOC002521 still active\*\* .*present since 2026-11-30 06:05:30 .*through 4 power cycles",
            r"shows it ending at 08:45:01\.143: that is when the RCS heartbeat stopped",
            r"Inputs still active .*C14_6Act since 06:05:32\.297, EdgeTouched since 06:05:47\.637\.",
            r"MCU IO bits at .*bbc=1, estop=0, fbc=1",
            r"Power-offs in the last 24 h .*: 5: ",
            r"Registered with the RCS at the end: no, offline",
            r"edge was pressed at 06:04:35\.257 while driving at 0\.72 m/s",
            r"edge was pressed at 06:05:29\.503 while the robot stood still",
            r"!PowerSwitchAct since",
        ],
    ),
    (
        "m100_111",
        "online.py",
        [],
        [
            r"Verdict: 0 RCS socket drops.*Not counted: 23 socket close\(s\) and 24 recv-null",
            r"Registered with the RCS at the end of the logs: no \(offline\)",
        ],
    ),
    (
        "m100_111",
        "actions.py",
        ["--path", "^1546_1547$"],
        [
            r"11-29 13:42:02\.916\s+1546_1547\s+PA\s+4\.7 s\s+100%",
            # where it stopped, not the 5 cm it was pushed afterwards
            r"06:04:33\.536\s+1546_1547 .*NAV060064; MOC002521; stopped 0\.59 m short",
        ],
    ),
    (
        "m100_111",
        "params.py",
        ["code", "NAV060064|NAV060065"],
        [r"== NAV060064 .*\n.*Touch edge abnormality", r"== NAV060065"],
    ),
    (
        "m100_119",
        "report.py",
        ["--no-errors"],
        [
            r"Deep-dives for 6 of 13 episodes \(err-level, or warn lasting >= 60 s; the latest",
            r"### MOC002520 Emergency stop at 2026-11-28 10:16:25",
            r"load: rack PA 1\.34 x 1\.09 m",
            r"obstacle at x=0\.72 m, y=\+0\.27 m kept its place in the robot frame .* drove 0\.2\d m",
            r"Wheel current imbalance while driving straight .*: right wheel 12\.\d-16\.\d A vs left",
            r"Up-camera \(rack QR\) frames before and after",
            r"before: 2026-11-28 10:11:52 st=2 id=570",
            r"No active error codes",
            r"!entered from the side",
        ],
    ),
    (
        "m100_119",
        "report.py",
        ["--no-errors", "--at", "07:21:36", "--out", "{tmp}/nested/r.md"],
        [r"Report written to .*nested.r\.md"],
    ),
    (
        "m100_119",
        "actions.py",
        ["--path", "^1550_1551$"],
        [
            r"09:35:08\.073\s+1550_1551\s+PA\s+4\.5 s\s+100%",
            r"10:16:23\.361\s+1550_1551 .*MOC002520.*stopped 0\.40 m short.*one wheel \d+x the other",
        ],
    ),
    (
        "m100_119",
        "window.py",
        [
            "10:04:08.640",
            "+0.01",
            "--module",
            "mcu_logger",
            "--keep",
            "0",
            "--width",
            "0",
            "--all",
            "--noise",
        ],
        [r"location raw data,t.1795878248", "!\x00"],
    ),
    (
        # at boot nav_default logs one ContextSetData flag per error code: known noise, not occurrences
        "m100_119",
        "window.py",
        ["2026-11-28 07:27:37.2", "+0.3", "--module", "nav_default"],
        [
            r"dropped known noise.*\d{3} nav_default \(nav_default loads one flag per error code",
            r"!ContextSetData\] type:bool key:MOC002204 set to",
        ],
    ),
    (
        # NAV060060: going online off a map point (playbook_localization.md)
        "m100_119",
        "bt.py",
        ["2026-11-28 07:25:28.9", "+0.2"],
        [
            r"OnPointOrLine\s+FAILURE",
            r"SearchAndConfirmPoint\s+FAILURE",
            r"add error:NAV060060",
        ],
    ),
    (
        "m5f_vision",
        "report.py",
        ["--no-errors"],
        [
            r"### NAV050067 .* at 2026-12-07 17:57:19",
            r"Same moment: NAV030022 .*; QSH000008",
            r"ChassisRotate .* FAILED .* last failing step: `17:57:18\.\d+ CorrectionGetDownVisionData FAILURE x3",
        ],
    ),
    (
        # top-level folder names work in --module
        "m5f_vision",
        "window.py",
        ["17:57:10", "+10", "--module", "camera_server_ipu,nosuch"],
        [
            r"camera_server\s+barcode_camera_observer",
            r"stderr:--module 'nosuch' matches no module",
        ],
    ),
    (
        "m5f_estop",
        "report.py",
        ["--no-errors"],
        [
            r"### NAV020003 .* at 2026-12-08 18:54:41 \(warn, 70\d s\)",
            r"MCU e-stop source at 19:06:20\.759: .*panel/dbox.* not the obstacle detection",
            r"Left out: \d+ log files whose names date them 2028-04-08",
            r"!x=\[0\.00, 0\.00\]",
        ],
    ),
    (
        "m5f_estop",
        "online.py",
        [],
        [r"span: 2026-12-0\d .* -> 2026-12-08", r"!-> 2028"],
    ),
    (
        "m5f_contactor",
        "report.py",
        ["--no-errors"],
        [
            r"Restarts without a logged shutdown .*22:32:30\.204 \(last line before it 22:27:42",
            r"### MOC002224 .* at 2026-12-08 22:33:21",
            r"From nav_default's own active-code list",
        ],
    ),
    (
        "m5f_contactor",
        "errors.py",
        ["--module", "nav_client"],
        [r"PanelManage.*noise"],
    ),
    (
        "m5f_snag",
        "report.py",
        ["--no-errors"],
        [r"No active error codes", r"!HandManualAutomaticACT since"],
    ),
    (
        # a serial-garbled "Pos:0.8V6925" must not show as a jump to 0.8 m
        "m5f_snag",
        "axis.py",
        ["23:42:58", "+21", "--source", "mcu", "--axis", "tray_lift"],
        [r"# tray_lift: .*pos 0\.6382 -> 0\.0171 \(min 0\.0171, max 0\.6382\)"],
    ),
    (
        "m5f_515",
        "report.py",
        ["--no-errors"],
        [
            r"MOC002515 still active.*the list also went empty once .*not a reset",
            r"!ResetError cleared it",
            r"Wheel current imbalance while driving straight .*: right wheel",
            r"TrayLiftUp at 18:22:40\.501, reported ok with \*\*no load on board",
            r"The MCU was 0\.51 m from its target point at 18:22:51\.614",
        ],
    ),
    (
        # 1 of 13 picks brought nothing along although the robot reported it ok
        "m5f_515",
        "actions.py",
        ["--no-axes"],
        [
            r"load sensor on at the end in 12/13",
            r"18:22:40\.501 .*TrayLiftUp .*<-- no load on board after this pick",
        ],
    ),
    (
        "m5f_plc",
        "report.py",
        ["--no-errors", "--at", "11:53:20"],
        [
            r"### NAV060097 .* at 2026-12-09 11:50:25 \(warn",
            r"signal SafeStopSS1InAct\s+InActive",
            r"\*\*REMOTE_EMC_STOP_ACTIVE\*\* since",
        ],
    ),
    (
        # the PLC let go for half a second at the RESET: only the raw safety frames show it
        "m5f_plc",
        "signals.py",
        ["11:53:10", "11:55:20", "--source", "can", "--name", "remoteEMC"],
        [
            r"11:53:18\.007 can\s+remoteEMCStop\s+0 -> 1",
            r"11:55:08\.483 can\s+remoteEMCStop\s+1 -> 0",
        ],
    ),
    (
        "m5f_stuck",
        "report.py",
        ["--no-errors"],
        [
            r"\*\*MOC002520\*\* x137723 2026-12-11 13:50:15",
            r"registration_check\.py:N\] planner state not idle, forbid register",
            r"E nav_context\.py:N\] Failed to send nav action after N count",
            r"action ResetError rejected ,robot is in pause status",
        ],
    ),
    (
        "m5f_stuck",
        "online.py",
        ["13:40", "13:50"],
        [
            r"13:49:34\s+debug\s+RCS online -> False \(unregister_offline with no QS/VOS request .*BTN_4_Active"
        ],
    ),
    (
        "c56v",
        "report.py",
        ["--no-errors"],
        [
            r"### NAV070021 .* at 2026-12-09 18:11:39",
            r"Same moment: QSH000008",
            r"WorkbinArmTake .* FAILED .* last failing step: `18:11:29\.337 CheckCanSignal FAILURE x201",
            r"Floor camera and position fixes left out for this kind of fault",
            r"suckPressureSwitchDigitalState\s+1 -> 0",
            r"- arm_stretch .* peak 7\.\d A at 18:11:26",
            r"\.\.\. standing still, no change",
        ],
    ),
    (
        "c56v",
        "report.py",
        ["--no-errors", "--full"],
        [r"\.\.\. same pose x\d+ until", r"decoded id"],
    ),
    (
        "c56v",
        "signals.py",
        ["18:11:19", "+22", "--name", "suck"],
        [r"18:11:26\.980 qcan\s+suckPressureSwitchDigitalState\s+1 -> 0"],
    ),
    (
        "c56v",
        "axis.py",
        ["18:11:23", "+6.5", "--axis", "arm_rotate,arm_stretch"],
        [r"shown: arm_rotate, arm_stretch"],
    ),
    (
        "c56v",
        "axis.py",
        ["18:11:23", "+1", "--axis", "nosuch"],
        [r"stderr:--axis 'nosuch' matched none of"],
    ),
    (
        "c56v",
        "params.py",
        ["show", "/hardware/basic.robot_type", "/hardware/basic.model_tags"],
        [r'== /hardware/basic\.robot_type\n"WORKBIN_VACUUM"', r"workbin_vacuum"],
    ),
    (
        "c56v_34",
        "online.py",
        ["19:00", "19:19"],
        [
            r"19:15:38\s+debug\s+RCS online -> False \(unregister_offline: requested by QS/VOS\)",
            r"19:18:28\s+debug\s+RCS online -> False \(unregister_offline with no QS/VOS request .*workbin_registration_check",
        ],
    ),
    (
        "c56v_102",
        "report.py",
        ["--no-errors"],
        [
            r"last failing step: `15:10:40\.432 CheckCanSignal FAILURE x75",
            r"15:10:35 side\s+2026-12-28-15-10-35-246_1001101001.*no bin code read",
            r"- arm_stretch -0\.004 -> 0\.928",
        ],
    ),
    (
        # 0 -> 1 and 1 -> 0 are two messages
        "c56v_102",
        "window.py",
        ["15:09:11", "15:09:24", "--module", "nav_qcan", "--grep", "VALUE_UPDATED"],
        [
            r"suckPressureSwitchDigitalState \| 0 -> 1",
            r"15:09:22\.220 .*suckPressureSwitchDigitalState \| 1 -> 0",
        ],
    ),
    (
        "c56v_107",
        "report.py",
        ["--no-errors"],
        [
            r"WorkbinArmPut: load sensor OFF at the start, 5 changes in the 10 s since the pick",
            r"Side-camera photos of the slots",
        ],
    ),
    (
        "c56v_107",
        "signals.py",
        ["10:26:05", "10:26:42", "--name", "suck|LoadState"],
        [
            r"source can = its raw CAN frames",
            r"10:26:15\.603 can\s+suckContactSwitch1\s+0 -> 1",
            r"0x251 \d+ frames, largest gap 2\d ms",
        ],
    ),
    (
        "c56v_107",
        "params.py",
        ["script", "onLoadSig", "onRightNearNoLoad", "--list"],
        [r"^onLoadSig ", r"^onRightNearNoLoad "],
    ),
    (
        "c56v_late",
        "report.py",
        ["--no-errors"],
        [
            r"do not reach back to the time they were asked for\*\*: nav_default begins 2026-12-11 19:55:34, 14 h 19 min after",
            r"was updated after these logs\*\*: the MCU logged FlashHoldMC 356_00_89_00",
        ],
    ),
    (
        "m5f_drag",
        "report.py",
        ["--no-errors"],
        [
            r"hls_left_wheel was too slow at 09:05:10\.726: set 880 rpm, actual 707",
            r"Standing still before the fault, the left wheel drew 1\d\.\d A and the other 0\.\d A",
            r"MCU PushError 0x2102",
            r"pm2 report_fault MOC002225 start=07:26:15\.659 .* reports",
            r"!Obstacle avoidance active",
            r"!isChassisStopInStrictWay",
        ],
    ),
    (
        "m5f_hidden",
        "report.py",
        ["--no-errors"],
        [
            r"The fault behind it is \*\*MOC002520\*\*",
            r"start emc stop at 18:22:32\.882",
            r"report_error_code:QSH000007",
            r"Lidar scans .*20261218_182233_083\.zip",
        ],
    ),
    (
        # an arm homing takes over a minute while the robot stands: no stall
        "c56v_35",
        "stall.py",
        [],
        [r"No silent stalls"],
    ),
    (
        # an operator jogged it on along the segment afterwards
        "m5f_hidden",
        "actions.py",
        ["--path", "1797_1795"],
        [r"18:22:32\.771 .* 62% .*stopped 0\.30 m short", r"only 27 mm to go"],
    ),
    (
        "m5f_hidden",
        "signals.py",
        ["2026-12-15 09:03:10", "2026-12-18 18:24:50", "--source", "qcan"],
        [r"^12-15 09:21:25\.769 qcan\s+chargeState\s+0 -> 1"],
    ),
    (
        "m5f_masked",
        "report.py",
        ["--no-errors"],
        [
            r"\*\*MOC002102\*\* 2026-12-18 10:21:45 \.\. 10:26:31",
            r"Drives without motor power \(error 2200\): hls_left_wheel, hls_right_wheel",
            r"!Obstacle avoidance active",
        ],
    ),
    (
        "m5f_power",
        "report.py",
        ["--no-errors"],
        [
            r"the robot still ran at 18:34:16\.000, empty oa_detect_result.*with the whole computer",
            r"VOS server clock: 16 s ahead of",
        ],
    ),
    (
        "m5f_loop",
        "report.py",
        ["--no-errors"],
        [
            r"Traffic loop, no robot fault\*\*: from 2026-12-28 12:00:08 .* 54 jobs in a row"
        ],
    ),
    (
        "m5f_charge",
        "report.py",
        ["--no-errors"],
        [
            r"charger 2004, moved back 22 mm after docking \(limit 20 mm\), 2 tries; .*chargeState never came on"
        ],
    ),
    (
        "m5f_charge",
        "actions.py",
        ["--no-axes"],
        [r"charger 2004 19-22 mm x4, .*charger 2007 14-15 mm x3"],
    ),
    (
        "m5f_reset",
        "report.py",
        ["--no-errors"],
        [
            r"\*\*RESET_FLAG\*\* since 09:28:22\.982",
            r"Went offline by itself at 2026-12-16 09:28:26, for 18 min 01 s, .*BTN_4_Active",
        ],
    ),
    (
        # RESET and START are two messages
        "m5f_reset",
        "window.py",
        ["09:13:35", "+20", "--module", "nav_default", "--grep", "name : CE_BTN"],
        [
            r"09:13:41\.983 .*CE_BTN_4_ACT Active$",
            r"09:13:45\.502 .*CE_BTN_5_ACT Active$",
        ],
    ),
    (
        "m100_nan",
        "report.py",
        ["--no-errors", "--at", "15:04:15"],
        [
            r"steering target was corrupt \(NaN\)\*\* from 2026-12-01 13:59:54 to at least 2026-12-01 15:04:13",
            r"steering target has been corrupt \(NaN\) since 2026-12-01 13:59:54",
        ],
    ),
    (
        # the lidar driver's own name, not "RNDetect"
        "m100_nan",
        "errors.py",
        ["--module", "obstacle", "--top", "30"],
        [r"\[R2000Detect\.cpp:N\] \[R2000\]\[IDN\] getData wait", r"!RNDetect"],
    ),
    (
        "m100_shoved",
        "report.py",
        ["--no-errors", "--at", "2026-12-01 22:34:14"],
        [
            r"let go 0\.9 s later, and the robot was moved meanwhile \(42 mm, 8\.8°\)",
            r"!\| STALL \|",
        ],
    ),
    (
        "m100_shoved",
        "stall.py",
        [],
        [r"Not silent, .*SetControlModel .* 64 s, MOC002102"],
    ),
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
    with tempfile.TemporaryDirectory() as tmp:
        cmd = [sys.executable, "-I", os.path.join(HERE, script), dump] + [
            x.replace("{tmp}", tmp) for x in args
        ]
        t0 = time.time()
        p = subprocess.run(
            cmd, capture_output=True, text=True, encoding="utf-8", errors="replace"
        )
    problems = []
    if p.returncode != 0:
        problems.append("exit code %d" % p.returncode)
    if "Traceback" in p.stderr:
        problems.append("traceback: " + p.stderr.strip().splitlines()[-1][:200])
    for rx in expects:
        text = p.stdout
        if rx.startswith(
            "stderr:"
        ):  # expectation on the warnings instead of the output
            rx, text = rx[len("stderr:") :], p.stderr
        if rx.startswith("!"):  # must not appear
            m = re.search(rx[1:], text, re.M)
            if m:
                problems.append(
                    "unexpected /%s/: %s"
                    % (
                        rx[1:].replace("\x00", "\\x00"),
                        text[m.start() : m.start() + 80].replace("\x00", "\\x00"),
                    )
                )
            continue
        m = re.search(rx, text, re.M)
        if not m:
            problems.append("missing /%s/" % rx)
        elif verbose:
            line = text[text.rfind("\n", 0, m.start()) + 1 :].split("\n", 1)[0]
            print("    %s %s: %s" % (case, script, line[:160]))
    return check, cmd, problems, time.time() - t0


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument(
        "--library",
        help="folder holding the dumps (by folder name; default: library + libraries/*)",
    )
    ap.add_argument("--only", help="comma list of cases: " + ",".join(DUMPS))
    ap.add_argument(
        "-v", "--verbose", action="store_true", help="print the matching lines"
    )
    args = ap.parse_args()
    libs = [args.library] if args.library else default_libraries()
    libs = [p for p in libs if p and os.path.isdir(p)]
    if not libs:
        sys.exit("No library folder found: pass --library <folder with the dumps>.")
    only = set(args.only.split(",")) if args.only else set(DUMPS)
    dumps = {c: find_dump(libs, names) for c, names in DUMPS.items() if c in only}
    todo = [c for c in CHECKS if dumps.get(c[0])]
    skipped = sorted({c for c in only if not dumps.get(c)})
    print(
        "selftest: %d checks on %s%s"
        % (
            len(todo),
            ", ".join(
                "%s=%s" % (c, os.path.basename(p)) for c, p in dumps.items() if p
            ),
            "; skipped (dump not found): " + ", ".join(skipped) if skipped else "",
        )
    )
    t0 = time.time()
    failed = 0
    with concurrent.futures.ThreadPoolExecutor(
        max_workers=min(8, os.cpu_count() or 4)
    ) as ex:
        futs = [ex.submit(run, c, dumps[c[0]], args.verbose) for c in todo]
        for f in concurrent.futures.as_completed(futs):
            (case, script, sargs, _), cmd, problems, secs = f.result()
            label = "%-4s %-11s %s" % (case, script, " ".join(sargs))[:70]
            if problems:
                failed += 1
                print("FAIL %s (%.0f s)" % (label, secs))
                for pr in problems:
                    print("     " + pr)
                print(
                    "     rerun: python -I %s"
                    % " ".join('"%s"' % x if " " in x else x for x in cmd[2:])
                )
            else:
                print("ok   %s (%.0f s)" % (label, secs))
    print(
        "%d passed, %d failed, %d case(s) skipped (%.0f s)"
        % (len(todo) - failed, failed, len(skipped), time.time() - t0)
    )
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
