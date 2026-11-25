# 功能测试报告 — Aether Player Agent P0 UI Demo

| | |
| --- | --- |
| 项目 | Aether Player Agent |
| 阶段 | P0 — UI Demo（浏览器版，原生 HTML5 `<video>`） |
| 变更 | `openspec/changes/p0-ui-demo` |
| 测试日期 | 2026-11-25 |
| 环境 | Windows 11 (NT 10.0.26300) · Node.js 26.13.0 · npm 11.20.0 · Chrome (Chromium, `C:\Program Files\Google\Chrome\Application\chrome.exe`) |
| 被测地址 | `http://127.0.0.1:5173/`（`npm run dev`，仅回环） |
| 测试素材 | `test-media/aether-test-720p.mp4`（20 s / 1280×720 / H.264+AAC）+ `aether-test-clip.webm` + 同名 `.vtt`/`.srt` —— **合成素材，画面内带 "AETHER TEST MEDIA / SYNTHETIC FIXTURE — NOT REAL FOOTAGE" 水印** |

## 结论摘要

| 类别 | 数量 |
| --- | --- |
| 单元测试（`node:test`，纯逻辑） | **22 / 22 PASS** |
| 浏览器端到端（真实 Chrome 解码真实文件） | **31 / 31 PASS**（player-core 22 + player-ui 8 + visual 1 组 8 张截图） |
| FAIL | 0 |
| BLOCKED | 0 |
| NOT TESTED | 见 §5（逐条说明原因） |

所有 PASS 均有可复核的证据：断言写出的机器可读结果、截图文件、下载文件（截图 PNG）。

## 1. 证据文件

| 文件 | 内容 |
| --- | --- |
| `test-artifacts/e2e-results.json` | 每条检查的 requirement id / 期望 / 实际值 / 证据路径 / PASS·FAIL |
| `test-artifacts/network-audit.json` | 一次完整会话内的全部请求（用于证明无外部网络） |
| `test-artifacts/full-run.log` | `npm run test:all` 的完整输出 |
| `test-artifacts/screenshot-capture.png` | TC-11 由被测应用导出的真实视频帧（1280×720） |
| `screenshots/01..08-*.png` | 视觉验收截图（由 visual 套件在断言通过后拍摄） |
| `test-media/manifest.json` | 测试素材大小与 SHA-256 |

复现命令：

```powershell
npm install
npm run test:all      # 单元 + 端到端（会自动启动/关闭本地服务器与 Chrome）
```

## 2. 需求逐项验收（任务书 §五 / §八 / §六）

下表覆盖任务书要求验证的 15 项，以及视觉与交互规格。

| # | 验收项 | 结果 | 证据（断言实际值） |
| --- | --- | --- | --- |
| 1 | 本地视频能否打开 | **PASS** | TC-01：`hasMedia=true, 1280×720, duration=19.996, paused=false, media=aether-test-720p.mp4` |
| 2 | 视频是否正常播放 | **PASS** | TC-02：`currentTime 0.35→1.55 s`；画布采样 0.6 s 内 41 个像素点发生变化（真实解码在推进） |
| 3 | 播放 / 暂停 | **PASS** | TC-03：`paused=true → false`，按钮 `aria-label="播放 (Space)"` 正确切换 |
| 4 | 停止并回到起点 | **PASS** | TC-04：`paused=true, currentTime=0` |
| 5 | ← / → 调整进度 | **PASS** | TC-05：`5.00 → 10.00 → 5.00`（+5 s / −5 s）；末端上限由单元测试 `seekTarget` 覆盖 |
| 6 | 进度条拖动 | **PASS** | TC-06：鼠标拖到中点后 `currentTime=10.33 s (51.7%)` |
| 7 | 音量可调整 | **PASS** | TC-07：滑块 → `volume=0.35`；两次 ↑ → `0.45` |
| 8 | 静音切换 | **PASS** | TC-08：按钮 `muted=true, aria-pressed=true` → M 键 `muted=false`，音量保持 0.6 |
| 9 | 倍速生效 | **PASS** | TC-09：菜单选 1.5× → `playbackRate=1.5`，1 秒墙钟内推进 1.53 s；六个倍速项齐全 |
| 10 | 全屏 | **PASS** | TC-24：`button→true, ESC→false, dblclick→true, ESC→false, F→true, ESC→false` |
| 11 | AI 按钮开 / 关 | **PASS** | TC-23：`aria-pressed false→true→false`；文案 `一键画面处理 → AI 画面处理 · 已开启 → 一键画面处理`；渐变蓝→紫切换后还原；`AI 模拟 · 尚未连接真实模型` 徽标出现后消失；打开菜单数 0、对话框数 0（无参数面板） |
| 12 | 控制栏显示 / 隐藏 | **PASS** | TC-21：`opacity 1 → 0.04`（类 `controls-hidden`，光标 `none`）→ 移动后 `0.99`；TC-22 暂停时 3.6 s 后仍 `opacity=1`；TC-27 菜单打开 3.4 s 后 `opacity=1` |
| 13 | 窗口缩放是否错乱 | **PASS** | TC-25：1600×900 与 720×480 下画面 16:9（误差 <3%）、在可用区域内居中、可见控件 0 重叠、文字 0 溢出、控制栏不出界；可见控件 20→15（响应式折叠）；TC-28 四种窗口尺寸下字幕均不被控制栏遮挡 |
| 14 | 拖放视频 | **PASS** | TC-16：拖动时显示投放层；放置后 `media=aether-test-clip.webm, via=drop, paused=false`，进度从 0 推进 |
| 15 | 控制台错误 | **PASS** | TC-20：完整操作一轮后 `pageErrors=0, console=0, external=0, http≥400=0`；`blob:` 本地对象 URL 不计为网络请求 |

