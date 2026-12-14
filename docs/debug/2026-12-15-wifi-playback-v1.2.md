# 仅 Wi-Fi 播放｜真机 Debug 记录 v1.2

- 日期：2026-12-15（UTC+8）。设计目标是限制在线播放，不是系统流量防火墙。
- 代码基线：[3a70809](https://github.com/Enoseboy/liteflix-catalog/commit/3a70809ea9dec03084abb11c7e2d04d48cb1cc56)／[PR #2](https://github.com/Enoseboy/liteflix-catalog/pull/2)。本轮无正式发版。
- [隔离 CI 定义](https://github.com/Enoseboy/liteflix-catalog/blob/c37822c08ae1bc91c6aac6cad062c973f505ce30/.github/workflows/wifi-qa.yml)／[成功运行 49328024616](https://github.com/Enoseboy/liteflix-catalog/actions/runs/49328024616)。`qa/wifi-only-playback` 专用，固定检出上述功能提交，只上传保留一天的测试产物，不写 Release、APK 更新清单或主分支。旧产物过期后，按仓库网页提交工作流的规则重建；不要换成正式签名。
- 版本：`app.liteflix.mobile.wifiqa` / 2.7.1-qa（20701），与正式 2.7.1 并存。临时签名与正式签名不同；不含 APK 更新入口和安装权限。记录的 QA APK SHA-256：`a15931f285221dcbd888f777184d47ae2f387e7b67d9ac8fde1e33341915eadd`（只用于上述运行，重新构建会变）。
- 实测环境：Android API 36、WebView 143.0.7499.192。素材是本机生成的 38 秒（直播）、14 秒（点播/模拟缓存）HLS 彩条，640×360／25 fps，无音轨，不访问第三方视频源。下表的秒数是采样时播放器进度，不是首帧耗时或长时间稳定性指标。

## 证据

| 用例 | 观测 | 结果 |
| --- | --- | --- |
| 安装、默认值和持久化 | 正常并排安装；首次开关关闭，打开后重启 App 仍为开 | 真机通过 |
| Wi-Fi 直播 | 原生桥返回 true；HLS 命中测试清单，视频 640×360、进度 3.204 s、readyState 4 | 真机播放通过，媒体为合成夹具 |
| 已播放时真实断 Wi-Fi | 原生桥返回 false 后再等约 1.3 s 采样：直播层关闭、视频 paused、readyState 0；提示“Wi‑Fi 已断开，已停止在线播放” | 真机通过；不是精确停播延迟 |
| 无 Wi-Fi 时选直播 | 入口拦截、提示连接 Wi-Fi，不打开播放器；HLS 清单请求未增加 | 真机通过，移动数据始终关闭 |
| Wi-Fi 点播 | 夹具解析到同一测试域，视频进度 2.896 s | 真机解码通过、片源为夹具 |
| 非 Wi-Fi 的点播 | 模拟网络检测返回 false 后点播层关闭；再点起播时解析器调用数 1→1 | 真机 App 逻辑通过，网络状态为模拟 |
| 模拟缓存与关闭开关 | 模拟无 Wi-Fi 时，模拟缓存从离线入口播放 2.845 s；关闭开关后合成点播播放 2.568 s | 真机 App 路径通过，未验证真实缓存落盘及断网磁盘重读 |

故障记录：锁屏时首次正常安装返回 `INSTALL_FAILED_USER_RESTRICTED`，不能判断是拒绝还是超时；解锁后重新正常安装成功。前后核对正式包哈希不变；测试后恢复 Wi-Fi（原生桥再次为 true），移动数据保持关闭，QA 开关复原为关闭，退出 QA，拆除临时调试转发。未改变 VPN，未启动第三方播放，未卸载或清理正式数据。

## 安全复现

1. 在仓库根目录用 Node 24 跑 `node --test tests/*.test.cjs`。本轮通过；Node 报告外层 34 项，其中一个子脚本内部为 15/15，不把外层数量和内部数量重复相加。相关网络和播放器释放用例在 `tests/wifi-playback.test.cjs`。
2. 从隔离 CI 取测试包，用 `apksigner verify --print-certs`、`aapt dump badging` 校验。核对 SHA-256、独立包名/版本/签名、无 `REQUEST_INSTALL_PACKAGES`。仅操作已授权的测试设备，使用 `adb -s <测试设备> install <已校验的QA包>` 正常并装，不覆盖正式 App，不绕过安装确认。
3. 用 FFmpeg 本地生成数据：`ffmpeg -f lavfi -i testsrc2=size=640x360:rate=25 -t 38 -an -c:v libx264 -pix_fmt yuv420p -g 50 -sc_threshold 0 -hls_time 2 -hls_playlist_type vod index.m3u8`。点播夹具改成 14 秒。仅通过本机转发连接 QA 包进程的 WebView 调试口（参考 `tools/cdp.py`）；拦截专用的虚拟测试域请求并在调试会话中返回生成的清单和分片，不部署公共代理。直播只替换频道列表，点播只替换媒体解析，离线只夹具化缓存清单和测试媒体。模拟断网阶段只让该 QA 会话的网络检测返回 false，不替换门禁、播放器或计时器本身。
4. 沿“我的 → 播放与网络设置”验默认值和持久化；打开合成直播，记录网络桥结果和视频状态。只有测试设备无相关传输且具备恢复手段时，才短暂断 Wi-Fi，并观察提示、播放器关闭、重试无新增清单请求；随后立即恢复并确认原生 Wi-Fi。不要为补测擅自开启蜂窝数据、切 VPN、清数据或动正式版。只记录脱敏的观测和清单请求计数，测试后恢复设置和移除 QA 调试连接。

## 下一轮优先：播放体验

先用本地可控双线路夹具建立基线：多次冷起播的首帧时间、缓冲次数与时长、断流至换线恢复时间、续播进度偏差；区分点播与直播。先用正常、延迟、失败三类回放定位瓶颈，再改动并对比同条件结果。另补网页线路的断网退出、授权的真实缓存下载和断网读取、授权内容的长播与拖动。Wi-Fi 转蜂窝、VPN、Android 8/9 要等有获准的设备和网络后再做。未测项目不等于已发现问题。
