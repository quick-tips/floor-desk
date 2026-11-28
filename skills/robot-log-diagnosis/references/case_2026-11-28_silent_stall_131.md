# Worked example: silent stall at point 0019 + "unstable connection" debunked (2026-11-28, M100 / 10.0.2.131)

Dump `10.0.2.131_261128092933` (outer folder = VOS request time `09:29:33` UTC-5); inner folder
`10.0.2.131_261128073026` (robot-local time **UTC-7**, 2 h behind VOS). Robot
`CARRIER_10000002131` (`M100C-HBDQR0N-54`, carrying PA pallet 1340x1090 mm), site `landi`,
mapCode `1`. Versions: `nav_process 356_00_429_01`, `nav_client 356_00_429_00`,
`FlashHoldMC 356_00_110_00`.

Site complaint: "robot stopped moving and has an unstable connection; VOS Error History is empty."

## What happened

| local (UTC-7) | VOS (UTC-5) | event | how to see it |
|---|---|---|---|
| 07:20:58.80 | 09:20:58 | `MoveL` path 16437 (`0067_0043`) + path 16438 (`0043_0019`, x 1.3 -> 0 m) sent to planner | `window.py 07:20:58 +10 --module nav_default,planner_control` |
| 07:21:02.5 | 09:21:02 | Front R2000 lidar (ID4) sees fixed object ~0.8 m west of point `0019` (x=-0.8 m, y=27.0 m, z=0.197 m) | `window.py 07:21:02 +4 --module oa_detect_result,obstacle` |
| 07:21:03.355 | 09:21:03 | Planner sends final trajectory batch (`last_cnt: 529`), controller state 1 -> 3 | `window.py 07:21:03 +3 --module planner_control` |
| 07:21:04.128 | 09:21:04 | 17 mm from point `0019`: `agv_2_barrer_dis: 0.056` -> `jump limit, start soft stop` (`NAV020003`, 2.4 s); `PauseAsync` enters `buffer empty offset cmd_t: 0, cur_cmd_t: 528, fallback soft-stop from current plan state` (anchor p=2.776 of 2.8 m) | `stall.py`, `window.py 07:21:03.5 +2 --module planner_control,oa_detect_result` |
| 07:21:04.175 | 09:21:04 | MCU feedback drops to `ct:0, rt:0`; `mcs.cmd_cmpl_pct` freezes at **0.980739** | `stall.py` |
| 07:21:04.686 | 09:21:04 | `LeaveObstacle` -> `SetOnlineSpeedRatio(1, 0)`, `[ChassisController] Start` — **no `send trajectory data` follows** for the remaining ~24 mm | `stall.py`, `window.py 07:21:04 +2 --module planner_control` |
| 07:21:05 -> 07:29:04 | 09:21 -> 09:29 | **Silent stall (479 s / 8 min):** action `48#JSRXwWpnfb6tVsFuNs-dY` stays `action_status:1`, `v=0`, `errorCodes=[]`, conf 100; `nav_default` logs `path id: 16438, motion:move has not complete yet` ~23,900 times; next action `49#` (`ChassisRotate`) blocked (`not continue`) | `stall.py`, `report.py --no-errors` |
| 07:28:03.98 | 09:28:03 | Operator clicks offline in VOS/QS (`register_or_unregister: unregister`); robot waits 60 s for active action | `online.py` |
| 07:29:04.07-.12 | 09:29:04 | 60 s timeout -> `CancelAction` cancels `48#` (`path id: 16438 ... dur:482458 ms`), robot unregisters cleanly | `stall.py`, `online.py` |
| 07:29:11-07:29:24 | 09:29:11-24 | Operator sends `ResetError` and clicks online (`register`); RCS sends new path and robot resumes immediately | `online.py` |

## Why "unstable connection" is ruled out

`online.py <dump> --gaps` directly settles the network question:
- **0 RCS socket drops** (`_close_socket_clean = 0`, `recv_null = 0`) across the entire 25.5 h span.
- All 5 offline/online cycles in the dump were initiated by an operator in VOS (`request_source: 'QS'`,
  caller `unregister_offline`). What looked like "going offline" was manual recovery.
- `ethUSB0` (`10.0.2.131`) shows **0 RX errors, 0 TX errors, 0 drops** in `ifconfig.log`.
- Across 606,463 heartbeats, the largest gap was 2.38 s (during an operator offline), and RCS
  continued sending periodic messages every 10 s (`Received duplicate messages` x12,413 = benign
  RCS resend) throughout the 8 min standstill.

## Other dump quirks revealed by this case

- **2-hour clock offset vs VOS:** robot is UTC-7 while site/VOS is UTC-5 (`report.py` shows both
  inner robot time `07:30:26` and outer asked-for time `09:29:33`).
- **Frozen `nav_info` `bar_code`:** `bar_code` stayed stuck on `387` (point `1482`) while the robot
  drove ~80 m (`timeline.py` now warns when `bar_code` does not change over > 2 m with conf >= 90).
- **Huge unrotated camera log:** `camera_server_ipu/err/camera_server_err` grew to 809 MB (E-level
  debug spam `dm16_localizer.cpp detect circles end`, `CircleRegionDetection.cc`); `report.py` now
  flags unrotated logs > 200 MB under Data coverage without scanning the 809 MB file.
- **Earlier independent faults:** `MOC002520` obstacle EMC stops on 11-27 16:48 and 11-28 03:38
  (not e-stop button), plus `NAV030022`+`QSH000007` on 11-27 07:03 (outside nav_default span).

## Reusable lessons

- Always run `stall.py` when a site reports "stopped with no error in VOS", and `online.py` when a
  site reports "unstable connection / robot keeps going offline".
- `PauseAsync` buffer-empty fallback appeared only once in `planner_control` (05:55-07:31) and
  directly caused the deadlock; inspecting the fixed object ~0.8 m west of point `0019` removes the
  trigger until Quicktron fixes the planner bug.
- Going offline in VOS -> waiting 60 s for `CancelAction` -> `ResetError` -> online cleanly recovers
  a silent stall without power-cycling.