### 附加验收

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 时间显示 | **PASS** | TC-15：定位到 7 s 后 `00:07 / 00:19` |
| 画中画 | **PASS** | TC-18：能力探测 `pictureInPicture=true`，控件可用；`requestPictureInPicture()` 往返成功（`active=true`）后 `exitPictureInPicture()` |
| 字幕 | **PASS** | TC-12：打开测试素材时自动匹配同名 `.vtt` 并渲染字幕文本；手动加载 `.srt` 后注册为 `blob:` WebVTT 轨道并显示 3 条字幕；TC-14：未加载时菜单显示禁用说明 + 可用的「加载字幕文件」入口 + 浏览器限制说明；TC-28 布局不被遮挡 |
| 音轨 | **PASS**（能力受限，已如实标注） | TC-13：Chromium `audioTracksApi=false`，菜单显示"浏览器未暴露音轨信息（检测到 0 条）"禁用项 + 原生内核说明，**未伪造音轨条目** |
| 循环播放 | **PASS** | TC-10：`loop=true`，跳到 `duration−0.35 s` 后自动回绕（`t=1.30, paused=false`）；关闭后 `loop=false` |
| 快捷键 | **PASS** | TC-19：焦点在输入框时输入 `m`/`f`/空格 不触发静音/全屏/暂停；单元测试 `shortcuts.test.mjs` 覆盖 INPUT/TEXTAREA/SELECT/contenteditable 与「菜单打开时仅 ESC 生效」 |
| 窗口控制点 | **PASS** | TC-26：点击红色点弹出说明「浏览器 Demo：关闭按钮为视觉参考…」，窗口状态不变 |
| 无外部网络 | **PASS** | TC-20 请求审计：全部请求均以回环 origin 或 `blob:` 开头 |
| 不支持文件的错误提示 | **PASS** | TC-17：拖入损坏的 `broken.mp4` → 错误浮层 `无法播放 broken.mp4（错误码 4）…`，回到空状态仍可操作 |

## 3. 测试过程中发现并已修复的问题（真实缺陷）

以下问题均由**实际执行测试**暴露，修复后同一断言转为 PASS。如实列出以证明测试有效性。

| 编号 | 现象 | 根因 | 处理 |
| --- | --- | --- | --- |
| D-01 | 静态服务器 404，页面白屏 | `safePath()` 在未归一化 `root` 时比较 `startsWith(root + sep)`，`E:/...` 与 `E:\...` 永不匹配 | 归一化 root 后比较；新增路径穿越防护；`/` 映射 `src/index.html` |
| D-02 | 页面启动时 `Cannot read properties of undefined (reading 'addEventListener')` | `main.js` 元素表遗漏 `btnErrorDismiss` | 补齐引用 |
| D-03 | 关闭/切换媒体时出现重复 `net::ERR_ABORTED` | `release()` 在元素仍持有 src 时立即 `revokeObjectURL` | 先解绑并 `load()`，再撤销 URL |
| D-04 | 1280×800 下视频被纵向拉伸并遮住控制栏 | 舞台的 grid 自动行被 `place-items:center` 撑高，且块级 `<video>` 默认 `width:100%` 覆盖了 `width:auto` | 舞台仅保留一个在流内子元素，视频改为绝对定位 + `object-fit: contain`；舞台预留控制栏高度 |
| D-05 | 1600×900 下字幕被控制栏压住；760 px 以下字幕超大 | 浏览器原生 cue 渲染位置/字号绑定视口 | 新增 `SubtitleOverlay`（DOM 渲染 activeCues），按舞台高度缩放字号并按控制栏高度抬起；轨道仍用 `<track>` 作为唯一数据源 |
| D-06 | `main.js` 语法错误 / CSS 规则被合并导致 `.empty` 失效 | 之前的一次文本替换把下一行拼接到上一行（`}  left:` / 缺 `})`） | 逐一修复；新增本地 `node --check` 全量语法检查 |
| D-07 | 截图断言未记录结果、用例以"停用"结束 | 测试代码 `[...bytes]` 把 2 MB 数组作为函数实参展开，超出 JS 实参上限 | 改用 base64 传入并在页面内解码；断言恢复 |

> 说明：D-04/D-05 属于产品缺陷（布局与字幕位置），D-01/D-02/D-03 属于集成缺陷；D-06/D-07 属于测试代码自身缺陷。两者都如实记录。

## 4. 单元测试明细（22 项，全部 PASS）

