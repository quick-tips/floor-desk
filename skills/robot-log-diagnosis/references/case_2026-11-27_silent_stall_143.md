# Worked example: silent stall after double obstacle pause + path extension (2026-11-27, M100 / 10.0.2.143)

Dump `10.0.2.143_261127114700` (outer folder = ticket/request time `2026-11-27 11:47:00`); inner
folder `10.0.2.143_261128081238` (collected `2026-11-28 08:12:38`, so pass explicit `2026-11-27`
dates when using `window.py` / `timeline.py`). Robot `CARRIER_10000002143` (`M100C-HBDQR0N-54`, CE
lift-and-rotate carrier), site `landi`, mapCode `1`, robot-local time **UTC-5**.
Versions: `nav_process 356_00_429_01`, `nav_client 356_00_429_00`, `FlashHoldMC 356_00_110_00`,
`fusion_server 356_01_20_01`, `camera_server_ipu 356_01_12_01`.

## What happened

| time (UTC-5) | event | how to see it |
|---|---|---|
| 11:34:44.99 | RCS path 36#-38# (1453 -> 1449, -90°, carrying rack 557) sent as planner paths 5090-5092; point 1449 (code 3113) is end of authorized path (`ps:1`) | `window.py "2026-11-27 11:34:44" +12 --module nav_default,planner_control` |
| 11:34:52.147 | R2000 front lidar (ID4) briefly detects object ~1.0 m ahead (`Found Barrier: true, 1.029, -0.207, 0.197` + `[Ghost]` points); controller enters state 3 (end-of-path creep) at 11:34:52.249 | `window.py "2026-11-27 11:34:52" +4 --module obstacle,planner_control` |
| 11:34:53.028 | **1st pause (`NAV020003`):** `PauseAsync` in state 3 -> `buffer empty ... fallback soft-stop from current plan state` -> `mcu still moving (state=1), keep Running`; controller flips 3 -> 1 without planning a soft-stop trajectory | `stall.py`, `window.py --module planner_control` |
| 11:34:53.617 | `LeaveObstacle` -> `SetOnlineSpeedRatio(1, 0)`, `[ChassisController] Start` | `stall.py` |
| 11:34:53.813-.928 | RCS pushes path extension 39#-42# (1449 -> 1445); planner accepts `MoveL` ids **5093, 5094, 5095, 5096** (`finish process movel`) | `stall.py`, `window.py --module planner_control` |
| 11:34:53.871 | **2nd pause:** `PauseAsync` in state 1 -> `no mcu feedback cur_cmd_t: 0, tail cmd_t: 800, fallback soft-stop from buffer front` | `stall.py` |
| 11:34:54.489 | `LeaveObstacle` -> `SetOnlineSpeedRatio(1, 0)`, `cur_cmd_t: 0, offset cmd_t`, `[ChassisController] Start` — **no `send trajectory data` ever follows** | `stall.py`, `window.py --module planner_control` |
| 11:34:55 -> 11:55:58 | **Silent stall (1261 s / 21 min):** action `39#RpfpYmEhJ04VeaHUCsjCo` stays `action_status:1`, `v=0`, `errorCodes=[]`, conf 100/100; `mcs.id` stays 5092 (`cs=1, ms=0, cmd_cmpl_pct=0.983311`); `MoveL` 5093-5096 never start; after 11:47:34 `exist running action: 39#..., next action: 43#, not continue` repeats 2,893 times | `stall.py`, `report.py --no-errors` |
| 11:55:28 | Operator clicks offline in QS; VOS starts 60 s wait for last action | `online.py "2026-11-27 11:55:00" +240` |
| 11:55:59.42-.88 | Manual power-off: `MOC002224` (0.05 s before `PowerSwitch InActive` at 11:55:59.469), `QSH000008`, `CancelAction` cancels 39# at 11:55:59.883, reboot at 11:56:03 | `stall.py`, `report.py`, `window.py "2026-11-27 11:55:58" +6 --new` |
| 11:57:49-11:58:03 | After reboot, upward-camera check on rack 557 fails once (`NAV0300C4`/`NAV030004`), cleared by QS `ResetError`, back online 11:58:03 | `online.py`, `report.py` |

## Why the root cause is clear

1. **Four accepted commands never ran:** across all 2,268 `MoveL`/`MoveR` commands in
   `planner_control` (11:03-13:39), `MoveL` 5093-5096 are the only ones accepted and never started
   (`stall.py` finds only this single stall in the whole dump).
2. **Contrast with a normal pause in the same dump (13:34:39):** a state-3 + buffer-empty pause at
   13:34:39 generated a creep soft-stop and logged `WaitMotionFinish and TrajMotionStop,
   change_to_puase: true` -> `traj empty changed`, then resumed normally. At 11:34:53 the first
   pause skipped the pause transition (`keep Running`), then four `MoveL` commands arrived and the
   second pause hit `no mcu feedback cur_cmd_t: 0`.
3. **`MOC002224` and `QSH000008` are consequences, not causes:** `PowerSwitch InActive` occurred at
   11:55:59.469, 21 minutes into the stall, during manual recovery.
4. **Network / RCS ruled out for the stall:** `online.py` shows zero socket drops around 11:34-11:55.
   The burst of `_close_socket_clean` / `recv null` reconnects at 04:38-04:53 (counted as "15 RCS
   socket drops" before skill 1.1.0) came right after a reboot, before the robot registered: an
   unregistered robot's idle socket is closed and reopened about every 60 s, so these were not drops
   either.

## Bonus finding in this dump (map/code audit)

`vision_record` shows several unmapped codes (`confidence 0`). Site confirmed that **equipment
attachment reference codes** are intentionally not in the navigation map (e.g. codes 132486,
132502, 34198 at point 1537 where map code 1430 reads normally with conf 100). Only point 1510
needed a site check: its map code 133 had 0 reads over 4 days while code 8325 read 190 times at
(-3, 8) mm offset and localization stayed at conf 94.9.

## Reusable lessons

- `stall.py` catches silent stalls with 0 error codes; `report.py` now puts them in the Fault
  inventory (`STALL`) and Fault deep-dives.
- `MOC002224` coinciding with `PowerSwitch InActive` in `nav_default` is manual power-off, not a
  motor-power fault.
- Do not use `cs=1, ms=0, cmd_cmpl_pct < 1` alone to detect stalls — normal stops rest that way too.
- On M100 dumps where outer folder != inner folder, pass explicit dates (`YYYY-MM-DD HH:MM:SS`).
