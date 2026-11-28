# Playbook: localization lost (MOC002301 "Low confidence in positioning location" and similar)

Worked example: `case_2026-11-22_MOC002301.md` (M5, arc turn onto a map point without a code value).

Mechanism: QR-navigation robots dead-reckon between floor codes; confidence decays with distance
since the last accepted code (~30 pts/m in the worked example) and the MCU raises 0x2301 when its estimate confidence
`Pe` drops below 5 (`Pe position too low ... threshold:5`) -> stiff stop.

1. Last accepted code and distance without a fix: report findings, `fusion_server` `add barcode`
   / `dis_barcode`. A normal gap is one code spacing (~0.55-0.6 m); > 2 m means several codes
   were missed.
2. Which codes were expected but not read: camera `barcode broken: status: N, barcode id: X`.
   Status 6 accompanies every normal pass; 3/4/5 mark poor/no decode (meanings inferred).
   `decode_failed corner_count=1-2` = part of a code was in view.
3. **Open the frames** (`images.py` around each broken event, compare with the last decoded frame):
   - code centred but blurred/damaged/dirty/covered -> code or floor problem (clean/replace);
   - code intact but cut off at the image edge -> robot passed off-centre (or code misplaced);
     the report estimates the lateral offset from frame metadata;
   - nothing visible where a code should be -> missing code.
   Orientation (down camera): image bottom = robot forward, image right = robot left,
   ~1.5 px/mm, field of view ~21 x 16 cm.
4. Tell "robot off-centre" from "code misplaced" with `qr.py <dump> <ids>`: if the same codes were read
   before at the expected position (vision_record, conf 100), the codes are fine and the robot
   was off its line.
5. How did the robot enter the segment? From fusion poses / `timeline.py`: a heading change of
   ~90° while moving with no code fix (arc turn) vs. a spin on a code. Compare with earlier
   successful passes of the same column (vision_record shows which codes were read and where).
   In the worked example, normal arc turns ended within ~1-2 cm (MCU `LocationCorrect` at the
   first code after the turn); much more points at the turn (trajectory overshoot,
   wheel diameter/track calibration, slip, curve definition in the map).
6. Map integrity: every map point should have a point code AND a code value. Check the report's
   "Map integrity" section and findings: a point with `barCode:0` (nav_default
   `更新最后一个节点为[barCode:0, pointCode:P:x,y]`, nav_info `bar_code 0`) gives no fix when
   crossed; if a curve (`QingLuanChassisSpline ... s_p, m_p, e_p`) ends on it, the turn error is
   never corrected. Codes decoded with vision_record `confidence 0` / camera `barcode id not
   found in map` are physical codes missing from the map; sequential neighbours usually reveal
   the missing value (e.g. 6320/6318 -> 6319). **Site exception:** on stations with equipment
   attachments, reference codes mounted on the attachment intentionally sit outside the navigation
   map (conf 0). Before flagging an unmapped code as a defect, check where it was read (`qr.py` +
   `agv_location`): if the map's own floor code at that point also reads normally with conf 100, it
   is likely an attachment reference code; only flag a point where the map's code is never read and
   another code is read instead.
7. Slip/odometry: MCU `DevLocationCheck wheelomega:...,gyro:...` = wheel vs gyro yaw-rate
   disagreement; `mcu.py` prints wheelW vs gyroW (they should match within ~0.05 rad/s
   in turns). Check timing - slip after confidence is already near zero is a consequence.
8. Recovery seen in logs: fusion `receive manual mode signal`, planner `send manual control
   data` / remote_control (operator jogging), nav_client/debug `rcs register online:False/True`,
   `scram signal clear`, then a code read with conf 100 and the error clearing.
