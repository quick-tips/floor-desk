# Playbook: silent stalls (standing still while running, no error code)

Worked examples:
- `case_2026-11-27_silent_stall_143.md` (M100 `10.0.2.143`: `MoveL` 5093-5096 accepted during double `PauseAsync`, never started; stood 21 min until manual power-off).
- `case_2026-11-28_silent_stall_131.md` (M100 `10.0.2.131`: `PauseAsync` buffer-empty fallback 17 mm before point `0019`, MCU stopped at `cmd_cmpl_pct = 0.9807`, `has not complete yet` for 8 min until QS offline + CancelAction; also debunks "unstable connection").

## Mechanism

A robot appears healthy to RCS and VOS (`robotState=1`, `workState=1`, localization confidence 100,
`errorCodes=[]`, speed 0) and sits still indefinitely until an operator takes it offline or switches
it off. VOS Error History is empty because no fault code is raised.

In both M100 cases (nav_process `356_00_429_01`), the trigger was a brief obstacle soft-stop pause
(`NAV020003`, 1-3 s) arriving in the last centimetres of a move, after the planner had already sent
the tail of the trajectory to the MCU:
1. `planner_control` enters a `PauseAsync` fallback branch (`buffer empty ... fallback soft-stop
   from current plan state` and/or `no mcu feedback cur_cmd_t: 0 ... fallback soft-stop from buffer
   front`).
2. When the obstacle clears (`LeaveObstacle`), the planner logs `SetOnlineSpeedRatio(1, 0)` and
   `[ChassisController] Start`, **but never sends another `send trajectory data`**.
3. Two failure variants follow:
   - **Queued moves never started** (`.143`): RCS pushed new segments right during the pause; the
     planner accepted `MoveL`/`MoveR ... id: N`, yet `mcs.id` stays on the previous path id forever.
   - **Current move frozen just below 100%** (`.131`): the MCU stopped at `cmd_cmpl_pct ~ 0.98`,
     the planner never re-sent the remaining ~2 cm, and `nav_default` repeats
     `path id: N, motion:move has not complete yet...` until cancelled.
4. Neither `nav_process` nor RCS has a motion-completion timeout, so the action stays at
   `action_status:1` and blocks queued actions (`exist running action: ..., next action: ..., not
   continue`).

## Steps

1. **Detect the stall automatically** with `stall.py <dump>` (also included in `report.py`'s Fault
   inventory as `STALL` and under Fault deep-dives):
   - Finds stretches where a `nav_default` action keeps reporting `action_status:1` while the
     planner pose moves < 30 mm for >= 60 s (`--min` adjusts threshold).
   - Reports obstacle-avoidance status while standing (all `0` = not waiting for an obstacle),
     `has not complete yet` counts, `planner_control` moves accepted but never started,
     `PauseAsync` / `Start` lines around the stop, last controller state, and how it ended
     (`CancelAction`, `PowerSwitch InActive`, or log end).
   - **Pitfall:** do **not** treat `planner_control` `cs: 1 ... ms: 0` with `mcs.cmd_cmpl_pct < 1`
     on its own as a stall. Every normal stop finishes at ~98-99% and rests in `cs=1, ms=0` between
     tasks. The proof is an active `action_status:1` plus either unstarted `MoveL`/`MoveR` ids or
     repeating `has not complete yet` with no `send trajectory data` after `Start`.
2. **Inspect the pause/resume transition** with
   `window.py <dump> "<stall_start - 5 s>" +10 --module planner_control,nav_default,oa_detect_result,obstacle`:
   - Confirm whether an obstacle soft-stop (`NAV020003`, `EnterObstacle`, `agv_2_barrer_dis` /
     `jump limit, start soft stop`) triggered `PauseAsync` right as the controller was in state 3
     (end-of-path deceleration) or had an empty buffer.
   - Confirm there is no `send trajectory data` after `[ChassisController] Start`.
   - Check what the lidar saw in `obstacle` (`Found Barrier`, `R2000Detect`, fixed object vs
     transient/ghost).
3. **Compare with a pause that recovered normally** in the same dump:
   `window.py <dump> "<start>" "<end>" --module planner_control --grep "PauseAsync|WaitMotionFinish|traj empty"`
   A healthy pause at the same state typically plans a creep soft-stop and logs
   `WaitMotionFinish and TrajMotionStop, change_to_puase: true` followed by `traj empty changed` on
   recovery.
4. **Separate operator recovery from "connection drops"** with `online.py <dump>`:
   - Silent stalls are often reported by site staff as "robot stopped / unstable connection" because
     operators click offline/online to recover it.
   - `online.py` separates QS/VOS operator offline requests (`utils/vos_interface.py` +
     `unregister_offline`) from actual RCS socket drops (`_close_socket_clean`, `recv null`), and
     reports `ifconfig.log` error counts (plus `--gaps` for heartbeat gaps if needed).
   - Remember that `MOC002224` + `QSH000008` right at `PowerSwitch InActive` is a **consequence**
     of manual power-cycling to clear the stall, not the cause of the stop.
5. **Rule out other causes**:
   - Localization: `fusion_server` `add barcode` and `conf=100` continue normally while standing
     (note: on M100, `nav_info` `bar_code` can appear frozen even during normal driving — trust
     `fusion_server`).
   - Obstacle still present: `HAS_BARRIER` returns false, `obstacle avoid status:0`, no `NAV020009`.
   - E-stop / safety loop / drive fault: `emc_button_pressed`, `obstacle_emc_triggered`,
     `field_violation` are false; no `MOC` codes during the standstill (`ce_button_status=WAIT_RESET`
     is constant on M100 and means nothing).

## Recovery SOP & vendor escalation

- **On-site recovery (prefer over power-cycling):** Take the robot offline in VOS/QS (waits up to
  60 s, then sends `CancelAction`), issue `ResetError`, and bring it back online. Avoid turning off
  the power switch while loaded (produces `MOC002224`/`QSH000008` and can trigger an upward-camera
  alignment error `NAV0300C4`/`NAV030004` on reboot).
- **On-site trigger check:** Inspect the lidar obstacle location ahead of the stopping point (often
  a fixed structure or rack leg at ~0.2 m height protruding into the loaded obstacle box at the end
  of a move).
- **Vendor escalation:** Send Quicktron the exact `PauseAsync` / `Start` lines and the
  `planner_control`, `nav_default`, and `obstacle` files covering the stop; ask for a planner fix
  and a motion-completion timeout (and recommend an RCS alarm for "working, no error, v=0 > 2-3 min").
