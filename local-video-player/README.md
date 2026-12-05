# 网页视频用本地播放器打开

这是一个仅在教父站 `/py/` 播放页运行的 Tampermonkey 脚本。Windows 使用 PotPlayer，macOS 使用 SenPlayer。

## 安装和使用

1. 在电脑上安装 Tampermonkey，以及对应的本地播放器。
2. 点击[安装脚本](https://raw.githubusercontent.com/hahapkpk/tools/main/local-video-player/LocalVideoPlayer.user.js)并确认安装。若浏览器只显示源码，可下载 `.user.js` 文件后在 Tampermonkey 管理面板的「实用工具」里导入。
3. 正常打开网页并开始播放几秒，点击右下角的「用 PotPlayer 打开」或「用 SenPlayer 打开」。浏览器首次询问是否打开外部应用时，选择打开。
4. 找到多个地址时选择正片。未识别到时，可点「重新识别」，或粘贴手头已有的 HTTP(S) 视频直链。

脚本只检查网页已加载的媒体地址（例如 MP4 或 HLS/M3U8），不代替登录，不传递账号、Cookie 或网页请求头，也不绕过 DRM。若视频必须依赖浏览器会话、跨域嵌入播放器或专用请求头，外部播放器可能打不开。

验证状态：脚本通过模拟测试，指定网页的正片尚未实测。
