# 网页视频用本地播放器打开

这是一个仅在教父站 `/py/` 播放页运行的 Tampermonkey 脚本。Windows 使用 PotPlayer，macOS、iPhone 和 iPad 使用 SenPlayer。

轻点 **▶** 一键播放；在电脑上按住鼠标拖动，在 iPhone / iPad 上按住按钮滑动即可移动。松手不会触发播放，同一浏览器会在刷新后记住位置。

## 电脑安装和使用

1. 在电脑上安装 Tampermonkey，以及对应的本地播放器。
2. 点击[安装脚本](https://raw.githubusercontent.com/hahapkpk/tools/main/local-video-player/LocalVideoPlayer.user.js)并确认安装。若浏览器只显示源码，可下载 `.user.js` 文件后在 Tampermonkey 管理面板的「实用工具」里导入。
3. 正常打开网页并开始播放几秒，点击右下角的小圆形 **▶**。浏览器首次询问是否打开外部应用时，选择打开。
4. 按钮会优先使用当前视频地址，找不到时尝试最近加载的候选地址。若打开的不是正片，电脑上可右键点 **▶** 手动换地址。没有找到地址时，脚本会显示「重新识别」和手动粘贴选项。

## iPhone / iPad（Safari）

1. 安装 [Userscripts](https://apps.apple.com/cn/app/userscripts/id1463298887) 和 [SenPlayer](https://apps.apple.com/cn/app/senplayer-media-player/id6443975850)。首次打开 Userscripts，按提示选择一个存放脚本的「文件」目录。
2. 在「设置 → App → Safari → 扩展」打开 Userscripts。如果未授权，也可在 Safari 的页面菜单里为当前网站允许扩展。
3. **用 Safari** 打开[脚本安装链接](https://raw.githubusercontent.com/hahapkpk/tools/main/local-video-player/LocalVideoPlayer.user.js)，从地址栏旁的页面菜单打开 Userscripts，确认安装。如果没出现安装提示，下载原始 `.user.js` 文件到上一步选的目录。已有旧版时替换原文件，不要保留两份。
4. 回到播放页并刷新。先播放几秒；如果网页视频已全屏，退出全屏后点击右下角的小圆形 **▶**。如有提示，选择「打开」。随后会切到 SenPlayer App，不是在 Safari 内嵌一个窗口。

[Userscripts 官方安装说明](https://github.com/quoid/userscripts#usage) · [Apple 的 Safari 扩展说明](https://support.apple.com/guide/iphone/get-extensions-iphab0432bf6/ios)

脚本只检查网页已加载的媒体地址（例如 MP4 或 HLS/M3U8），不代替登录，不传递账号、Cookie 或网页请求头，也不绕过 DRM。若视频必须依赖浏览器会话、跨域嵌入播放器或专用请求头，外部播放器可能打不开。

验证状态：v1.3.0 的轻点、拖动和位置恢复已通过模拟测试。Mac 上已反馈上一版能播放；新版和 iPhone 正片播放仍待实机验证。
