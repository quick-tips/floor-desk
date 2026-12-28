# Playbook: camera and vision faults (NAV070001, NAV040001, NAV030004, NAV030022, NAV050067, CAMxxxxxx)

**Status: partly verified.** Written from the fleet's VOS Error History (17 robots, Aug-Nov 2026),
the robots' own params-v9.json and the vision actions in their dumps. Followed through the logs so
far: the up-camera check (NAV0300C4 / NAV030004, M100) and the down-camera check before a rotation
(NAV050067 + NAV030022, M5F); treat the rest as a checklist and report what you find (Suggested
skill updates).

Every camera is served by the IPU process `camera_server_ipu`. Which camera a code is about:

| camera | robots | used by (action / BT node) | codes |
|---|---|---|---|
| down (floor QR) | all | localization; `DownVisionGuide` before `TrayPutDown` (M100); `CorrectionGetDownVisionData` inside a `ChassisRotate` (M5F) | NAV030022 "Downward vision guidance failed", NAV050067 "Downward confirmation failed" (with QSH000008); lost localization is `playbook_localization.md` |
| up (rack QR) | lift robots (M100, M5) | `UpCameraGuide` before `LiftUp`; `UpCameraCheck` (sent from VOS, e.g. after a reboot with a rack on) | NAV040001 "Request timeout for top view decoding on IPU"; NAV0300C4 "Excessive vertical deviation of the upward vision" (warn) -> NAV030004 "Top-view confirmation failed" |
| side 2D / 3D, shelf, bin | C56 workbin | `Take2DCameraAdjust`, `TakeAdjustBinCode` in a take or put | NAV070000 "Side camera guidance failed", NAV070001 "Unable to obtain camera data", NAV070007 "Side camera decoding timeout", NAV070002/3 3D decode / no box data, NAV070004 chassis angle too large for side-camera correction; CAM001021-CAM004032 hardware disconnected / streaming abnormal / lighting or lens blocked, CAM010000-CAM014001 decode failed / connection risk |

`params.py <dump> code 'NAV07000*' 'CAM0*'` prints this robot's own texts and solutions.

## First question: no image, or an image it could not use?

- **No data or a timeout** (NAV070001, NAV040001, NAV070007, CAM...021/031 disconnected,
  CAM...022/032 streaming): the camera or the IPU service did not answer.
  - `camera_server_ipu` err / info logs at the time (`window.py <dump> <t-30s> +40 --module
    camera_server_ipu`): restarts, `[ERROR]` lines, a gap in the log.
  - `docker_ps_a.log` (when did the camera container last start?), `uptime.log` load average,
    pm2_agent `AGV_SOFTWARE_INFO` (`cpu_usage`, `top_cpu`). `mem_usage` is not a sign by itself:
    M100s sit at ~99 % all day (median 98.9 % on five robots), M5 / C56 at ~70 %.
  - Vendor: check that the IPU service runs (VOS core module) and restart it; check the camera
    cable and power.
  - Many in a row on one robot = that robot's camera, cable or IPU; single events scattered over
    many robots of one type = software (report the versions to the vendor).
- **An image, but no usable result** (NAV070000, NAV030022, NAV0300C4 / NAV030004, CAM...023
  lighting or lens blocked, 3D decode failed): the camera worked; the object, its code, its
  position or the tolerance did not. Open the frames and read the logged offsets.

## Steps

1. **Which action and run.** `actions.py <dump>` lists the vision actions with their failures
   (on an M100: `DownVisionGuide` median 1.5 s, `UpCameraGuide` 0.2 s, one per lift / put-down).
   `actions.py <dump> --name UpCameraCheck` gives the tolerances it was sent
   (`delta_x=15 delta_y=15 delta_heading=2`).
2. **Which node failed.** `bt.py <dump> <action start> +3`: `GetUpCameraData`,
   `NavConditionCheck`, `CheckRackMusicOnInBarcodeNode` (M100 up camera), the C56 side-camera
   nodes. Then `window.py <dump> <t> +2 --module nav_default --grep 'camera|offset|delta|rack'`:
   `get up camera data: {"relia":100, "x", "y", "yaw"}`, `x_offset, y_offset, angle_offset,
   rack_code`, side camera `compare delta x:.., y:.., z:..`.
3. **Measured against allowed.** Compare the logged offsets with the action's tolerances and with
   the same action's successful runs (`actions.py --name <action>`, then `bt.py` on a good run).
   A decode with `relia 100` and small x/y offsets means the camera and code are fine: look at the
   angle and at what the robot expected.
