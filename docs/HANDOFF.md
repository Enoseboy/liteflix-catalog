# HANDOFF — 接手须知

写给下一个开发者（人或 Agent）。目标是让你在 30 分钟内知道：东西在哪、怎么跑、哪里会踩坑、还差什么。

---

## 1. 一分钟看懂架构

```
MainActivity (Java, WebView 壳)
 ├─ 载入 assets/index.html          ← 全部界面在这里
 ├─ 注入 @JavascriptInterface 桥     ← 30 个方法：网络代发、下载、亮度、更新…
 └─ shouldInterceptRequest          ← 把采集站的 http 请求改写成经本地 serveMac

index.html + *.js (纯前端，无构建步骤)
 ├─ mac-source.js   采集站协议（苹果CMS V10）：搜索 / 详情 / 播放地址
 ├─ app.js          路由、首页、详情、播放器、下载、更新
 ├─ live.js         直播页（读 live.json，直连或跳官网）
 ├─ remote.js       片库热更新（读 catalog.json）
 └─ settings.js     本地偏好（比例、字幕、线路…）

远程数据（本仓库根目录，App 定时拉）
 ├─ sources.json → 采集站清单
 ├─ live.json    → 直播频道清单
 ├─ catalog.json → 片库
 └─ latest.json  → 新版本信息
```

**关键理解**：App 不依赖任何自建服务器。前端能拿到的数据全部来自公开采集站 + 本仓库的静态 JSON。

## 2. 三条主流程

**点播**：搜索词 → `mac-source.js` 并发请求所有采集站的 `?ac=detail&wd=词` → 合并去重 → 详情页取 `vod_play_url` → 优先直连 m3u8（自建 hls.js 播放器），拿不到就退回网页线路（第三方 iframe）。

**直播**：`live.js` 读 `live.json` → 频道有 `url` 就直接起播（同样是自建播放器）；只有 `page` 的（央视、卫视核心台）点击后 `openLivePage` 打开官网，1080P 不失效。

**字幕**：直连片源自动搜 → 中文名换 IMDb tt 号 → 按 tt 号问 OpenSubtitles → 按「发布名匹配 → 片名相似度 → 下载量」排序取第一条 → 原生 `httpGetText` 代下载（绕开 CORS，自动识别 gzip / GBK）→ 自己解析 srt/vtt/ass 并绘制字幕层。

## 3. 代码地图

| 文件 | 职责 | 改动风险 |
|---|---|---|
| `app/android/src/…/MainActivity.java` | WebView 壳 + 全部原生桥 | 高，改前读上下文，别整段重写 |
| `app/app.js` | 主逻辑，最大的一块 | 中高，播放器与路由都在里面 |
| `app/mac-source.js` | 采集站协议、字段映射 | 中，字段名错就全站搜不到 |
| `app/source-lines.js` | 多线路选择、测速 | 低 |
| `app/live.js` | 直播页 | 低 |
| `app/remote.js` | 片库热更新 | 低 |
| `app/settings.js` | 偏好读写 | 低 |
| `app/direct-player.js` | **历史遗留，未被打包** | 别在这里修 bug |
| `scripts/probe_*.py` | 源测活 | 低，但别放宽判据 |
| `scripts/discover_sources.py` | 从公开仓库捞源 | 低 |
| `scripts/discover_sources.py` | 从公开仓库捞源 | 低 |

## 4. 怎么跑

```bash
# 构建（需 JDK21 + Android SDK 36）
pwsh app/android/build.ps1 -Version 2.7.0

# 装机
adb install -r app/dist/LiteFlix-Android-v2.7.0-TEST.apk

# 测试（必须 cd app，脚本按相对路径找文件）
cd app && for f in *.test.cjs; do node "$f"; done

# 真机调试：在设备 WebView 里跑 JS，抓 console 与异常
python tools/cdp.py
```

## 5. 发版

`.github/workflows/release.yml`：Actions → release → Run workflow（填版本号），或 `git tag v2.7.0 && git push origin v2.7.0`。

工作流做的事：装 JDK/SDK → 从 Secrets 还原签名 → `build.ps1` → 复制 APK 到 `apk/` → 用 `scripts/make_latest.py` 写 `latest.json` → 提交。

两个 Secrets：`KEYSTORE_BASE64`（keystore 的 base64）、`KEYSTORE_PASSWORD`。

签名指纹（换签名等于所有用户装不上新版）：`SHA-256 1ca02f6a155fcfc4a07c6b980ad928edf8bd44cdb4dc39d67d46297610906a73`

## 6. 数据契约

见 `docs/AGENTS.md` 第 5 节。三条最容易犯的错：

1. 改 `sources.json` 的 `sites[].id` 会让用户本地的线路偏好失效
2. `live.json` 里 `url` 与 `page` 二选一，两个都写会按直连处理
3. `latest.json` 的 `notes` 用 `\n` 分行，别塞超长一段

## 7. 已知限制（不是 bug，别白费力气）

- **网页线路拿不到控制权**：比例、字幕、手势、倍速只对直连片源生效
- **明文 http 全部不可用**：`usesCleartextTraffic=false`，要支持只能上反代或本地代理（见 TODO）
- **央视/卫视官网有动态 token**：抓当场地址几分钟就失效，所以核心台只存官网页面
- **GitHub 服务器在海外**：国内直播台约有 3% 会误判不通，所以采用「连续多天不通才进养源池」
- **App 版本比较是去除非数字后比大小**：`2.6.10` 会被算成 2610 > 270，别造这种版本号

## 8. 常见坑

| 坑 | 现象 | 处理 |
|---|---|---|
| PowerShell 按 ANSI 读脚本 | 中文注释导致语法错 | `build.ps1` 只用 ASCII 注释 |
| 写模式打开文件再读 | 源文件被截成 0 字节 | 用 `tools/safe_edit.py`，或先读全量再写 |
| aapt1 忽略 `--version-code` | 打出来的包版本号没变 | 构建脚本已在临时清单里替换 |
| 改 `sw.js` 缓存清单 | 离线壳缺文件，测试红 | 加文件时同步 `FILES` 并升 `CACHE` 版本 |
| `node --test app/` | 报 test failed | 逐个 `node app/xxx.test.cjs` 跑 |
| 采集站限 UA | 接口通但播放 403 | 请求都要带手机 UA |

## 9. 当前状态（2026-12-14）

- 版本：2.6.6（versionCode 58 → 新规则下首版会是 20606 以上）
- 片库：1181 条，13 个横栏，4 个榜单，TMDB 中文元数据
- 点播源：8 个采集站 + 人生（gddyrs，`kind:'gddyrs'`，`app/mac-source.js` 适配），共 9 家（`sources.json`）
- 直播：113 个频道（核心 16 台走官网兜底；CCTV-7、吉林、海南、内蒙古 4 台带站内直连）
- 测试：node --test tests/*.test.cjs 120 项全绿
- 每日流水线：手动跑通，定时触发尚未验证
- 发版 CI：工作流已写好（`release.yml`），等用户建文件 + 填两个 Secrets 后生效
- 未做：HTTPS 反代 / 本地代理、Emby 客户端、官采解析、AList、仅 WiFi 播放、老机型验证

## 10. 协作约定（多 Agent）

- 主分支保持可构建；开发走 `feat/<主题>`，PR 合并前跑测试
- 每次改动更新 `docs/PROGRESS.md` 顶部，写清验证方式与遗留问题
- 需求与结论写进 `docs/TODO.md`
- 不并发发版；发版提交只碰 `apk/` 与 `latest.json`
- 签名文件、`TMDB_KEY` 只在本地或 Secrets 里，不进仓库
