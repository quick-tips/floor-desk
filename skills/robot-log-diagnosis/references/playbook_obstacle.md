# Playbook: obstacle stops (NAV0200xx and M100 MOC002520)

From the error-mapper rules: NAV020002 = obstacle emergency stop (err), NAV020003 = soft-stop
warning, NAV020004 = approach warning, NAV020009 = long obstacle wait (err). Look at nav_info
`nav_status` (`obstacle_avoidance`, `barrier_distance`, `barrier_angle`), `field_violation`, HMI
`FrontObstacleAvoidance` / `RearObstacleAvoidance`, `oa_detect_result` (`EMC_STOP`), `obstacle`
(`[DIAG] After detect: nearest=(x, y, z)`, ghost points), lidar `h100.log` fps (~30 pub fps normal)
and any `nav_process/scan_*_png` / `obstacle_driver_png` images. Repeated warnings at the same pose
point to a fixed object near the path; random poses point to people/forklifts or sensor noise.

## M100 (nav_process `356_00_429_01`, Pepperl+Fuchs R2000 lidars)

Learned from `10.0.2.154_261128093620` (2026-11-28 09:34:31, loaded CE drive at 1.04 m/s) and
multiple `MOC002520` events on `10.0.2.131` and `10.0.2.143`:

1. **`MOC002520` ("Emergency stop") is an obstacle-triggered EMC stop, NOT the e-stop button.**
   Confirm the chain: `oa_detect_result` `start emc stop` -> `planner_control` `SendEmcStopCmd(0)`
   -> `mcu_logger` `MotionControl estop from planner triggered` -> `PushError new err:0x2520` ->
   `trigger stiff stop` -> `nav_default` `add error:MOC002520`, `EmcObstacle`,
   `OBSEMC_NEED_RESET_LOCATION`. Check `signals.py` to confirm no physical e-stop button, bumper, or
   `REMOTE_EMC_STOP_ACTIVE` edge fired.
2. **Stop decision formula (`oa_detect_result`):**
   `[ObstacleAvoidanceStrategy] cur_speed: v, cur_x: ..., cur_y: ..., agv_2_barrer_dis: d,
   agv_2_stop_dis: s, current_soft_acc_: a, cur_speed_soft_dis: sd, barrier_y: by, y_diff_dis: yd`
   - `cur_speed_soft_dis = v^2 / (2 * soft_acc) + 0.2 m` (distance needed for a soft stop).
   - `agv_2_stop_dis = agv_2_barrer_dis - cur_speed_soft_dis` (when `< 0`, soft stop is impossible
     and the robot triggers `start emc stop`).
   - `y_diff_dis = |barrier_y| - 0.416 m` (half robot width).
   - For soft stops, look for `jump limit, start soft stop` (`NAV020003`).
3. **Live detection zone (`obstacle` `[Area] set end: bbox`):**
   Dynamic areas (e.g. `dynamic_load_short_move_PA_plc-0`) log their actual runtime box in
   `obstacle` (`[Area] set end: bbox x=[0.720,6.720], y=[-0.575,0.575]`), which can differ from
   `params-v9.json` `default_areas`. Always check the live bbox before concluding whether a hit was
   inside the zone.
4. **Tell a dynamic side-entry (person/cart/AGV) from a static obstacle or lidar glitch:**
   - Check the first `[ID4],[Ghost] This Point Ghost Point: x=..., y=...` (`SensorThread_ghost.cpp`;
     ghost filter window `Ghost_filter_win=6` adds ~0.28 s before `Found Barrier: true`). Do **not**
     ignore `Ghost Point` right before a fault — it is the earliest hit.
   - If the zone ahead was empty (`No Barrier 0 0 0`) while driving straight and the first hit
     appears much closer than the far edge of the bbox (e.g. `x=1.44 m` inside `[0.72, 6.72]`), the
     object entered from the side (dynamic), not a static obstacle on the lane.
   - Track `Found Barrier: true, x, y, z` after the robot stops (`v=0`): if `(x, y)` moves across
     tens of cm and leaves, it was a moving object (person/cart/AGV) rather than a static fixture or
     reflection.
   - Note: `report.py` now automates steps 2-4 in `analyze_episode` for `MOC002520`/`NAV02000x`.
5. **CE mode limits:** when `ce_type: true` (`IS_CE_ROBOT: true`), check `*_ce` parameters in
   `params-v9.json` (e.g. `/hardware/basic.loaded_max_speed_ce = 1.2` vs non-CE `1.0`).
6. **Hard-stop skid & evidence loss:**
   - MCU `trigger stiff stop` stops the wheels abruptly (~0.15 s, ~33 A, ignoring
     `load_estop_acc_speed = 0.8 m/s^2`), often causing a few cm of wheel skid (`DevLocationCheck`
     wheel-vs-gyro warning). Measure real skid by comparing the camera decode pose of the floor code
     at standstill (`camera_server_ipu` / `fusion_server`) against odometry (`nav_info`) right after
     the stop.
   - `oa_detect_result` `EMC flush dropped/throttled` and `obstacle`
     `[EventAvoidanceRecorder] flush throttled, reason: EMC_STOP` mean point-cloud evidence was
     throttled/not saved (report this as missing evidence, not noise).
7. **Recovery & duplicate VOS records:**
   - `OBSEMC_NEED_RESET_LOCATION` invalidates localization (`loc=0/0`), so `MOC002520` does not
     auto-clear even after the obstacle leaves — an operator must send `ResetError` (check
     `online.py`).
   - If the robot is taken offline during the fault, `pm2_agent` re-sends `report_fault MOC002520`
     with `at=(?)` and a longer duration, creating a duplicate VOS Error History entry for the same
     stop.
