# Changing this skill

For whoever edits the skill's files (the FloorDesk Skill page, Claude Code, agy). An analysis only
suggests: see the end of `SKILL.md`.

## Version

Every change saved in the app's Skill page raises the last number of `metadata.version` by itself.
When you change the files directly, bump it yourself, once per change: the last number for a fix or
correction (1.0.0 -> 1.0.1), the middle number for a new script, option or playbook (1.0.1 -> 1.1.0),
and the first number when the workflow or a script's output changes so much that suggestions made
against the old version no longer fit (1.1.0 -> 2.0.0).

## Where things go

- a new failure mode or root cause -> a playbook `playbook_<family>.md` (add it to the Playbooks
  table in `SKILL.md`), with a short entry under its *Seen in the fleet*: robot model, firmware,
  what happened and which script shows each fact. No IP addresses, site, map or robot names, VINs or
  dump folder names there, as the repository is public; the selftest names its dumps by the end of
  their folder name only (`133_261122112400`);
- a fault in an **unverified** playbook seen in a dump for the first time -> confirm or correct its
  steps and mapping, and mark what is now verified;
- what is normal or different on one robot model -> `models.md`;
- a new or changed log format, field meaning or module -> `log_formats.md` and the parser in the script
  that reads that log (shared readers are in `scripts/agvcommon.py`);
- a message that turned out to be harmless noise -> `KNOWN_NOISE` in `scripts/agvcommon.py`, after
  checking that healthy robots log it too;
- a check you had to do by hand that could be automated -> a finding in `analyze_episode`
  (`scripts/report.py`), in the family it belongs to (`family()`), or a new small script in
  `scripts/` for a new kind of question. Copy the header of an existing script (it puts the folder
  on `sys.path`, because `python -I` leaves it off, and stops `__pycache__` files), import the
  shared readers from `agvcommon.py`, give it a `--help` docstring, and add it to the command list
  in `SKILL.md`. Do not name a script after a Python stdlib module;
- an assumption that proved wrong (e.g. camera status meanings, image orientation) -> correct it and
  note what evidence changed it.

Check a suggestion against the logs before taking it over: the observation is usually right, the
explanation is not always.

## Check

Format the scripts with `black` (default settings), then run `python -I scripts/selftest.py`: it runs
the scripts on the dumps the playbooks were built from (when they are on this machine; `--library
<folder>`) and checks that the key findings still come out. Add a check for each new behaviour.
