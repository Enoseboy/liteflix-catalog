# 普通 APK 的被动直播验收

先用已经授权的手机和现有普通 QA 包手动选中一个允许测试的公开频道；脚本不会安装软件、开调试端口、按屏幕、截取节目画面、发现媒体地址或更改网络。无需在 WebView 开远程调试。只认可目标应用在前台且活动网络是系统标记的非计费 Wi-Fi；网络切换或应用退出即停止，并丢弃跨切换的当次读数。

示例（ADB 已在 PATH；序列号也可由 ANDROID_SERIAL 提供）：

```console
python tools/qa/phone_live_state_sampler.py --serial YOUR_DEVICE --station CGTN --seconds 920 --interval 25 --output cgtn-check.json
python tests/phone_live_state_sampler_test.py
```

文件记录相对时间、频道和选台面板显示的媒体状态，不记录 ADB 序列号、UI 树、IP、SSID、视频或账号。输出必须是新文件。同一字幕或台标出现在画面上不算成功；必须是该频道的确切状态行。报告中的“正在播”是播放器基于媒体尺寸/进度的信号，不是对每一帧、音频、整个目录、高清分辨率或第三方分发授权的证明。若应用的无障碍树不暴露该行，应报告未观察到，不能降级为成功。
