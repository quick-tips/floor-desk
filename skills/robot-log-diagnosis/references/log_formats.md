# Quicktron AGV log dump: layout and formats

Learned first from an M5 dump (nav_process 356_00_533_02, camera_server_ipu 356_01_55_02,
fusion_server 356_01_27_02, lower_computer 356_00_113_00), then from C56, M100 and M5F robots. What is
special to one model (sensors, limits, quirks) is in `models.md`. Other firmware versions may differ -
verify formats before relying on a regex.

## Folder layout

```
<ip>_<yymmddhhmmss>/                    outer: collection request time
  params-v9.json                        all robot params; /system/error_mapper/error_set = 345 error codes
  versions-v9.csv uptime.log uname.log last_reboot.log ifconfig.log wifi.log network.log docker_ps_a.log
  <ip>_<yymmddhhmmss>/                  inner: one folder per module (+ result.json = collector status)
```

Time: log prefixes are robot-local time (e.g. UTC-6); payload timestamps are unix UTC
(s or ms). pm2 lines carry the offset (`-06:00`); log_extractor prints UTC with `(-6h)`.

## Modules (coverage in an M5 dump)

| folder | span | format / key content |
|---|---|---|
| nav_client/system_pd_heartbeat | 06:00 -> end (6 h block) | glog `I20261122 06:00:00.134861 1300 quicktron_rms_client.py:562] 【send】:{...}` python-dict: `position{x,y,mapCode}` (mm), `heading` (centi-deg), `speed`, `errorCodes[{code,params}]`, `locationState`, `batteryInfo`, `pathActionInfo`. Best source for fault episodes. |
| nav_client/nav_info | current hour only | `D20261122 hh:mm:ss.us 1300 nav_context.py:53] {...}` python dict ~4 KB/line, ~10 Hz: `nav_robot_info.bar_code` (associated code, not proof of decode), `point_code`, `location.{pos_x,pos_y,pos_heading,pos_confidence,heading_confidence,location_state,status}`, `chassis.{speed,angle_speed,motor_driver_error_status}`, `error_codes`, `robot_state`, `field_violation`, `nav_status.{obstacle_avoidance,barrier_distance,barrier_angle}`. location_state 0/status 64 = location lost. |
| nav_client/agv_location | 06:00 -> end | `now x:<mm> y:<mm> heading:<centi-deg> robot_state:..` |
| nav_client/pm2_agent_* | 00:00 -> end | `2026-11-22 06:00:01.498 -06:00: ...`; `[report_fault-9.0] 上报实时数据:{json}` with code, start_time, end_time, duration, agv_x/agv_y (err-level faults only); `request remote: remoteControl` = operator jogging; `get docker versions failed` = noise |
| nav_client/debug | | `set rcs register online:False/True` = robot taken offline/online (recovery) |
| nav_client/system_tcp, action_handle, action_monitor, ctx, nav_com, lock_request, utils | | RCS tasks/actions; action_monitor `dictionary changed size` = benign |
| nav_process/nav_hmi.log | ~15 min | spdlog `[2026-11-22 11:10:00.445] [nav_hmi] [info] [nav_hmi.cc:680] json_data_str = {...}` 2 Hz: `FaultCode{"<unix s>":["CODE"]}`, Front/Rear/Left/RightObstacleAvoidance, RCSNetworkDelay, RealPower, Load, Pos_x/Pos_y |
| nav_process/*_gz | 1-5 days | rotated spdlog `<name>_YYYY-MM-DD_HHMMSS.gz`, name = rotation (end) time |
|  nav_default | | nav core: `report nav error,add error:CODE to cache`, `cur planning callback error`, `AssignLocation` |
|  planner_control | | trajectories; `send manual control data` = manual jog |
|  obstacle, oa_detect_result | | obstacle pipeline; `Found Barrier`, `EMC_STOP`. The `[DIAG]` lines say nothing (`After detect: nearest` is 0,0,0 in every dump) |
|  vision_record | ~3 days, ~1 Hz | `[OpenVision] down vision: {"barcode_id":N,"confidence":100,"position":{x,y (mm),yaw (rad)}}` = robot pose computed from a decoded code. History of which codes were read where. |
|  nav_qcan | days | CAN panel; `front_panel_version` register timeout = chronic noise |
|  report_error | | millions of empty `code: , msg:` lines - ignore |
|  bt_status, linkage, nav_led, nav_map, motion_control_chip, remote_control | | behaviour tree, task linkage, LEDs, map load, MCU bridge, remote jog commands |
| fusion_server/fusion_server_gz | ~1 h | glog-like `W20261122 11:24:02.060 ekf_ros.cpp:976] add barcode: <unix>, x, y, yaw°, id:N`; `hal_controller.cpp:342] pub: <unix>, stamp, pose: x, y, yaw°, conf: N`; `ekf_ros.cpp:696] Manual:0, Static, Rotate, Stop, Scram, MissBarcode, dis_barcode (m since last code), dis_update, CheckBarcodeMode`; events `receive manual mode signal`, `scram signal clear`. W prefix = info. |
| camera_server_ipu/info_gz | ~2 h | `W20261122 hh:mm:ss.mmm :] barcode_camera_observer.cpp:1161] decode_state event=decode_success|decode_failed|no_code ... corner_count=N code_ok=N barcode_id=N decode_x decode_y x=<mm> y=<mm> yaw=<rad> confidence=N`; `barcode broken: status: S, barcode id: N` (6 = normal pass; 3/4/5 = expected code read badly/not read - inferred); `dm16_localizer ... decode time > 25 ms`; pipeline summaries every 0.5 s |
| camera_server_ipu/down_image_webp (M100: down_image_jpg, .jpg; lift robots also up_image_jpg = rack QR camera) | last ~6 min | 320x240 frames named `<seq>_<status>_<?>_<camX>_<camY>_<camYaw>_<a.b.barcodeId>_<YYYYMMDD>_<HH.MM.SS.mmm>_<robotX>_<robotY>_<robotYaw>.webp`; status 2 = decoded (cam = pose from code), 0 = not decoded (non-zero cam = partial-candidate estimate, 0 = nothing seen). Orientation: image bottom = robot forward, image right = robot left, ~1.5 px/mm. |
| camera_server_ipu/config/config.json | | camera calibration (`code_side_length`, `calibration_rz/tx/ty`, exposure, fill light) |
| mcu_logger/default.log | ~15 min | `[2026-11-22 ...] [mcu_logger_H] [info] [McuSaveLogNode.cc:85] [LOG_*] [func line] ...` plus many un-timestamped continuation lines. Key: `GetLocationDataState location raw data,ts:<unix>,conf:N` (fused location fed to MCU), `LocationCorrect rtn=0 ... ewerror` (rtn 264 = no new fix), `LocationCal_s ... wOmega (wheel) gOmega (gyro) set_omega cur_vel Conf_P`, `DevLocationCheck wheelomega:..,gyro:..` (mismatch warning), `PushError new err:0x2301` (= MOC002301), `Pe position too low, vaule:X, threshold:5`, `MotionErrorUpdate ... trigger stiff stop`, `DiffChassisModelMC_s L_RPMSet/RPM/Curt`. |
| mcu_logger/recv_serial.log | | serial buffer dumps |
| lidar_driver/h100.log | ~15 min | `I1122 hh:mm:ss.us ... stats: recv=650fps pub=30fps` (no year) |
| param/default.json | | same structure as params-v9.json |
| version/default/*.toml | | per-package versions |
| qslam_*, lidar_guide, magnetic_*, obstacle_driver_*, le_system, cold_start, map_service, msg_broker, audio_proxy, error_mapper | | empty on this QR-navigation robot | On C56 `obstacle_driver_logs` (c206_driver, _front_scan, _rear_scan) and `qrlocation_net/default` (glog files named `YYYYMMDD-HHMMSS.<pid>`) have data; error_mapper, log_extractor, audio_proxy and msg_broker print UTC with the offset: `26-11-17 12:48:46.954(-6h)` = 06:48:46 local. |

## Error dictionary

`params-v9.json["/system/error_mapper/error_set"]["error_codes"][CODE]` = `{description{en-us,zh-cn,...},
level (err|warn), device_name, solution{...}}`. Prefixes: NAV (248), MOC (50), QSH (25), CAM (19),
UWB (2), OBS (1). `/system/error_mapper/final_error/final_error_configs` holds Lua rules that roll
device codes into EM/REM codes (e.g. EM010004: NAV020002 = obstacle e-stop error, NAV020003 = soft
stop warning, NAV020004 = approach warning). MCU hex codes map to MOC codes: 0x2301 -> MOC002301.
A dump without params-v9.json or param/default.json has no dictionary: the scripts warn and show
codes without vendor text.

- **A code name in a log line is not always an occurrence.** At every boot nav_default logs
  `[ContextSetData] type:bool key:<CODE> set to true` for every code in the dictionary within one
  millisecond (`KNOWN_NOISE`). Occurrences are `report nav error,add error:<CODE>`,
  `[NavServer] errors code changed new errors:[...]`, MCU `PushError new err:0x....`, obstacle
  `report error code: <CODE>`, nav_client `report_error_code:<CODE>` and pm2_agent `report_fault`.
- **`ErrorMsg queue full, error msg:{...}`** (report_error, nav_core `report_errors`): seen during
  bursts of faults; reports were probably dropped (inferred), so VOS can miss codes that
  nav_default still lists.
- **VOS Error History spans months; a dump spans hours to days.** A code in VOS is often older than
  every log in the dump: check the coverage table before looking for it.

## Files, actions, axes

- **Truncated .gz files** happen (a reboot during rotation). The scripts read up to the damage;
  `report.py` lists them under Data coverage.
- **Most `nav_process/*.log` are empty** on C56: the content is in the `*_gz` folders.
- **nav_client hourly files** (`ctx-2026-11-23-12.log`) are named by the hour they start in but
  can run into the next hour. Do not pick files by name.
- **Dump folder date vs log dates**: the M5 dump was packaged on 11-24 from logs of 11-17.
- **Action lifecycle** (nav_default): `[NavServer] source: N received data: {"id","name","ts",
  "params"}` -> `begin process action:<name> ... id:<id>` -> `update bt action:<id> name:<name>
  status:1` (started), then `status:2` (succeeded) or `status:3` (failed). nav_client `ctx`
  `send nav action {...'source': 'VOS'...}` and, on failure, `nav action <id> fail` +
  `nav_com` `report_error_code:QSH000007`.
- **Signals and context** (nav_default): `[nav_mcu.cc:N] name : CE_BTN_4_INACT InActive`,
  `on event:ChassisError`, `[ContextSetData] type:<t> key:<k> changed from <a> to <b>` / `set to <b>`.
  Each signal edge is also logged as events `<type>` and `<signal>`.
- **Axis targets** (nav_default): `get arm_stretch_position: 0.881` (target of the next move),
  `AxisMoveAbsolute [<id>] axis [<axis>] truly reached target` / `finished normally without
  position check`, `axis_stop.cc ... "action_params":{"arm_stretch":...}` (a sensor condition
  stopped the axis), side camera `compare delta x:.., y:.., z:..`.
- **bt_status**: `BT Logger -> timestamp:<ns> , node name:<node> , previous state:[S], current
  state:[S]` (IDLE/RUNNING/SUCCESS/FAILURE), plus `ExecSubTree subtree [<name>] status: [..]` and
  `node_log.h` messages. Ticks every ~10-20 ms: ~17,000 lines in 20 s during a C56 take.
- **motion_control_chip `status_update`** (20 Hz JSON): `data.axis.<name>.{position, velocity,
  status, home_status, error_list, motor_driver{state, T, I, rpm, rpm_set, err, error_list}}`,
  wheels under `data.chassis.chassis_model.{left,right}_wheel`, `data.io.<name>.io_value` (MCU IO
  bits, e.g. tray_lift_limit, arm_stretch_zero), `data.chassis.motion_control.estop_flag`,
  `data.action.<id>.{action_status, error_code}`. MCU error numbers are decimal: 8450 = 0x2102.
- **mcu_logger** is one MCU for chassis and upper structure: `DevAxisUpdate & Axis:<name>
  AxisId:N,Set_RPM,RPM,Curt,vel,Pos` (~100 Hz), `DiffChassisModelMC_s & cnt:N,L_RPMSet,RPM,Curt,
  R_RPMSet,RPM,Curt`, `DevIOUpdate <io>:filted:F,new:N;id:<can id>,data:<bytes>`,
  `WaitIoLimitTrigger io <io> value: V`, `MDHLSCheck: <driver> read time out`. On C56 many lines
  start with `IO:FirstDoor_0,1;SecDoor:0,0;sta:-1` before the timestamp-less `[LOG_*]` part.
- **camera_server_ipu/err**: ROS style `[31m[ERROR] [<unix s>.<ns>]: ...`.


## Driving, obstacles, online / offline

- **Outer vs inner folder dates & time zones:** the outer folder `<ip>_<yymmddhhmmss>` is the
  request/ticket time on the requester's clock (e.g. VOS UTC-5 or UTC-6); the inner folder is the
  robot's own collection clock (which can differ in both date and timezone, e.g. one robot ran on
  UTC-7 while VOS was UTC-5; another's outer folder said 11-27, its inner 11-28). Always state the robot's UTC
  offset and pass full `YYYY-MM-DD HH:MM:SS` dates when analysing an earlier day.
- **`planner_control`** (key log for silent stalls; ~50 Hz):
  - Controller state line: `x: X, y: Y, h: H, v: V, omega: W, cs: CS, mcs.mt: MT, mcs.id: ID,
    mcs.cmd_cmpl_pct: PCT, ms: MS, ct: CT, rt: RT`. Inferred meanings: `cs` 1=running, 3=end-of-path
    decel/stop, 2/-2=EMC/MCU exception; `ms` = MCU motion state (0=idle, 1=moving); `mcs.id` = MCU
    path id; `cmd_cmpl_pct` = completion fraction. **Pitfall:** `cs:1, ms:0, cmd_cmpl_pct ~ 0.98-0.99`
    is the normal resting state after every move — do not flag it without an active running action.
  - Motion commands: `[ChassisController] MoveL/MoveR: start: [...], target: [...] ... id: N`
    followed by `finish process movel`.
  - Pause/resume: `PauseAsync` branches (`buffer empty ... fallback soft-stop from current plan
    state`, `mcu still moving (state=1), keep Running`, `no mcu feedback cur_cmd_t: 0 ... fallback
    soft-stop from buffer front`), healthy recovery (`WaitMotionFinish and TrajMotionStop,
    change_to_puase: true`, `traj empty changed`), and `[ChassisController] Start` / `SendEmcStopCmd(0)`.
  - **NaN**: `[trajectory.cpp:118] NAN happend` and `offset_data: ... lx:nan,ly:nan` are [info]
    lines, so no error tally shows them; report.py looks for them
    (`playbook_trajectory_tracking.md`).
- **`oa_detect_result` & `obstacle` (2D lidars: ID4 front, on a C56 also ID10 rear):**
  - `obstacle`: `[Area] set end: bbox x=[a,b], y=[c,d], z=[e,f]` (live dynamic obstacle zone, may
    differ from `params-v9.json` `default_areas`), `[ID4],[Ghost] This Point Ghost Point: x=...,
    y=...` (ghost-filter delay ~0.28 s with `Ghost_filter_win=6`; earliest hit before confirmation),
    `Found Barrier: true, x, y, z, flag, x, y (compensated), map x, map y`,
    `[EventAvoidanceRecorder] flush throttled, reason: EMC_STOP`.
  - `obstacle_driver_png/png_zip/<time>.zip`: what the lidar saw around an obstacle stop, 200 scans
    of 500 x 500 pixels (2 cm each) with `laser_scans.bag` and `metadata.json`. In a few dumps only;
    report.py lists them.
  - `oa_detect_result`: `[ObstacleAvoidanceStrategy] cur_speed: v, cur_x: ..., cur_y: ...,
    agv_2_barrer_dis: d, agv_2_stop_dis: s, current_soft_acc_: a, cur_speed_soft_dis: sd,
    barrier_y: by, y_diff_dis: yd`, `start emc stop`, `jump limit, start soft stop`,
    `EMC flush dropped/throttled` (point-cloud evidence not saved — not noise).
  - `scan_*_png`, `scan_*_mcap`, `event_avoidance_debug`, `nav_hmi`, `lidar_driver` exist as folders
    or 0-byte files on M100 and are often empty; live `nav_process/*.log` files can be 0 bytes while
    all data is in `*_gz`.
- **`nav_client/utils` (`vos_interface.py`) & `nav_client/debug` (`online.py`):**
  - `utils`: `Received qs data:{'request_name': 'register_or_unregister', 'request_source': 'QS',
    'request_params': {'type': 'unregister'|'register'}}`, wait/cancel lines (`开始等待最后一个已下发动作完成`,
    `等待结束(...)，执行cancel下线`, `下发CancelAction清理残留任务`), and `handle vos command`
    (`ResetError`, `OneKeyStart`, `TrayHome`, `TrayLiftUp`, `TrayPutDown`, `UpCameraCheck`).
  - `debug`: `set rcs register online:True/False,traceback:[<FrameSummary ... in <func>>]` where
    `unregister_offline` = offline requested (by QS/VOS when `utils` logs their request just
    before; otherwise by the robot itself: its RESET button, nav_com `NotifyOffline`, or a failed
    `*registration_check.py` in system_tcp), `_close_socket_clean` = RCS TCP socket drop (or
    process start), `_msg_register_result_handle` = online with RCS.
  - `system_tcp`: `[_recv] recv null > 20 times => reconnect...` / `reconnected successfully` = real
    socket drops **only while the robot is registered**; `Received duplicate messages, not
    processing!!` every ~10 s = benign RCS resend.
  - **While the robot is offline** (after `unregister_offline`, or after a reboot until it
    registers) its idle socket (127.0.0.1:10070) returns `recv null`, is closed
    (`_close_socket_clean`, online False -> False) and reopened about every 60 s. Not a network
    problem: `online.py` leaves these out of the drop count (skill 1.0.0 counted them: the "15
    drops" and "13 drops" it reported on two robots were all such recycles).
- **`vision_record` `position` meaning:** with `confidence: 100` (mapped code), `position` is the
  robot/code map pose in mm; with `confidence: 0` (code not in map, e.g. equipment attachment
  reference codes), `position` is the camera-measured relative offset in mm (`qr.py` labels conf 0
  reads as `offset (mm)`).
- **`pm2_agent` duplicate VOS faults:** after the robot goes offline during a fault, `pm2_agent`
  re-sends `report_fault` with `at=(?)` and closes it on the next minute cycle, creating a second
  longer VOS Error History record for the same episode.
- **Offline = no new fault records:** while the robot is offline `pm2_agent` creates no new fault
  record (it logs `无ids且无实时数据` every minute) and the RCS heartbeat stops, so VOS Error History
  and the `report.py` fault inventory can show nothing, or a short episode, for a fault that never
  cleared (seen: MOC002521 stuck for 3 h 14 min, inventory "117 s"). The robot's own list of
  active codes keeps logging in `nav_default`: `[NavServer] errors code changed new errors:["MOC002521"]`
  (and `ContextSetData ... key:ERROR_CODES`); report.py *State at the end of the logs* reads it.
- **Signals in `nav_default` (`[nav_mcu.cc:N] name : <signal> Active|InActive`)**: an input's Active
  and InActive edges have different signal names: `EdgeTouched` / `EdgeRelease` (touchEdge),
  `C14_6Act` / `C14_6InAct`, `EMCStopDown` / `EMCStopUp`, `PowerSwitchAct` / `PowerSwitch`,
  `SwitchAtAuto` / `SwitchAtManual`; `params.py signal <input>` lists them (params
  `/system/nav/signals`: name, type, bind). A boot re-reports every active input.
- **Power cycles in `nav_default`**: `name : PowerSwitch InActive` -> `roboot [Restart]` ->
  `Command [Shutdown] CAN write resp ok`; the next start logs `init spdlog logger success` and
  `nav_process version:`. `last_reboot.log` (wtmp) showed 0 reboots on one robot after 4 power cycles.
- **`nav_client/agv_location`** (10 Hz, days): `now x:<mm> y:<mm> heading:<centi-deg> robot_state:N
  tray_heading:<deg>° rack_heading:N`. `actions.py --path` measures passes over a segment from it.
- **Up camera** (`camera_server_ipu/up_image_jpg`, lift robots): same file-name pattern as the down
  camera; frames at `UpCameraGuide` / lift and after `TrayPutDown`. Status 2 + the rack code id =
  rack seen and decoded; compare frames before and after a collision for a turned rack.
- **mcu_logger/default.log can contain NUL bytes** (serial garbage, 71 in one file); the scripts
  drop them so saved output stays text.
- **pm2_agent `AGV_SOFTWARE_INFO`** (every few s): `cpu_usage`, `mem_usage`, `disk_usage`,
  `top_cpu`. `mem_usage` ~99 % is normal on M100 (median 98.9 % on five robots; ~70 % on M5 / C56):
  not memory pressure by itself.
- **`Newadsorption`** (going online): `OnPointOrLine` (`now x:.. y:.. not on point or line`) then
  `SearchAndConfirmPoint` (`no points around:100`) -> NAV060060 (`playbook_localization.md`).
- **`nav_default` `zmq_port.cpp` (`tcp://0.0.0.0:25252`):** connection to `error_mapper`
  (`/system/error_mapper/basic.device_addr`); `ZMQ REQ recv failed after reconnect and resend` can
  affect fault reporting to VOS.


## CAN inputs, orders, hidden codes, clocks

- **nav_client file names** can cover several hours each (`system_tcp-2026-12-11-12.log` holds
  12:00-18:00). Files dated long after the collection (`nav_info-2028-04-08-03.log`) are left over
  from a clock jump: the scripts leave them out and report.py lists them under Data coverage.
- **nav_qcan `[FrameFilter]`**: `<name> | old:0 new:1 | cnt:2/3 | status:FILTERING` while a CAN input
  settles, then `✓ VALUE_UPDATED: <name> | 0 -> 1 | after 4 frames`. The only place some inputs show
  (suction switches, `chargeState`): `signals.py` lists them as source `qcan`.
- **Raw CAN frames**: nav_qcan `CAN Frame Buffer Dump` blocks (`<time> can0 593 [8] 00 C6 1C ...`,
  the id in decimal: 593 = 0x251; about 20 s around each take and put) and mcu_logger `StdId 0x261
  0x02 data: 0002 0000 ...`. Register r of an input (`params.py signal`) is byte 1 + r % 7 of frame
  r / 7 (byte 0 is the frame number). `signals.py --source can` decodes them, and does so by itself
  when nav_qcan logged no `VALUE_UPDATED`: they also show inputs the robot never filters or reports.
- **RCS orders** (system_tcp `/qsh/push/action/request`, action_handle): `jobSn` says what a move is
  for: `CM_IDLE_PARKING_*` = sent to a parking point, `DEADLOCK_*` = sent aside for another robot,
  `CHARGE_*`, `EXIT_CHARGE_*`, `CM_QP_*` = a put-away job. The 13 digits after the prefix are the
  unix time (ms) at which the RCS created the job. nav_default `begin process action:<name>
  key:<key>`: the same key again = the same order sent again.
- **Room asked for** (lock_request `spaceLock`): the outline the RCS reserves (`shapes[0].points`,
  `radius`). `map/walle_configs/editMap.json` (some dumps) has the site map: points with type and
  position (m), lines with their direction.
- **Side-camera photos** (C56, `qrlocation_net/2D_image`): `<date-time-ms>_<shelf
  code>_<dx>_<dy>_<dz>_...jpg`, mm; `images.py` lists them, report.py shows those of a failed arm
  action.
- **QSH000005** "NAV connection lost, command sending failed": nav_client sent one nav action 10
  times, 4 s apart, without an accepted reply (`ctx` `Failed to send nav action after 10 count`,
  then `nav_com` `report_error_code:QSH000005`). Usually nav_default rejected it (`action ResetError
  rejected ,<reason>`), not a link loss.
- **QSH000001** "Failed to check the robot's status before going online": the reason is in
  system_tcp `*registration_check.py` (`planner state not idle, forbid register`, `workbin reset
  error`); report.py's deep-dive prints those lines.
- **Codes kept out of reports**: nav_default `[ReportErrorMsg] filter <why>, code=<CODE>` (e.g. in
  remote e-stop mode) means the code is active but never reaches the heartbeat or VOS; report.py
  lists them under the fault inventory. A filtered MOC002301 while jogging also blocks going online
  (QSH000001) until ResetError + AssignLocation. `[ReportErrorMsg] ignore all errors ,<CODE>` hides
  every code: after a boot until the first ResetError, and for 2-3 s around each one.
- **MCU e-stop source** (mcu_logger): `EMCIoCheck ... MotionControl estop from planner triggered`
  (obstacle EMC) or `... estop signal from panel/dbox triggered` after `DevIOUpdate estop:...new:1`
  (an e-stop input). `ttGetInputParam ... Current x,y. Target x,y` before a 0x2515 is how far the
  robot was from its target point.
- **mcu_logger in a dump is the requested time window, trimmed**: the robot keeps hourly
  `mcu_logs/mcu_logger_<date>_<hour>.log` files, so an earlier incident may still be on the robot
  for a new download. motion_control_chip keeps ~50 min. pm2_agent cleans the disk at 85 %.
- **A download asked for too late** (over about 3.5 days) does not come back empty: mcu_logger is 0
  bytes, but nav_process and nav_client hold the oldest files still there, from hours after the time
  asked for. report.py warns when nav_default starts after it.
- **VOS times**: VOS Event Trace operation times (offline, clear errors, online) are the VOS
  server's clock, 10-70 s ahead of the robots at one site, about a minute behind at another.
  `online.py` and report.py print the difference (from pm2_agent `startlog recv` `tmstamp`). Fault
  start times come from the robot and match. An incident time taken from a VOS operation is often
  the recovery, not the fault. VOS Error History has err-level codes only: a warn code such as
  NAV060097 or a long NAV020003 never shows there.
- **Robot system times** (its record of the robots' states, `robot_states` in the FloorDesk app) are
  on its server's clock. At one site the robots ran 0-56 s behind it (23 dumps), about 2 s more each
  day until a robot's clock was set again. The exact difference: a job's first line in nav_client
  action_handle (`jobSn`; not the first job in the log, which may have begun before it) and the start
  of its `BUSY` state there are the same moment. On one dump this put a pause within 0.02 s of the
  robot's own `intervene:PAUSE` line.
- **Site photos and videos** attached to a dump (FloorDesk `_media`) can show what the logs cannot:
  a load hanging off a rack, a bin sticking out. A VOS "fault recovered" with no operation in the
  Event Trace does not mean the robot was freed or resumed work.