`tests/unit/time.test.mjs`（12）与 `tests/unit/shortcuts.test.mjs`（10）：

- 时间格式化：`mm:ss` / `h:mm:ss` / 异常输入（NaN、Infinity、负数、undefined）；文件名时间戳 `0m05s`、`1h03m19s`
- SRT → WebVTT：逗号改点、去序号、保留文本、幂等、空文档
- 时间戳解析 `HH:MM:SS,mmm` / `MM:SS.mmm`
- `clamp`、`seekTarget`（两端夹紧、未知时长）、`splitFileName`（Windows 路径、多点文件名）
- 快捷键映射（Space/←/→/↑/↓/M/F/ESC/S/L/C、Ctrl+O）、修饰键忽略、输入框/`contenteditable` 屏蔽、菜单打开时只剩 ESC、`stepVolume` 5% 步进与夹紧

## 5. NOT TESTED / 未覆盖项（如实列出）

| 项目 | 原因 |
| --- | --- |
| 内嵌于 MKV/MP4 的字幕流 | 浏览器不提供读取能力（产品限制，已在 UI 与 `platform-integration` 规范中声明），非本次可测 |
| 多音轨切换 | 目标浏览器（Chromium）未实现 `HTMLMediaElement.audioTracks`；菜单如实提示，切换能力留给 P2 原生内核 |
| 真实影片（非合成素材）播放 | 未提供用户素材；按任务书要求使用了明确标注的合成测试素材，未伪造结果 |
| 真实 AI 画面处理效果 | P0 不接入模型，按钮为显式模拟状态（任务书要求） |
| 超长/极端分辨率视频、HDR、可变帧率 | 未构造此类素材；属 P2 播放内核验证范围 |
| 真实的浏览器标签页/窗口关闭、最小化 | 浏览器 Demo 中窗口控制点为纯视觉；原生窗口控制属 P1 |
| 麦克风/系统音量、WASAPI 独占 | 浏览器无相应 API |

### 环境限制说明（全屏 ESC）

离开全屏的 ESC 由**浏览器自身**处理，而不是页面脚本。Playwright 的 `keyboard.press` 走 "widget" 输入通道，无法触发浏览器级 ESC 处理；因此该用例改用**非 widget 的真实按键事件**（CDP `rawKeyDown`/`keyUp`）验证，结果 `ESC→false` 通过。另有一次带窗口（headed）的人工探针（`scripts/headed-esc-probe.mjs`）也显示：本机自动化会话无法稳定抢到浏览器窗口焦点，故该探针对 ESC 未给出确定结论；**建议验收时由人工按一次 ESC 复核**（见 §7）。

## 6. 视觉验收

| 截图 | 状态 | 检查点 |
| --- | --- | --- |
| `screenshots/01-initial-empty.png` | 已确认 | 深色窗口、圆角、左上三色点、简洁标题栏、无侧边栏；空状态文案与两个入口；控制栏低干扰 |
| `screenshots/02-video-playing.png` | 已确认 | 视频居中、16:9、黑底留白、字幕在水印上方 96 px 处清晰可读、控制栏不遮挡视频主体 |
| `screenshots/03-controls-hover.png` | 已确认 | 悬浮半透明磨砂控制栏、进度条 + 悬停时间提示 `09:13`；按钮间距紧凑但不拥挤 |
| `screenshots/04-ai-enabled.png` | 已确认 | AI 按钮由蓝变紫、文案变为「AI 画面处理 · 已开启」；左上角出现「AI 模拟 · 尚未连接真实模型」徽标；无参数面板 |
| `screenshots/05-fullscreen.png` | 已确认 | 真实 `document.fullscreenElement` 状态；标题栏隐藏、控制栏居中悬浮 |
| `screenshots/06-menu-open.png` | 已确认 | 次级菜单（更多操作 + 快捷键说明）浮于控制栏上方，不遮挡按钮 |
| `screenshots/07-narrow-720x480.png` | 已确认 | 窄窗口下仅保留图标、AI 按钮收起文字、无文字溢出与控件重叠 |
| `screenshots/08-subtitle-menu.png` | 已确认 | 字幕菜单展示已加载的 `.srt`、3 条字幕、开关/移除入口与浏览器限制说明 |

人工视觉复核结论：整体呈现 macOS QuickTime 式"单一画面 + 一条悬浮控制栏"的克制布局；无历史记录、媒体库、队列、账户或参数控制台；AI 按钮以蓝色强调并固定在右侧，易于发现；磨砂控制栏在亮色画面上仍可辨认（底部另有黑色渐隐层保底）。

## 7. 建议的人工复核清单（1 分钟）

1. `npm run dev` → 打开 `http://127.0.0.1:5173/` → 点击「载入测试素材」。
2. 按 **Esc**：确认退出全屏（自动化已用真实按键事件验证，仍建议人工再确认一次）。
3. 把音量拉到最大后播放：确认可听到声音（合成素材音轨为静音，需用自有音频文件验证）。
4. 用真实影片 + 同名 `.srt` 验证字幕与人名。
5. 缩放窗口到很窄（例如 600 px）观察按钮折叠顺序是否符合预期。
