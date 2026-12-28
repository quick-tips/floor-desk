# Robot models: what differs between them

Which sensors, limits, logs and habits to expect on each model, so a normal quirk is not taken for a
fault. Faults are in the playbooks, log formats in `log_formats.md`. Seen on one or a few robots per
model, with the firmware named here: check yours in the header of `report.py`.

`robot_type_name` decides which model it is: `M5`, `M5F-...`, `M100C-...` or `C56B...` (`params.py
<dump> show /hardware/basic.robot_type_name /hardware/basic.robot_type`). **Not `robot_type_code`:
an M5 has the code `M5F-XBDQSCX-82` and is no M5F.** `robot_type` tells the two C56 variants apart
(`WORKBIN_CLAMP`, `WORKBIN_VACUUM`), but M5 and M5F both say `QINGLUAN`; M100 is `CARRIER`.

| | M5 | M5F | M100 | C56 clamp | C56 vacuum |
|---|---|---|---|---|---|
| carries | tray lift | one tote on a fork | a rack, lifted and turned | a bin, clamped by the arm | a bin, held by a suction cup |
| axes (`params.py axis`) | `tray_lift` (12 A) | `tray_lift` (12 A) | `tray_lift`, `tray_rotate` (44 A) | `arm_lift` (54 A), `arm_rotate`, `arm_stretch` (35 A), `arm_width` | the same without `arm_width`; push rods on CAN 0x250 |
| load sensor in nav_default | configured, never changes | `OnLoadSig` / `NoLoadSig` | configured, never changes | `LoadSig`, `LeftRearNoLoad`, `RightNearNoLoad` | `LoadSig`, `RightNearNoLoad` |
| checks its load | | **no** | before the lift (up camera) | clamp beam | suction and load sensors |
| lidars in `obstacle` | ID4 | ID4 | ID4 | ID4 and ID10 | ID4 and ID10 |
| pictures of the load | none | none | `up_image_jpg` | `qrlocation_net/2D_image` | `qrlocation_net/2D_image` |

`images.py` lists the C56's side-camera photos, taken around takes and puts. The up-camera folders of
the other models show no load: blank frames, on a C56 also old ones of bare floor. Every model logs
the same lidar driver, `R2000Detect`; `RNDetect` in reports made with skill 1.4.0 or older is that
name with its number replaced, not another lidar.

## M5F (`M5F-CBDQS0N-82`)

nav_process `356_00_449_01` and `356m5_00_19_01`, FlashHoldMC `356_00_110_00` and `356_00_124_00`. A
fork-and-mast tote robot, 690 x 460 mm.

- **It does not check that a pick worked.** `TrayLiftUp` reports ok with the tote still in the slot,
  and `TrayPutDown` reports ok with nothing to put down. nav_info `load_info.status` is set by the
  action, not by the sensor, and stays 1 when the load is lost on the way. Only `OnLoadSig` /
  `NoLoadSig` (CAN 0x261 reg 7 mask 0x4) tell: `actions.py` shows them for each pick and put and
  flags the empty ones. Driving empty with the fork down, `OnLoadSig` can pulse for up to a few
  seconds under beams.
- At a workstation it does not use `TrayLiftUp`: `SetTrayHeight` raises the fork by about 6 mm
  before it backs out. `NoLoadSig InActive` right after it starts backing out = the tote stayed at
  the station (one analysis).
- **RESET, START and the remote stop run in built-in code** (`nav_script.cc`, `[BTN_4_Active]`,
  `[RemoteEMC]`), not in the Lua scripts that `params.py signal` lists (`playbook_remote_estop.md`).
- `Sta_48V` stays 1 with the contactor open, and the C14 inputs are not configured, so NAV060066 /
  67 never fire. Drives without power show as `d2:0x898 = 2200` (`playbook_motor_driver_power.md`).
- **Not faults:** nav_info `battery_voltage` 1.1-1.4 (it reads the 12 V rail; the pack is in
  mcu_logger `DevIOUpdate ... id:221`, bytes 2-3, e.g. `2-16` = 52.8 V); nav_default `RANGE change
  name : LowPower` and MCU 0x2207 / 0x2102 / 0x2401 while booting; nav_hmi `getLatency error` with
  `RCSNetworkDelay` 9999 all day (it says nothing about the network); an empty `lidar_driver`.
