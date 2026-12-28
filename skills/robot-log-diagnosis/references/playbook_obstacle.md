# Playbook: obstacle stops (NAV0200xx and MOC002520) and lidar faults (NAV020007)

From the error-mapper rules: NAV020002 = obstacle emergency stop (err), NAV020003 = soft-stop
warning, NAV020004 = approach warning, NAV020009 = long obstacle wait (err). Look at nav_info
`nav_status` (`obstacle_avoidance`, `barrier_distance`, `barrier_angle`), `field_violation`, HMI
`FrontObstacleAvoidance` / `RearObstacleAvoidance`, `oa_detect_result` (`EMC_STOP`), `obstacle`
(`Found Barrier`, ghost points; not `[DIAG] After detect: nearest`, which is always 0,0,0), lidar
`h100.log` fps (~30 pub fps normal) and any `nav_process/scan_*_png` images. A few dumps have
`obstacle_driver_png/png_zip/<time>.zip`: 200 pictures of what the lidar saw around the stop
(report.py lists them; unpack one into the scratch folder). Repeated warnings at the same pose point
to a fixed object near the path; random poses point to people/forklifts or sensor noise. An obstacle
at 0.00 m means that no lidar data has come yet (after a boot), not that something is there. A
warn-level NAV020003 can hold a robot for many minutes without becoming NAV020009 and without a VOS
Error History record (warn codes are not recorded there); report.py deep-dives warn episodes of a
minute or more.

## M100 (nav_process `356_00_429_01`, Pepperl+Fuchs R2000 lidars)

Learned from five M100s: a dynamic side-entry while driving loaded at 1.04 m/s, a rack that caught
a guardrail (section 8) and several other `MOC002520` events. The lidar's name is in `obstacle`
(`R2000Detect` / `[R2000][ID4]` or `RNDetect` / `[RN][ID4]`; both seen on M100), not in the module list:
`sick_nano` and `scan` can exist with only connection errors.

1. **`MOC002520` ("Emergency stop") is the MCU's e-stop, whatever triggered it.** On the M100s it
   was always the obstacle EMC; on M5F the e-stop button raised it too. The first mcu_logger
   `EMCIoCheck` line says which (report.py's deep-dive prints it): `MotionControl estop from planner
   triggered` = obstacle EMC, `MotionControl estop signal from panel/dbox triggered` (after
   `DevIOUpdate estop:...new:1`) = an e-stop input. For the obstacle EMC, confirm the chain:
   `oa_detect_result` `start emc stop` -> `planner_control` `SendEmcStopCmd(0)` -> `PushError new
   err:0x2520` -> `trigger stiff stop` -> `nav_default` `add error:MOC002520`, `EmcObstacle`,
   `OBSEMC_NEED_RESET_LOCATION`. `signals.py` shows any e-stop button, bumper or
   `REMOTE_EMC_STOP_ACTIVE` edge.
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
   - **But first check that it is not the robot's own load** (section 8): a point that keeps its `x`
     while the robot drives is carried by the robot, and also "appears well inside the zone".
   - Note: `report.py` automates steps 2-4 and the section 8 checks in `analyze_episode` for
     `MOC002520`/`NAV02000x`. It follows the object that triggered the stop (the last hit before the
     EMC at the strategy's `barrier_y`, which is unsigned) back to its first point, and looks back
     10 min for the live bbox and the rack size (`load info rack type: PA, length: 1.34, width: 1.09`),
     which are logged when the move starts.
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
8. **Load hit above the lidar plane, then the robot's own rack leg stops it** (lift robots; see
   *Seen in the fleet*). The front lidar scans one plane (z = 0.197 m on M100)
   and only ahead of the zone's near edge (x >= 0.72 m), so a rack or its load can scrape a guardrail,
   rack or station frame at the side or above without any obstacle warning. Signs, in order:
   - **Wheel current imbalance while driving straight**: one wheel at >= 4x the other and >= 8 A more
     for >= 3 samples (seen: right 12-16 A vs left 1-3 A while decelerating). report.py finds it;
     `axis.py <dump> <t-2s> +3 --axis wheel` shows it. Normal: a loaded robot can draw 10-13 A vs 4-6 A
     while accelerating with an off-centre load. Also `JumpIdle_InstantCheck [tray_rotate]` (the rack
     pushed on the tray) and mcu_logger `gOmega` against `set_omega`.
   - **The obstacle moves with the robot**: the hit appears at the zone's near edge (x ~ 0.72 m) at
     about the rack's half width (y ~ 0.28-0.55 m) and keeps its `x` while the robot drives (a fixed
     object would get closer by the distance driven) and while it stands: the rack turned on the tray
     and its own leg entered the zone. Not a person, not a static obstacle.
   - **Up-camera frames** (`camera_server_ipu/up_image_jpg`, listed by report.py): the rack code
     centred before, off-centre / at an angle / not decoded after `TrayPutDown`.
   - **Compare with the good passes**: `actions.py <dump> --path <line_code>` lists every pass over the
     segment (stopped short, lateral offset, wheel ratio, errors).
   - Margins: rack half width (from `load info rack type`) vs bbox half width; 0.545 vs 0.575 m left
     30 mm on the robot seen. On site: scrape marks on the rack and the guardrail, their height, load
     sticking out after a workstation, guardrails leaning into the lane.

## Lidar fault, not an obstacle: NAV020007, OBS030014, NAV020010

- **NAV020007 / OBS030014 "Radar data reception timed out"** (verified on an M5): `obstacle` logs
  `[R2000][ID4] getData timeout after 1s` and `Sensor data timeout, consecutive_no_data_count=N`,
  then `[oaGetResult] Lidar No Data!` ~30 times a second, and `report error code: NAV020007` about
  every 50 s while no data comes (`lidar_timeout:3000` is logged at start-up).
  `window.py <dump> <t-60s> +70 --module obstacle --grep 'timeout|No Data|NAV020007'`.
  - Find the first timeout: right after a boot (the lidar never came up) or while running (power,
    cable, the lidar itself). `lidar_driver/h100.log` fps when present, `ifconfig.log` errors on the
    lidar's interface.
  - On the M5 where it was verified, the timeouts began 1 s after the obstacle module started (a
    restart) and never stopped: the lidar never delivered data. That robot was under repair that
    day, so it may not be a field fault. On another M5, 3 of 8 NAV020007 VOS records came with
    MOC002224 (low motor voltage): the lidar may lose power together with the drives (inferred;
    check the wiring).
- **NAV020010 "Radar detected an obstacle, command dispatch refused"** (VOS only, a C56): the robot
  refuses a new move while something is in its zone at standstill. Same evidence as a stop
  (`obstacle` `Found Barrier`, the live bbox): often the robot's own load, a rack leg or a fixture
  next to a station, rarely the lidar.

## Seen in the fleet

- **M100, MOC002520 by its own rack** (`report.py` finds the signs). Leaving a workstation loaded,
  the right wheel drew 12-16 A while the left dropped to 1-3 A (same set speed) and the gyro turned
  against the controller: the rack's right side caught a guardrail above the lidar plane. 0.5 s
  later a point appeared at the zone's inner edge (x 0.72 m, y +0.28 m) and kept its place while the
  robot drove another 0.23 m: the twisted rack's own leg. The up-camera frames showed the rack
  centred before and turned ~18-20° after. The same rack type on the same segment
  (`actions.py --path`) passed cleanly twice that day. The older heuristic had called it "entered
  from the side".
