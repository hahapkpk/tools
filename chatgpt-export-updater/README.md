# ChatGPT 导出扩展的 Windows 更新程序

[扩展源码](../chatgpt-export/) · [发布包](https://github.com/hahapkpk/tools/releases/tag/chatgpt-export-v2.1.1)

## 首次安装

1. 从发布页下载扩展 ZIP 并解压到固定的本机目录。打开 chrome://extensions/，启用开发者模式，加载包含 manifest.json 的目录。不要在目录里另放文件。
2. 下载同一发布页的 Windows 更新程序 ZIP，解压后运行 Install.cmd。安装程序在本机从 Host.cs 编译程序，查找 Chrome 中已加载的扩展，验证签名和文件，在 HKCU 下注册 Native Messaging。需要 Windows PowerShell 5.1、64 位 .NET Framework 4.8、Chrome 116 以上及允许执行本地脚本的环境。扩展和本机程序必须位于同一磁盘。本机只绑定一个扩展 ID。
3. 旧版 2.0.0 也支持上述注册。运行 %LOCALAPPDATA%\ChatGPT-Export-Updater\Update.cmd 并确认后，在扩展管理页重新加载一次。其他历史版本的旧用户请先安装完整签名版本。首次升级可能需要确认新增 nativeMessaging 权限。
4. 如果 Chrome 存有多份扩展，在 Windows PowerShell 中运行以下命令，替换为管理页显示的实际目录和 ID。

```powershell
.\Install.ps1 -ExtensionPath 'D:\Apps\ChatGPT-Vector-PDF' -ExtensionId '替换成实际的32位扩展ID'
```

## 使用

打开 ChatGPT 导出面板，点击底部的版本号进入版本管理。也可从扩展的选项页进入。面板自动检查成功后 24 小时内使用缓存。手动检查会跳过缓存。支持忽略当前版本的提醒。点击更新或回滚并确认后，更新程序会验证签名和文件内容、保存原版本、切换目录。扩展重新加载后刷新对话页。切换前先保存并关闭编辑页。

离线时可以从本地备份回滚。旧版没有管理页时，可双击 %LOCALAPPDATA%\ChatGPT-Export-Updater 里的 Update.cmd 或 Rollback.cmd。命令行切换后要在 chrome://extensions/ 点重新加载。相同路径和扩展 ID 保留 Chrome 存储的偏好。回滚不会恢复已关闭的编辑页。修改过的源码无法在线覆盖，先自行保留修改。

## 文件与信任范围

- 当前用户注册位置为 HKCU\Software\Google\Chrome\NativeMessagingHosts\com.hahapkpk.chatgpt_export。完整备份保存在 %LOCALAPPDATA%\ChatGPT-Export-Updater\backups，按时间保留，未自动清除。
- 本机程序仅接收状态、检查、更新、回滚四种固定操作。下载固定 GitHub 仓库的签名清单、版本包，不发送对话或文件名。原始文件地址无法连接时，尝试 GitHub API 或同版本 Release。只接受新版本更新。回滚只允许已签名的本地旧版本。离线回滚不检查远端撤销状态。
- 签名使用 Windows 用户密钥容器内的 RSA 私钥。仓库只有公钥和签名。首次安装前应核对下载来源。后续发布须由原 Windows 用户运行 Publish.ps1，对干净目录签名，将 ZIP 放入 packages 并替换 version.json，同步发布到对应的 Release。维护发布文件时不要重新压缩已经签名的包。更新程序自身不自动替换。
- 目录切换异常会尝试恢复旧目录。断电、系统强制终止、扩展加载后的功能故障需人工从备份恢复。不要把个人脚本、密钥或对话样张放入发布目录。