- A healthy wheel draws 0-1 A at a standstill. The lift's current does not tell a loaded pick
  from an empty one (peak 1.7-1.8 A in both).

## M100 (`M100C-HBDQR0N-54`, CE)

nav_process `356_00_429_01`, nav_client `356_00_429_00`, FlashHoldMC `356_00_110_00`, fusion_server
`356_01_20_01` / `356_01_vos6004_01`, camera_server_ipu `356_01_12_01`.

- `ce_button_status` stays `WAIT_RESET` all day: ignore it. `mem_usage` is about 99 % on healthy robots.
- nav_info `bar_code` / `point_code` can stay frozen for tens of metres (80 m seen) while it drives
  normally: confirm reads in fusion_server `add barcode`. `timeline.py` warns about it.
- **`ChassisMove` ends when the path is accepted**, about 3 s before the robot moves (start-up
  beep): its duration says nothing about the drive. `actions.py --path` measures the drive from
  `agv_location`.
- Vision actions: `UpCameraGuide` before `LiftUp`, `DownVisionGuide` before `TrayPutDown`, and
  `UpCameraCheck`, sent from VOS, which can fail with everything in place
  (`playbook_camera_vision.md`).
- Wheels draw up to 33 A in a stiff stop, and 10-13 A against 4-6 A while accelerating with an
  off-centre load.
- After a boot or an e-stop the contactor stays open (`C14_4`, NAV060066) until the CE reset button is
  pressed (`playbook_motor_driver_power.md`).
- motion_control_chip keeps only about 40 min. `sick_nano` and `scan` can hold nothing but connection
  errors: no proof of a SICK scanner.
- fusion_server writes `default.log` and `error.log`; its `Manual:...` lines have no
  `CheckBarcodeMode`, and `barcode broken` has names: `status=2` circle loss, `3` barcode decode
  failed, `6` barcode not in map (every normal pass).
- camera_server_ipu has no `decode_state` events: decodes are `zmq send map
  Message:{"barcode_id":N,"confidence":100,...}`, failures `decode failed`, `obj_barcode_.size(): 0`
  and `[Decode Failed] Insufficient contrast`. Some robots log only E lines with 4-digit dates
  (`E1128`) and an `err/camera_server_err` that is never rotated (over 800 MB seen).

## C56 (`C56B-...`), both variants

- nav_info has the arm sensors under `nav_robot_info.up_equipment_info`. One MCU runs chassis and
  arm, so `mcu.py` and `axis.py --source mcu` both work. Most `nav_process/*.log` are empty, the
  content is in `*_gz`.
- `LoadSig` and `*NoLoad` flicker while the arm enters a bin, in good takes too.
- `arm_lift` draws 29-32 A on the first mast stage and up to 45 A above about 4.6 m, where the
  second one engages (one analysis; its limit is 54 A). It gets 60 °C warm there.

**Clamp** (`WORKBIN_CLAMP`, nav_process `356_00_533_02`): the clamp beam stops the arm 19-27 mm
before the target, the gears hold the bin. Failed actions often raise only QSH000007.

**Vacuum** (`WORKBIN_VACUUM`, nav_process `356_00_521_01` and `356c56_00_21_01`, FlashHoldMC
`356_00_89_00` and `356_00_126_00`):

- No clamp beam and no gears: a suction cup, a pump, a break valve and push rods (CAN 0x250 / 0x251). No
  sensor stops the arm, so `actions.py` shows no margin. Failed actions raise NAV070xxx with QSH000008.
- The suction and load inputs are in nav_qcan. Some robots log no `VALUE_UPDATED` lines at all:
  `signals.py` then reads the raw CAN frames.
- Only one sensor reports the load, `rightNearLoadState`. `leftRearLoadState` was 0 in all 836,000
  raw frames of five robots, so it is not used on this variant, not broken.
- **The tray's sensors also react to the arm itself.** While it stretches, `LoadSig`, `bin_in_place` and
  `frist_DS_anti_collision_sensor_state` go to 1 with an empty slot in front of it: no proof of a bin.
- `obstacle_driver_logs` is empty.

## M5

nav_process `356_00_533_02`, FlashHoldMC `356_00_113_00`, camera_server_ipu `356_01_55_02`. The
first model analysed: the module table in `log_formats.md` describes it. After a driver timeout the
wheel rpm freezes at its last value and the position drifts away (`playbook_motor_driver_power.md`).
