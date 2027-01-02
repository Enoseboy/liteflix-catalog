## 2027-01-02 | v2 候选审查与多档 HLS 抽测（未发版）

- scripts/review_feeds.py + tvbox_repos.json 独立输出待审列表。6 个配置快照和 11 个种子去重 51 条，42 条新候选，未上线。
- scripts/authorized_pipeline.py、tests/test_uhd.py 增加多档抽样、单档异常隔离及合成 2160p 解码测试。超过四档保持 pending。运行 python -m unittest discover -s tests 和 node --test tests/*.test.cjs。未测设备。

## 2027-01-02 | 授权资源持续发现 v1（独立候选分支，未发版）

- 新增 scripts/authorized_pipeline.py、config/authorized_upstreams.json、专项测试、owner 工作流模板与执行证据；保留现有 CLI 和客户端 JSON，不变更 app 或正式目录。
- 原 Node 208/208、新 Python 专项 18/18；离线 dry-run、四文件 SHA256 校验、暂存回滚通过。授权批准为空，未做外网/真机验证。
- 下一步 owner 审批资源及部署模板；详见 docs/AUTHORIZED_SOURCE_PIPELINE.md。

## 2026-12-30 | PR #32 离线片源验证修订 v1.2（跟进 #6）

- `tools/source_verification_shadow.py` 在目录失败时仍核对样本 ID，缺少可核对的 ID 时保留未验证状态。清单超时优先于 HTTP 200，异常变体 URI 只判交付失败，拖动和恢复观察缺失与明确失败分开处理。
- `tests/test_source_verification_shadow.py` 新增 5 项回归。同步主分支前（5d180e7）Python 23/23、Node 126/126。
- 同步 main（0814fa3）后，在 955ad93 重新执行全量离线回归。Python 3.14.3 运行 `python -B -m unittest discover -s tests -p '*test*.py'` 通过 23/23（含专项 16 项），Node 25.9.0 运行 `node --test tests/*.test.cjs` 通过 208/208，无跳过。
- 另测 `tools/qa/curated-progressive`。Python 预检 15/15、Node 状态测试 3/3、JDK 21 协议检查 33/33、路由集成断言 22/22。使用测试替身模拟上游，未做真机或外网验收。应用版本未变。

## 2026-12-30 | v1.23 源匹配修正与独立真机候选

- `app/mac-source.js`：在线同站条目先按原站 vod_id 取详情，并核对片名和年份；名称回退在单站时限内最多补取前五条，跳过没有播放组的候选。没有修改 `sources.json`、`live.json` 或正式签名配置。
- 新增 `tests/source-match-v123.test.cjs` 六项与 `tests/vod-buffer-start.test.cjs` 三项。正式配置副本 `node --test tests/*.test.cjs` 208/208 通过；脱敏 dev 副本的历史五项 `.invalid` 断言仍失败。
- 隔离包 `app.liteflix.mobile.standalone` 2.8.1-standalone / 20812 安装在 8f771bdd；金鹰同站 ID 解析成功，公开合成静音 HLS 6 秒播完、144 帧、0 丢帧。第三方源缓冲或长期吞吐未由本修正证明改善。详见 `evidence/v1.23`。

## 2026-12-21 | 2.7.8 真机验代理 + live 121→131（kaiduan11 → kaiduan12）

- 代理（2.7.8）真机：页面 `fetch('/__proxy?u=…')` 取 http m3u8 → 200 且 m3u8 内地址已改写为 `https://appassets.androidplatform.net/__proxy?u=…`；经代理取分片 5.2MB TS（首字节 0x47，mime video/mp2t）。https 上游直接走（不经代理）。
- live.json（PR #27 / #28）：iptv-org 中国清单实测 → +17 台（10 个 http 走代理 + 7 个新 https），另给 湖南卫视 / 内蒙古卫视 挂直链 → 真机逐个点开 19 个：**11 通过 / 8 失败**。
  - 通过：康巴卫视、赤峰新闻综合、楚雄新闻综合、四平新闻综合、通化新闻综合、吉林市新闻综合、吉林生活频道、吉林影视、吉林乡村频道、TV BRICS 中文、内蒙古卫视（NNTV 854×641 截图确认）。
  - 失败（HEVC-in-TS，hls.js `Unsupported HEVC in M2TS found`）：海峡卫视、厦门卫视、福建少儿频道、潮州公共频道、贵州卫视 4K、湖南卫视；失败（https 无 ACAO，fetch 被 CORS 拦）：宜昌三峡综合、宜昌旅游生活 → 移除，湖南卫视退回仅官网。
- 最终 live 131 台（83 站内 / 48 仅官网），version `2026.12.21-kaiduan12`；手机已刷新确认 131/83。
- 又测 fanmingming index.m3u（91 http，只 1 条可用）/ itv.m3u（189 http 全 403）→ 新增浙江卫视官方直链 `http://ali-m-l.cztv.com/channels/lantian/channel001/1080p.m3u8`（走代理，保留官网兜底）→ `kaiduan13`，131 台（84 站内 / 47 仅官网），真机 1920×1080 出画。
- 注：同一小时内 `LiteFlixLive.refresh(true)` 可能拿到 WebView HTTP 缓存的旧 live.json（bucket 是小时级）；真机测试时直接写入 localStorage 缓存绕过。
- 另：2.7.6 真机复测片头早期（切第 2 集 t=0.18s 断网 → 停在 14.79s）：**不误换线**、恢复后自动续播 14.68s。

## 2026-12-21 | 2.7.8：代理的 http 上游改原始 Socket（HttpURLConnection 也被明文策略拦）

- 2.7.7 真机测：https 上游经 `/__proxy` 返回 200（m3u8 改写正常），但所有 http 上游都是 502。原因：`usesCleartextTraffic=false` 不只拦 WebView，也拦原生 `HttpURLConnection`。
- 改：`MainActivity.java` 新增 `fetchRawHttp`（原始 `Socket` 发 HTTP/1.1 GET，处理重定向、Content-Length、chunked、上限 32MB）与 `fetchHttps`（仍用 HttpURLConnection）；`serveProxy` 按协议分流。不放开全局明文、不动清单权限。
- 校验：`javac -source 8 -target 8` 编译通过；`node --test` 126/126。

## 2026-12-21 | 2.7.7：App 内本地代理（/__proxy）—— 解锁 http 明文直播/点播源

- 安卓壳：`MainActivity.java` 新增 `serveProxy`，页面请求 `https://appassets.androidplatform.net/__proxy?u=<上游地址>` → `shouldInterceptRequest` 用原生 HttpURLConnection 去取（可 http 明文、跟重定向、支持 Range），m3u8 里的子清单/分片/密钥 URI 改写为同样的代理地址；页面仍为 https 同源，不改 `usesCleartextTraffic`、不用 127.0.0.1 服务。
- 页面：`app.js` 加 `throughProxy(url)`（仅 `http://` 走代理），直播 `playLive` 与点播 `mountDirect` 的 hls.loadSource / v.src 都接入；`live.js` 的 `usable()` 放宽为 http/https（`page` 仍只收 https）。
- 测试：新增 `tests/live-http-proxy.test.cjs`；`live-catalog-fallback` 的“不可用缓存”样例改用 `rtp://`；`live-startup-phases` 切片包含 `throughProxy` → `node --test` 126/126。
- 校验：`javac -source 8 -target 8 -cp android.jar` 编译通过。发 2.7.7，真机验代理后另提 live.json 加 http/新 https 源。

## 2026-12-21 | 2.7.6：WebView 收不到 online 事件 → 原生 NetworkCallback 派发

- 2.7.5 真机复查：Android WebView 里 `navigator.onLine` 恒为 true，`online`/`offline` 事件从不触发（同时 `dumpsys connectivity` 默认网络确为 none → 119）。所有基于 `online` 的重试（点播/直播）在真机都是死代码；上一测直播的“自动重连”实际是 `exhausted` 的 20 秒定时重试。
- 另记：只关 Wi‑Fi 不关飞行模式时手机会切蜂窝，`navigator.onLine` 仍 true（不算断网）。
- 修：`MainActivity.java` 注册 `ConnectivityManager.NetworkCallback`，`onAvailable` 时 `evaluateJavascript("window.dispatchEvent(new Event('online'))")`（不区分网络类型，只作重试信号）；`onDestroy` 注销；`AndroidManifest.xml` 加 `ACCESS_NETWORK_STATE`。
- 校验：`javac -source 8 -target 8 -cp android.jar` 编译通过；清单 XML 合法；`node --test` 124/124。已发 2.7.6 并真机复验：点播断网→blocked→恢复后收到 online → 自动重试并续播（停点 295.7s → 295.6s，1920×1080）；直播恢复后立即重连出画 1280×720。

## 2026-12-21 | WP-A0 待验真机：断网保留 ✅ / 直播联网重试 ✅ / 点播联网不重试则修（2.7.5）

- 真机（2.7.4，小米 14 Pro，`svc wifi disable/enable`）验 WP-A0 待验项，详 [debug/2026-12-21-wp-a0-device.md](debug/2026-12-21-wp-a0-device.md)：点播断网保留播放器（「当前线路播放失败，可继续等、重试或手动换线」）✅；手动重试续播到停点附近（986.3s / 停 988.5s）✅；直播断网→「直播中断，将重试当前台（2/5/10 秒）」→「本频道暂无可用线路…」✅，恢复联网后自动重连（当时当成 `online`，实为 20 秒定时重试，见上条）。
- **修**：点播在 `blocked` 态（`autoFallback:false`，线路播放失败/启动超时）收到 `online` 不重试，与 AGENTS.md「恢复联网后自动重试」不符。`app/playback-recovery.js` 的 `online()` 增加 `blocked && attempt` → `begin(attempt.line,'online')`：只重试当前线路、不自动换线，带已确认进度 checkpoint。
- 测试：`tests/vod-manual-buffer.test.cjs` 改为「联网只重试当前线路且带 checkpoint，绝不换线」；`node --test` 124/124。
- 发版：推 `app/**` 触发 release → 2.7.5；真机复验待做（断网→恢复后无需手动点重试即自动续播）。
- 备查：第一次复现时手动点「重试当前线路」落在 79.5s（停点 364.4s），第二次复现正确（986.3s），未再复现。

## 2026-12-20 | 直播候选补扫收尾 + WP-A0 网络规则归档

- 补扫剩下的 4 个 https 候选：`event.pull.hebtv.com/jishi/cp1|cp2.m3u8`（挂 CCTV-13/14 名）手机能出画 1920×1080 但画面是 TVU 测试卡（Source: XMT_T05 / HB_TVU02）→ PR #20 加入试、PR #21 回退，version → 2026.12.20-kaiduan10，live 121 台（72 站内 / 49 仅官网）；`p2.bdstatic.com` 的 CCTV-2 推流 404；`streamlock` 的人间卫视手机 fetch 卡死超时。三条已记进 TODO 别再收。
- 归档 2026-12-16 WP-A0 的播放网络规则到 main（`docs/AGENTS.md` + `docs/debug/2026-12-16-a0-network-policy.md`，取自未合并的 PR #10）：蜂窝/Wi-Fi/VPN/有线都允许播放，不做仅 WiFi 开关；删掉 TODO 里与规则冲突的「仅 WiFi 播放开关」条目。
- tests 124/124。

## 2026-12-20 | 真机抽验第三批新频道：苏州新闻综合 1080p、海宁 720p 通过；hebyun 三台与雅安失败移出

- 通过：苏州新闻综合 1920×1080；海宁新闻综合 1280×720。
- 失败移出：双滦新闻频道 / 平泉影视频道 / 涉县新闻综合（jwcdnqx.hebyun.com.cn 手机 fetch 返回 HTML 非 m3u8）；雅安新闻综合（play.yunxya.com 返回 403 JSON）。
- live.json 125 → 121 台（72 站内线路 / 49 仅官网），version → 2026.12.20-kaiduan8；tests 124/124。

## 2026-12-20 | 真机抽验第二批新频道：CGTN Documentary 1080p、太谷 1024×768、张掖 1080p 通过；河北农民/泸县失败移出

- 通过：CGTN Documentary 1920×1080；太谷新闻综合 1024×768；张掖新闻综合 1920×1080（首测 6 秒未出画是慢，12 秒后正常）。
- 失败移出：河北农民（jwcdnqx.hebyun.com.cn 手机 fetch 返回 HTML 不是 m3u8）；泸县新闻综合（m3u8channel.ganzitv.com 手机 cors fetch 报 Failed to fetch）。
- live.json 127 → 125 台（76 站内线路 / 49 仅官网），version → 2026.12.20-kaiduan7；tests 124/124。

## 2026-12-20 | 真机抽验新频道：苏州4K 3840×2160、延边卫视 1080p 通过；广西国际真机 CORS 失败移出

- 真机点 苏州4K → 3840×2160 出画；延边卫视 → 1920×1080 出画；CGTN Global Biz → 1920×1080（本轮前抽验）；东方卫视4K → 1920×1080。
- 广西国际（hlscdn.liangtv.cn）：手机 no-cors 能连、cors fetch 报 Failed to fetch（PC curl 却带 ACAO *），真机 20 秒后「暂无可用线路」→ 从 live.json 移除，version → 2026.12.20-kaiduan6；live 128 → 127 台（78 站内线路 / 49 仅官网）。
- 其余新增频道待每日测活/后续抽验。

## 2026-12-20 | 直播扩充：+16 台（4K / 国际 / 地方台），来自公开 TVBox 清单实测

- 从 Lightconer/TVBox-Sources 2026-12-20 清单筛出 38 个未收录 https 候选，实测（CORS + 首分片 PMT 视频轨）通过 26 个；挑 16 个加入 live.json：东方卫视4K、苏州4K、CGTN Global Biz、CGTN Documentary、延边卫视、广西国际、河北农民、双滦新闻频道、平泉影视频道、涉县新闻综合、张掖新闻综合、苏州新闻综合、海宁新闻综合、泸县新闻综合、雅安新闻综合、太谷新闻综合（跳过可疑的 CCTV-2/13/14 与重复的 CGTN纪录）。
- live.json → 128 台（79 站内线路 / 49 仅官网），version 2026.12.20-kaiduan5；tests 124/124。仅数据改动，不触发发版。

## 2026-12-20 | 三沙卫视改直连（官网页面 404 → 实测官方流）；CCTV-9 官网已补

- 2.7.4 真机验证：CCTV-9 纪录 / 三沙卫视（仅官网）出现；点三沙卫视 → 浏览器打开 hnntv.cn 页面 → 404（开端给的页面已失效）。
- 改：三沙卫视 用官方直连 https://livessws.hnntv.cn/live/ssws_260111hnntv.m3u8（200 + CORS * + 分片 H.264+AAC 实测），去掉 page；live.json → 112 台（63 站内线路 / 49 仅官网），version 2026.12.20-kaiduan4。
- 保留 hnntv.cn 白名单（以后有可用页面仍可用）；tests 124/124。PR #15 已合入 main：live.json 改动不触发发版（release 只在 app/** 改动时触发），数据即时生效；最新 APK 仍 2.7.4。
- 2.7.4 真机刷新清单：112 台（63 站内线路 / 49 仅官网）；三沙卫视（站内线路）1280×720 正常出画（currentTime 1.3→11.4s）。

## 2026-12-20 | 直播补齐：CCTV-9 纪录（官网）、三沙卫视（官网 + 白名单 hnntv.cn）

- 手动触发 probe-lists 验证：真实流水线里 gddyrs 保留（kind 还在，没被搬进养源池）；面包台连续 7 天 404 进养源池（live 111 → 110）；新增 fail 6 台（上虞1新闻综合、上虞經濟文化、余姚姚江文化、新昌新聞綜合、萧山新闻综合、江苏公共·新闻 各 1 次）。
- live.json：补回 CCTV-9 纪录（仅官网 https://tv.cctv.com/live/cctvjilu/）、新增 三沙卫视（仅官网 https://www.hnntv.cn/web_code/channel/sanshaTv.html）→ 112 台（62 站内线路 / 50 仅官网）；version → 2026.12.20-kaiduan3。
- app/android/.../MainActivity.java：EXT_HOSTS 白名单加 hnntv.cn；tests/live-official-page.test.cjs 新增断言：live.json 里所有 page 域名必须在白名单里。
- 验证：node --test tests/*.test.cjs 124/124。走 PR 发 2.7.4。

## 2026-12-20 | 直播直连台真机复验：CCTV-7 avc1 约束位兼容 + 3 个纯音频“卫视直连”改回官网

- 2.7.2 真机（小米 14 Pro / Android 17）复验：111 台列表与筛选正常（站内线路 66 / 仅官网 45），9 家片源含 gddyrs 搜索与解析正常，CGTN英语 1920×1080 正常出画。
- 发现 1：CCTV-7 直连（ldocctv…myqcloud）在 WebView 里 hls.js 报 bufferAddCodecError —— SPS 约束位给出 avc1.640228，MediaSource.isTypeSupported=false；约束位归零成 avc1.640028 后可建 SourceBuffer 并出画（真机 1280×720）。修复：app/app.js 顶部 `installMediaSourceCodecCompat` 包装 addSourceBuffer/isTypeSupported，只在原串不支持时重试归零版本；新增 tests/media-source-codec-compat.test.cjs。
- 发现 2：12-17 交付里的 吉林卫视 / 海南卫视 / 内蒙古卫视 直连（satellitepull.cnr.cn）分片 PMT 只有 0x0f（AAC 音频）没有视频轨 → 出不了画面。live.json 去掉这 3 条的 url 保留 page（变回 仅官网）；version → 2026.12.20-kaiduan2；站内线路 66 → 63。
- 验证：node --test tests/*.test.cjs 123/123。已走 PR #13 合入 main 并自动发 2.7.3（release workflow success）。
- 2.7.3 真机复验（小米 14 Pro / Android 17）：刷新清单后 站内线路 63 / 仅官网 48；CCTV-7 直连 1280×720 连续播放 73.8s；CGTN英语 1920×1080 正常；搜索 9 家片源（含人生）→ 选“人生”→ 第1集 1080×608 正常出画。
- 全量巡检 63 条站内线路首分片 PMT：59 条有视频轨（H.264+AAC）；4 条暂不通：广州综合 403、江苏公共·新闻 超时、面包台 404、CCTV+ 1 404（留给每日测活/养源池处理）。
- 发布链路：PR #12（A17–A27 + 开端数据）→ 2.7.2；PR #13（avc1 兼容 + 音频直连改官网）→ 2.7.3；两次 release workflow 均 success，APK 签名指纹 1ca02f6a… 与仓库记录一致。

## 2026-12-20 | 接入开端数据：直播 +33 台，人生（gddyrs）第 9 家直连片源

- 合并 2026-12-17 开端系列逆向交付（仓库此前未提交）：`live.json` 80 → 113 台（补 CCTV-7/8/10/11/12/14/15/16/17 与 24 家卫视；CCTV-7、吉林卫视、海南卫视、内蒙古卫视 4 台带站内直连并保留官网 `page`）；`sources.json` 新增 `gddyrs`（人生，`kind:'gddyrs'`）；`app/mac-source.js` 加 gddyrs 适配（搜索 `/api/video_list`、详情 `/api/video`，`/api/m3u8` 线路放行）；新增 `tests/kaiduan-source.test.cjs`（4 断言）。
- 验证：`node --test tests/*.test.cjs` 120/120（基线 119 + kaiduan 文件）；2026-12-20 复测 4 条直连清单 200 + CORS、gddyrs 搜索 200 + CORS。未发版、未改 main；联网真机与发版负责人确认后再说。
- 留给下一位的坑：`live.json` 原有「浙江国际」重名两条，不是本次引入；旧包会把 `gddyrs` 当苹果CMS接口空跑一次（失败静默忽略），上线顺序建议先发带 `mac-source.js` 的包，再改远端 `sources.json`。
- 同日发现并修一个隐患：`scripts/probe_sources.py` 会把非苹果CMS的 `kind:'gddyrs'` 也拿 `/api.php/provide/vod` 去测（HTTP 404），连续 3 天就会把它搬进养源池——等于每日 workflow 自动把人生源从 `sources.json` 删掉。已改为：`kind` 非空且不是 `cms` 的源直接保留跳过测活，写回时保住 `kind` 字段；新增 `tests/probe_sources_kind_test.py`（离线）。

## 2026-12-19 | A27 R2 QA 打包预检（不是新版本）

- `tools/qa/curated-progressive/prepare.py` 锁定普通 QA 20772；用已记录的真机回读 APK SHA-256 校验参考件，然后对输入和复制后的 17 个资源逐项核路径与字节。版本缺失、资源缺失/多出/被改、参考件不符都拒绝；复制后发现不一致会清理本次草稿。
- 回归与用法：`tools/qa/curated-progressive/test_prepare.py`、`tools/qa/curated-progressive/README.md`。普通 Node 119/119；15 项离线预检用合成 ZIP，不含真实 APK。未构建签名包、未装手机、未发布。原 A27 同签覆盖与实际播放验收仍需独立检查。

## 2026-12-19 | A27 手机直播起播提示、横屏首页导航

- 119/119；同签小米普通包 20772 覆盖回读，真实触屏横屏首页→直播→CCTV-1 提示留在 App 通过。[文件、复现、测试边界及首版验收失败记录](debug/2026-12-19-phone-a27-live-start.md)。未改 main 和线上清单。

## 2026-12-19 | A26 普通包补测：纪录频道和英语备选入口

- 当前真实目录普通包补测，不是新 App 版本。纪录频道完成15分钟以上观察；英语另一入口仅做短时间起播检查。新增不注入媒体、不操控手机的普通包复测脚本，通过5项边界测试及真实小米短测。[数据、范围及不可推断项](debug/2026-12-19-phone-a26-real-live.md)。

## 2026-12-19 | A26 普通包实际网络复核：CGTN 英语

- 小米非计费Wi-Fi观测 918.0 秒，38/38 次处于出画播放态；另有37/37个不同画面摘要。未改写网络或触碰 main。[实测口径与边界](debug/2026-12-19-phone-a26-real-cgtn.md)。

## 2026-12-19 | a26 按站内线路和仅官网筛选直播

- 小米真机混合分类分别定位站内和官网频道、官网弹层留在App、零条站内线路提示、按分类统计且双入口不重复。是否有站内地址不代表实际可播，独立无拦截实播测试另报。 修改：app/app.js, app/sw.js, app/index.html, tests/live-entry-types.test.cjs。116 项回归，小米受控真机、普通包 20768 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a26-device.md)。未发正式版。

## 2026-12-19 | a25 异常重连不替换为其他节目

- 小米前台真机在受控HLS故障事件下按实际2/5/10秒重试；无同台备线时保留台名并可主动换台，有同名同组、同官方页的不同线路时才自动切该备线，不会误切体育或同名不同官网。本项验收路由与操作，不是商业直播解码验收。 修改：app/app.js, app/sw.js, tests/live-recovery-identity.test.cjs。114 项回归，小米受控真机、普通包 20766 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a25-device.md)。未发正式版。

## 2026-12-19 | a24 直播目录可手动重试且反馈独立于播放

- 小米真机：本机缓存不触网；三节点失败后保留旧台并给出重试，手动三次连击只发一次，回包后显示新台并清除忙碌状态。目录更新不代表媒体已播放。 修改：app/app.js, app/sw.js, app/index.html, tests/live-refresh-action.test.cjs。112 项回归，小米受控真机、普通包 20764 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a24-device.md)。未发正式版。

## 2026-12-19 | a23 直播目录超时切镜像与请求合并

- 小米真机连续三次进入直播，在途请求只有一条；保留旧频道，首镜像响应头发完后停滞，在约8秒终止并从下一镜像自动刷新。本次为受控网络、非广播正片验收。 修改：app/live.js, app/sw.js, tests/live-network-lifecycle.test.cjs。110 项回归，小米受控真机、普通包 20762 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a23-device.md)。未发正式版。

## 2026-12-19 | a22 实时移除的直播分类自动恢复

- 用小米真机触控验证首页及播放器选台：分类下线自动回全部、显示全部四条；存续分类保持选中。四案均使用受控目录，非广播正片验收。 修改：app/app.js, app/sw.js, tests/live-group-reset.test.cjs。108 项回归，小米受控真机、普通包 20760 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a22-device.md)。未发正式版。

## 2026-12-19 | a21 直播首帧前允许手动暂停

- 拦住自制 HLS 清单，用户在零帧点暂停；放行后真机已缓冲解码但时间仍为零，直到用户点播放后 1080p 才前进。未改变系统锁屏或清理数据。 修改：app/app.js, app/sw.js, tests/live-start-hold.test.cjs。106 项回归，小米受控真机、普通包 20758 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a21-device.md)。未发正式版。

## 2026-12-19 | a20 直播状态按解码进度显示

- 未出画不标正在播。小米自制 HLS 首分片截留时 0 帧；真正解码 1920×1080 后显示正在播，暂停及继续状态也与实际媒体进度一致。仅合成样片，不是线上节目。 修改：app/app.js, app/sw.js, tests/live-stage-badge.test.cjs。103 项回归，小米受控真机、普通包 20756 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a20-device.md)。未发正式版。

## 2026-12-19 | a19 直播列表更新不串台

- 播放器按频道身份定位而非旧序号；列表前插或删除频道不会把别的频道标作当前台，过期面板选台仍按实际点击目标。四个真机案例用了模拟目录及截留的媒体请求，未播放在线节目。 修改：app/app.js, app/sw.js, tests/live-stable-station.test.cjs。101 项回归，小米受控真机、普通包 20754 原位覆盖回读和冷启动触屏通过。[记录](debug/2026-12-19-phone-a19-device.md)。未发正式版。

## 2026-12-19 | 手机 A18 直播清单刷新保留当前位置

- app/app.js、app/sw.js、tests/live-refresh-focus.test.cjs。小米四种模拟清单变化不抢焦点和滚动位置；普通包 20752 原位覆盖、回读、实际触屏通过。98 项回归。[真机记录](debug/2026-12-19-phone-a18-device.md)。未验证线上直播。

## 2026-12-19 | 手机 A17 直播目录兜底已过小米真机

- 空缓存、坏缓存时点 CCTV-1 均先在 App 内提示；仅手动打开才切浏览器。普通 QA 20750 同签名覆盖，冷启动触屏复测通过。真实央视站内流未验证，未发版。记录见 [A17 实机](debug/2026-12-19-phone-a17-device.md)。

## 2026-12-18 | 手机直播清单冷启动一致性（A16 后候选，未真机、未发版）

- `app/live.js`：内置 CCTV-1 与根目录 `live.json` 对齐为仅官网，清单不可用也不选用旧的未验证直连。坏缓存清洗后没有频道则显示内置目录并重试清单；刷新后无法写入存储时，本次会话仍使用有效新清单。其他内置台的地址及远程清单未改；不新增片源、不代替央视站内直播。
- `app/sw.js`：网页版壳缓存升一版，避免缓存旧脚本。
- 验证：A16 基线 91/91；`tests/live-catalog-fallback.test.cjs` 4 项先 3 失败 1 通过，修复后全库 95/95。离线 Chromium 159（393×851、触屏模拟）两种场景从首页进入直播页：无缓存、全部缓存行不合法。频道显示“仅官网”；初次点击与取消不触发外跳，明确点打开才产生官网打开请求。浏览器拦截全部外部网络，未打开真实官网或断言音视频播放。
- 下一步：在已授权小米 QA 包中重复两条路径，核对覆盖安装与 native 外跳确认；不清除正式 App 数据。仅到此时才能判下一轮实测通过。

## 2026-12-18 | A16 点播线路刷新保持键盘焦点

- `app/app.js` 只在原焦点属于线路列表时按按钮动作与线路 ID 恢复焦点；不滚动、不抢播放器其他控件焦点。新增 `tests/vod-source-focus.test.cjs`。
- 91 项 Node 通过；小米自制 1080p：首帧前聚焦 A，确认为正在播放并重绘后仍聚焦 A。焦点移到播放器按钮后，注入同线错误，线路区不抢回来。
- 普通 QA 20747 已原位覆盖，SHA256 54b8c2d80c5a8ab6c2d61a5bc479963fc640009aecf1f70912430b0ceaf23852；仅开发分支，未发版，未验线上片源或 TalkBack。

## 2026-12-18 | 手机版 A15 点播线路状态

- `app/app.js` 独立实现线路状态文字，区分待解析、无匹配、匹配待播、待确认播放、已确认播放和播放失败。网页入口单列「网页播放」。只有本次会话确认视频帧与播放进度后才显示已确认；错误清掉已确认状态。没有新增来源或接口。
- `tests/vod-source-labels.test.cjs` 覆盖匹配、未确认、确认与失败；Node 90/90。小米隔离测试使用自制 1080p HLS：首分片截留时未标确认；13 帧、0.609 秒时显示已确认；注入同线终止型错误后显示播放失败。
- 同包覆盖普通 QA 20744，安装 SHA256 0366226b3fcd964dca111774b60e1a82f58a0f6cea1cf7a43bde979efa0320db。线上片源和电视未验收；不动 main，不发正式版。

## 2026-12-18 | A14 片尾定位不提前标记结束

- 进度条、End 键和横滑定位统一限制最远落点，保留最后一小段；自然播完仍标记结束。
- 小米真机自制 1080p：48 秒样片，End 和进度条最右端都定位到约 47.5 秒；暂停时未结束，继续播放至约 48 秒才触发 ended。89 项 Node 通过。
- 同包覆盖普通 QA 20741，SHA256 bd234f531801fa339bd746d5ee76fdd6c1e41f636c56dc6c32afdab3437820c4。十轮都在小米测试机有独立验收，线上片源未验，未发正式版。

## 2026-12-18 | A13 无效会话不改点播进度

- 缓冲未就绪、定位断点尚未完成，或线路已失败时，点击、拖拽及键盘定位不会改播放位置。
- 小米真机自制 1080p：正常状态定位至 0.700 秒成功；终止型线路错误后，模拟点击 17 秒及 End，位置仍为 0.700 秒。88 项 Node 通过。
- 已同包覆盖普通 QA 20738，SHA256 2c94eb8a36b4dd4372626734c45ce3a6dae3e24e3f2dde23ad287685da28552d。无正式发版。

## 2026-12-18 | A12 点播失败后停止转圈

- 小米真机自制 1080p：原线自然卡在 3.922 秒（48 帧）；注入终止型线路错误，再投递延迟缓冲事件。状态保持失败，转圈消失且不重启，没有自动换线。
- Node 87/87；普通 QA 20735 同包覆盖，安装 SHA256 7f8b5f1869619ec301bc9b9f094ffaf492317dff536050d7c611871fcc76a657，无正式发版。

## 2026-12-18 | A11 点播「先播放」等待可解码画面

- 点击「先播放」由当前点播会话处理；跳过默认缓冲时长，但不跳过首帧和断点定位。会话换掉后不执行旧请求。缓冲后继续看的按钮仍保留。
- Node 86/86。小米真机首次夹具未获得有效判据并原位恢复 A10。复验隔离夹具 20731：截留首分片，点击后未调用播放；释放自制 1080p 首分片后，约 2 秒缓存即同线起播，确认解码 9 帧。
- 已原位覆盖同一普通 QA 20732，安装 SHA256 a5b62ddd6637348aef028ae60bd7221ba964c51685e9a60048f528e5c779394b。线上片源未测，无正式发版。

## 2026-12-18 | 手机版 A10：起播与断点未就绪时保护播放手势

- 变更：`app/app.js`、`tests/vod-control-startup.test.cjs`。播放按钮与双击不再绕过点播的起播缓冲或断点定位；终止/卸载后的播放器不响应旧播放控件。“先播放”仍从原有单独入口触发；不改直播、离线播放入口或源清单。
- 验证：Node 84/84；小米真机使用隔离测试 Activity 与自制 1920×1080 HLS，截留首分片，向实际 WebView 投递按钮与双击事件，检查加载中 `play()` 调用为 0。释放分片后双击停于 0.873 秒（15 帧），再次双击在原线路续到 1.470 秒（23 帧）。不是线上片源验收。
- 安装：同一 QA 应用覆盖，测试包 20725 完成后恢复不含夹具的普通 QA 20726；已校验手机安装 SHA256 `1d4f1e30da7985a6699e1c92fd349ae0762713c865d1bcceb89641fd6a8257b5`。未动 main、正式签名和发版。

## 2026-12-18｜A9 点播连续缓存条 · 第 5/10 轮（开发分支）
- 改动：app/app.js 只画播放头之后的连续缓存，并在 seek 开始立即重绘；tests/vod-buffer-progress.test.cjs 增加四项回归。
- 验证：小米隔离包 20719 初测复现旧缓存条停在 11.7174%，当时已跳到 15 秒且前向为零；修复后 20722 真机 1080p，跳到未缓存的 15 秒时显示 0%，片段放行后同线路起播到 15.739599 秒，帧数由 34 增至 50，缓存条重新出现。
- 共 80 项 Node 测试通过。普通 QA 20723 同包名同签名覆盖并读回 SHA-256 d14f92852113836c9e30fdcd01fa8c72471a6012a4eca891a505b9b432c83401；未使用真实在线片源，不动 main 或正式发布。隔离播放窗在前台时保持亮屏，不修改系统锁屏设置。

## 2026-12-18｜A8 小米真机 16 分钟长播补验
- 验证：1080p 合成 HLS 960 秒播到尾，11,520 帧、0 掉帧；中途暂停并原线路续播，恢复普通 QA 20718。不是新增第 5 轮，未验线上片库。
- 改动：docs/PROGRESS.md、docs/QA_A8_LONGPLAY_20261218.md；没有应用或线上清单改动。
- 证据：[长播实测与边界](QA_A8_LONGPLAY_20261218.md)。

## 2026-12-18 · 2.7.2-a8checkpointqa · 第 4/10 轮（开发分支）

- 改动：`app/app.js` 判定点播线路已失败后，不再让旧视频的异步状态回调或迟到的进度覆盖失败提示和已确认断点；`tests/vod-fatal-retry-ui.test.cjs` 增加回归。
- 验证：76 项 Node 测试通过。小米隔离包 20715 实际解码自制 1920×1080 HLS 并卡在 7.925 秒。注入终止错误、旧播放器跳到未播放 30 秒再送来迟到错误，重试入口仍在；点重试后 A 线从已确认位置恢复，并实际解码到 9.262 秒，未继承 30 秒。
- 已在同包名同签名的普通 QA 20716 覆盖安装并核对 APK 哈希，无新增应用入口。未用线上片库，未合并或发版。

## 2026-12-18 · 2.7.2-a7retryqa · 第 3/10 轮（开发分支）

- 改动：`app/app.js` 的点播缓冲计时器在本线路已判定失败后停止改写状态，保留「重试当前线路」；`tests/vod-fatal-retry-ui.test.cjs` 先复现旧计时器覆盖，再验证新行为。没有更改自动换线策略、直播或片库。
- 验证：75 项 Node 测试通过。Xiaomi 14 Pro 隔离包 20713 实际解码自制 1920×1080 HLS 并卡在 7.916s；在播放器事件层注入 fatal 网络故障，1.7s 后仍显示重试，主动点重试后 QA A 在 8.956s 继续解码。未验证真实外网片库。
- 同包名同签名覆盖为普通 QA 包 20714，APK 哈希与设备读回一致，MainActivity 冷启动；未增应用、未发布或合并。

## 2026-12-18 · 手机版 A6：缓冲状态及时刷新

- app/app.js、app/playback-recovery.js：暂停等缓冲时按视频/HLS 的实际缓冲刷新；满足连续预缓冲目标后显示「缓冲已就绪」，不自动继续或切线。
- 74 项 Node 通过；小米隔离合成 1080p 实测，同线卡顿约 7.92 秒，缓到 20.1 秒显示就绪仍暂停，明确继续后同线推进至 9.02 秒。没测公网片源。
- 同签同 ID 原位覆盖；20712 普通 QA 包不含诊断 Activity/资源，修改的 JS 与验证包和分支字节相同。普通 QA 冷启动通过，正式包未改。

## 2026-12-17 · 手机版 A5：直播官网入口不再自动跳转

- app/app.js、app/index.html：仅官网的频道在 App 内说明暂无可用站内源；取消留在原处，只有明确选择浏览器才外跳。直连频道继续走原播放器，直播清单与点播规则未改。
- tests/live-official-page.test.cjs：先重现旧版点击立即外跳，再覆盖首次点按、取消、明确打开官网以及直连调用；运行 node --test tests/*.test.cjs。
- 小米真机：同包原位升级至 20709，首次安装时间未变且未新增应用；CCTV-1 第一次点按保持 App 前台并显示仅官网提示，取消保留直播列表，仅明确按官网按钮才打开浏览器，返回后回到 LiteFlix。73 项 Node 测试通过，包含直连派发回归。未验证央视站内实播或该版点播长播。
- 隔离测试包沿用同一应用 ID 和 QA 签名覆盖测试，不触发线上 OTA，不改正式包。仅官网不等于已具备央视站内直连。

## 2026-12-17 · 手机版点播手动换线与预缓冲

- `app/app.js`、`app/playback-recovery.js`：点播失败不自动换线，直连预缓冲与主动等待；直播不变。
- Node 回归及验证范围：[本轮记录](debug/2026-12-17-phone-vod-manual-buffer.md)。

# 项目开发与交接进度日志

## 2026-12-17 · A3 缓冲遥测复验（开发分支）

- docs/debug/2026-12-17-phone-a3-pausing.md 及同名 JSON：原 A3 桌面连续恢复 903 秒；d68f351 补丁后 Windows Chrome 实播中途暂停 10 秒未计入缓冲。测试文件删除末尾多余空行，node --test tests/*.test.cjs 64/64。真机长播未测，未发版。

## 2026-12-17 · A3 后续候选 · 缓冲耗时去掉暂停（未发版）

- 修改 app/app.js：遥测 vod-buffering 仅扣除卡顿区间与用户暂停的重叠时间；原有重试、换线、累计判据及等待计时器保持不变。
- 新增 tests/buffering-pause-accounting.test.cjs：覆盖多次等待／暂停／继续、暂停期间退出、拖动跳转以及原 8 秒触发阈值。
- 此候选不包含新版 APK、正式发布或线上资源变更。

## 2026-12-17 · A3 小米隔离播放专项

- 1080p 合成 HLS 自动续播、单击、双击和横滑均通过；线上线路及正式包播放未验。见 docs/debug/2026-12-17-phone-a3-fixture-xiaomi.md。


## 2026-12-17 · A3 二次验收（真机安装及导航已验）

- 验证记录：docs/debug/2026-12-17-phone-a3-second-pass.md。Node 60/60，Chrome 隔离壳 A2→A3 首页回归通过；小米第二次正常安装成功，真机首页、搜索和导航通过；真机播放未测。无 APK、业务代码和线上 JSON 变更。


## 2026-12-17 · 手机 2.7.2 候选 · 片头卡顿恢复（未发版）

- 修复：直连已有确认进度、但媒体位置不到 8 秒时，持续缓冲超过 8 秒也可以触发原有换线流程。8 秒是等待时长，不是播放位置下限。保留暂停、主动跳转、过期回调及跨集保护；不写入未核实的位置。
- 文件：app/app.js、app/sw.js、tests/playback-health.test.cjs、docs/PROGRESS.md、docs/TODO.md。根目录线上 JSON、TV 仓、正式签名与发版流程未改。
- 验证：本分支旧行为先复现 2.25 秒停滞后仍不换线，再回归早期换线、暂停、跳转与自行恢复。实际授权线上线路与真机复验待完成，不做发版结论。


## 2026-12-16 · 2.7.2 手机候选（A2 Touch，未发布）

- 基于 main fbfc405，带入 PR #9 的 A1 修复，并加入 A2 在线恢复、点播和直播手势。保留 main 的源清单、内置片库与线上更新记录。
- 播放器：自有直连点播、缓存和直播统一为单击显隐控件、双击暂停/继续；直播换台使用独立「频道」按钮，手动暂停时不自动重试。网页线路仍由网页处理触控。
- 改动：`app/{app.js,index.html,mac-source.js,sw.js,health.js,playback-resume.js,playback-recovery.js}`、Android 构建清单、Node 测试与验证文档。
- 验证：`node --test tests/*.test.cjs`；合成 HLS 和浏览器触屏验证见 [A2 Touch 验证](debug/2026-12-16-phone-a2-touch-qa.md)。隔离测试包不是正式签名包；待小米真机和授权在线片源验收。不能将合并或创建 v* 标签当作构建测试。


> 2026-12-14 起源码根改为 `app/`。本文件中早期条目写的 `src/xxx` 现在对应 `app/xxx`，`src/android` 对应 `app/android`，`tools/`、`docs/` 路径不变。


> 新条目加在**最上面**。格式见 `AGENTS.md` 第 6 节。

### [2026-12-16] LiteFlix 2.7.2 候选 · WP-A1 整合（未发版）
- 基线 [6678fa3](https://github.com/Enoseboy/liteflix-catalog/commit/6678fa3)，隔离分支 feat/player-experience-v272。改动：app.js、health.js、index、CMS、续播模块、SW、Android 构建资产、两套 Node 测试及三个调试夹具。
- 一次集成 #3/#4/#8：暗色加载/44px 按钮、真实起播状态、用户手选优先、旧回调失效和同集检查点。无网络类型限制/新增权限，无生产数据、版本或工作流变更。
- 验证：Node 49/49＋内层 15/15、真实 Chromium 合成流手切/404/断缓冲皆能续播；独立 2.7.2-a1qa 已验签、真机并装/同包覆盖，合成 HLS 手切和 404 续播及主要界面通过。生产发版与正式包真机仍未做。详见 [A1 验收与风险](debug/2026-12-16-player-experience-v272.md)。

### [2026-12-15 01:30 UTC+8] Dot · 2.7.1 基线：片源验证分层（离线草稿）
- 改动：`tools/source_verification_shadow.py`、`tests/test_source_verification_shadow.py`、`docs/DEBUG_SOURCE_VERIFICATION_2026-12-15.md`、本日志。
- 分开报告目录可查、HLS 清单/两分片前缀和安卓实播证据，避免 HTTP 200、m3u8 正常或合成数据冒充播放通过。命令默认不发任何请求，只读授权的本地证据。
- 验证：11 项离线 Python 验收用例、Node 外层 28/28（含包装）、内层 15/15 均通过；签名、APK、App、原测活和在线 JSON 未改。
- 接力：[验收门槛、当前样本解读和输入协议](DEBUG_SOURCE_VERIFICATION_2026-12-15.md)。真机、长期稳定和故障域独立性待取证后再定是否引入，未上线。

### [2026-12-14 13:55] OpenBot
- 版本：2.7.1（本条提交触发自动发版验证）
- 改了：`.github/workflows/release.yml`（网页提交）、`app/android/build.ps1`（只加注释）、`docs/AGENTS.md` 第 4 节
- 做了什么：
  - 发版改为**推送即发版**：`main` 上有 `app/**` 改动就自动发，版本号取 `latest.json` 补丁位 +1；`sources.json`/`live.json`/`candidates.json`/`nurture.json`/`docs`/`tools` 的改动只推送不发版
  - 版本号以**远端** `main` 的 `latest.json` 为基准（先 `git fetch origin main`），避免两个排队的运行算出同一个号；`concurrency` 仍串行
  - 更新说明自动生成：取上次 `release` 提交之后、`app/` 下的提交标题，最多 8 条，`|` 转换行；手动发版时可用 `notes` 覆盖
  - 跳过条件：提交标题以 `release ` 开头（机器人自己的发版提交）直接跳过；机器人用内置令牌推送本身不会再触发
- 验证：推 `app/android/build.ps1` 后 release 自动运行并成功（run 49222240209），产出 `2.7.1`（20701，484816 字节），`latest.json` 自动更新、说明自动取两条提交；CI 日志打印 `TOOLCHAIN build-tools=36.0.0 platform=android-36`；证书仍为 `1ca02f6a…06a73`，已 adb 覆盖安装到真机并启动正常
- 顺带修的两处：`scripts/release_version.py` 取代 workflow 里的内联 bash（以后改算法不用再动 workflow）；删掉 `fetch --depth=1`，它会把手上的完整仓库改成浅克隆，导致更新说明只剩一条；`latest.json` 读写显式 UTF-8，避免 Windows 运行机 cp1252 崩（这是第一次自动运行失败的原因）
- 留给下一位：`git tag v*` 触发尚未实测；改 workflow 文件与手动触发仍要网页操作（令牌缺 `Workflows`/`actions:write`）

### [2026-12-14 13:45] OpenBot
- 版本：2.7.0 **已由 CI 发布**（release #3 成功，484816 字节）
- 改了：`.github/workflows/release.yml`（网页提交）、`app/android/build.ps1`、`tools/safe_edit.py`
- 做了什么：
  - 删掉 `android-actions/setup-android@v3`：它内部执行 `sdkmanager tools`，新版 cmdline-tools 已无 `tools` 包，必然失败；改用镜像自带 SDK（build-tools 36.0.0 / platforms android-36）
  - `build.ps1` 新增 `-BuildTools` / `-Platform` 固定工具链；挑 build-tools 时要求同时存在 `d8.bat` 和 `aapt.exe`（打包和加 dex 用 aapt1），避免镜像升到不含 aapt1 的 37 时失败
  - `safe_edit.py` 启动时把 stdout/stderr 设为 UTF-8：Windows 运行机默认 cp1252，打印中文体检结果会抛 `UnicodeEncodeError`，把整次构建判为失败（本地用 `PYTHONIOENCODING=cp1252` 复现）
- 验证：CI 出包 484816 字节，与本机构建同尺寸；`aapt dump badging` = versionName `2.7.0` / versionCode `20700`；keytool 证书 SHA256 与 2.6.6 完全一致（`1ca02f6a…06a73`），可覆盖安装；`latest.json` 已指向 2.7.0
- 留给下一位：令牌没有 `Workflows` 与 `actions:write` 权限，改 workflow 文件或手动触发发版仍需在网页操作；`git tag v2.8.0 && git push origin v2.8.0` 也能触发发版

### [2026-12-14 10:50] OpenBot
- 版本：2.6.6（未发新版）；构建脚本改造 + 源码入库 + 发版自动化
- 改了：`src/android/build.ps1`、`src/android/src/app/liteflix/mobile/MainActivity.java`（`appVersion()`）、`src/sw.js`、新增 `tools/ci_push_source.py`
- 做了什么：
  - `build.ps1` 参数化：`-AndroidSdk / -JdkBin / -KeyStore / -PassFile / -OutDir / -VersionCode`，自动发现 build-tools 与 android.jar，本机与 CI 共用一套
  - aapt1 在 build-tools 36 里**忽略** `--version-code/--version-name`，改为在 `build/AndroidManifest.xml` 副本里替换；versionCode 规则定为 `major*10000+minor*100+patch`（2.7.0 → 20700）
  - `appVersion()` 改成运行时读 `PackageInfo.versionName`，以后发版不用再改 Java 常量（原来写死 "2.6.6"，CI 发包会把更新检查弄坏）
  - `sw.js` 缓存清单补上 `live.js`，`CACHE` 升 v22，离线壳测试转绿
  - 源码整体进仓库 `app/`，文档进 `docs/`，`tools/` 放本地脚本；`TMDB_KEY` 改成环境变量，仓库里不再有真实 key
  - 新增 `.github/workflows/release.yml`（未提交，令牌无 workflows 权限）：windows runner + JDK21 + SDK36 + 两个 Secrets → 构建 → `scripts/make_latest.py` → 提交
  - 发现并修掉两个构建侧问题：`assets/` 目录从不清理，历史遗留的 `catalog.js`、`direct-player.js`、`source-catalog.js` 一直被塞进包（每个包多 20KB 死代码）；`safe_edit.py` 的源码根写死 `src/`，仓库布局下体检直接失败
  - `safe_edit.py` 改为自动识别 `app/` 或 `src/`，`node` 用 `shutil.which` 取绝对路径（沙箱里 `shell=True` 会报 WinError 740）
- 验证：`build.ps1 -Version 9.9.9` 通过，`aapt dump badging` 显示 `versionCode=90909 versionName=9.9.9`，`apksigner` 指纹仍是 `1ca02f6a…06a73`；测试 42/42 全绿；测试包已删
- 留给下一位：workflow 文件要网页建一次；`KEYSTORE_BASE64`、`KEYSTORE_PASSWORD` 待填；每日流水线定时触发仍是 0 次

### [2026-12-14 04:20] OpenBot
- 版本：2.6.6（versionCode 58）—— 字幕自动配 + 点画面出状态栏
- **自动字幕**：`mountDirect` 后 1.4s 跑 `autoSubs()`，先 `imdbHit()` 用中文片名查 IMDb suggestion 拿 tt 号（`v3.sg.media-imdb.com/suggestion/x/<名>.json`，不用 key），再 `search/imdbid-<号>/sublanguageid-chi` 拉字幕，`rankSubs()` 排序：①与直链发布名的词重合数 ②与 IMDb 片名的相似度（多出来的词扣分，专治同名山寨片）③下载量
- 实测：奥德赛（tt33764258）自动选中 `Odyssey_简体中文版.srt`，1815 条 cue，把下载量更高但属于 The Asylum 山寨片的同名字幕排到了后面
- **查不到 IMDb 就不猜**：`超级倒霉日` 这类中文名在 IMDb 没有条目，就跳过自动；否则按中文名搜字幕站会返回完全无关的片子（实测返回《The Odyssey》）
- **点画面出状态栏**：`syncLiveBars()` 的判据加上 `!video.paused`，横屏播放时沉浸；点画面暂停 → 系统栏出来；`playing` 事件再藏回去
- 踩的坑（重要）：
  - 2.6.4 的 `autoSubs` 定义没插进去（前一次 sed 把 `chi,cht` 改成 `chi`，导致整块 replace 匹配失败），但调用点插进去了 → `ReferenceError: autoSubs is not defined` 让 `mountControls` 整个抛出，**所有直连片源全部退网页线路**，表现成"直连未匹配"。教训：批量 replace 后必须验证函数确实存在（`grep -c`），不能只看脚本打印 ok
  - 新增 `tools/cdp_watch.py`：跑一段 JS 同时抓 console 和未捕获异常，这次就是靠它定位的
- 已发布

### [2026-12-14 03:40] OpenBot
- 版本：2.6.3（versionCode 55）—— 三件事一起做：横屏系统栏、画面比例、字幕
- ① 横屏状态栏：`syncLiveBars()` 改成同时看直播和点播两个播放器（`#player.open` 也算），打开/关闭播放器、`resize` 都判一次；实测横屏后状态栏和导航栏都消失，转回竖屏复原
- ② 画面比例：`.dp-bar` 加「比例」键，选项 自适应 / 铺满 / 拉伸 / 16:9 / 4:3，存 `liteflix-ratio`；16:9 用 `height:100%;width:auto;aspect-ratio:16/9` 做居中黑边，实测横屏 866×411 容器里视频块 731×411（正好 16:9）居中
- ③ 字幕：壳子新增 `httpGetText(url)`（自动认 gzip、UTF-8 转 GBK 兜底、4MB 封顶），搜索走 `rest.opensubtitles.org/search/query-<片名>/sublanguageid-chi`（老 REST 接口，匿名可用）；解析 srt / vtt / ass，自己渲染 `.dp-sub` 叠层，timeupdate 里二分查 cue；支持字号、上下位置、±0.5s 延时（存 `liteflix-sub-pref`）
- 踩的坑：
  - `sublanguageid-chi,cht` 会 HTTP 400，只能写单个语言
  - 字幕默认贴底会被播放条压住 → 底距改 96px
  - 16:9 第一版用 `width:100%` 在横屏被压成 2400×1080 再在内部 letterbox，两边不居中 → 换成 `height:100%;width:auto`
  - build.ps1 不允许同名版本重复构建（`Versioned release already exists`），改完代码要升版本号再编
- 面板交互：点画面任意处收回面板，且**不会**顺手暂停（`pointerdown` 忽略面板内点击，`endSwipe` 先判 `.dp-sheet.on`）
- 已发布

### [2026-12-14 02:55] OpenBot
- 用户问：源更新会不会弹「资源已更新」，或者打开 App 自动拉？答：原来完全不提示，静默更新
- 版本：2.5.3（versionCode 51）
  - `mac-source.js` 的 `applySources(list, notify)`：只有**网络拉到且站点 id 列表真的变了**才 `document.dispatchEvent('lf-sources')`；读本地缓存时传 false，避免每次冷启动都弹
  - `app.js` 监听 `lf-sources` → `片源清单已更新：N 个站`（一个会话只弹一次）
  - 直播页 `goTab` 记下刷新前的条数，`refresh` 返回 `cached` 时不提示，条数变了才 `直播频道已更新：N 个`
- 真机验证：把 live 缓存人为改成 10 条并 `at=0` → 进直播页先显示 10 条，1 秒内变 80 条并弹出提示（截图 `shots/v252-toast2.png`）；冷启动不弹
- 坑：第一版把 notify 写死成 true，`applySources(cached.sites)` 也走通知，等于每次开 App 都弹——传第二个参数区分来源才对
- 已发布

### [2026-12-14 02:30] OpenBot
- 用户问：测活后的源会不会实时推到 App？答：不会，原来是 6 小时缓存 → 最坏要等 6 小时
- 版本：2.5.1（versionCode 49）
  - `live.js` 的 `TTL` 6h→30min，`mac-source.js` 的 `SRC_TTL` 6h→30min
  - 直播页进入时 `refresh(false)` 已经会在拉到新数据后自动 `render()`（本来就有，这次确认了一遍）
- 真机验证：装机后进直播页先显示缓存 73 个，1 秒内自动变成 80 个（刚跑完流水线的新列表），无需手动刷新
- 已发布

### [2026-12-14 02:00] OpenBot
- workflow `probe-lists` 首次跑通（用户网页建的，我无权提交 workflow 文件）
- 第 1 次：直播那步崩溃 `NameError: dropped`（删养源池代码时漏了一行）→ 修为并把残留变量引用清掉
- 第 2 次：全部成功，bot 自己 commit 了 `chore: discover + probe [skip ci]`
  - 找源：box/m.json 11 个采集站 / fanmingming 23 个台 / aptv 7 / iptv-org 5 → 初筛过 4 + 13
  - 点播：3 个候选全不通，不收；现有 7 站不变
  - 直播：82 条（把 9 个候选收进来），只有 2 个台本轮不通（CCTV-9、安顺新闻）—— **海外机误判率很低**，不用改国内 VPS
- 跑完又补了两个洞：
  - `0472.org`（早就验证是拦截页）从 iptv-org 列表溜进来了 → 加进 `BLACK_HOSTS`
  - 同名不同写法（CGTN纪录 / CGTN记录 / CGTN 纪录）三条重复 → `nkey()` 归一化（去空格横线、纪录=记录）再比
  - `touch nurture.json` 造出 0 字节文件，`json.loads('')` 会炸 → 两个 probe 脚本结束时总是 `nurture.save(nurture.load())`，保证合法
- live.json 清掉两条重复后 80 个台，已推送；App 6 小时内自动吃到

### [2026-12-14 01:45] OpenBot
- 需求：严格测试后不通的源**不要删**，开一个「养源池」，过一段可能又好了
- 做了什么：`tools/nurture.py`（共用模块）+ `nurture.json`
  - 连续失败到阈值 → `bury()` 搬进池子（记 deadSince / tries / lastTry / why），不再从文件里消失
  - 每轮从池子里挑最久没试过的几个唤醒（直播 25 个、点播 20 个），通了自动回 `live.json` / `sources.json` 并出池，不通只更新 lastTry
  - 池子上限 400，超了丢最老的
  - `--dry` 不写池子（走临时文件），免得手测把仓库文件改了
- 实测（临时目录里放了两个假档案）：活的那个 `↺ 复活，回列表`，死的那个 `唤醒仍不通，留池子` 且 tries+1；`--dry` 跑完 pool 文件字节不变
- 坑：第一版把养源池的插入写在 ThreadPoolExecutor **之后**，列表变长了但没被测到（“唤醒 2 个”却没任何结果）—— 必须在取号之前并入
- workflow 里加了一行 `touch nurture.json`，否则首次运行时 `git add` 会报文件不存在

### [2026-12-14 01:10] OpenBot
- 需求：除了现有源，还要能持续加新源 → 单独的「找源」脚本，也托管到 GitHub，接上测活保活成一条流水线
- 流水线（每天 03:00）：`discover_sources.py`（找 + 初筛）→ `probe_sources.py` / `probe_live.py`（严格测活）→ 写 `sources.json` / `live.json` → 有变化才 commit
- 找源上游（2026-12-14 实测可下载）：`liu673cn/box m.json`（核出 11 个采集站）、`Kimentanm/aptv`（52 个 https 台）、`YanG-1989/m3u Gather.m3u`（80 个 https）、`iptv-org cn.m3u`、`gaotianliuyun/gao js.json`、`fanmingming ipv6.m3u`；失败不影响其它，可用 `--url` 临时加
- 初筛只做便宜的：采集站能返 JSON、直播能看到 #EXTM3U；去重按域名 / url，已在用的、黑名单的、非 https 的直接丢；上限 60 采集站 / 120 直播台
- 实测（国内网络）：找源→采集站 11→初筛 3，直播 31→初筛 20；接上 probe_live 后并入 12 个候选，9 个通过、3 个（CGTN 法语/俄语/CCTV+）没收；live.json 上限 150，频道名去重
- 坑：iptv-org 的频道名带 `[Not 24/7]` `(600p)` 这类注解，直接入库会出现两个同名的 CGTN 英语 → 入库前统一清洗，并按名字去重
- 另一个坑：本机访问 raw.githubusercontent 时通时断（同一个 URL 前一分 200、后一分 URLError），所以给下载加了 2 次重试，最后一步以 Actions 跑的结果为准

### [2026-12-14 00:20] OpenBot
- 需求：视频源 + 直播源一起自动测活保活，推到 App
- 做了什么：
  - `tools/probe_sources.py`（点播采集站）：`ac=detail&wd=` 搜到 JSON 就算活；再取第一集真拉一次（m3u8 要 200+#EXTM3U，mp4 要 200/206）；连续 3 天不通才移除，移除的记进 `dropped`
  - `tools/probe_live.py`（直播）：清单 200+#EXTM3U → master 跟一层 → 第一个分片真拉（Range）；**连续 7 天才摘**（海外机连不上国内台太常见）；官网频道（只有 page）永远保留
  - 两个脚本已推到 `Enoseboy/liteflix-catalog` 的 `scripts/`；workflow 文件 App 令牌无权限（403），需用户网页粘一次
- 本地实测（国内网络）：点播 7/7 活（候选池 12 个全不通，一个没加）；直播 70/73 活，个别清单/子清单超时
- 设计取舍：只看接口/清单，不看 CORS（请求是壳子代发的）；只降级不误杀，分片失败不当场删

### [2026-12-13 23:45] OpenBot
- 版本：2.5.0（versionCode 48）
- 需求（用户引用的方案）：央视/大卫视没有长期有效的公开直链，用「官网页面兜底」+ 收敛核心频道清单
- 实测结论：
  - 央视官网直播页（`tv.cctv.com/live/cctvN/`）**在手机 Chrome / 系统浏览器里能正常播 1080P**，不需要 token 也不需要登录 → 兜底可行
  - fanmingming 的 ipv6 表里确实有全套 CCTV/卫视，但全是 `http://[2409:...]`；本机壳子 `usesCleartextTraffic=false`，用不了（红线 2 也不允许放开）
  - YueChan 的表里国内台是 `rtp://239.x.x.x` 组播，不可用；iptv-org 的 100 个 https 频道里没有央视头牌和大卫视
- 做了什么：
  - `live.json` 改成 73 个频道：前 16 个核心台（央视 8 + 卫视 7 + CGTN 官网），没有直链的只存 `page`，后续 57 个直链台不变
  - `live.js` 的 `clean()` 支持 `page` 频道（`type: hls | page`）
  - 点官网频道 → `LiteFlixNative.openLivePage()` → 系统浏览器打开（Intent ACTION_VIEW，只放行 https + 域名白名单）
  - 自动换台 / 上一个 / 下一个**跳过官网频道**（不然播到一半会弹浏览器）；播放器底部加「官网」按钮（当前台有官网时显示）
- 验证（23116PN5BC）：列表首屏是 CCTV-1…CCTV-5+，卡片带「央视 · 官网」；点 CCTV-13 → 系统浏览器打开 `tv.cctv.com/live/cctv13/`，画面在播（截图 `shots/v250-cctv13.png`）；直链台（非凡/百度那些）不受影响
- 桥方法新增 `openLivePage`（与已有的 `openUrl` 区分：后者给 APK 下载用，任意 https）

### [2026-12-13 23:20] OpenBot
- 版本：2.4.5（versionCode 47）
- 用户反馈：横屏状态栏还在（手动转屏那条路）
- 根因：之前只在按「全屏键」时调 `setImmersive`，用户自己把手机转成横屏就不走那条逻辑，所以状态栏、导航栏都还在
- 改法：`syncLiveBars()`：只要直播播放器开着且当前是横屏，就藏状态栏+导航栏；回竖屏/退出直播就还原。监听 `resize`，手动转屏和按全屏键走同一条路
- 验证（23116PN5BC）：
  - 竖屏 411×819（状态栏正常）→ 手动转横屏 866×411，顶部状态栏、右侧导航栏全部消失（截图 `shots/v245-rotate-land.png`）
  - 转回竖屏：411×819，系统栏回来
  - 全屏键：竖屏 → 横屏满屏（无栏）；横屏按返回 → 退出直播、回竖屏、系统栏复原

### [2026-12-13 23:10] OpenBot
- 版本：2.4.4（versionCode 46）
- 用户反馈：①直播横屏不能全屏 ②播放界面点击要弹出换台界面
- 改了：`src/index.html`（直播整套 CSS）、`src/app.js`（直播播放器重构）、`MainActivity.java`（新增 `setImmersive` 桥 + 窗口底色）、`AndroidManifest.xml`（版本号）
- 根因（两个，都不是「没写」）：
  - **横屏画面被裁**：`#liveplay` 是 `flex-direction:column`，`.lp-stage{flex:1}` 但没 `min-height:0`，视频 `width:100%` 在横屏算出 460px 高，flex 项压不下去，stage 溢出 363px 视口 → 底部按钮被顶出屏幕、画面下半截被裁。实测 `stage.height=460.7` vs `innerHeight=363`
  - **系统栏那圈白边**：只加 `FULLSCREEN|HIDE_NAVIGATION`（没加 `LAYOUT_FULLSCREEN|LAYOUT_HIDE_NAVIGATION`）时，系统栏隐了但内容仍按「栏占位」排版，顶上留一条白色窗口底色
- 做法：
  - 直播播放器改成「视频铺满整屏（`inset:0` + `object-fit:contain`）+ 控件浮层 + 底部换台面板」
  - 点画面 → 弹出换台面板（4 列横屏 / 2 列竖屏、分类筛选、当前台标「正在播」），点台直接切；再点画面或 ✕ 收起
  - 控件浮层 3.6 秒无操作自动隐藏，换台面板开着时不隐藏；全屏键切换「锁横屏 + 隐藏状态栏/导航栏」
  - 连不上自动换下一个台（最多 3 个）保留；切台不再重置这个计数
- 真机验证（23116PN5BC / Android 16，竖屏 1080×2400）：
  - 直播页点 CCTV-1：画面满宽、控件 3.6 秒后自动隐
  - 点画面：换台面板弹起，58 个频道、5 个分类、当前台高亮「正在播」
  - 点 CCTV-9（该源此刻已失效）：10 秒后自动跳到 CGTN，`readyState=4`、播到 38 秒
  - 全屏键：`innerWidth/innerHeight` 从 411×819 → 866×411，横屏满屏无白边、无裁切（截图 `shots/v244-full-land.png`）
  - 横屏点画面：4 列换台面板正常（`shots/v244-land-sheet-final.png`）
  - 返回键：第一下收面板，第二下退直播并回竖屏、系统栏复原
- 坑（写给下一位）：
  - 换台面板里的 `grid` 是 `flex` 容器的子项，`grid-auto-rows:auto` 在定高容器里会把行压成 23px（卡片文字全被裁）；要显式 `grid-auto-rows:min-content`，并给 `sh-head`/`lv-groups` 加 `flex:0 0 auto`
  - `adb input tap` 的坐标是屏幕物理像素，`getBoundingClientRect` 是 CSS 像素，换算要乘 `devicePixelRatio`（这台 2.625）；直接用 CSS 值去点会点到隔壁卡片，别当成索引 bug

### [2026-12-13 22:30] OpenBot
- 版本：2.4.3（versionCode 45）
- 新增：**直播**（底部第 3 个 tab）
- 改了：`src/live.js`（新增）、`src/app.js`、`src/index.html`、`src/android/build.ps1`、`publish/live.json`（新增并推到仓库）、`tools/safe_edit.py`、`TODO.md`（新增待办池）
- 数据来源与筛选：
  - iptv-org 的国内表 `cn.m3u` 共 525 个频道，其中 **418 个是 http**（壳子 `usesCleartextTraffic="false"`，直接不可用）
  - 100 个 https 频道逐个实测：**67 个能取到播放列表、63 个带 `Access-Control-Allow-Origin`**（hls.js 必须有 CORS），去重后收 **58 个**进 `publish/live.json`
  - 央视/卫视的 http 频道另外单独测了 147 个：**一个都连不上**，所以没有为了「多几十个台」去放行明文 http
- 功能：
  - 频道表远程热更新（`live.json`，6 小时缓存），壳子里内置 10 个兜底台，首次无网也能看
  - 分类：全部 / 央视 / 卫视 / 地方台 / 海外；点卡片全屏播，下面「上一个 / 重新连接 / 下一个」
  - 连不上自动往后找：hls 报致命错误，或 **10 秒还没出画面**，就自动换下一个台（最多连试 3 个）
- 实测（23116PN5BC / Android 16）：
  - 频道表 58 个，分类正确；CCTV-1 综合 能播（1920×1080，45 秒直播延迟位置正常）
  - 换台：CCTV-1 → CCTV-4 欧洲（欧洲源在本机连不上）→ 自动跳到 CCTV-4 美洲 → CCTV-9 纪录，toast「这个台连不上，自动换下一个」
  - 截图：`shots/live-tab.png`（列表）、`shots/live-player.png`（播放中）
- 坑：`raw.githubusercontent` 会把「文件还不存在时」的 404 缓存很久，新文件上线后 App 一直拿 404。解法：请求带 `v=<小时>` 的 cache-buster（`live.js` 里已加）
- 已知不足：这份名单里央视频道少（CCTV-4/CCTV-9/CGTN 为主）、卫视只有 4 个，多数是浙江/吉林/黑龙江的县市台；有个别台名不副实（标着 CCTV-1 的流实际是地方台转播）。要更全的频道得专门维护国内 https 源，见 `TODO.md`

### [2026-12-13 22:12] OpenBot
- 版本：2.3.6（versionCode 41）
- 改了：`src/app.js`（`adWindows` + `skipAd` + 设置开关）
- 背景：用户发现播放仍夹带广告（截图是 701701.com 赌博贴片），问 Gemini 给的自定义 `pLoader` 去广告方案可不可行
- 实测数据（《狂飙》第 1 集，非凡 `ffm3u8` 线路，`vod.feifei-kan.com/20230114/6240_9bc1a121/`）：
  - 主列表 → `2000k/hls/mixed.m3u8`，695 个分片，总时长 2781.1 秒（和 App 里显示一致）
  - 全部 695 个分片在**同一个目录**、文件名是 32 位随机 hex（`1827b07e….ts`），时长以 4.0 秒为主，夹杂 3.2/5.1 等正常波动
  - 只有 5 个 `#EXT-X-DISCONTINUITY`，位置对应的累计时间是：0s、**356.4s**、**376.1s**、**1696.7s**、**1714.1s**
  - 也就是说：5:56–6:16 一段约 20 秒、28:17–28:34 一段约 17 秒，是插播广告
- 结论：Gemini 的「按路径/域名/时长特征过滤分片」**在这家站完全无效**——同一目录、纯随机文件名、时长也是正常的 4 秒；按它的规则要么一条都过滤不掉，要么把正片删掉
- 实际做法：
  - 不拦文本、不删分片（删了判错就真丢内容），改成监听 `Hls.Events.LEVEL_LOADED`，用 hls 解析后的 `details.fragments` 按 `cc`（continuity counter）分组
  - 组时长在 5–60 秒、且不是「首段+后段都是短块」的，判定为广告区间；首段只在后面还有长正片（>240 秒）时才判，覆盖前置广告
  - `timeupdate` 里一旦进入广告区间就 `currentTime = end + 0.2`，toast「跳过 20 秒广告」，一次播放最多跳 20 次防死循环
  - 设置页新增开关「自动跳过广告」（`skipAds`，默认开），关掉就老实播完
- 验证（23116PN5BC）：
  - 拖到 350 秒 → 356.6 秒处自动跳到 376.6 秒，toast「跳过 20 秒广告」，之后连续播到 386.4 秒，正片字幕「教育整顿指导组」正常（截图 `shots/ad-skip.png`）
  - 正常从 1.2 秒播到 16.6 秒：无跳变、无提示（说明不会误判）
  - 第 2 段广告（28:17）没能现场复验：拖到 1690 秒时非凡源自身掉线并切到了百度，属于源不稳定，不是去广告逻辑问题
- 留给下一位：如果遇到把广告**直接拼进同一个分片**（没有 DISCONTINUITY）的源，这套就失效；那种只能按 TS 码流特征（分辨率/PID/帧率突变）识别，成本高，暂不做。另外 360/百度 等源也可能有类似插播，逻辑是通用的，换源自动生效

### [2026-12-13 21:55] OpenBot
- 版本：2.3.4（versionCode 39）
- 改了：`src/app.js`、`src/android/AndroidManifest.xml`、`MainActivity.java`、`tools/cdp.py`（超时 25→90 秒，长脚本会断）
- 做了什么（用户需求：缓冲多时自动换更好的源并提醒）：
  - `mountDirect` 里加缓冲监测：`waiting` 计时 + 8 秒硬闸；3 分钟内累计缓冲 > 6 秒且卡了 ≥3 次，判定"卡顿"
  - `stallSwitch`：优先换到**画质不低于当前**的源（`qualityRank`：4K/蓝光 3 > 1080/HD中字 2 > 720/正片 1 > 未知 0 > TC/枪版 -1）；已解析过的先挑，不够再去现问最多两家
  - 其他家画质都更低就**不降级**，只提醒"其他家画质更低，先不给你换"；每部片最多自动换 2 次，两次之间冷却 90 秒
  - 换源带进度：hls `startPosition` + 最多 3 次确认 seek（hls 起播会把 currentTime 抹回 0，只 seek 一次会被吃掉）
  - 换源门槛：当前片已播过 8 秒才允许自动换，否则会拿 0 秒进度去换源（实测出现过）
  - 提醒：右下 toast「有点卡，已自动换到 百度 · HD中字」，状态行显示「卡顿，已换到 X，从 0:xx 接着播…」
- 验证（23116PN5BC / Android 16，用 `dispatchEvent(new Event('waiting'))` 模拟卡顿）：
  - 狂飙：非凡 第01集（第 10 秒）→ 3 次卡顿 → 自动换 百度 HD中字（画质升一档），进度接到 24.4 秒继续播
  - 沙丘2：非凡 HD中字 → 3 次卡顿，其余家只有 TC/正片 → 不降级，toast「其他家画质更低，先不给你换」，继续在同一源播到 17.1 秒
  - 冷却：换过一次后 90 秒内再卡不再换（实测第 2 轮卡顿被挡住）
  - 不误判：正常播放 20 秒，源不变、无任何提示，播到 21.2 秒
- 坑记录：hls.js 起播会把 `currentTime` 重置为 0，`loadedmetadata` 单次 seek 无效；连续 `timeupdate` 里重复 seek 又会让进度来回跳。最终方案 = `startPosition` + 最多 3 次、间隔 900ms、差 <2 秒即停的确认 seek
- 留给下一位：动画/冷门片如果所有源都卡，最多折腾两次就停手并提示用户手动切；想要"卡了自动降画质"可以接 hls `currentLevel` 手动降码率，比换源快得多

### [2026-12-13 21:40] OpenBot
- 版本：2.2.6（versionCode 31）
- 改了：`src/app.js`、`src/android/src/app/liteflix/mobile/MainActivity.java`、`src/android/AndroidManifest.xml`、`tools/safe_edit.py`（新增）、`src/android/build.ps1`、`AGENTS.md`、`GEMINI.md`
- 做了什么：
  - **播放器手势分区**：竖着滑，左半屏调亮度、右半屏调音量；横滑快进快退、轻点暂停不变
  - 新桥方法 `getBrightness()` / `setBrightness(int)`：用窗口级 `screenBrightness`，**不需要任何权限、不改系统设置**；传 `-1` 复位，`closePlayer` 里会调，避免退出播放后整个 App 还暗暗的
  - 亮度 1% 起（0 会全黑看不见画面，用户以为死机）
  - **源码防呆机制（事故后续）**：新增 `tools/safe_edit.py`（`snap` 快照 / `check` 体检 / `fix` 安全替换），`build.ps1` 每次构建前自动快照 + 体检，关键源码被写空或语法炸了直接 `throw`，不产出半成品 APK
  - `AGENTS.md` 加了红线 8、9 和「关键文件清单」说明；`GEMINI.md` 同步
- 验证（23116PN5BC / Android 16）：
  - 左半屏下滑：亮度 20 → 1，音量 25 不动，浮层「亮度 37%」截图为证（`shots/gesture-brightness.png`）
  - 左半屏上滑：亮度 1 → 44 → 92
  - 右半屏下滑：音量 25 → 0；右半屏上滑：0 → 67；两次亮度都没被带跑
  - 关闭播放器：`getBrightness()` 回到 20（系统值，说明窗口接管已还回去），音量保留 67
  - 防呆实测：故意把 `settings.js` 清成 0 字节 → 构建在体检这一步就停，`dist/` 没有半成品；恢复后 `check` 通过
  - 版本实机确认 2.2.6，`aapt dump badging` versionCode=31
- 留给下一位：亮度只在本 App 窗口生效（返回桌面/其他 App 不受影响），想让全系统变亮必须申请 `WRITE_SETTINGS`，不打算做

### [2026-12-13 21:30] OpenBot
- 版本：2.2.5（versionCode 30）
- 改了：`src/mac-source.js`、`src/app.js`、`src/index.html`、`publish/sources.json`、`src/android/AndroidManifest.xml`、`src/android/src/app/liteflix/mobile/MainActivity.java`
- 做了什么：
  - **搜片直接播**：搜索页本地片库没结果时，并发去 7 家片源搜（`MAC.searchSites`），同名同年合并成一条、多种来源记进 `also`；点一条走同一个自有播放器（直连片源 + 选集），没有网页线路时不显示那一段
  - 片源加到 **7 家**：非凡 / 百度 / 豪华 / 光速 / 360 / **虎牙(huyaapi.com)** / **金鹰(jyzyapi.com)**，都验过 m3u8 + `Access-Control-Allow-Origin: *` + AES-128 密钥可取
  - `getJSON` 加 Promise.race 硬超时（`AbortController` 在 `shouldInterceptRequest` 造出来的请求上不生效）；全站并发解析用 `FANOUT_TIMEOUT=5s`，手动切源仍走 9s
  - `K_SRC` 升到 `liteflix-sources-v2`：老缓存会让新站 6 小时不生效，升 key 强制刷一次
  - 换片时重置 `state.directSite`；`openPlayer` 开头 `destroyDirect()` + `state.direct = null`，否则上一部片的状态会让 `startDirect` 直接 return（表现为一直停在"正在解析"）
  - 在线结果列表 CSS：左对齐 + 右侧播放图标尺寸
- 验证（23116PN5BC / Android 16，直连，未开代理）：
  - 搜「狂飙」：4.2 秒出 24 条在线结果，本地只有 2 条；合并行「狂飙之风云再起」显示 非凡/光速/360/虎牙/金鹰
  - 点第一条：5.8 秒出画面，1920×1080，未静音，39 集，没有网页线路段
  - 片库片回归：沙丘2（7.9 秒，13 条网页线路）、奥德赛（7.2 秒，1080P）都能播，返回后能正常开下一部
  - 手势：下滑音量 80→25（浮层「音量 25%」）、右滑 +0:46 → 0:56（6.7s → 52.8s）
  - 缓存：点「缓存本集」进度 0%→1%（6.8MB）正常累加，取消后「已取消缓存」
  - 我的页：APP 版本 2.2.5 · 检查更新
  - 发布：`latest.json` = 2.2.5（本机直连 raw 被墙，用 gh-proxy 验证到内容，App 里本来就有加速兜底）
- **事故与恢复（重要，下一位必读）**：
  - 我写脚本改版本号时把 `MainActivity.java` 和 `AndroidManifest.xml` 写成了 0 字节（Python 先 `open(...,'w')` 截断再读同一文件）
  - 恢复方式：`src/dist/LiteFlix-v2.0.8-source.zip` 里有 2.0.8 的**完整干净源码**，以它为底；用 CFR 反编译 `build/classes`（2.2.1 的产物）**只用于核对新增的 4 处**：`SRC` 字段、`Bridge.setSources`、`Bridge.setVolume/getVolume`、`serveMac` 先查 SRC；AndroidManifest 从 2.0.8 恢复（结构与 2.2.1 `aapt dump xmltree` 一致，只改版本号）
  - 结果：`MainActivity.java` 从 1048 行（反编译风格）回到 724 行干净源码；`javac` 单个文件零错误；上面那轮真机验证就是在重建后的源码上跑的
  - 教训：改文件先读再写，别在同一个表达式里同时开写模式
- 留给下一位：
  - 待办没变：AList 私有网盘源（等 VPS）、仅 WiFi 播放开关、老机型 WebView 验证
  - `build/classes` 被我清掉了，下次构建会重新生成；`dist/` 只留 2.2.5 的 APK 和源码包
  - `tools/probe_more.py`、`tools/verify_play.py` 是这次新加的探活脚本，加片源直接跑它们

### [2026-12-13 18:05] OpenBot
- 版本：2.1.4
- 改了：整个项目搬盘 + 清理 + `build.ps1` 签名路径
- 做了什么：
  - 项目从 `C:\Users\yongli_tang\OpenBot\Agents\<id>\liteflix` 迁到 **`E:\AI\OpenBot\LiteFlix`**，签名文件一并搬进 `src/android/signing`，`build.ps1` 绝对路径已改
  - 清理 112MB：删 `probe/`（网飞猫侦查快照）、154 张过程截图只留 6 张、旧 APK 只留最新
  - 老 v1.3 网页版从 `E:\AI\Chatgpt\LiteFlix` 移到 `E:\AI\OpenBot\Archive\LiteFlix-v1.3-web`
  - 写了 `E:\AI\OpenBot\migrate-openbot-data.cmd`：关掉 OpenBot 后双击，把 2.4GB 应用数据搬到 E 盘并把旧路径变成链接
- 验证：新路径下构建 2.1.4 成功（apksigner 通过），`adb install -r` 覆盖安装成功，`versionName=2.1.4`，首页 216 张卡、四家片源正常
- 留给下一位：
  - **代码只在 E 盘一份**，C 盘那个目录是空的残留（被进程占用删不掉，重启 OpenBot 后跑一次迁移脚本会变成链接）
  - 别再往 C 盘写任何项目数据


> 新条目加在**最上面**。格式见 `AGENTS.md` 第 6 节。

### [2026-12-13 17:40] OpenBot
- 版本：2.1.3
- 改了：`src/app.js`、`src/index.html`、`src/mac-source.js`、`src/android/src/app/liteflix/mobile/MainActivity.java`、`src/android/AndroidManifest.xml`
- 做了什么：
  - 播放器手势补全：左右滑调进度（整屏宽≈90 秒）、上下滑调系统媒体音量（原生 AudioManager）、轻点暂停
  - 播放器挂载后自动 `scrollIntoView`，不再跑到屏幕外
  - 缓冲动效：`waiting/stalled/seeking` 延迟 320ms 显示中央转圈
  - 进度条三段：底色全长、浅灰已缓存、红色已播放
  - 片源清单改为远程 `sources.json`（仓库 `Enoseboy/liteflix-catalog`），`setSources` 写入原生代发表，6 小时刷新
  - 应用内更新：查 `latest.json` → 下载 APK → `PackageInstaller` 会话安装
  - 更新面板按钮样式修复、反馈 toast 文案修正
- 验证（23116PN5BC / Android 16）：
  - 上下滑 系统音量 13→76，浮层「音量 47%」；左右滑 17.3s→78.2s
  - 横屏全屏手势有效：音量 76→93，进度 89.3→99.4
  - 远程改 `sources.json` 名称/停用 → 重启生效；改回恢复四家
  - 更新链路：2.0.6 → 查到 2.0.7 → 下载 → 小米 ICP 提示 → 继续更新 → 装上
- 留给下一位：
  - `wm size` 覆盖 1080×2400 会让横屏媒体查询失效，测横屏先 `wm size reset`
  - 网页线路（iframe）手势无解，别再往里塞监听器
  - 发布有 5 到 10 分钟 CDN 缓存，别急着判断失败
  - 待办：AList 私有网盘源（等 VPS）、仅 WiFi 播放开关、老机型 WebView 验证

### [2026-12-13 16:00] OpenBot
- 版本：2.0.1 → 2.0.8
- 做了什么：海报换 `images.tmdb.org`（国内直连可用，免服务器）、反馈改系统分享、更新检查 + 应用内安装、GitHub 加速通道兜底
- 验证：`pm clear` 冷启动海报全出；分享面板可拉起

### [2026-12-12] OpenBot
- 版本：2.0.0
- 做了什么：放弃抓网飞猫，改默认直连苹果CMS 采集站（非凡/百度/豪华/光速）+ 自建 hls.js 播放器 + 真分片下载 + 离线播放；转屏加 `configChanges` 根治回首页
- 验证：出声、真下载（104MB/121 分片）、飞行模式离线播放

