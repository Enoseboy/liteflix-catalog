# LiteFlix

安卓手机上的影视 App：**Java WebView 壳 + 内嵌网页界面**，片库和片源清单远程热更新，APK 自签名私发。不是网页项目，也不是上架应用。

这个仓库同时承担三件事：

1. **源码**：`app/`（网页界面 + Java 壳 + 构建脚本）
2. **分发清单**：根目录的 `sources.json`、`live.json`、`latest.json`、`apk/`
3. **自动维护**：`scripts/` 里的找源 / 测活 / 养源池脚本，由 GitHub Actions 每天跑

## 目录

```
app/                     应用源码，构建时整体打进 APK 的 assets/
  index.html  app.js  …  界面与逻辑（无前端构建，改完即生效）
  catalog-data.js        内置片库（离线首屏）
  android/               Java 壳、清单、图标、build.ps1
tools/                   本地工具：找源、测活、发布、源码防呆、真机调试
scripts/                 CI 用：每日找源测活（probe-lists）、发版写 latest.json
tests/                   node --test 单元测试，不需要 SDK 和签名
docs/                    协作规范、交接说明、待办、变更日志
apk/                     已发布的历史 APK
sources.json             点播采集站清单（App 热更新读取）
live.json                直播频道清单（App 热更新读取）
nurture.json             养源池：暂时不通但保留的源
latest.json              最新版本信息，App「检查更新」读它
```

## 本地构建

需要 JDK 21 和 Android SDK（platform 36 + build-tools 36.0.0）。

```powershell
# 签名文件默认取 app/android/signing/（不进仓库）
pwsh app/android/build.ps1 -Version 2.7.0
# 产物：app/dist/LiteFlix-Android-v2.7.0-TEST.apk
```

版本号会自动换算成 versionCode（`major*10000 + minor*100 + patch`），并写进 APK 清单，源码里的版本号不用手改。

在 CI 或别的机器上，用参数或环境变量指定工具链和签名：

| 参数 | 环境变量 | 说明 |
|---|---|---|
| `-AndroidSdk` | `ANDROID_SDK_ROOT` / `ANDROID_HOME` | SDK 根目录 |
| `-JdkBin` | `JAVA_HOME` | JDK 的 bin 目录 |
| `-KeyStore` | `LITEFLIX_KEYSTORE` | keystore 路径 |
| `-PassFile` | `LITEFLIX_PASSFILE` | 存密码的文本文件 |

## 发版

**推 `app/**` 进 `main` 就发版**，补丁位自动 +1（2.7.1 → 2.7.2），不用点按钮：

| 触发 | 结果 |
|---|---|
| 推 `app/**`（界面 JS/HTML、Java 壳、`build.ps1`） | 自动构建、签名、写 `latest.json`、提交 `apk/` |
| 推 `sources.json` / `live.json` / `candidates.json` / `nurture.json` / `docs/` / `tools/` / `tests/` | 只推送，不发版 |
| Actions → release → Run workflow，填版本号 | 升 minor / major 用（如 2.8.0） |
| `git tag v2.8.0 && git push origin v2.8.0` | 按 tag 版本发版 |
| 提交信息含 `[skip ci]` | 跳过所有工作流，不发版 |

产物是 `apk/LiteFlix-<版本>.apk` + `latest.json`。CI 用仓库密钥 `KEYSTORE_BASE64`、`KEYSTORE_PASSWORD` 还原签名，**签名文件本身永远不进仓库**。

调试期连续推会连跳版本、手机每次都会提示，所以攒成一次推，或者先推 `feat/` 分支。

## 数据管道（每天北京时间 03:00）

```
discover_sources.py  →  candidates.json  →  probe_*.py  →  sources.json / live.json
                                             ↓ 不通
                                        nurture.json（养源池，每轮唤醒重测）
```

## 接手开发

```bash
git clone https://github.com/Enoseboy/liteflix-catalog.git
cd liteflix-catalog
node --test tests/*.test.cjs     # 43 项，不需要 SDK 和签名
```

先读 `docs/AGENTS.md`（协作契约），再读 `docs/HANDOFF.md`（架构、契约、坑），改完在 `docs/PROGRESS.md` 记一笔。

- 开发走 `feat/<主题>` 分支 + PR，`main` 始终可构建
- 本地打 APK 需要签名文件（不在仓库里），新接手的人**只用 CI 出包**，别去要 keystore
- 改 `.github/workflows/` 要仓库 owner 在网页操作（机器人令牌没有 Workflows 权限）