4. **The frames.** `images.py <dump> <t-2s> <t+2s>` (down), `camera_server_ipu/up_image_jpg` (up,
   listed by `report.py`); open them with Read. Code centred and sharp but rejected = tolerance or
   expectation; code off-centre or at an angle = the rack or bin is really out of place; nothing
   decodable = dirt, lighting, a damaged label, or no code there.
5. **Recovery.** A `ResetError` that clears it and a retry that succeeds (`actions.py`) point to a
   one-off position problem; the same failure at the same rack, bin or station points to that
   object or its code.

## Down-camera check before a rotation: NAV050067 + NAV030022 (verified, M5F)

Before turning on a point, the robot checks the floor code under it (`CorrectionGetDownVisionData`,
retried for a few seconds; report.py's deep-dive names the failing step). nav_default logs
`[correction]cur pose[...] down cameara data[cx,cy] ... relia[R]` per try, `[correction]no down
camera data` when nothing was decoded. No code in view almost always means **the robot is not
where it thinks it is**, not a camera fault. Two causes seen:

- **The MCU refused a position fix.** After wheel slip or manual jogging, fusion_server
  (`pub pose`) and nav_info (the MCU's pose) disagree by 15-25 cm, and mcu_logger has
  `LocationCorrect,rtn=1048` (fix rejected, too far). The robot was put online without
  AssignLocation, drove on the stale pose and stopped short of the point. Compare the two poses in
  the deep-dive just before the fault.
- **The robot was pushed off its line** at a slot or station just before (a load or rack snag): one
  wheel at many times the other's current while backing out (`actions.py <dump> --path <line_code>`),
  a tray lift drawing far more current than in good runs. It stops beside the code.

camera_server_ipu `failure_reason=stale_frame` with `result=timeout` only says that no fresh code
was decoded; `camera_pipeline_capture_summary camera=down` shows whether frames kept coming (they
did, at 80 fps). The same point failing on several robots points to the station next to it.

## Seen in the fleet

- **M100 NAV0300C4 -> NAV030004 after a manual power cycle with a rack on** (verified in the
  logs): `UpCameraCheck` from VOS decoded the rack (relia 100, x -3.5 mm, y +0.8 mm) but the logged
  angles were `rack base tray angle: -17963` (-179.6°) and rack world angle -1.8° with
  `tray_chassis_sync:false`, against `delta_heading=2`; `NavConditionCheck` failed and
  `ReportErrorCode` raised NAV0300C4, then NAV030004. A QS `ResetError` cleared it and the robot
  went back online. Avoid power-cycling a loaded robot (`playbook_silent_stall.md`).
- **M100 `UpCameraCheck` fails with everything in place** (another robot, 5 of 5). In the last one
  all offsets were well inside the limits of 15 mm / 15 mm / 2° (x -2.8 mm, y -2.5 mm, 1.1°), while
  `UpCameraGuide` with the same limits passed 14 of 14 times. The logged `rack base tray angle` is
  in hundredths of a degree (158 = 1.58°), so the check probably compares 158 with 2 (inferred): do
  not go looking for a crooked rack because of this code alone. Ask the vendor.
- **NAV040001**: 17 VOS records on 4 M100s (Sep-Nov), 2-36 min each, three on one robot within
  10 min. Not yet inside any dump's log span (unverified).
- **NAV070001 (+ NAV070000 in the same record)**: 38 VOS records on one C56 over eight weeks,
  sometimes with MOC002103. One robot, repeated: that robot's side camera, cable or IPU, not the
  site (unverified).
- **NAV030022**: 4 records on 4 robots (two M5 with NAV030009 "Task Timed Out" in the same record,
  two M100). On M100 the down-vision guide runs before `TrayPutDown`; one came with QSH000007.
- **M5F NAV050067 + NAV030022 + QSH000008, MCU refused the fix** (dump). A tote slot snagged the
  robot (twisted 27°, one wheel 24 A against 0.2 A); after offline jogging over a code fusion_server
  corrected by 25 cm but the MCU rejected it (`rtn=1048`), and the robot went online without
  AssignLocation. Its next straight ended 23 cm short; the frames showed bare floor. ResetError +
  AssignLocation fixed it.
- **M5F NAV050067 + NAV030022, pushed off at a slot** (dump, same station, another robot). Backing
  out, one wheel drew 45x the other; the robot stopped 19 cm beside the code, poses agreeing:
  check that station's slot guides and uprights on site.
