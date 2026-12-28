# 更新记录 / Changelog

## 4.0.0 — 2026-12-28

### 中文

- 固定一条线路后，视频和音频会真正从这条线路下载；以前多数视频仍使用 B 站给的线路。如果更新后觉得变慢，可以改回“自动选择”。
- 固定的线路连不上时，自动改用 B 站给的线路，并写进记录。重新选择这条线路会再试一次。
- 去掉“什么时候替换”和“包含 Akamai 线路”两个设置，它们不再需要。
- 选择“自动选择”时，一分钟内卡顿两次，或下载多次跟不上播放，也会对比线路；刚换到的线路又卡住时，会再对比其他线路。
- 降低打开视频、播放视频、在播放器上移动鼠标和打开仪表盘时的处理器占用。
- 番剧页进入网页全屏时，浮窗会隐藏，不再盖住画面。
- 同时打开多个 B 站标签页时，测速记录不再互相覆盖。
- 视频快结束时测速，不再把正常的线路记为失败；暂停、跳转或切到后台打断测速后，不再一直显示“正在测速…”。
- 在菜单里为浮窗选定一个角后，改变窗口大小或刷新页面，浮窗仍在那个角。3.0.0 中选过位置的，需要重新选一次。
- 安装或更新扩展后，仪表盘会提示刷新之前打开的视频页；不能测速时会说明真正的原因。
- 更正记录页中几处与实际不符的条目，不到 1 MB 的片段改用 KB 显示。

### English

- A fixed server now really serves the video and audio; before, most videos still came from Bilibili's servers. If playback is slower after the update, choose “Automatic” again.
- When the fixed server cannot be reached, BiliSmooth uses Bilibili's servers and says so in the log. Choose the server again to retry it.
- Removed the “When to replace” and “Include Akamai servers” settings, which are no longer needed.
- With “Automatic” selected, two stalls within a minute, or downloads that keep falling behind playback, now also start a server comparison. If the new server stalls soon after a switch, other servers are compared again.
- Lower CPU use while a video opens and plays, while the mouse moves over the player and while the dashboard is open.
- The floating control now hides in web full screen on bangumi pages instead of covering the picture.
- Several open Bilibili tabs no longer overwrite each other's speed-test results.
- A speed test near the end of a video no longer marks a working server as failed, and a test interrupted by a pause, a seek or a hidden tab no longer stays on “Testing…”.
- After you pick a corner for the floating control in its menu, it stays in that corner when the window is resized or the page reloads. If you picked one in 3.0.0, pick it again once.
- After BiliSmooth is installed or updated, the dashboard offers to reload video tabs that were already open. When a speed test is unavailable, the real reason is shown.
- Corrected several misleading log entries; segments under 1 MB are shown in KB.

## 3.0.0 — 2026-11-08

### 中文

- 线路页可以添加自己的线路（upos 或 bcache 节点），最多 8 条，可以随时删除。添加的线路会参加自动测速，也可以固定使用。
- 选择“自动选择”时，有近期测速记录的话，视频会直接从本地区测得最快的线路开播；可以在“设置 → 播放”中关闭。
- 线路页为每条测过速的线路标出预计够哪档画质，速度跟不上当前画质时会提示。测速后，参与对比的线路也会显示速度。
- 自动换线改为按当前视频的实际传输判断：播放卡住时对比最多两条备用线路，只在明显更快时换线；本地区的测速记录决定先试哪条线路。
- 音频卡住导致画面停住时，也会对比线路，并把这段音频改到更快的线路重试。
- 可以在“设置 → 浮窗”中关闭视频页上的浮窗，仪表盘仍可以从工具栏图标或 Alt+Shift+B 打开。
- 浮窗和仪表盘重新设计，主色改为蓝色，原来默认的青绿色会换成蓝色；宽屏时仪表盘内容居中并增加右栏。
- 浮窗也会出现在带语言前缀的视频页（如 /en/），以及稍后再看和收藏夹的列表播放页。
- 视频因地区限制、付费或充电专属不能播放时，会说明原因，不再显示为缓冲。
- 设置保存失败时会提示，并恢复到上次保存的设置。
- 不能再把 Akamai 设为固定线路；原来固定到 Akamai 的设置会改回“自动选择”。

### English

- Add your own servers (upos or bcache hosts) on the Servers page, up to 8, and remove them at any time. Added servers join automatic speed tests and can be fixed.
- With “Automatic” selected, a video starts on the fastest server recently measured in your region. Turn this off under Settings → Playback.
- The Servers page shows which quality each tested server likely covers and warns when its speed falls short of the current quality. After a speed test, the compared servers show their speeds too.
- Automatic switching now follows the current video's actual transfers: when playback gets stuck it compares up to two other servers and switches only to a clearly faster one. Your region's test results decide which servers to try first.
- When stuck audio freezes the picture, BiliSmooth also compares servers and retries that audio on the faster one.
- Turn off the floating control on video pages under Settings → Floating control. The dashboard still opens from the toolbar icon or Alt+Shift+B.
- Redesigned floating control and dashboard in blue; the former default teal becomes blue. On wide screens the dashboard centers its pages and adds a right column.
- The floating control also appears on video pages with a language prefix such as /en/, and on Watch Later and favorites list playback.
- Videos blocked by region, payment or charging-only access now say why instead of looking like buffering.
- A failed settings save is reported, and the last saved settings are restored.
- Akamai can no longer be a fixed server; a fixed Akamai choice returns to “Automatic”.

## 2.8.3 — 2026-09-15

### 中文

- 浏览器中的扩展名称、简介和工具栏提示支持英文显示。
- 提供完整的英文隐私说明。
- 网站访问权限收窄为 bilibili.com。

### English

- Added English text for the extension name, description and toolbar tooltip in the browser.
- Added a complete privacy policy in English.
- Limited website access to bilibili.com.

## 2.8.2 — 2026-09-15

### 中文

首次发布。

- 视频页浮窗显示下载速度、可播余量和当前线路，支持拖动、贴边与展开控制。
- 支持自动或手动选择 CDN，播放卡顿时可尝试备用线路。
- 仪表盘提供下载曲线、线路信息和设置，支持中英文、浅色与深色主题。

### English

Initial release.

- Floating video controls show download speed, playable buffer and the active route, with drag, dock and expand controls.
- Automatic and manual CDN selection, with alternate routes available when playback stalls.
- A dashboard for download history, route information and settings, with Chinese and English text and light and dark themes.
