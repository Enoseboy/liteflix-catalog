# 播放体验集成 QA｜v1.0

- 基线：正式主线 `c8157e01e29c60507ae47a37e750ced29e57618b`（2.7.1）；并入 [PR #3 UI](https://github.com/Enoseboy/liteflix-catalog/pull/3) `e5ff835` 和 [PR #4 线路/状态](https://github.com/Enoseboy/liteflix-catalog/pull/4) `1ed18f1` 到独立 `feat/player-experience-qa`，两支原草稿不变。没有修改 main 或发版。
- 合并原则：暗底与中央小按钮保留，只有媒体进度向前、且当前播放器确有画面才确认播放并清除等待；前一线路的回调不污染后一线路。iframe 仍可点击，但加载不等于能播。Service Worker 使用独立 v25 缓存标志。
- 本地回归：`node --check app/app.js`、`node --test tests/*.test.cjs`、`git diff --check`。Node 外层 38/38（其中独立子脚本另报 15/15）；10 项播放状态与线路测试用本地夹具。
- 浏览器复现：`python docs/debug/fixtures/player-loading.py --out <临时目录>`。可用 `--browser <Chromium可执行文件>`。媒体和线路均为夹具；脚本拦截外部请求，按 320/390/844 三种宽度测等待、键盘手势、错误和跨域点击。对照图及 UX 视觉修复见 [v1.0 调试记录](2026-12-15-player-loading-v1.0.md)。
- 真机条件：只并装独立应用 ID 与非生产临时签名、无 OTA 的 CI 包；先核对归档、APK SHA-256 和签名。只播自制素材，不动正式包、前一轮 QA 包、设备网络或线上 JSON。需要真机得出结果后另外记录，不能以桌面夹具替代；第三方线路或长时间播放仍须单独验证。

## 小米真机验收（隔离包 2.7.1-expqa / 20701）

- 出包：[隔离 CI 49341786875](https://github.com/Enoseboy/liteflix-catalog/actions/runs/49341786875) 通过，已核对两轮回归及构建。工作流仅在 `qa/player-experience`：[1d759a1](https://github.com/Enoseboy/liteflix-catalog/blob/1d759a13ce4ac57466687de59aafe592bc6530aa/.github/workflows/player-experience-qa.yml)，固定检出 [e08c362](https://github.com/Enoseboy/liteflix-catalog/commit/e08c3620881f4ff89ec4d410a3a10952e3b3c8e4)。不读取生产签名、不写更新清单，仅上传一天的独立 QA 产物。
- 包名：`app.liteflix.mobile.experienceqa`。已校验 OTA 安装入口和安装权限不在包中。Android API 36 小米真机正常并装，与正式版及上一轮 Wi-Fi QA 共存；这两包哈希在测试前后不变。未切 Wi-Fi、蜂窝或 VPN，退出 QA、撤掉本轮调试转发。未卸载任何包，未发版。
- SHA-256：APK `40296fbf397b9af1adad590086101e1ec51af49ab6b9a09c1ce52414f6b6f5bd`；产物 ZIP `1ec34d22019df5301ef5b1eb9ead8b6205e23ddf2f121d36aaa26d800561ca08`；本轮临时签名指纹 `7711bf816fe94ecee97ec4520fa11810c047b7a96302542677504cbb4ded87fc`。实验包不是正式升级包。

| 真机检查 | 实测 |
| --- | --- |
| 连接等待 | 真机 App 解析状态出现小提示，不出现假“播放中” |
| 手势提醒 | **模拟**自动播放拒绝；中央播放按钮实测 81.5×44 CSS px，进度 0，仍未确认播放 |
| 点击后真实解码 | 点击按钮，由 Android WebView 播放本机 FFmpeg 自制 24 秒 HLS 彩条；采样位置 1.090 秒，640×360，`totalVideoFrames=32`，帧采样 14,355 个有明显颜色的像素。确认后等待和按钮消失，状态显示“播放中”。秒数是播放器进度，不是首帧耗时 |
| iframe | 合成本地网页打开只显示“播放未确认”，中性状态；向 iframe 内发送测试点击，访客页按钮实际响应 |

[真机中央按钮](assets/player-experience-real-device-button-v1.0.png) · [Android WebView 视频解码帧取样（自制彩条）](assets/player-experience-real-device-decoded-v1.0.png)

### 真机复现

仅在已授权设备正常安装验签后的独立 QA 包，运行 [USB 真机夹具](fixtures/player-experience-real-device.py)：`python docs/debug/fixtures/player-experience-real-device.py --serial <测试机> --apk-hash <该轮 CI APK SHA-256> --out <已有父目录下的临时路径>`。依赖 Python 的 `websocket-client`、`imageio-ffmpeg`、ADB 和新装的 QA 包。工具以包身份和 SHA 限定测试范围，使用 USB WebView 调试监听和本机合成媒体，不发布或播放外部片源；结果文件只留裁剪 UI 与合成视频画面，勿上传全屏/原始设备日志。

**未覆盖**：实际 AutoPlay 策略触发的机型差异、真实线上线路及第三方站点、长时流畅度、真实移动数据或 VPN、正式签名升级。实际 HLS 解码通过不能证明所有线上片源恢复；网页加载从不标为播放成功。
