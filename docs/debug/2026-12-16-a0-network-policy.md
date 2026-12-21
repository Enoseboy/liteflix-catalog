# WP-A0 · 手机和电视的播放网络规则核验

2026-12-16 · Android 2.7.1 · 基线 `6678fa3` · 仅文档与静态检查

## 范围与对照

- PR #2（`1cedf16`）已关闭，未合并。旧分支含 `wifiOnly` 和 Android `ConnectivityManager`，不能用作后续开发基线；旧包的停播验证也不代表现在的验收标准。
- 在干净的主线工作树执行以下命令。第一个命令应无输出且退出码为 1，第二个用于检查关闭操作的调用上下文。

```sh
git grep -niIE 'wi.?fi|ConnectivityManager|TRANSPORT_(CELLULAR|WIFI|ETHERNET|VPN)|NetworkCapabilities|TYPE_(MOBILE|WIFI)|ACCESS_NETWORK_STATE|navigator\.connection|isActiveNetworkMetered' -- app tests
git grep -nE 'closePlayer\(|closeLive\(' -- app/app.js app/live.js
node --test tests/*.test.cjs
```

## 观测与边界

- 第一项无匹配。另查 `navigator.onLine`，仅随附的 hls.js 用它判断请求失败后是否重试，不区分网络类型。
- 第二项在 `app/app.js` 中命中两个函数定义及关闭、返回动作，未发现因断网而主动关闭播放器的调用。
- Node 外层 28 项通过，采集站脚本单独报告内部 15 项通过；`tests/test*.py` 不存在，跳过 Python。
- 不改 App、工作流或线上 JSON，未构建或安装 APK。未做实网、真机、电视测试；下一步须在功能分支验证实际掉线后保留界面、恢复自动重试、换线进度和直播同台重试。
- 2026-12-21 补：上面第一条 grep 现在会命中 `ConnectivityManager` / `ACCESS_NETWORK_STATE`（`MainActivity.java` / `AndroidManifest.xml`）。那是 2.7.6 为了把系统网络可用事件派发成页面 `online` 事件加的回调，**不判断网络类型**，与规则不矛盾；实际“不按网络类型拦截”的判断仍以 `app/` 页面代码为准。真机验收结果见 [2026-12-21-wp-a0-device.md](2026-12-21-wp-a0-device.md)。
