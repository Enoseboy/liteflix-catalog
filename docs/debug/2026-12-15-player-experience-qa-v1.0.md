# 播放体验集成 QA｜v1.0

- 基线：正式主线 `c8157e01e29c60507ae47a37e750ced29e57618b`（2.7.1）；并入 [PR #3 UI](https://github.com/Enoseboy/liteflix-catalog/pull/3) `e5ff835` 和 [PR #4 线路/状态](https://github.com/Enoseboy/liteflix-catalog/pull/4) `1ed18f1` 到独立 `feat/player-experience-qa`，两支原草稿不变。没有修改 main 或发版。
- 合并原则：暗底与中央小按钮保留，只有媒体进度向前、且当前播放器确有画面才确认播放并清除等待；前一线路的回调不污染后一线路。iframe 仍可点击，但加载不等于能播。Service Worker 使用独立 v25 缓存标志。
- 本地回归：`node --check app/app.js`、`node --test tests/*.test.cjs`、`git diff --check`。Node 外层 38/38（其中独立子脚本另报 15/15）；10 项播放状态与线路测试用本地夹具。
- 浏览器复现：`python docs/debug/fixtures/player-loading.py --out <临时目录>`。可用 `--browser <Chromium可执行文件>`。媒体和线路均为夹具；脚本拦截外部请求，按 320/390/844 三种宽度测等待、键盘手势、错误和跨域点击。对照图及 UX 视觉修复见 [v1.0 调试记录](2026-12-15-player-loading-v1.0.md)。
- 真机条件：只并装独立应用 ID 与非生产临时签名、无 OTA 的 CI 包；先核对归档、APK SHA-256 和签名。只播自制素材，不动正式包、前一轮 QA 包、设备网络或线上 JSON。需要真机得出结果后另外记录，不能以桌面夹具替代；第三方线路或长时间播放仍须单独验证。