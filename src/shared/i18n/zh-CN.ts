// Simplified Chinese for the interface, keyed by the English text (see ./index.ts).
//
// Terms: log dump 日志包 · library 日志库 · analysis 分析 · report 报告 · skill 技能 ·
// agent 智能体 · location 站点 · robot type 机器人类型 · fault code 故障码 · archive 压缩包 ·
// follow-up 追问 · prompt 提示词 · effort 推理强度 · phone link 手机连接.
// Keep product names (FloorDesk, FloorPilot, VOS, Claude Code, agy, Codex), file names, commands
// and settings in English.

const zhCN: Record<string, string> = {
  // ---------------------------------------------------------------- sidebar
  Workspace: '工作区',
  'Log dumps': '日志包',
  'VOS errors': 'VOS 错误',
  Analyses: '分析',
  Tools: '工具',
  'Robot time zones': '机器人时区',
  Configure: '配置',
  Skill: '技能',
  'Robot types': '机器人类型',
  Locations: '站点',
  Settings: '设置',
  'Robot models in your dumps that no robot type matches': '日志包中没有匹配机器人类型的机器人型号',
  '{n} new': '{n} 个新型号',
  'Import running': '正在导入',

  // ---------------------------------------------------------------- settings
  'Loading…': '加载中…',
  'Settings saved': '设置已保存',
  'Saving…': '正在保存…',
  'Changes are saved as you make them': '更改会自动保存',
  Save: '保存',
  General: '通用',
  'Interface language': '界面语言',
  "FloorDesk's own language: its pages, dialogs and messages. It changes as soon as you pick it. Reports have their own language, under Agent.":
    'FloorDesk 自身的语言：页面、对话框和提示信息。选择后立即生效。报告有自己的语言，见“智能体”。',
  'Follow system ({language})': '跟随系统（{language}）',
  Agent: '智能体',
  'Run new analyses with': '新分析使用',
  "Another agent can still be picked in New analysis. Follow-ups use the analysis' own agent: the one it started with, or the one it was continued with.":
    '在“新建分析”中仍可选择其他智能体。追问使用该分析自己的智能体：开始时所用的，或继续时所换的。',
  'Default report language': '默认报告语言',
  'Target language the agent writes report.md in from the start (can be overridden per analysis). Auto follows the prompt and skill.':
    '智能体从一开始就用此语言撰写 report.md（可在每个分析中单独设置）。“自动”跟随提示词和技能。',
  'Extra instructions for every analysis': '每个分析的附加指令',
  "Appended to the agent's system prompt across all locations, after the robot type and location notes.":
    '附加到所有站点的智能体系统提示词中，位于机器人类型和站点备注之后。',
  'e.g. Always include a table of fault codes with first/last occurrence.\nHighlight any recurring issues from the last 24 hours.':
    '例如：始终附上一张故障码表，列出首次和最后出现时间。\n重点标出过去 24 小时内反复出现的问题。',
  'Analyses run it headless (claude -p) with your existing login: run `claude` once in a terminal to sign in.':
    '分析以无界面方式运行它（claude -p），使用你现有的登录：在终端中运行一次 `claude` 即可登录。',
  'Default model': '默认模型',
  'Loading models from Claude Code…': '正在从 Claude Code 加载模型…',
  'Could not list models: {error}': '无法列出模型：{error}',
  'The models your Claude login offers.': '你的 Claude 登录可用的模型。',
  "Claude Code's configured model": 'Claude Code 配置的模型',
  'Default effort': '默认推理强度',
  'Not adjustable for this model.': '此模型不可调整。',
  'Claude Code default': 'Claude Code 默认',
  'Not adjustable': '不可调整',
  'Allowed tools': '允许的工具',
  'Runs use --permission-mode dontAsk: only these tools work, anything else is refused instead of prompting. The dump folder is added read-only by instruction; the agent works in its own workspace folder.':
    '运行时使用 --permission-mode dontAsk：只有这些工具可用，其他工具会被直接拒绝而不会询问。日志包文件夹按指令以只读方式加入；智能体在自己的工作区文件夹中工作。',
  'Analyses run it headless (agy --print, stream-json) with your existing login: run `agy` once in a terminal to sign in.':
    '分析以无界面方式运行它（agy --print，stream-json），使用你现有的登录：在终端中运行一次 `agy` 即可登录。',
  'Loading models from agy…': '正在从 agy 加载模型…',
  'From `agy models`.': '来自 `agy models`。',
  "agy's configured model": 'agy 配置的模型',
  'List the models again': '重新列出模型',
  'agy default': 'agy 默认',
  'Plans the investigation.': '规划排查步骤。',
  'Carries out the plan.': '执行该计划。',
  'The Orchestrator plans with one model and hands the plan to the other.':
    'Orchestrator 用一个模型制定计划，再交给另一个模型执行。',
  'Used when an analysis picks the Orchestrator in New analysis.':
    '在“新建分析”中选择 Orchestrator 时使用。',
  "With both on agy's choice, the pair saved in agy's own /model applies. agy quietly uses its own choice for a model it does not offer in that role (its /model shows which it offers); the same model and level for both runs it as a single agent.":
    '两者都选“agy 的选择”时，使用 agy 自己的 /model 中保存的组合。若某个模型在该角色中不可用，agy 会直接改用自己的选择（其 /model 会显示可用的模型）；两者使用相同的模型和级别时，按单个智能体运行。',
  'Allow rules': '允许规则',
  'agy permission rules, one per line, e.g. command(*) or command(python). Headless runs cannot ask, so actions that need approval are refused.':
    'agy 权限规则，每行一条，例如 command(*) 或 command(python)。无界面运行无法询问，因此需要批准的操作会被拒绝。',
  'Deny rules': '拒绝规则',
  'Always refused. Writing into the dump folder is always denied as well.':
    '始终拒绝。写入日志包文件夹也始终会被拒绝。',
  'Unlike Claude Code, agy also loads your global customizations (~/.gemini/config: skills, rules, MCP servers) next to the skill copied into the workspace. agy reports no cost.':
    '与 Claude Code 不同，除了复制到工作区的技能，agy 还会加载你的全局自定义配置（~/.gemini/config：技能、规则、MCP 服务器）。agy 不报告费用。',
  'Analyses run it headless (codex exec --json) with your existing login: run `codex login` once in a terminal to sign in.':
    '分析以无界面方式运行它（codex exec --json），使用你现有的登录：在终端中运行一次 `codex login` 即可登录。',
  'Loading models from Codex…': '正在从 Codex 加载模型…',
  'The models your Codex sign-in offers.': '你的 Codex 登录可用的模型。',
  "Codex's default model": 'Codex 默认模型',
  'Codex default': 'Codex 默认',
  "Runs use Codex's workspace-write sandbox and never ask for approval: commands can write only in the analysis' workspace (and the temp folder), so the dump stays as it is, and they have no network. The app's own tools are approved for it. Your ~/.codex/config.toml is not loaded (its MCP servers, plugins and default model), except the Windows sandbox it sets up. Codex reports no cost.":
    '运行时使用 Codex 的 workspace-write 沙盒，且从不请求批准：命令只能写入该分析的工作区（及临时文件夹），因此日志包保持不变，且无法联网。本应用自己的工具已为其批准。不会加载你的 ~/.codex/config.toml（其中的 MCP 服务器、插件和默认模型），但它设置的 Windows 沙盒除外。Codex 不报告费用。',
  'Log library': '日志库',
  'Each location has its own library folder configured on the Locations page.':
    '每个站点都有自己的日志库文件夹，在“站点”页面中配置。',
  'Manage locations': '管理站点',
  "Copy dump folders into the location's library on import":
    '导入时将日志包文件夹复制到站点的日志库',
  'When off, folders added by drag & drop or browse are indexed in place with no extra disk space.':
    '关闭时，通过拖放或浏览添加的文件夹会在原位置建立索引，不占用额外磁盘空间。',
  'Copy dump folders into library on import': '导入时将日志包文件夹复制到日志库',
  'Move imported archives to a backup folder': '将导入的压缩包移到备份文件夹',
  'Once a .tar.gz / .7z / .zip archive is extracted into a library, it is moved out of Downloads (or wherever it was added from) into this folder. When off, archives stay where they are.':
    '.tar.gz / .7z / .zip 压缩包解压到日志库后，会从“下载”文件夹（或添加它的位置）移到此文件夹。关闭时，压缩包保留在原处。',
  'archive-backups in the app data directory': '应用数据目录中的 archive-backups',
  'Backup folder for imported archives': '导入压缩包的备份文件夹',
  'Choose the backup folder for imported archives': '选择导入压缩包的备份文件夹',
  'Export format': '导出格式',
  "What a dump's Export saves it as. .tar.gz, the format VOS downloads logs in, is packed in seconds (2.5 GB in about 15 s). .7z comes out a little smaller but takes minutes on a large dump.":
    '日志包“导出”时保存的格式。.tar.gz 是 VOS 下载日志所用的格式，几秒即可打包完成（2.5 GB 约 15 秒）。.7z 稍小一些，但较大的日志包需要几分钟。',
  Browse: '浏览',
  'Open the backup folder': '打开备份文件夹',
  'VOS (Vehicle Operation Suit)': 'VOS（Vehicle Operation Suit）',
  'VOS servers, credentials and trusted certificates are configured per location. These options apply to all locations.':
    'VOS 服务器、凭据和受信任证书按站点配置。以下选项适用于所有站点。',
  'Fetch VOS errors automatically': '自动获取 VOS 错误',
  'For new dumps (collected in the last 30 days), and when you open a dump whose errors were never fetched. Off: use Fetch in the dump panel.':
    '适用于新日志包（最近 30 天内采集的），以及打开从未获取过错误的日志包时。关闭时：在日志包面板中点击“获取”。',
  'Hours before collection': '采集前时长',
  'Errors active from this long before the dump was collected until 10 minutes after count as around the collection: they are listed first and given to the agent.':
    '从日志包采集前这段时间起，到采集后 10 分钟内处于活动状态的错误，视为采集前后的错误：它们排在最前面，并提供给智能体。',
  '{n} minutes': '{n} 分钟',
  '{n} hours': '{n} 小时',
  'Auto refresh': '自动刷新',
  'How often the VOS errors page reloads its robot list and errors. Live windows advance with time; scrolled lists pause until you scroll back to the top.':
    'VOS 错误页面重新加载机器人列表和错误的频率。实时时间窗口随时间推进；滚动过的列表会暂停刷新，直到你滚回顶部。',
  Advanced: '高级',
  'Developer tools': '开发者工具',
  "Lets F12 or Ctrl+Shift+I open Chromium's Developer Tools, for debugging the app. Turning it off closes them if they are open.":
    '允许按 F12 或 Ctrl+Shift+I 打开 Chromium 开发者工具，用于调试本应用。关闭此项会同时关闭已打开的开发者工具。',
  'Enable developer tools': '启用开发者工具',
  'checked {date}': '检查于 {date}',
  'This copy does not update itself.': '此副本不会自动更新。',
  'Not checked yet.': '尚未检查。',
  'Checking for updates…': '正在检查更新…',
  'Up to date': '已是最新版本',
  'Downloading {version}… {percent}%': '正在下载 {version}… {percent}%',
  '{version} is downloaded: it installs when you close the app, or now with Restart to update.':
    '{version} 已下载：将在关闭应用时安装，也可点击“重启以更新”立即安装。',
  'Could not update: {detail}': '无法更新：{detail}',
  Updates: '更新',
  'Restart to update': '重启以更新',
  'Check now': '立即检查',
  'Nightly builds': '每日构建版',
  'Update to each nightly build of master too: the newest changes, less tested. Releases still come when newer. Off: releases only, and a nightly already installed stays until the next release.':
    '同时更新到 master 的每个每日构建版：包含最新改动，但测试较少。有更新的正式版时仍会更新到正式版。关闭：只更新到正式版，已安装的每日构建版会保留到下一个正式版。',
  Off: '关闭',
  'Every minute': '每分钟',
  'Every {n} seconds': '每 {n} 秒',
  'Every {n} minutes': '每 {n} 分钟',
  'Set here. Save it empty to go back to finding {name} on this computer.':
    '已在此设置。保存为空即可恢复为在本机自动查找 {name}。',
  'Found on this computer. Edit it only to use another copy of {name}.':
    '已在本机找到。仅在要使用另一份 {name} 时才需编辑。',
  '{name} was not found where it installs itself, nor on PATH. Edit it to say where it is.':
    '在 {name} 的默认安装位置和 PATH 中均未找到它。请编辑以指明其位置。',
  'Looking for {name} on this computer…': '正在本机查找 {name}…',
  'Not saved: {error}': '未保存：{error}',
  'Not found where {name} installs itself, nor on PATH.':
    '在 {name} 的默认安装位置和 PATH 中均未找到。',
  'Empty: found automatically': '留空：自动查找',
  'Looking…': '查找中…',
  'Not found': '未找到',
  'Look again where {name} installs itself, and on PATH': '重新在 {name} 的安装位置和 PATH 中查找',
  Detect: '检测',
  'Check it again': '重新检查',
  'Check the path typed, before saving it': '保存前检查输入的路径',
  'Testing…': '测试中…',
  Test: '测试',
  Edit: '编辑',

  // ---------------------------------------------------------------- shared helpers and components
  'just now': '刚刚',
  '{n} min ago': '{n} 分钟前',
  '{n} h ago': '{n} 小时前',
  '{n} d ago': '{n} 天前',
  '{s}s': '{s} 秒',
  '{m}m {s}s': '{m} 分 {s} 秒',
  '{h}h {m}m': '{h} 小时 {m} 分',
  'From `agy models`, by provider.': '来自 `agy models`，按提供方分组。',
  Other: '其他',
  'Checking…': '检查中…',
  'Not checked.': '尚未检查。',
  'checking again…': '正在重新检查…',
  '{percent}% used': '已用 {percent}%',
  'resets {when}': '{when} 重置',
  'Orchestrator planner': 'Orchestrator 规划模型',
  'Orchestrator executor': 'Orchestrator 执行模型',
  "agy's choice": 'agy 的选择',
  'Planner effort': '规划模型推理强度',
  'Executor effort': '执行模型推理强度',
  'As named': '按名称',
  'Report output language': '报告输出语言',
  'Auto (match prompt)': '自动（跟随提示词）',
  'Other language…': '其他语言…',
  'Custom report language': '自定义报告语言',
  'Language (in English, e.g. Polish)': '语言（用英文填写，例如 Polish）',
  Close: '关闭',
  Cancel: '取消',
  OK: '确定',
  Name: '名称',

  // ---------------------------------------------------------------- continue with…
  'Continue with…': '继续使用…',
  'limit reached until {when}': '已达上限，{when} 恢复',
  'limit reached': '已达上限',
  'Starting…': '正在启动…',
  'Hand over to {agent}': '交给 {agent}',
  Continue: '继续',
  'this analysis': '此分析',
  'The agent this analysis runs on': '此分析当前使用的智能体',
  Model: '模型',
  'Loading {agent} models…': '正在加载 {agent} 的模型…',
  Effort: '推理强度',
  'A new {agent} session takes over. It first reads handoff.md in the workspace: the conversation so far, with tool results shortened. It works on in the same workspace, with the files written there. What {own} kept only in its session, such as its plan, does not carry over. Follow-ups go to {agent} from then on.':
    '由新的 {agent} 会话接手。它会先读取工作区中的 handoff.md：迄今为止的对话，其中工具结果已缩短。它在同一工作区中继续工作，可使用已写入的文件。{own} 仅保存在自身会话中的内容（例如它的计划）不会带过去。此后的追问都发给 {agent}。',
  'The same {agent} session goes on with this model, and so do follow-ups.':
    '同一个 {agent} 会话使用此模型继续，后续追问也是如此。',
  'For this analysis only: Settings stay as they are.': '仅对此分析生效：设置保持不变。',

  // ---------------------------------------------------------------- new analysis
  'Root cause': '根本原因',
  'Specific fault': '特定故障',
  'Health check': '健康检查',
  Custom: '自定义',
  Analysis: '分析',
  Default: '默认',
  'Planner {planner} · executor {executor} (Settings)':
    '规划模型 {planner} · 执行模型 {executor}（设置）',
  'New analysis': '新建分析',
  'Loading dump…': '正在加载日志包…',
  'Start analysis': '开始分析',
  'Unassigned robot type': '未分配机器人类型',
  'collected {time}': '采集于 {time}',
  'What should the agent investigate?': '要让智能体调查什么？',
  'Describe the problem, what the operators saw, what you want to know…':
    '描述问题、操作人员看到的情况，以及你想了解的内容…',
  'Fault code(s)': '故障码',
  'Optional, e.g. MOC002301, NAV020003': '可选，例如 MOC002301、NAV020003',
  'Incident time': '事发时间',
  'Optional, robot-local, e.g. 11:24 or 2026-11-22 11:24:05':
    '可选，机器人本地时间，例如 11:24 或 2026-11-22 11:24:05',
  Title: '标题',
  'Kept as you typed it.': '按你输入的内容保留。',
  'A placeholder: once the report is written, the title the agent gives it (fault, time, cause) replaces this. Type your own to keep it.':
    '占位标题：报告写好后，会替换为智能体给出的标题（故障、时间、原因）。输入你自己的标题即可保留。',
  'The {skill} skill is not installed yet — the agent will investigate directly. You can import or create it on the Skill page.':
    '尚未安装 {skill} 技能——智能体将直接调查。你可以在“技能”页面导入或创建它。',
  'Default set in Settings': '默认值在“设置”中设定',
  'Default: {value}': '默认：{value}',
  '. ': '。',
  'Report language': '报告语言',
  'Default in Settings: {language}': '设置中的默认值：{language}',
  'Show what the agent will receive': '查看智能体将收到的内容',
  'Message:': '消息：',
  'Written to AGENTS.md in the workspace (agy loads it as an always-on rule):':
    '写入工作区中的 AGENTS.md（agy 将其作为始终生效的规则加载）：',
  "Written to AGENTS.md in the workspace (Codex loads it as the project's instructions):":
    '写入工作区中的 AGENTS.md（Codex 将其作为项目说明加载）：',
  'Appended to the system prompt:': '附加到系统提示词：',

  // ---------------------------------------------------------------- log dumps
  'In the app library (copied / extracted)': '在应用日志库中（已复制/已解压）',
  'Indexed in place': '原位置索引',
  'folder name': '文件夹名',
  'The dump folder (or one above it) is named <ip>_<time>':
    '日志包文件夹（或其上级文件夹）命名为 <ip>_<time>',
  'logs folder': '日志文件夹',
  'The logs folder inside the dump is named <ip>_<time>': '日志包内的日志文件夹命名为 <ip>_<time>',
  "The address of the interface with the default route (wifi.log's route table)":
    '默认路由所在网卡的地址（wifi.log 中的路由表）',
  'pm2 agent log': 'pm2 agent 日志',
  "The robotNo in nav_client's pm2_agent.log": 'nav_client 的 pm2_agent.log 中的 robotNo',
  Running: '运行中',
  Done: '已完成',
  Error: '出错',
  Stopped: '已停止',
  'Search IP, robot code, notes…': '搜索 IP、机器人编号、备注…',
  'All robot types': '所有机器人类型',
  Unassigned: '未分配',
  'Location for newly added folders, archives, and VOS downloads':
    '新添加的文件夹、压缩包和 VOS 下载所属的站点',
  'Import to: {name}': '导入到：{name}',
  "Download a robot's logs around a time from {name}'s VOS, and optionally analyze them as soon as they arrive":
    '从 {name} 的 VOS 下载某台机器人在某一时间前后的日志，并可在下载完成后立即分析',
  'From VOS': '从 VOS 获取',
  'Add a log dump folder to {name}': '向 {name} 添加日志包文件夹',
  'Add a log dump folder': '添加日志包文件夹',
  'Add folder': '添加文件夹',
  'Add archives': '添加压缩包',
  'Rescan log folders': '重新扫描日志文件夹',
  Rescan: '重新扫描',
  cancelled: '已取消',
  'Show in folder': '在文件夹中显示',
  'Clear finished': '清除已完成',
  'Scanning…': '正在扫描…',
  'No log dumps in {name} yet': '{name} 中还没有日志包',
  'No log dumps yet': '还没有日志包',
  "Drop dump folders or .tar.gz / .7z archives here, use {add}, or download a robot's logs with {vos}.":
    '将日志包文件夹或 .tar.gz / .7z 压缩包拖放到此处、使用{add}，或通过{vos}下载机器人的日志。',
  'Drop dump folders or .tar.gz / .7z archives here, or use {add}.':
    '将日志包文件夹或 .tar.gz / .7z 压缩包拖放到此处，或使用{add}。',
  'Show all {n} dumps across all locations': '显示所有站点的全部 {n} 个日志包',
  Dump: '日志包',
  Location: '站点',
  'Robot type': '机器人类型',
  Robot: '机器人',
  Collected: '采集时间',
  "when the robot's logs were collected": '机器人日志的采集时间',
  "The UTC offset the robot logs in, checked against its location's time zone (or, without one, the offset most of the location's robots log in)":
    '机器人日志所用的 UTC 偏移，与其站点的时区对照（站点未设时区时，与该站点大多数机器人日志的偏移对照）',
  'Time zone': '时区',
  Added: '添加时间',
  'when the dump was added to the library': '日志包添加到日志库的时间',
  '{n} photos and videos attached': '已附 {n} 个照片和视频',
  'Set manually': '手动设置',
  '{shown} of {total} dumps': '{shown} / {total} 个日志包',
  "{n} off the site's time zone": '{n} 个与站点时区不符',
  '({n} across all locations)': '（所有站点共 {n} 个）',
  '{n} hidden': '{n} 个已隐藏',
  'show again': '重新显示',
  'drop folders or archives anywhere on this page to import into {location}':
    '将文件夹或压缩包拖放到本页任意位置即可导入到 {location}',
  'drop folders or archives anywhere on this page to import':
    '将文件夹或压缩包拖放到本页任意位置即可导入',
  ', photos and videos to add them to the open dump': '，拖放照片和视频可添加到当前打开的日志包',
  'Drop photos and videos to add them to {name}': '拖放照片和视频以添加到 {name}',
  'Drop dump folders or archives to import into {location}':
    '拖放日志包文件夹或压缩包以导入到 {location}',
  'Drop dump folders or archives to import': '拖放日志包文件夹或压缩包以导入',
  'Sorted by {what}, newest first. Click for oldest first.':
    '按{what}排序，最新的在前。点击改为最早的在前。',
  'Sorted by {what}, oldest first. Click for newest first.':
    '按{what}排序，最早的在前。点击改为最新的在前。',
  'Sort by {what}, newest first': '按{what}排序，最新的在前',
  Open: '打开',
  'Save this dump as a .7z, compressed as small as it gets (LZMA2, level 9, solid), which takes minutes on a large dump. Settings → Log library → Export format can make it a .tar.gz instead. The files go in unchanged; progress shows in the jobs list.':
    '将此日志包保存为 .7z，压缩到最小（LZMA2，9 级，固实压缩），较大的日志包需要几分钟。可在“设置 → 日志库 → 导出格式”中改为 .tar.gz。文件原样放入；进度显示在任务列表中。',
  'Save this dump as a .tar.gz, the format VOS downloads logs in: packed in seconds. Settings → Log library → Export format can make it a smaller .7z instead. The files go in unchanged; progress shows in the jobs list.':
    '将此日志包保存为 .tar.gz（VOS 下载日志所用的格式），几秒即可打包完成。可在“设置 → 日志库 → 导出格式”中改为更小的 .7z。文件原样放入；进度显示在任务列表中。',
  'Export {format}': '导出 {format}',
  'Remove from list': '从列表中移除',
  'Delete this dump from the app library?': '要从应用日志库中删除此日志包吗？',
  'Hide this dump from the list?': '要在列表中隐藏此日志包吗？',
  'The extracted/copied files in the library folder will be deleted. The original archive is not touched.':
    '日志库文件夹中已解压/已复制的文件将被删除。原始压缩包不受影响。',
  'Files on disk are not touched. You can show hidden dumps again from the footer.':
    '磁盘上的文件不受影响。可在页面底部重新显示已隐藏的日志包。',
  'Delete files': '删除文件',
  Hide: '隐藏',
  Manage: '管理',
  'Auto-detect → {name}': '自动检测 → {name}',
  'no match': '无匹配',
  '{name} (manual)': '{name}（手动）',
  'No robot type matches model {model}. Pick one above, or create a type for it.':
    '没有与型号 {model} 匹配的机器人类型。请在上方选择一个，或为其创建类型。',
  'No robot type matches this dump (it has no params-v9.json). Pick one above, or create a type for it.':
    '没有与此日志包匹配的机器人类型（它没有 params-v9.json）。请在上方选择一个，或为其创建类型。',
  'Create robot type for {model}': '为 {model} 创建机器人类型',
  Details: '详细信息',
  'from {source}': '来自{source}',
  "The robot's own clock, from the logs folder it named when collecting. The UTC offset comes from the dump's log lines.":
    '机器人自身的时钟，取自它采集时命名的日志文件夹。UTC 偏移取自日志包中的日志行。',
  'robot clock, UTC offset not found': '机器人时钟，未找到 UTC 偏移',
  'robot clock, {offset}': '机器人时钟，{offset}',
  'The time zone set on the robot: pts_info.timeZone in params-v9.json':
    '机器人上设置的时区：params-v9.json 中的 pts_info.timeZone',
  'set on robot: {zone}': '机器人上设置：{zone}',
  'Set it': '去设置',
  'Asked for': '请求时间',
  "The time in the dump folder's name: the time asked for when the logs were downloaded from VOS, on the clock of the computer that asked.":
    '日志包文件夹名称中的时间：从 VOS 下载日志时请求的时间，以发出请求的电脑的时钟为准。',
  'Robot code': '机器人编号',
  'Type name': '类型名称',
  'AGV model': 'AGV 型号',
  Source: '来源',
  Archive: '压缩包',
  'All {n} component versions': '全部 {n} 个组件版本',
  'Log modules': '日志模块',
  Notes: '备注',
  'What happened on site, ticket number, fault code…': '现场情况、工单号、故障码…',
  'Analyses ({n})': '分析（{n}）',
  'None yet.': '暂无。',

  // ---------------------------------------------------------------- photos & videos
  'Not added (not a photo or video, or already in this dump): {files}':
    '未添加（不是照片或视频，或已在此日志包中）：{files}',
  'the Trash': '废纸篓',
  'the Recycle Bin': '回收站',
  'Photos & videos ({n})': '照片和视频（{n}）',
  'Photos & videos': '照片和视频',
  "Open the dump's _media folder": '打开日志包的 _media 文件夹',
  Folder: '文件夹',
  'Copy photos and videos from this computer into the dump': '将本机的照片和视频复制到日志包中',
  'Adding…': '正在添加…',
  'Add…': '添加…',
  "None yet. Drop photos and videos on this page or click Add…, or take them with FloorPilot on a paired phone (Logs → this dump). They are kept in the dump's {folder} folder, so Export takes them along and the agent can look at the photos.":
    '暂无。将照片和视频拖放到本页或点击“添加…”，也可在已配对的手机上用 FloorPilot 拍摄（日志 → 此日志包）。它们保存在日志包的 {folder} 文件夹中，因此“导出”会一并带上，智能体也能查看这些照片。',
  'taken {date}': '拍摄于 {date}',
  'Move {name} to {trash}?': '要将 {name} 移到{trash}吗？',
  'It is taken out of this log dump. You can restore it from {trash}.':
    '它将从此日志包中移除。你可以从{trash}中恢复。',
  Move: '移动',
  '{i} of {n}': '第 {i} 个，共 {n} 个',
  video: '视频',
  photo: '照片',
  "Open it in the system's viewer or player": '用系统的查看器或播放器打开',
  Delete: '删除',
  'Close (Esc)': '关闭（Esc）',
  "This video can't be shown here (its format or codec isn't one the app plays).":
    '此视频无法在这里显示（本应用不支持其格式或编解码器）。',
  "This photo can't be shown here (its format or codec isn't one the app plays).":
    '此照片无法在这里显示（本应用不支持其格式或编解码器）。',
  "Open in the system's player": '用系统播放器打开',
  "Open in the system's viewer": '用系统查看器打开',
  Previous: '上一个',
  Next: '下一个',

  // ---------------------------------------------------------------- dump panel: VOS errors
  'VOS errors ({n})': 'VOS 错误（{n}）',
  Refresh: '刷新',
  Fetch: '获取',
  "Connect VOS (Vehicle Operation Suit) for {location} to see this robot's Error History here and give it to the agent.":
    '为 {location} 连接 VOS（Vehicle Operation Suit），即可在此查看该机器人的错误历史，并提供给智能体。',
  'this location': '此站点',
  'Set up VOS': '设置 VOS',
  'Fetching from VOS…': '正在从 VOS 获取…',
  'Not fetched yet.': '尚未获取。',
  'set by hand': '手动设置',
  cancel: '取消',
  change: '更改',
  "This robot's Error History on a timeline, marked at this dump's collection time":
    '在时间线上查看该机器人的错误历史，并标出此日志包的采集时间',
  Timeline: '时间线',
  'Showing the errors fetched before.': '显示的是之前获取的错误。',
  'Open Locations': '打开“站点”',
  'Robot VIN as shown in VOS': 'VOS 中显示的机器人 VIN',
  'Use VIN': '使用 VIN',
  'Match by IP': '按 IP 匹配',
  'Errors active between these times around the collection': '采集前后这段时间内处于活动状态的错误',
  'Everything fetched around the collection': '采集前后获取的全部错误',
  'VOS recorded no errors for this robot from {from} to {to}.':
    'VOS 在 {from} 至 {to} 期间没有记录该机器人的错误。',
  'VOS recorded no errors for this robot.': 'VOS 没有记录该机器人的错误。',
  'No errors from {hours} h before the collection to {after} min after, but {n} within ±{margin} h.':
    '采集前 {hours} 小时至采集后 {after} 分钟内没有错误，但在 ±{margin} 小时内有 {n} 个。',
  'Showing the newest {shown} of {total}.': '显示最新的 {shown} 个，共 {total} 个。',
  'VOS has more newer errors than the app pages through; the oldest part of the range may be missing.':
    'VOS 中较新的错误多于本应用分页读取的数量；该范围中最早的部分可能缺失。',
  'Analyze {n} selected': '分析所选的 {n} 个',
  Clear: '清除',
  'Select errors to start an analysis about them. Errors close to the collection are given to every analysis of this dump.':
    '选择错误即可针对它们开始分析。采集时间附近的错误会提供给此日志包的每个分析。',
  'Fetched {when}': '获取于 {when}',
  '{n} in VOS overall': 'VOS 中共 {n} 个',
  "Open the first page of VOS's answer, to check what the app read":
    '打开 VOS 返回结果的第一页，核对本应用读取的内容',
  raw: '原始数据',
  'Robot clock: {time} (UTC offset not found in the dump; read as this computer’s time)':
    '机器人时钟：{time}（日志包中未找到 UTC 偏移；按本机时间解读）',
  'Robot clock: {time} ({offset})': '机器人时钟：{time}（{offset}）',
  'dump collected {time}': '日志包采集于 {time}',
  'position {x}, {y}': '位置 {x}, {y}',

  // ---------------------------------------------------------------- analyses
  'Search…': '搜索…',
  'No analyses in {name} yet.': '{name} 中还没有分析。',
  'No analyses yet.': '还没有分析。',
  'Open a dump on the {logs} page and click {new}.': '在{logs}页面打开一个日志包，然后点击{new}。',
  'Show all {n} analyses across all locations': '显示所有站点的全部 {n} 个分析',
  'Pick an analysis': '选择一个分析',
  'Or start a new one from a dump on the Log dumps page.':
    '或在“日志包”页面从某个日志包开始新的分析。',
  Rename: '重命名',
  'Rename analysis': '重命名分析',
  'effort {effort}': '推理强度 {effort}',
  "This analysis' own Orchestrator planner, over Settings'":
    '此分析自己的 Orchestrator 规划模型，优先于设置中的',
  'planner {name}': '规划模型 {name}',
  "This analysis' own Orchestrator executor, over Settings'":
    '此分析自己的 Orchestrator 执行模型，优先于设置中的',
  'executor {name}': '执行模型 {name}',
  'report: {language}': '报告：{language}',
  "The skill snapshot this analysis ran with: SKILL.md version, then a fingerprint of the skill's files":
    '此分析运行时使用的技能快照：SKILL.md 版本，以及技能文件的指纹',
  'skill {version}': '技能 {version}',
  Stop: '停止',
  'Resume the agent where it stopped, in the same session': '在同一会话中，让智能体从停止处继续',
  'Resume the agent where it ended, in the same session': '在同一会话中，让智能体从结束处继续',
  'Continue on another model or agent: any model Claude Code, agy or Codex offers':
    '换用其他模型或智能体继续：Claude Code、agy 或 Codex 提供的任一模型',
  "Open the agent's working folder": '打开智能体的工作文件夹',
  'Delete analysis': '删除分析',
  'Delete "{title}"?': '要删除“{title}”吗？',
  'The transcript, report and workspace files are deleted.':
    '对话记录、报告和工作区文件都将被删除。',
  'Analysis view': '分析视图',
  Conversation: '对话',
  Report: '报告',
  'Changes to the diagnosis skill this analysis suggested, apart from the report':
    '此分析在报告之外提出的诊断技能修改建议',
  'Skill suggestions': '技能建议',
  '{agent} does not report a cost': '{agent} 不报告费用',
  '{n} turns': '{n} 轮',
  'Cost as reported by Claude Code (API-equivalent when on a subscription plan)':
    'Claude Code 报告的费用（使用订阅计划时为等价的 API 费用）',
  'Calling {tool}…': '正在调用 {tool}…',
  'Writing…': '正在撰写…',
  'Working…': '正在工作…',
  'The agent is working…': '智能体正在工作…',
  'Stopped. Click Continue to resume, or ask a follow-up (Enter to send)':
    '已停止。点击“继续”以恢复，或提出追问（按 Enter 发送）',
  'Ended with an error. Click Continue to resume, or ask a follow-up (Enter to send)':
    '因错误而结束。点击“继续”以恢复，或提出追问（按 Enter 发送）',
  'Ask a follow-up (Enter to send, Shift+Enter for a new line)':
    '提出追问（Enter 发送，Shift+Enter 换行）',
  Send: '发送',
  localization: '定位',
  obstacle: '障碍物',
  'safety edge': '安全触边',
  'upper structure action': '上装动作',
  'workbin sensors': '料箱传感器',
  'camera vision': '相机视觉',
  'motor driver power': '电机驱动与电源',
  'trajectory tracking': '轨迹跟踪',
  'silent stall': '无故障码停滞',
  network: '网络',
  other: '其他',
  'high confidence': '高置信度',
  'medium confidence': '中置信度',
  'low confidence': '低置信度',
  'Recorded by the agent: {cause}': '智能体记录：{cause}',
  'QR {qr}': '二维码 {qr}',
  Findings: '结论',
  '{at} robot clock': '{at}（机器人时钟）',
  You: '你',
  'Sent to the agent: {text}': '已发送给智能体：{text}',
  'Handed over to {agent}, in a new session': '已在新会话中交给 {agent}',
  'Continued with {agent}': '已使用 {agent} 继续',
  Continued: '已继续',
  'Skill instructions loaded': '已加载技能说明',
  'Session started · {model}': '会话已开始 · {model}',
  'skill: {names}': '技能：{names}',
  'Turn ended with an error ({subtype})': '本轮因错误结束（{subtype}）',
  'Turn finished': '本轮完成',
  '{n} steps': '{n} 步',
  "agy's quota for its Claude and GPT models is used up.": 'agy 的 Claude 和 GPT 模型配额已用完。',
  '{agent} reached its usage limit.': '{agent} 已达到使用上限。',
  'It did not say when the limit lifts.': '它没有说明上限何时解除。',
  'It resets at {when}, in {duration}: Continue on the same models before then ends the same way.':
    '将于 {when} 重置（还有 {duration}）：在此之前用相同的模型继续，结果也会一样。',
  'It reset at {when}: Continue picks up where the agent stopped.':
    '已于 {when} 重置：点击“继续”即可从智能体停止处接着进行。',
  'Gemini models have a quota of their own.': 'Gemini 模型有自己独立的配额。',
  "Continue this analysis now, with Gemini models in place of its Claude or GPT ones (the Orchestrator's planner or executor, or its model). For this analysis only: Settings stay as they are.":
    '立即继续此分析，并用 Gemini 模型替换其 Claude 或 GPT 模型（Orchestrator 的规划模型或执行模型，或其所用模型）。仅对此分析生效：设置保持不变。',
  'Continue on Gemini': '改用 Gemini 继续',
  'Prompt cache, this turn: {read} input tokens read from the cache, {written} written to it, {uncached} sent without it.':
    '提示词缓存（本轮）：从缓存读取 {read} 个输入 token，写入缓存 {written} 个，未经缓存发送 {uncached} 个。',
  'First request: {read} of {sent} from the cache ({percent}%).':
    '第一次请求：{sent} 个中有 {read} 个来自缓存（{percent}%）。',
  'cache hit {percent}%': '缓存命中 {percent}%',
  '{n} image(s)': '{n} 张图片',
  'Show all ({n} chars)': '显示全部（{n} 个字符）',
  'VOS events': 'VOS 事件',
  'Fleet faults': '车队故障',
  'Robot history': '机器人历史',
  'Search analyses': '搜索分析',
  'Read report': '读取报告',
  'Record findings': '记录结论',
  'Suggest skill update': '建议更新技能',
  'around the collection': '采集前后',
  'all robots': '所有机器人',
  '±7 days': '±7 天',
  'all locations': '所有站点',
  'All locations': '所有站点',
  'also ran into {id}': '也遇到了 {id}',

  // ---------------------------------------------------------------- report
  'Translate report': '翻译报告',
  Translate: '翻译',
  'No report yet': '还没有报告',
  'The agent writes {file} (in {language}) in its workspace when it reaches a conclusion. You can also ask it to in a follow-up.':
    '智能体得出结论后，会在其工作区中撰写 {file}（使用{language}）。你也可以在追问中要求它撰写。',
  'The agent writes {file} in its workspace when it reaches a conclusion. You can also ask it to in a follow-up.':
    '智能体得出结论后，会在其工作区中撰写 {file}。你也可以在追问中要求它撰写。',
  'Original report ({language})': '原始报告（{language}）',
  'Original ({language})': '原文（{language}）',
  Original: '原文',
  '{language} — outdated (report changed)': '{language} — 已过时（报告已更改）',
  '{language} — translated {when}': '{language} — 翻译于 {when}',
  'Generated in {language}': '以{language}生成',
  'Translate report to language': '将报告翻译为其他语言',
  'A translation is running': '正在翻译',
  'Translate the report with the analysis agent': '使用该分析的智能体翻译报告',
  'Translate to…': '翻译为…',
  '(original)': '（原文）',
  'translated {when}': '翻译于 {when}',
  'Translate the current report again': '重新翻译当前报告',
  Retranslate: '重新翻译',
  'Delete this translation': '删除此翻译',
  'Save as…': '另存为…',
  'Translating to {language}… {agent} translates outside the conversation.':
    '正在翻译为 {language}… {agent} 在对话之外进行翻译。',
  'The report changed after this translation was made.': '此翻译完成后，报告已有更改。',
  'Waiting for the agent…': '正在等待智能体…',

  // ---------------------------------------------------------------- skill suggestions
  open: '待处理',
  done: '已处理',
  dismissed: '已驳回',
  'No skill suggestions': '没有技能建议',
  'Changes the agent proposes to the diagnosis skill while analysing this dump show here, apart from the report: a script that failed, a check it had to do by hand, a new failure mode, a difference from what the skill describes.':
    '智能体在分析此日志包时对诊断技能提出的修改建议会显示在这里，与报告分开：失败的脚本、不得不手动完成的检查、新的故障模式、与技能描述不符之处。',
  '{n} suggestions': '{n} 条建议',
  'not part of the report': '不属于报告内容',
  'Copy as Markdown, to hand to an agent': '复制为 Markdown，以便交给智能体',
  Copy: '复制',
  'No suggestions yet': '还没有建议',
  'Agents file proposed changes to the skill here as they analyse dumps: a script that failed, a check they had to do by hand, a new failure mode.':
    '智能体在分析日志包时会把对技能的修改建议提交到这里：失败的脚本、不得不手动完成的检查、新的故障模式。',
  'Open {file} in the editor': '在编辑器中打开 {file}',
  'Not in the skill (yet)': '（尚）不在技能中',
  '{n} analyses ran into it': '{n} 个分析遇到过',
  'Copy as Markdown, to hand to an agent that makes the change':
    '复制为 Markdown，以便交给进行修改的智能体',
  'Delete, once the skill has it or you decide against it: agents no longer see it':
    '技能已包含此修改或你决定不采纳时删除：智能体将不再看到它',
  'Delete the suggestion "{title}"?': '要删除建议“{title}”吗？',
  'This analysis was deleted': '此分析已被删除',
  'Show less': '收起',
  'Show all': '显示全部',
  'Check:': '验证：',

  // ---------------------------------------------------------------- time windows, links, robot types
  '1 h': '1 小时',
  '6 h': '6 小时',
  '24 h': '24 小时',
  '3 d': '3 天',
  '7 d': '7 天',
  '14 d': '14 天',
  'Time span': '时间跨度',
  '{span} earlier': '往前 {span}',
  'End of the window': '时间窗口的结束时间',
  '{span} later': '往后 {span}',
  Now: '现在',
  'Click to open · Shift+click to show in its folder': '点击打开 · Shift+点击在文件夹中显示',
  'Created from {n} dumps with {field} {model} ({family}).':
    '根据 {n} 个 {field} 为 {model}（{family}）的日志包创建。',
  'Created from {n} dumps with {field} {model}.': '根据 {n} 个 {field} 为 {model} 的日志包创建。',

  // ---------------------------------------------------------------- VOS errors page
  offline: '离线',
  online: '在线',
  'under repair': '维修中',
  'dump collected': '日志包采集',
  'Dump time': '日志包时间',
  event: '事件',
  'Event time': '事件时间',
  "VOS's robot list has no robot with IP {ip}.": 'VOS 的机器人列表中没有 IP 为 {ip} 的机器人。',
  'Loading VOS errors…': '正在加载 VOS 错误…',
  'Choose a location for VOS errors': '为 VOS 错误选择一个站点',
  'VOS connects to one site at a time. Pick a location to browse its robots and Error History.':
    'VOS 一次只连接一个站点。选择一个站点即可浏览其机器人和错误历史。',
  'not set up': '未设置',
  'VOS is not connected for {name}': '{name} 未连接 VOS',
  'VOS is not connected': '未连接 VOS',
  "Connect VOS (Vehicle Operation Suit) in Locations to browse robots' Error History and download their error logs.":
    '在“站点”中连接 VOS（Vehicle Operation Suit），即可浏览机器人的错误历史并下载其错误日志。',
  'Reload the robot list': '重新加载机器人列表',
  'IP, robot code or VIN': 'IP、机器人编号或 VIN',
  'All robots': '所有机器人',
  'Event trace: faults, operations, hardware': '事件追踪：故障、操作、硬件',
  'Loading robots from VOS…': '正在从 VOS 加载机器人…',
  'No robot in VOS matches “{q}”.': 'VOS 中没有与“{q}”匹配的机器人。',
  'Showing the first 100. Search to narrow the list.': '仅显示前 100 个。可通过搜索缩小范围。',
  "Faults, VOS operations and hardware events (e-stop, safety bumper, buttons) on one timeline, as VOS's Statistical Report → Event Trace":
    '故障、VOS 操作和硬件事件（急停、安全防撞条、按钮）显示在同一时间线上，与 VOS 的“统计报表 → 事件追踪”相同',
  'Bot kind': '机器人种类',
  'All kinds': '所有种类',
  '{kind} ({n} robots) — {click} to pick several': '{kind}（{n} 个机器人）— {click}可多选',
  '⌘-click': '⌘+点击',
  'Ctrl-click': 'Ctrl+点击',
  'Robot primary category': '机器人一级分类',
  'All categories': '所有分类',
  'Robot secondary category': '机器人二级分类',
  'All subcategories': '所有子分类',
  'All robots ({n})': '所有机器人（{n}）',
  'Robot list: {error}': '机器人列表：{error}',
  'Until then, pick a robot on the left to see its Error History.':
    '在此之前，可在左侧选择一个机器人查看其错误历史。',
  Events: '事件',
  List: '列表',
  "The robot's own logs around a time you pick (default: {default}), as Robot Logs → Download; optionally analyzed as soon as they arrive":
    '机器人自身在你所选时间前后的日志（默认：{default}），与“机器人日志 → 下载”相同；可在下载完成后立即分析',
  'the {label} time': '{label}时间',
  now: '现在',
  'Download logs': '下载日志',
  'Error history view': '错误历史视图',
  'Put the {label} time back in the window': '将{label}时间移回窗口内',
  'Search errors (Enter)': '搜索错误（Enter）',
  "Until then, Timeline and List show this robot's Error History.":
    '在此之前，“时间线”和“列表”会显示该机器人的错误历史。',
  'VOS lists no IP for this robot, and its event trace is looked up by IP.':
    'VOS 中没有该机器人的 IP，而事件追踪需要按 IP 查询。',
  '{n} errors from {from} to {to}': '{from} 至 {to} 共 {n} 个错误',
  'Loading from {from} to {to}': '正在加载 {from} 至 {to}',
  'matching "{keyword}"': '匹配“{keyword}”',
  'VOS has more newer errors than the app pages through, so the start of this window may be missing. Search to narrow it down.':
    'VOS 中较新的错误多于本应用分页读取的数量，因此此窗口的开头部分可能缺失。可通过搜索缩小范围。',
  'Loading Error History from VOS…': '正在从 VOS 加载错误历史…',
  'No errors match "{keyword}" in this window.': '此窗口中没有与“{keyword}”匹配的错误。',
  'VOS recorded no errors for this robot in this window.': 'VOS 在此窗口中没有记录该机器人的错误。',
  'Try a longer window or move it earlier.': '可尝试延长窗口或将其往前移。',
  '(no code)': '（无故障码）',
  'still active': '仍在活动',
  'at {position}': '位于 {position}',
  "The robot's own logs around this error's start (as Robot Logs → Download), and analyze them":
    '下载机器人自身在此错误开始前后的日志（与“机器人日志 → 下载”相同）并进行分析',
  'Robot logs': '机器人日志',
  Start: '开始',
  End: '结束',
  Code: '代码',
  Description: '描述',
  Level: '级别',
  State: '状态',
  Duration: '持续时间',
  Position: '位置',
  'Error log': '错误日志',

  // ---------------------------------------------------------------- error timeline
  '{n} s': '{n} 秒',
  '{n} min': '{n} 分钟',
  '{m} min {s} s': '{m} 分 {s} 秒',
  '{n} h': '{n} 小时',
  '{h} h {m} min': '{h} 小时 {m} 分',
  '{n} d': '{n} 天',
  '{d} d {h} h': '{d} 天 {h} 小时',
  'Errors started': '错误开始数',
  'per {duration}': '每 {duration}',
  '{code} from {from} to {to}, {state}': '{code}，{from} 至 {to}，{state}',
  'No errors with a start time here.': '这里没有带开始时间的错误。',
  '{n} errors started': '{n} 个错误开始',
  'so far': '（至今）',
  'Click for details and the error log.': '点击查看详情和错误日志。',
  'Click for details.': '点击查看详情。',
  'Error (start → end)': '错误（开始 → 结束）',
  'Still active': '仍在活动',
  'Too short for a bar at this zoom': '在此缩放级别下太短，无法显示为条形',

  // ---------------------------------------------------------------- event trace
  'Fault started': '故障开始',
  'Fault recovered': '故障恢复',
  'VOS operation': 'VOS 操作',
  'Hardware event': '硬件事件',
  'Onboard emergency stop activated': '车载急停已触发',
  'Onboard emergency stop released': '车载急停已释放',
  'Safety bumper triggered': '安全防撞条已触发',
  'Safety bumper released': '安全防撞条已释放',
  'Lock engaged (lock lever pulled down)': '已锁定（锁杆已拉下）',
  'Lock released': '已解锁',
  'RESET button pressed': 'RESET 按钮已按下',
  'RESET button released': 'RESET 按钮已松开',
  'START button pressed': 'START 按钮已按下',
  'START button released': 'START 按钮已松开',
  'Switched to system CE mode': '已切换到系统 CE 模式',
  'Switched to standalone CE mode': '已切换到单机 CE 模式',
  'All events': '所有事件',
  'Code or action': '代码或动作',
  Faults: '故障',
  'Fault code': '故障码',
  'VOS operations': 'VOS 操作',
  Operation: '操作',
  'Hardware events': '硬件事件',
  'Hardware action': '硬件动作',
  '{what} (Enter)': '{what}（Enter）',
  '{n} events': '{n} 个事件',
  'faults {n}': '故障 {n}',
  'operations & hardware {n}': '操作和硬件 {n}',
  'Saved {file} ({size})': '已保存 {file}（{size}）',
  'Show export': '显示导出文件',
  "Export these events as an Excel file (VOS's own export) to your Downloads folder":
    '将这些事件导出为 Excel 文件（VOS 自带的导出功能），保存到“下载”文件夹',
  Export: '导出',
  'No robot matches these filters.': '没有与这些筛选条件匹配的机器人。',
  'Loading events from VOS…': '正在从 VOS 加载事件…',
  'No events match these filters in this window. Try a longer window or another event type.':
    '此窗口中没有与这些筛选条件匹配的事件。可尝试延长窗口或换一种事件类型。',
  Time: '时间',
  'VOS operations / hardware': 'VOS 操作 / 硬件',
  'Load older ({shown} of {total} shown)': '加载更早的事件（已显示 {shown} / {total}）',
  'Start of the window': '窗口起点',
  'by {operator}': '操作人：{operator}',
  'Details (JSON)': '详细信息（JSON）',
  "The robot's own logs around this {event} (as Robot Logs → Download), and analyze them":
    '下载机器人自身在此{event}前后的日志（与“机器人日志 → 下载”相同）并进行分析',
  "Open this robot's error timeline at this moment": '在此时刻打开该机器人的错误时间线',
  'Robot timeline →': '机器人时间线 →',
  'Download the error log VOS captured one minute after this error (program log, original images, system log, basic info) to your Downloads folder. VOS keeps these while its disk has room.':
    '将 VOS 在此错误发生一分钟后采集的错误日志（程序日志、原始图像、系统日志、基本信息）下载到“下载”文件夹。VOS 会在磁盘空间允许时保留这些日志。',
  'Downloading the error log from VOS': '正在从 VOS 下载错误日志',
  'Show the error log in its folder (the backup folder, if Settings move archives there once extracted)':
    '在文件夹中显示错误日志（如果设置中开启了解压后移动压缩包，则为备份文件夹）',
  'Show {file} in its folder': '在文件夹中显示 {file}',
  Show: '显示',
  'Being extracted into the log library: it shows up under Log dumps if it contains robot logs':
    '正在解压到日志库：如果其中包含机器人日志，会显示在“日志包”中',
  'Extract it into the log library to analyze it (shows up under Log dumps if it contains robot logs)':
    '将其解压到日志库以便分析（如果其中包含机器人日志，会显示在“日志包”中）',
  'library|Added': '已加入',
  'Add to library': '加入日志库',
  'Click to try again.': '点击重试。',
  Retry: '重试',

  // ---------------------------------------------------------------- robot logs dialog
  'Download robot logs from VOS': '从 VOS 下载机器人日志',
  'The download goes on in the background': '下载会在后台继续',
  'Save the logs into the Downloads folder': '将日志保存到“下载”文件夹',
  Download: '下载',
  'Download, extract into the log library, and start the analysis below as soon as the logs are in':
    '下载并解压到日志库，日志到位后立即开始下面的分析',
  'Download & analyze': '下载并分析',
  'VOS lists this robot as offline. VOS collects the logs from the robot, so it may not get them.':
    'VOS 显示此机器人离线。日志由 VOS 从机器人上收集，因此可能无法获取。',
  "This computer's time now": '本机当前时间',
  'Before and after: {n} min': '前后各：{n} 分钟',
  'Modules ({chosen} of {all})': '模块（{chosen} / {all}）',
  Modules: '模块',
  All: '全选',
  None: '全不选',
  "VOS always adds the robot's parameters and version info.":
    'VOS 总会附上机器人的参数和版本信息。',
  'Pick a robot first.': '请先选择一个机器人。',
  "Loading the robot's modules…": '正在加载机器人的模块…',
  "As soon as the logs are downloaded, they are extracted into the log library and this analysis starts, using the diagnosis skill and the agent's model from Settings.":
    '日志下载完成后，会立即解压到日志库并开始此分析，使用诊断技能以及设置中的智能体模型。',
  'Also tells the agent what VOS recorded:': '同时告知智能体 VOS 记录的内容：',
  'Extracting into the log library…': '正在解压到日志库…',
  'Starting the analysis…': '正在开始分析…',
  '{got} of {total}': '{got} / {total}',
  'VOS is collecting the logs from the robot…': 'VOS 正在从机器人收集日志…',
  'You can close this: the analysis still starts.': '可以关闭此窗口：分析仍会开始。',
  'Saved ({size}) — show': '已保存（{size}）— 显示',
  'Open the analysis': '打开分析',
  'No analysis: {error}': '未开始分析：{error}',
  'Extract it into the log library (shows up under Log dumps)':
    '将其解压到日志库（会显示在“日志包”中）',
  'Added to library': '已加入日志库',
  Change: '更改',

  // ---------------------------------------------------------------- phone link, location switcher
  'Off: no phone can reach this app.': '已关闭：任何手机都无法连接本应用。',
  'On: listening on port {port} on {addresses}.': '已开启：正在 {addresses} 的 {port} 端口上监听。',
  'this computer': '本机',
  'Not listening: {error}': '未在监听：{error}',
  'Phone link': '手机连接',
  "FloorPilot (the companion phone app) works the robots through this computer's VOS login (status, commands, remote control) and starts Download & analyze here, so the report is ready when you are back. A paired phone can also copy the locations' VOS logins, passwords included, to sign in to VOS by itself.":
    'FloorPilot（配套的手机应用）通过本机的 VOS 登录操作机器人（状态、命令、远程控制），并在这里启动“下载并分析”，这样你回来时报告已经就绪。已配对的手机还可以复制各站点的 VOS 登录信息（包括密码），自行登录 VOS。',
  'Let paired phones connect': '允许已配对的手机连接',
  Port: '端口',
  'On every network of this computer (default {port}). The first time, Windows asks whether to allow the app on private networks: allow it. On a network Windows calls public, phones cannot connect. On another network than the phone, install Tailscale on both: its address is offered to the phone too.':
    '在本机的所有网络上监听（默认 {port}）。首次使用时，Windows 会询问是否允许本应用访问专用网络：请允许。在 Windows 视为公用的网络上，手机无法连接。如果与手机不在同一网络，请在两端都安装 Tailscale：它的地址也会提供给手机。',
  Apply: '应用',
  Phones: '手机',
  'Each has its own key. Forget a phone you no longer use, or one that was lost.':
    '每部手机都有自己的密钥。不再使用或丢失的手机请将其移除。',
  'None paired yet.': '尚未配对任何手机。',
  'Turn the phone link on first': '请先开启手机连接',
  'Pair a phone': '配对手机',
  'Paired {when}': '配对于 {when}',
  'last seen {when} from {address}': '最后连接于 {when}，来自 {address}',
  'last seen {when}': '最后连接于 {when}',
  Forget: '移除',
  'Phone paired': '手机已配对',
  '{name} is paired. It can now reach this app whenever the phone link is on.':
    '{name} 已配对。只要手机连接处于开启状态，它就可以连接本应用。',
  'Scan the pairing code': '扫描配对码',
  "In FloorPilot on your phone, tap {scan} and scan this code within 15 minutes. It becomes that phone's key, so don't share it: anyone who has it can act as that phone until you forget it here.":
    '在手机上的 FloorPilot 中点击“{scan}”，并在 15 分钟内扫描此码。它会成为那部手机的密钥，请勿分享：在你于此处移除之前，持有它的任何人都可以冒充那部手机。',
  'Pairing code': '配对码',
  Copied: '已复制',
  'No camera? Copy the code to the phone and paste it in the app instead. Waiting for the phone…':
    '没有摄像头？可将此码复制到手机上，粘贴到应用中。正在等待手机…',
  'Showing all locations': '正在显示所有站点',
  'Active location: {name}': '当前站点：{name}',
  'Manage locations…': '管理站点…',

  // ---------------------------------------------------------------- skill scripts
  'No scripts': '没有脚本',
  'No Python scripts in scripts/.': 'scripts/ 中没有 Python 脚本。',
  '{n} scripts': '{n} 个脚本',
  'Loading scripts…': '正在加载脚本…',
  "Uncommitted changes in the skill's git repository": '技能 git 仓库中尚未提交的更改',
  '{n} with uncommitted changes': '{n} 个有未提交的更改',
  'Run scripts/selftest.py: the scripts on the dumps the playbooks were built from, checking their key findings (about 10-60 s)':
    '运行 scripts/selftest.py：在编写处理手册时所用的日志包上运行各脚本，检查其关键结论（约 10-60 秒）',
  'Self-test': '自检',
  'Run self-test': '运行自检',
  Reload: '重新加载',
  'shared module': '共享模块',
  'new, not committed': '新增，未提交',
  'changed, not committed': '已更改，未提交',
  'unsaved edits': '有未保存的编辑',
  '{n} lines': '{n} 行',
  'No docstring.': '没有文档字符串。',
  'running…': '运行中…',
  'stopped after the time limit': '超时已停止',
  'exit code {code}': '退出码 {code}',
  'unsaved edits in {file} were not used': '未使用 {file} 中未保存的编辑',

  // ---------------------------------------------------------------- skill page
  'Diagnosis skill ({id}) not found': '未找到诊断技能（{id}）',
  'Every analysis uses the single {id} skill, with all playbooks, scripts, references and sub-skills inside one folder.':
    '每个分析都使用同一个 {id} 技能，所有处理手册、脚本、参考资料和子技能都在一个文件夹中。',
  'Restore built-in skill': '恢复内置技能',
  'Choose the {id} skill folder (containing SKILL.md)': '选择 {id} 技能文件夹（包含 SKILL.md）',
  'Import folder…': '导入文件夹…',
  'Saved {file} · skill version {version}': '已保存 {file} · 技能版本 {version}',
  'Saved {file}': '已保存 {file}',
  'Discard unsaved changes to {file}?': '要放弃对 {file} 未保存的更改吗？',
  Discard: '放弃',
  'Choose a folder for {id} (containing SKILL.md)': '为 {id} 选择一个文件夹（包含 SKILL.md）',
  'Replace "{id}" with this folder?': '要用此文件夹替换“{id}”吗？',
  'Your edits to the app copy will be replaced.': '你对应用中副本所做的编辑将被替换。',
  Replace: '替换',
  'Imported {id}': '已导入 {id}',
  "metadata.version in SKILL.md, whose last number goes up with every change saved here, then a fingerprint of the skill's files that changes with any edit, also ones made outside the app. Analyses record both, so their suggested skill updates say which version they are for.":
    'SKILL.md 中的 metadata.version（每次在此保存更改时最后一位数字会加一），后面是技能文件的指纹（任何编辑都会改变它，包括在应用之外所做的编辑）。分析会记录这两者，因此其建议的技能更新会注明针对哪个版本。',
  'Diagnosis skill used by every analysis.': '每个分析都会使用的诊断技能。',
  'Link this skill into ~/.claude/skills (a folder link, not a copy), so Claude Code in the terminal always uses this copy':
    '将此技能链接到 ~/.claude/skills（文件夹链接，而非副本），这样终端中的 Claude Code 始终使用这份副本',
  'Replace {path}?': '要替换 {path} 吗？',
  'The folder in ~/.claude/skills is replaced by a link to this app copy. Edits from Claude Code then change this copy directly.':
    '~/.claude/skills 中的文件夹将被替换为指向此应用副本的链接。之后 Claude Code 所做的编辑会直接修改这份副本。',
  'Linked {path}': '已链接 {path}',
  'Install to Claude Code': '安装到 Claude Code',
  Import: '导入',
  'Exported to {path}': '已导出到 {path}',
  'Skill view': '技能视图',
  Files: '文件',
  Scripts: '脚本',
  "What each script does and how to call it, --help, the skill's self-test":
    '每个脚本的作用和调用方式、--help、技能自检',
  'Ideas ({n})': '建议（{n}）',
  Ideas: '建议',
  'Changes to the skill that agents suggested while analysing dumps':
    '智能体在分析日志包时建议的技能修改',
  'New file': '新建文件',
  'Path inside the skill (e.g. references/playbook_foo.md)':
    '技能内的路径（例如 references/playbook_foo.md）',
  Create: '创建',
  'New folder': '新建文件夹',
  'Folder path inside the skill': '技能内的文件夹路径',
  'Rename / move the open file': '重命名 / 移动当前文件',
  'SKILL.md cannot be renamed.': 'SKILL.md 不能重命名。',
  'Rename {file}': '重命名 {file}',
  'New path': '新路径',
  'Delete the open file': '删除当前文件',
  'SKILL.md is required and cannot be deleted.': 'SKILL.md 是必需的，不能删除。',
  'Delete {file}?': '要删除 {file} 吗？',
  'Unsaved changes': '未保存的更改',
  Preview: '预览',
  'Binary file': '二进制文件',
  "This file can't be edited here ({size}).": '无法在这里编辑此文件（{size}）。',
  'File too large to edit here': '文件太大，无法在这里编辑',
  '{size} — open the skill folder to edit it.': '{size} — 请打开技能文件夹进行编辑。',

  // ---------------------------------------------------------------- robot types
  'robot_type_name (e.g. M5)': 'robot_type_name（例如 M5）',
  'robot_type (e.g. QINGLUAN)': 'robot_type（例如 QINGLUAN）',
  'robot_type_code (e.g. M5F-XBDQSCX-82)': 'robot_type_code（例如 M5F-XBDQSCX-82）',
  'adapted_agv_model (e.g. CARRIER)': 'adapted_agv_model（例如 CARRIER）',
  'dump folder path': '日志包文件夹路径',
  'New robot type': '新机器人类型',
  '{n} dumps': '{n} 个日志包',
  '{n} rules': '{n} 条规则',
  'New models found in your dumps': '在日志包中发现的新型号',
  '{n} dumps have no params-v9.json. Set their type on the Log dumps page or add a "dump folder path" rule.':
    '{n} 个日志包没有 params-v9.json。请在“日志包”页面设置其类型，或添加一条“日志包文件夹路径”规则。',
  'No robot types': '没有机器人类型',
  'Create one per kind of robot. Each type has detection rules (matched against params-v9.json) and model-specific notes given to the agent.':
    '每种机器人创建一个类型。每个类型都有检测规则（与 params-v9.json 匹配）以及提供给智能体的型号专属备注。',
  Saved: '已保存',
  'Pick badge color': '选择标签颜色',
  'Delete robot type "{name}"?': '要删除机器人类型“{name}”吗？',
  'Dumps of this type become unassigned.': '此类型的日志包将变为未分配。',
  Vendor: '厂商',
  'e.g. Quicktron': '例如 Quicktron',
  'Detection rules': '检测规则',
  'A dump gets this type when any rule matches (case-insensitive regular expression). Values come from params-v9.json.':
    '任一规则匹配时，日志包即归为此类型（不区分大小写的正则表达式）。值取自 params-v9.json。',
  'regex, e.g. ^M5$': '正则表达式，例如 ^M5$',
  'Add rule': '添加规则',
  'Matches {n} of {total} dumps in the library': '匹配日志库中 {total} 个日志包里的 {n} 个',
  'Robot types seen in your dumps:': '日志包中出现过的机器人类型：',
  'Notes for the agent': '给智能体的备注',
  "Site or robot knowledge added to the agent's instructions for every analysis of this type — e.g. time zone of the site, known quirks, who to escalate to.":
    '为此类型的每个分析添加到智能体指令中的站点或机器人知识——例如站点时区、已知的特殊情况、问题升级联系人。',
  'e.g.\n- Site A robots log in local time UTC-6.\n- Floor codes in aisle 12 are known to be worn.':
    '例如：\n- A 站点的机器人日志使用本地时间 UTC-6。\n- 已知 12 号通道的地面码有磨损。',

  // ---------------------------------------------------------------- locations
  'New location': '新站点',
  Active: '当前',
  'No VOS': '无 VOS',
  'No locations': '没有站点',
  '"{zone}" is not a time zone name': '“{zone}”不是时区名称',
  'Saved, but not the VOS password: {error}': '已保存，但 VOS 密码未保存：{error}',
  'Files on disk are not deleted.': '磁盘上的文件不会被删除。',
  '{n} dumps in this location\'s library folder will no longer be listed in the app (linked dumps move to "{fallback}").':
    '此站点日志库文件夹中的 {n} 个日志包将不再在应用中列出（链接的日志包会移到“{fallback}”）。',
  '{n} existing analyses will be moved to "{fallback}".': '现有的 {n} 个分析将移到“{fallback}”。',
  'Delete location "{name}"?': '要删除站点“{name}”吗？',
  'Switch the app to this location': '将应用切换到此站点',
  'Use this location': '使用此站点',
  'Delete this location': '删除此站点',
  'Library folder': '日志库文件夹',
  'Where dumps added for this location are copied, and archives are extracted.':
    '为此站点添加的日志包会复制到这里，压缩包也会解压到这里。',
  'Where dumps added for this location are copied, and archives are extracted. Leave empty to create a dedicated folder inside the app data directory.':
    '为此站点添加的日志包会复制到这里，压缩包也会解压到这里。留空则在应用数据目录中创建专用文件夹。',
  'Automatic dedicated folder on Save': '保存时自动创建专用文件夹',
  'Choose library folder for {name}': '为 {name} 选择日志库文件夹',
  location: '站点',
  "The site's local time. Each dump's robot clock is checked against it at the time the robot collected its logs: the Log dumps list flags robots on another time, and the agent is told about them.":
    '站点的本地时间。每个日志包的机器人时钟会按采集日志时的时刻与它对照：“日志包”列表会标出时间不一致的机器人，并告知智能体。',
  'Site time zone': '站点时区',
  'e.g. America/New_York': '例如 Asia/Shanghai',
  "Use this computer's time zone, if it is at this site": '如果本机就在此站点，则使用本机的时区',
  'Use {zone}': '使用 {zone}',
  Server: '服务器',
  'The VOS app settings were not found': '未找到 VOS 应用的设置',
  'This VOS server is the location {name} already: each VOS server is one location.':
    '此 VOS 服务器已是站点 {name}：每个 VOS 服务器就是一个站点。',
  'Enter the VOS server address (host:port)': '请输入 VOS 服务器地址（host:port）',
  'VOS at {server} has no project settings to read (it may be older than they are)':
    '{server} 上的 VOS 没有可读取的项目设置（它可能早于该功能）',
  'VOS at {server} has no project code: set one in its project settings':
    '{server} 上的 VOS 没有项目编码：请在其项目设置中设置',
  'Reading the VOS project…': '正在读取 VOS 项目…',
  "Couldn't read the VOS project: {error}": '无法读取 VOS 项目：{error}',
  'VOS project {name}, code {code}': 'VOS 项目 {name}，编码 {code}',
  'VOS project {code}': 'VOS 项目 {code}',
  'Named after its VOS project once its server answers': '服务器响应后以其 VOS 项目命名',
  'Named after the VOS project of its server': '以其服务器的 VOS 项目命名',
  'Open {name}': '打开 {name}',
  'This location was the VOS project {old}. Saving makes it {name}, the project this server is now.':
    '此站点原为 VOS 项目 {old}。保存后将变为 {name}，即该服务器当前的项目。',
  'Add a location for each VOS server: each is a site, named after its VOS project, with its own library folder and agent notes.':
    '为每个 VOS 服务器添加一个站点：每个服务器就是一个站点，以其 VOS 项目命名，并拥有各自的日志库文件夹和智能体备注。',
  "Each location is one VOS server: its project code tells the sites apart, and its project name is the location's. Each robot's Error History is read from it, shown next to the dump and given to the agent around the collection time. Read-only: nothing is changed in VOS.":
    '每个站点就是一个 VOS 服务器：项目编码用于区分站点，项目名称即站点名称。会从中读取每台机器人的错误历史，显示在日志包旁边，并将采集时间前后的错误提供给智能体。只读：不会更改 VOS 中的任何内容。',
  'The address you log in to in the VOS app (host:port). Detect reads it and the user from the installed VOS app.':
    '在 VOS 应用中登录时使用的地址（host:port）。“检测”会从已安装的 VOS 应用中读取它和用户名。',
  'The VOS app is no longer at a new site': 'VOS 应用已不在新站点',
  'The VOS app signed in to {server}, a VOS server no location has. Add it as a location?':
    'VOS 应用已登录到 {server}，尚无站点使用该 VOS 服务器。要将它添加为站点吗？',
  'The VOS app signed in to {server}, whose project {code} no location has. Add it as a location? It is named after its VOS project and switched to.':
    'VOS 应用已登录到 {server}，其项目 {code} 尚无对应站点。要将它添加为站点吗？站点会以其 VOS 项目命名，并切换过去。',
  'The VOS app signed in to {server}, a VOS server no location has. Add it as a location? It is switched to, and named after its VOS project once the server answers.':
    'VOS 应用已登录到 {server}，尚无站点使用该 VOS 服务器。要将它添加为站点吗？添加后会切换过去，并在服务器响应后以其 VOS 项目命名。',
  'Add location': '添加站点',
  'When the VOS app on this computer signs in to a VOS server, its project code tells which site it is: a site visited before is offered to switch to, a new one to add as a location, named after its VOS project.':
    '当本机的 VOS 应用登录到某个 VOS 服务器时，会根据其项目编码判断所在站点：去过的站点，提议切换过去；新站点，提议将其添加为站点，并以其 VOS 项目命名。',
  User: '用户名',
  Password: '密码',
  'A password is saved for this location (encrypted with {how}).':
    '已为此站点保存密码（使用{how}加密）。',
  'your macOS Keychain': '你的 macOS 钥匙串',
  'your Windows login': '你的 Windows 登录',
  'Forget it': '清除',
  'It is used instead of the one the VOS app saved.': '将使用它，而不是 VOS 应用保存的密码。',
  'Signs in with the password the VOS app saved for this server and user, read from the VOS app each time. Type one here to use another.':
    '使用 VOS 应用为此服务器和用户保存的密码登录，每次都从 VOS 应用读取。在此输入密码可改用其他密码。',
  '•••••••• (from the VOS app)': '••••••••（来自 VOS 应用）',
  'New VOS site: {site}': '新的 VOS 站点：{site}',
  'The VOS app is at {name}': 'VOS 应用已登录到 {name}',
  'The VOS app signed in to the VOS server of {name}. Switch FloorDesk to it?':
    'VOS 应用已登录到 {name} 的 VOS 服务器。要将 FloorDesk 切换到该站点吗？',
  'Switch to {name}': '切换到 {name}',
  'Asks again when the VOS app signs in to another server': 'VOS 应用登录到其他服务器时会再次询问',
  'Not now': '以后再说',
  'Follow the VOS app to other sites': '跟随 VOS 应用切换站点',
  'Switch without asking': '直接切换，不再询问',
  'Switch to the location whose VOS server the VOS app signed in to, then say so, with a button to go back. New sites are still asked about.':
    '直接切换到 VOS 应用所登录的 VOS 服务器对应的站点，然后提示已切换，并提供返回按钮。新站点仍会询问。',
  'Always switch': '总是切换',
  'From now on, switch to the location whose VOS server the VOS app signs in to without asking (Settings → VOS)':
    '今后直接切换到 VOS 应用所登录的 VOS 服务器对应的站点，不再询问（设置 → VOS）',
  'Switched to {name}': '已切换到 {name}',
  'The VOS app signed in to the VOS server of {name}, so FloorDesk switched to it.':
    'VOS 应用已登录到 {name} 的 VOS 服务器，因此 FloorDesk 已切换到该站点。',
  'Back to {name}': '返回 {name}',
  'Saved encrypted in your macOS Keychain when you click Save.':
    '点击“保存”时，会加密保存到你的 macOS 钥匙串中。',
  'Saved encrypted with your Windows login when you click Save.':
    '点击“保存”时，会使用你的 Windows 登录加密保存。',
  '•••••••• (saved)': '••••••••（已保存）',
  'Test connection': '测试连接',
  'Trusted certificate {fingerprint}…': '受信任的证书 {fingerprint}…',
  'Click Save to keep these settings.': '点击“保存”以保留这些设置。',
  'Certificate changed': '证书已更改',
  'Untrusted certificate': '不受信任的证书',
  Subject: '主题',
  Issuer: '颁发者',
  Expires: '到期',
  Fingerprint: '指纹',
  "VOS servers usually use a self-signed certificate. Trust it only if this is your VOS server: the app will then accept exactly this certificate for this location's VOS and nothing else.":
    'VOS 服务器通常使用自签名证书。仅当这是你的 VOS 服务器时才信任它：之后本应用只会为此站点的 VOS 接受这一个证书。',
  'Trust this certificate and test again': '信任此证书并重新测试',
  "Site knowledge added to the agent's instructions for every analysis of a dump from this location — e.g. floor layout, worn aisles, local network or hardware quirks.":
    '为此站点日志包的每个分析添加到智能体指令中的站点知识——例如地面布局、磨损的通道、本地网络或硬件的特殊情况。',
  'e.g.\n- Floor codes near dock 4 are known to be worn.\n- Wi-Fi AP handoff drops occasionally in aisle 12.':
    '例如：\n- 已知 4 号月台附近的地面码有磨损。\n- 12 号通道偶尔出现 Wi-Fi AP 切换掉线。',
  "Where the site is, as an IANA name (e.g. America/Chicago). Without it, each robot is compared with the offset most of this location's robots log in.":
    '站点所在的时区，用 IANA 名称表示（例如 Asia/Shanghai）。未设置时，每台机器人会与此站点大多数机器人日志的偏移对照。',
  'Not a time zone name: pick one from the list.': '不是时区名称：请从列表中选择。',
  'Now {offset}.': '当前为 {offset}。',
  'It has daylight saving time ({winter} in winter, {summer} in summer). Robots set to a fixed offset (pts_info.timeZone, e.g. UTC-5:00) do not change with it, so check them again after it changes.':
    '该时区实行夏令时（冬季 {winter}，夏季 {summer}）。设置为固定偏移（pts_info.timeZone，例如 UTC-5:00）的机器人不会随之变化，因此切换后请重新检查。',
  'The same all year.': '全年不变。',
  'Robots at this location (latest dump of each)': '此站点的机器人（各取最新的日志包）',
  'No dumps here with a known UTC offset yet.': '这里还没有已知 UTC 偏移的日志包。',
  '{n} robots': '{n} 台机器人',
  '{hours} behind': '慢 {hours}',
  '{hours} ahead': '快 {hours}',
  'Only robots with a dump in the library are listed.': '只列出在日志库中有日志包的机器人。',
  'Check every robot through VOS': '通过 VOS 检查所有机器人',

  // ---------------------------------------------------------------- robot time zones
  Offline: '离线',
  Online: '在线',
  Repair: '维修',
  'Set on robot': '机器人设置',
  'Clock shows': '时钟显示',
  Result: '结果',
  Checked: '检查时间',
  'Copy the table (tab-separated, pastes into a spreadsheet)':
    '复制表格（制表符分隔，可粘贴到电子表格中）',
  'Robots not asked yet are left out; the ones being asked finish':
    '尚未询问的机器人将被跳过；正在询问的会继续完成',
  'Check all robots': '检查所有机器人',
  'VOS is not set up': '未设置 VOS',
  '{name} has no VOS server.': '{name} 没有 VOS 服务器。',
  'No location has a VOS server.': '没有任何站点设置了 VOS 服务器。',
  'This tool asks every robot VOS lists for its time zone.':
    '此工具会询问 VOS 列出的每台机器人的时区。',
  'Set up VOS in Locations': '在“站点”中设置 VOS',
  'Asks every robot VOS lists at {name} for its smallest log package (basic info: uptime, about 130 KB and a few seconds each, four at a time). It reads the time zone set on the robot ({setting}) and the offset its clock shows. Robots VOS lists offline are not asked: their latest dump in the library stands in.':
    '向 {name} 中 VOS 列出的每台机器人请求其最小的日志包（基本信息：uptime，每台约 130 KB、几秒钟，每次四台），从中读取机器人上设置的时区（{setting}）及其时钟显示的偏移。VOS 显示离线的机器人不会被询问：改用日志库中它们最新的日志包。',
  'count|robots': '台机器人',
  'count|match': '个匹配',
  "count|off the site's time": '个与站点时间不符',
  'count|no answer': '个无应答',
  'count|offline': '个离线',
  'count|to go': '个待检查',
  'Checked {when}': '检查于 {when}',
  'Problems only': '仅显示有问题的',
  'Not checked yet': '尚未检查',
  "Click {check} to read every robot's time zone through VOS.":
    '点击{check}，通过 VOS 读取每台机器人的时区。',
  'lowest IP first': 'IP 从小到大',
  'highest IP first': 'IP 从大到小',
  "pts_info.timeZone in the robot's params-v9.json": '机器人 params-v9.json 中的 pts_info.timeZone',
  "The UTC offset the robot's clock showed when it was asked": '询问时机器人时钟显示的 UTC 偏移',
  'problems first': '问题优先',
  'matches first': '匹配优先',
  'Sorted by {what}, {first}. Click for {flipped}.': '按{what}排序，{first}。点击改为{flipped}。',
  'Sort by {what}, {order}': '按{what}排序，{order}',
  'Site time zone: {zone} ({offset} now).': '站点时区：{zone}（当前 {offset}）。',
  'Site time zone: {zone}.': '站点时区：{zone}。',
  'No site time zone is set for {name}: robots are compared with {clock}.':
    '{name} 未设置站点时区：机器人与{clock}对照。',
  'No site time zone is set for {name}: robots are compared with the offset most of them use.':
    '{name} 未设置站点时区：机器人与它们大多数使用的偏移对照。',
  "The robot's clock shows another offset than the time zone set on it":
    '机器人时钟显示的偏移与其设置的时区不同',
  'not applied': '未生效',
  "The robot's clock read {time}": '机器人时钟读数为 {time}',
  dump: '日志包',
  'Check this robot again': '重新检查此机器人',
  Waiting: '等待中',
  'Asking the robot…': '正在询问机器人…',
  'No answer: {error}': '无应答：{error}',
  'Not asked (offline in VOS)': '未询问（VOS 中离线）',
  'Not asked (stopped)': '未询问（已停止）',
  ': from dump {name}': '：取自日志包 {name}',
  'Offset unknown': '偏移未知',
  'Matches the site': '与站点一致',
  '{hours} behind the site': '比站点慢 {hours}',
  '{hours} ahead of the site': '比站点快 {hours}',
  'Setting not applied: clock shows {clock}, set to {zone}':
    '设置未生效：时钟显示 {clock}，设置为 {zone}',
  'no answer': '无应答',
  '; ': '；',

  // ---------------------------------------------------------------- shared texts (English for the agent)
  '{offset}, like {agree} of {total} robots here':
    '{offset}，与此处 {total} 台机器人中的 {agree} 台相同',
  'The robot’s UTC offset was not found in the dump.': '日志包中未找到该机器人的 UTC 偏移。',
  "Set the location's time zone to check it against the site's local time.":
    '设置站点的时区，即可与站点本地时间对照检查。',
  "Matches the site's local time ({site}).": '与站点本地时间一致（{site}）。',
  "{hours} behind the site's local time ({site}). Its log times read that much earlier than the site's clocks.":
    '比站点本地时间慢 {hours}（{site}）。其日志时间比站点时钟早这么多。',
  "{hours} ahead of the site's local time ({site}). Its log times read that much later than the site's clocks.":
    '比站点本地时间快 {hours}（{site}）。其日志时间比站点时钟晚这么多。',
  active: '活动',
  cleared: '已清除',
  'This VOS server has no Event Trace: it came with VOS server {since}, and this server runs {version}. Upgrade the VOS server to see faults, VOS operations and hardware events here.':
    '此 VOS 服务器没有事件追踪：该功能自 VOS 服务器 {since} 起提供，而此服务器运行的是 {version}。升级 VOS 服务器后即可在此查看故障、VOS 操作和硬件事件。',
  'This VOS server has no Event Trace: it came with VOS server {since}. Upgrade the VOS server to see faults, VOS operations and hardware events here.':
    '此 VOS 服务器没有事件追踪：该功能自 VOS 服务器 {since} 起提供。升级 VOS 服务器后即可在此查看故障、VOS 操作和硬件事件。',

  // ---------------------------------------------------------------- main process: dialogs, jobs, errors
  'Choose a folder': '选择文件夹',
  'Choose log archives': '选择日志压缩包',
  'Log archives': '日志压缩包',
  'Export {name} as {format}': '将 {name} 导出为 {format}',
  '7z archive': '7z 压缩包',
  'tar.gz archive': 'tar.gz 压缩包',
  'Add photos and videos to this log dump': '向此日志包添加照片和视频',
  'Photos and videos': '照片和视频',
  'Export "{id}" into folder': '将“{id}”导出到文件夹',
  'Save report': '保存报告',
  'Save skill suggestions': '保存技能建议',
  'It may have been moved or deleted.': '它可能已被移动或删除。',
  "Looked in the analysis' workspace, its skill and its dump.":
    '已在该分析的工作区、技能和日志包中查找。',
  'Only a full path can be opened from here.': '这里只能打开完整路径。',
  "Couldn't find {target}": '找不到 {target}',
  'Development build: only the installed app updates itself.':
    '开发版本：只有安装版应用会自动更新。',
  'This copy was built without an update token, so it cannot check for updates.':
    '此副本构建时没有更新令牌，因此无法检查更新。',
  'GitHub refused the update token (expired or revoked): install the next version by hand once.':
    'GitHub 拒绝了更新令牌（已过期或被撤销）：请手动安装一次下一个版本。',
  'No release found on GitHub, or the update token cannot read the repository.':
    '在 GitHub 上未找到发布版本，或更新令牌无法读取该仓库。',
  'GitHub could not be reached.': '无法连接 GitHub。',
  'A running analysis stops: Continue resumes it afterwards.':
    '一个正在运行的分析会停止：之后可点击“继续”恢复。',
  '{n} running analyses stop: Continue resumes them afterwards.':
    '{n} 个正在运行的分析会停止：之后可点击“继续”恢复。',
  'A running job stops (Jobs list).': '一个正在运行的任务会停止（任务列表）。',
  '{n} running jobs stop (Jobs list).': '{n} 个正在运行的任务会停止（任务列表）。',
  'Restart now': '立即重启',
  Later: '稍后',
  'FloorDesk {version} is ready to install': 'FloorDesk {version} 已可安装',
  'Restarting now: {what}': '立即重启：{what}',
  'Later installs it when you close the app.': '选择“稍后”则在关闭应用时安装。',
  'Extracting {name}': '正在解压 {name}',
  'Moving the archive to the backup folder…': '正在将压缩包移到备份文件夹…',
  'Copying {name} into {location}': '正在将 {name} 复制到 {location}',
  'Could not extract {name}: {error}': '无法解压 {name}：{error}',
  'Exporting {name}': '正在导出 {name}',
  'Robot logs · {robot} · {at} ±{n} min': '机器人日志 · {robot} · {at} ±{n} 分钟',
  'The download did not finish': '下载未完成',
  'The download holds no log dump the library recognizes (no params-v9.json or module folders)':
    '下载的内容中没有日志库能识别的日志包（没有 params-v9.json 或模块文件夹）',
  'The phone link port must be a whole number from 1024 to 65535':
    '手机连接端口必须是 1024 到 65535 之间的整数',
  'At least one location is required': '至少需要一个站点',
  '{path} already exists': '{path} 已存在',
  'That folder has no SKILL.md - pick the skill folder itself.':
    '该文件夹中没有 SKILL.md——请选择技能文件夹本身。',
  '{path} does not exist': '{path} 不存在',
  'This log dump is no longer in the library': '此日志包已不在日志库中',
  'No photo or video named {name} in this dump': '此日志包中没有名为 {name} 的照片或视频',
  'Could not copy {name} into {dir}: {error}': '无法将 {name} 复制到 {dir}：{error}',
  'Could not move {name} to {trash}: {error}': '无法将 {name} 移到{trash}：{error}',
  'Only photos and videos can be added to a log dump': '只能向日志包添加照片和视频',
  "Can't add files to {dir}: {error}": '无法向 {dir} 添加文件：{error}',
  'Name the language to translate into': '请填写要翻译成的语言',
  'A translation of this report is already running': '此报告的翻译已在进行中',
  'There is no report to translate yet': '还没有可翻译的报告',
  'Translation cancelled.': '翻译已取消。',
  'Translation failed: {error}': '翻译失败：{error}',
  'Log dump not found - rescan the library': '未找到日志包——请重新扫描日志库',
  'Analysis not found': '未找到分析',
  'The agent is still working on the previous message': '智能体仍在处理上一条消息',
  'Only an analysis that stopped or ended with an error can be continued':
    '只有已停止或因错误结束的分析才能继续',
  'Nothing to continue: the analysis has no question': '无法继续：该分析没有问题',
  'Only an agy analysis runs on Gemini models': '只有 agy 分析可以使用 Gemini 模型运行',
  'agy did not list its models: {error}': 'agy 未列出其模型：{error}',
  'agy lists no Gemini model to continue on': 'agy 没有列出可用于继续的 Gemini 模型',
  'VOS offers no basic info module for this robot': 'VOS 没有为此机器人提供基本信息模块',
  'The robot sent no params-v9.json': '机器人没有发送 params-v9.json',
  "Can't reach VOS at {server}: {why}. Are you on the site network?":
    '无法连接位于 {server} 的 VOS：{why}。你是否已连接到站点网络？',
  'no answer in {n} s': '{n} 秒内无应答',
  'Save the location before setting its VOS password': '请先保存站点，再设置其 VOS 密码',
  "This computer can't encrypt the password, so it was not saved": '本机无法加密密码，因此未保存',
  'Enter the VOS user and password in Locations': '请在“站点”中输入 VOS 用户名和密码',
  'this VOS client version is not allowed': '不允许此 VOS 客户端版本',
  'VOS login: {why} (This app signs in as the VOS app installed on this computer, version {version}. Upgrade the VOS app, then try again.)':
    'VOS 登录：{why}（本应用以本机安装的 VOS 应用身份登录，其版本为 {version}。请升级 VOS 应用后重试。）',
  'VOS login: {why} (This app signs in as the VOS app installed on this computer, and none was found. Install the VOS app, then try again.)':
    'VOS 登录：{why}（本应用以本机安装的 VOS 应用身份登录，但未找到该应用。请安装 VOS 应用后重试。）',
  'VOS rejected the login. Check the user and password in Locations.':
    'VOS 拒绝了登录。请在“站点”中检查用户名和密码。',
  '{error} (The password is the one the VOS app saved. Sign in to the VOS app again with Remember password, or enter the password in Locations.)':
    '{error}（所用密码是 VOS 应用保存的密码。请在 VOS 应用中勾选“记住密码”重新登录，或在“站点”中输入密码。）',
  'IP {ip}': 'IP {ip}',
  'code {code}': '编号 {code}',
  'No robot in VOS with {what}. Enter its VIN below.':
    'VOS 中没有{what}的机器人。请在下方输入其 VIN。',
  ' or ': ' 或 ',
  'this IP': '此 IP',
  "The VOS server's certificate is not trusted yet. Run Test connection in Locations to review and trust it.":
    'VOS 服务器的证书尚未受信任。请在“站点”中运行“测试连接”，查看并信任该证书。',
  'VOS is not set up for {name}. Add the server in Locations.':
    '{name} 未设置 VOS。请在“站点”中添加服务器。',
  'No error log id for this row. Refresh the list, then try again.':
    '此行没有错误日志 ID。请刷新列表后重试。',
  'VOS gave no robot number for VIN {vin}, which the download needs':
    'VOS 没有提供 VIN {vin} 的机器人编号，而下载需要该编号',
  'VOS answered without a file': 'VOS 的响应中没有文件',
  'VOS sent an empty file': 'VOS 发送了一个空文件',
  'Program logs': '程序日志',
  'Robot basic info': '机器人基本信息',
  'System logs': '系统日志',
  'Neither a robot number nor an IP to find the robot in VOS':
    '既没有机器人编号也没有 IP，无法在 VOS 中找到该机器人',
  "No robot with IP {ip} in VOS's robot list": 'VOS 的机器人列表中没有 IP 为 {ip} 的机器人',
  'Choose at least one module': '请至少选择一个模块',
  'VOS errors for {name}': '{name} 的 VOS 错误',
  'SKILL.md has no valid YAML frontmatter (--- name / description ---).':
    'SKILL.md 没有有效的 YAML 前置元数据（--- name / description ---）。',
  'Frontmatter is missing "name".': '前置元数据缺少“name”。',
  'Frontmatter is missing "description" - agents use it to decide when to load the skill.':
    '前置元数据缺少“description”——智能体依据它决定何时加载技能。',
  'Frontmatter has no metadata.version - the next change saved here sets it to 1.0.0, so suggested skill updates can say which version they are for.':
    '前置元数据没有 metadata.version——下次在此保存更改时会将其设为 1.0.0，这样建议的技能更新就能注明针对哪个版本。',
  'Frontmatter name "{name}" differs from the folder name "{folder}".':
    '前置元数据中的名称“{name}”与文件夹名称“{folder}”不同。',
  'Folder has no SKILL.md.': '文件夹中没有 SKILL.md。',
  'Port {port} is in use by another program: choose another port':
    '端口 {port} 已被其他程序占用：请选择其他端口'
}

export default zhCN
