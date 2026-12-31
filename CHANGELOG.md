# Changelog

## 4.0.0 — 2026-12-31

BiliSmooth 4.0.0 recovers from slow or silent servers much sooner, starts videos on a server that is known to be fast for you, and makes a fixed server really take effect.

### Upgrade notes

- Reload the Bilibili tabs that were open during the update. The dashboard offers to do it for you.
- If you use a fixed server and playback feels slower after the update, choose **Automatic** again. A fixed server now carries the whole video; before, most videos still came from Bilibili's servers.
- Server speeds are learned again from scratch while you watch.
- If you picked a corner for the floating control in 3.0.0, pick it again once.

### Added

- **Automatic** also compares servers after two stalls within a minute, or when downloads keep falling behind playback.
- After a fault, the video returns to its faster server once that server works again ([#47](https://github.com/Planetes1mal/BiliSmooth/pull/47)).
- The dashboard offers to reload video tabs that were open before an install or update ([#3](https://github.com/Planetes1mal/BiliSmooth/pull/3)).

### Changed

- A fixed server now serves both video and audio. If it cannot be reached, BiliSmooth uses Bilibili's servers and says so in the log; choose the server again to retry it ([#16](https://github.com/Planetes1mal/BiliSmooth/pull/16)).
- **Automatic** learns server speeds from normal playback, without extra requests, and leaves Bilibili's server at the start of a video only when another one is known to be clearly faster ([#36](https://github.com/Planetes1mal/BiliSmooth/pull/36)).
- Server comparisons try Bilibili's own backup server first, and move the whole video only to a server that can carry it ([#47](https://github.com/Planetes1mal/BiliSmooth/pull/47)).
- Learned speeds are kept when the connection drops and comes back ([#36](https://github.com/Planetes1mal/BiliSmooth/pull/36)).

### Performance

- After a server change, small segments that were downloaded to compare servers are reused instead of fetched again ([#50](https://github.com/Planetes1mal/BiliSmooth/pull/50)).
- Silent servers are noticed after about a second, also in the middle of a download and after seeking ([#45](https://github.com/Planetes1mal/BiliSmooth/pull/45), [#49](https://github.com/Planetes1mal/BiliSmooth/pull/49), [#51](https://github.com/Planetes1mal/BiliSmooth/pull/51)).
- Video and audio leave a broken server together ([#46](https://github.com/Planetes1mal/BiliSmooth/pull/46)).
- Less processor time while a video opens and plays, while the mouse moves over the player, and while the dashboard is open ([#1](https://github.com/Planetes1mal/BiliSmooth/pull/1), [#2](https://github.com/Planetes1mal/BiliSmooth/pull/2), [#5](https://github.com/Planetes1mal/BiliSmooth/pull/5), [#10](https://github.com/Planetes1mal/BiliSmooth/pull/10), [#20](https://github.com/Planetes1mal/BiliSmooth/pull/20), [#23](https://github.com/Planetes1mal/BiliSmooth/pull/23), [#26](https://github.com/Planetes1mal/BiliSmooth/pull/26), [#37](https://github.com/Planetes1mal/BiliSmooth/pull/37), [#38](https://github.com/Planetes1mal/BiliSmooth/pull/38), [#41](https://github.com/Planetes1mal/BiliSmooth/pull/41)).
- Watching many videos in one tab no longer builds up memory ([#43](https://github.com/Planetes1mal/BiliSmooth/pull/43)).
- The dashboard connects as soon as a reloaded video tab is ready ([#40](https://github.com/Planetes1mal/BiliSmooth/pull/40)).

### Fixed

- A new video could stay black for a long time when the first server did not answer ([#59](https://github.com/Planetes1mal/BiliSmooth/pull/59)).
- A video could start on a much slower server than the one Bilibili offered ([#36](https://github.com/Planetes1mal/BiliSmooth/pull/36)).
- A short fault could leave the whole video on a slow server ([#47](https://github.com/Planetes1mal/BiliSmooth/pull/47)).
- Playback was not rescued while a preview or another video was loading on the same page ([#42](https://github.com/Planetes1mal/BiliSmooth/pull/42)).
- After lowering the quality, servers were still judged by the higher bitrate ([#42](https://github.com/Planetes1mal/BiliSmooth/pull/42)).
- Servers that redirect to another machine were never seen as slow ([#44](https://github.com/Planetes1mal/BiliSmooth/pull/44)).
- After the last allowed server change, a broken server was kept ([#48](https://github.com/Planetes1mal/BiliSmooth/pull/48)).
- While the picture was stuck, BiliSmooth sometimes tried a random server, even one that refuses your region, instead of the best known ones ([#55](https://github.com/Planetes1mal/BiliSmooth/pull/55)).
- The floating control covered the picture in web full screen on bangumi pages ([#28](https://github.com/Planetes1mal/BiliSmooth/pull/28)).
- The floating control left its chosen corner after a resize or reload ([#6](https://github.com/Planetes1mal/BiliSmooth/pull/6)).
- Several open Bilibili tabs overwrote each other's learned speeds ([#8](https://github.com/Planetes1mal/BiliSmooth/pull/8)).
- A speed test near the end of a video could mark a working server as failed, and an interrupted test could stay on "Testing…" ([#7](https://github.com/Planetes1mal/BiliSmooth/pull/7)).
- The dashboard now gives the real reason when a speed test is unavailable, and says when a video tab does not answer ([#3](https://github.com/Planetes1mal/BiliSmooth/pull/3), [#40](https://github.com/Planetes1mal/BiliSmooth/pull/40)).
- Several log entries were misleading; segments under 1 MB are shown in KB ([#9](https://github.com/Planetes1mal/BiliSmooth/pull/9)).

### Removed

- The built-in server **Huawei overseas**, which no longer exists. If it was your fixed server, BiliSmooth goes back to **Automatic** ([#55](https://github.com/Planetes1mal/BiliSmooth/pull/55)).
- The **When to replace** and **Include Akamai servers** settings, which are no longer needed ([#18](https://github.com/Planetes1mal/BiliSmooth/pull/18)).

**Full changelog**: https://github.com/Planetes1mal/BiliSmooth/compare/v3.0.0...v4.0.0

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
