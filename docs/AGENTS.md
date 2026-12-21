# AGENTS.md — LiteFlix 协作规范

任何 AI Agent（OpenBot、Codex、Claude Code、Gemini CLI 等）在读写代码、构建或发版前，先读完本文件，再读 `docs/HANDOFF.md`，最后看一眼 `docs/PROGRESS.md` 头部的最近几条。

---

## 1. 这是什么

安卓影视 App，**不是网页项目**：

- 壳：`app/android/src/app/liteflix/mobile/MainActivity.java`，Java WebView + 一组 `@JavascriptInterface` 桥
- 界面：`app/` 根目录的 HTML/JS，全部打包进 APK 的 `assets/`，**离线可用**
- 片库与片源清单：远程热更新（本仓库根目录的 JSON），改 JSON 不用发版
- 分发：自签名 APK 私发，不上架
- 合规：只直连公开的苹果CMS V10 采集站

### 播放网络规则（手机与 Android TV）

- 蜂窝、Wi-Fi、VPN、有线网络都允许播放。不得新增仅 Wi-Fi 开关，也不得用网络类型拦截点播或直播。
- 断网、无可用源时保留播放器和当前进度，不得因此调用 `closePlayer()` 或 `closeLive()`。点播可换源、等待或重试；直播先重试当前台。恢复联网后自动重试，`online` 事件只用于触发重试。

## 2. 目录

```
app/                      源码根（构建时 $project）
  index.html              页面骨架 + 全部 CSS（内联，无前端构建）
  app.js                  主逻辑：路由 / 搜索 / 播放器 / 下载 / 更新
  mac-source.js           采集站匹配层 + sources.json 加载
  source-lines.js         线路选择与测速
  live.js                 直播页
  remote.js               片库热更新
  settings.js             本地设置（localStorage）
  health.js               源健康档案
  library.js  store.js    片库索引、本地存储
  direct-player.js        （历史遗留，未被打包，别改它来修 bug）
  catalog-data.js         内置片库，离线首屏用
  android/
    AndroidManifest.xml   版本号由构建脚本覆盖，不用手改
    build.ps1             唯一构建入口
    src/…/MainActivity.java
    res/drawable/         图标
    signing/              签名文件，**不进仓库**
tools/                    本地脚本（发布、找源、测活、源码防呆、真机调试）
scripts/                  CI 脚本（每日找源测活、写 latest.json）
tests/                    node --test 单元测试（改 app/ 前后跑一遍）
docs/                     本文件、交接、待办、日志
apk/                      历史发布包
```

## 3. 构建

```powershell
pwsh app/android/build.ps1 -Version 2.7.0            # 产物 app/dist/LiteFlix-Android-v2.7.0-TEST.apk
pwsh app/android/build.ps1 -Version 2.7.0 -Force     # 覆盖同名产物
```

- 版本号会换算成 versionCode = `major*10000 + minor*100 + patch`
- 清单里的 `versionName/versionCode` 由脚本替换到临时清单，**源码里的旧版本号不用动，也不要去动**
- `appVersion()` 桥在运行时读已装包的信息，改版本号不需要改 Java
- 构建前会自动跑 `tools/safe_edit.py` 体检，关键源文件为空会直接中止
- 新克隆的仓库**打不出包**：签名文件与密码不在仓库里（`app/android/signing/`）。本地只跑测试，出包交给 CI 或仓库 owner，别把 keystore 带进新环境

## 4. 发版

CI 工作流 `.github/workflows/release.yml` 负责构建、签名、上传、写 `latest.json`：

- **自动（默认）**：往 `main` 推 `app/**` 的改动（网页 JS/HTML、安卓壳、`build.ps1`）→ 版本号取 `latest.json` 的补丁位 +1，自动构建签名并发版。更新说明自动取上次发版后 `app/` 下的提交标题（最多 8 条）
- 手动：Actions → release → Run workflow → 填版本号（不加 `v`），升 minor/major 时用这条
- 打标签：`git tag v2.8.0 && git push origin v2.8.0`
- **不会触发的**：`sources.json`、`live.json`、`candidates.json`、`nurture.json`（每日测活流水线改这些）、`docs/`、`tools/`、`tests/`、`.github/`。改这些只推送，不发版

两条硬规则：

1. **签名文件与密码绝不提交**。仓库是公开的，CI 从 `KEYSTORE_BASE64`、`KEYSTORE_PASSWORD` 两个 Secrets 里取。签名换了，老用户就装不上新版（签名不一致）。
2. **一次只发一版**。发版提交会改 `apk/` 和 `latest.json`，工作流已用 `concurrency` 串行，别手动并发推。

本地临时发版（不走 CI）用 `tools/publish_update.py`，它做同样的事。

## 5. 客户端数据契约

改这些 JSON 前先确认字段，App 直接读，字段改名等于线上故障。

| 文件 | 结构 | 谁读 |
|---|---|---|
| `sources.json` | `{version, help, sites:[{id,name,api,on}]}` | 点播页，30 分钟热更新 |
| `live.json` | `{version, channels:[{name,group,url?,page?}], fail, checked}` | 直播页；有 `url` 才直连，只有 `page` 走官网兜底。`url` 允许 http（2.7.7+ 走壳内 `/__proxy` 转发；旧版客户端自动忽略 http 源），`page` 只收 https |
| `nurture.json` | `{version, items:{key:{…deadSince,tries,lastTry,why}}}` | 只在 CI 里用，App 不读 |
| `catalog.json` | `{version, updated, source, items, rails, rankings, calendar}` | 片库热更新 |
| `latest.json` | `{version, size, url, notes, updated}` | 检查更新；`notes` 用 `\n` 分行 |

App 端版本比较是 `Number(version.replace(/\D/g,''))`，所以**别用 `2.6.10` 这种末位两位数的版本号**（2610 > 270，会判成比 2.7.0 新）。

## 6. 代码规矩

- `MainActivity.java` 有历史包袱，改之前先读上下文，别整段重写
- PowerShell 脚本按 ANSI 读文件，**build.ps1 里只能写 ASCII 注释**
- 改文件先读再写；历史上出现过「用写模式打开同一文件再读」导致源文件被截成 0 字节的事故，`tools/safe_edit.py` 就是为它加的
- 网页线路（第三方 iframe 播放器）拿不到画面控制权，比例、字幕、手势都只能作用于直连片源
- 测试：仓库根目录一条命令，不需要 SDK 和签名

```bash
node --test tests/*.test.cjs     # 43 项
```

## 7. 多 Agent 协作

- **主分支始终可构建**。开发走 `feat/<主题>` 分支，PR 合并前至少跑一遍上面那组测试
- 一个功能的改动尽量只碰一个模块，减少并行冲突
- **推 `app/**` 等于直接发版**。没验证完的改动先放 `feat/` 分支；确实要推 `main` 又不想发版，提交信息里写 `[skip ci]`
- 改 `.github/workflows/` 只能由仓库 owner 在网页提交（机器人令牌没有 Workflows 权限）
- **改完必须更新 `docs/PROGRESS.md` 顶部**：日期、版本、改了哪些文件、验证方式、留给下一位的坑
- 需求、待办、结论写进 `docs/TODO.md`，别只留在对话里
- 不要在没验证的情况下改 `sources.json` / `live.json` 的结构，那会直接打到所有用户的手机上

## 8. 验收

发版前至少确认：

- `apksigner verify` 通过，签名指纹与本仓库历史一致
- 真机 `adb install -r` 覆盖安装成功，版本号显示正确
- 首页有内容、点播能起播、直播页能出列表、设置页版本号与 `latest.json` 一致
