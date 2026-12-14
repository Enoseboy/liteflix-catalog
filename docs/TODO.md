# LiteFlix 待办池

> 2026-12-14 起源码根改为 `app/`。本文件中早期条目写的 `src/xxx` 现在对应 `app/xxx`，`src/android` 对应 `app/android`，`tools/`、`docs/` 路径不变。


> 想到的、定下的、推迟的都记这里，做完划掉或删掉。上位规则见 `AGENTS.md`，交接日志见 `PROGRESS.md`。

## 定了，等条件

- [ ] **HTTPS 反代 / 聚合源（路线一：Cloudflare Workers 或国内反代）**（用户 2026-12-13 定，暂缓，等有时间再啃）
  - 想法：把 http 源或组播转单播接口，用一层反代统一输出成 `https://自己的域名/cctv1.m3u8`，并注入 `Access-Control-Allow-Origin: *`，前端 hls.js 零改动就能播
  - 为什么值得做：这是唯一能「一套代码通吃 http / 无 CORS 源」的办法，做完央视全台 + 卫视都能进 App
  - **三条路的代价（已核过，别再重复试）**：
    | 方案 | 成本 | 坑 |
    |---|---|---|
    | Cloudflare Workers | 免费 10 万请求/天 | `*.workers.dev` 国内基本被墙，要自有域名 + CF 代理；HLS 一秒一分片，十来个台一天就能跑满额度；而且要能拿到**可访问的 http 源**才有东西可代理 |
    | 国内 VPS（阿里/腾讯轻量 + nginx 反代 + CORS） | 约 25–60 元/月 | 最稳、延迟最低，还顺带把 AList / Emby / 反馈后台 / 海报缓存一起搞定（和下面 VPS 那几条合并做） |
    | **App 内本地代理（推荐先试）** | 0 元 | 壳子里开一个 `127.0.0.1` 的 mini HTTP 服务转发上游，`network_security_config` 只对 `localhost` 放行明文（`usesCleartextTraffic` 仍然 false），代理层补 CORS。不用域名、不用备案、不用云服务，手机上什么网络都能用 |
  - 卡在哪：上游得先有真能连的 http/组播源（组播转单播本身就要在国内网络里有出口）；商用聚合源的版权问题自己掂量
  - 解锁条件：① 用户说开始；或 ② VPS 买了（可合并做）
  - 真开始做时的验收点：清单 200 + `#EXTM3U`、第一个 `.ts` 分片 200 + CORS、手机实播 3 秒不断流

- [ ] **Emby / Jellyfin 客户端**（用户 2026-12-13 定）
  - 做什么：设置里填「服务器地址 + 用户名/密码或 API Key」，列表/搜索走 `/Items`，播放走 `/Videos/{id}/stream?static=true`（或转码直出 m3u8），字幕走 `/Subtitles`
  - 为什么：协议标准、字段几乎不变，比采集站稳；片源是 4K/蓝光，干净无广告
  - 卡在哪：需要用户先有服务器或公益服账号（公益服要签到保号）；没有账号时无法联调
  - 解锁条件：用户给出可用地址 + 账号，或自己搭好 VPS（和 AList 那条一起做）
  - 注意：别把账号写进代码；和 AList 一样存本地设置，不进片库

- [ ] **官采 / JSON 解析接口（TVBox 那套）**（用户 2026-12-13 定）
  - 做什么：正版页面 URL → 解析服务 → 直出 m3u8，作为「画质最好」的一档源
  - 为什么：原生 1080P/4K、基本没有赌博贴片
  - 卡在哪：公共配置仓库地址 404（2026-12-13 实测两个），解析域名一天一换，多数不带 CORS 头，寿命短
  - 解锁条件：找到 2-3 个可长期用的解析入口，且带 CORS 或能走壳子代发
  - 前置：先把直播和现有 7 家片源打磨稳（用户要求）

## 排队中

- [ ] **发版还差两步（用户操作）**
  - 建 `.github/workflows/release.yml`（App 令牌无 workflows 权限，只能网页建；内容在 `dist/release.yml`）
  - 填两个仓库 Secrets：`KEYSTORE_BASE64`、`KEYSTORE_PASSWORD`（base64 在 `tmp/keystore.b64.txt`，密码在 `src/android/signing/password.txt`）
  - 弄完在 Actions → release → Run workflow 跑一次 2.6.7 验证；跑通后本地 `publish_update.py` 就可以退休了

- [x] **GitHub 每日测活保活（流水线已通，定时待观察）**
  - 已就位：`scripts/discover_sources.py`（找源+初筛）、`scripts/probe_sources.py`（点播）、`scripts/probe_live.py`（直播）、`scripts/nurture.py`（养源池），均在 `Enoseboy/liteflix-catalog`
  - `probe-lists.yml` 已建（用户 2026-12-14 00:32 网页提交）；手动 Run workflow 第 2 次成功，机器人生成 `chore: discover + probe` 提交
  - **未验证**：`cron: "0 19 * * *"` 至今 0 次自然触发（截至 2026-12-14 10:15）。若再等一天仍为 0，考虑改成多次 cron 或换 workflow_dispatch + 本地定时
  - 实测产出：直播 73 → 80 台，点播候选 3 个全不通、未误收；点播新收 `ffzy1.tv` 是候选池里唯一真活的
  - 想加新找源站点：改 `discover_sources.py` 顶部的 `UPSTREAMS`，或在 workflow 里加 `--url`
  - 规矩：点播连续 3 天不通才进池、直播连续 7 天；**不删**，搬进 `nurture.json` 每轮唤醒 25/20 个；官网频道（只有 page）永不挪动
  - 本地一条命令也行：`python tools/probe_live.py` / `python tools/probe_sources.py --pool candidates.json`

- [ ] **更全的直播频道**（2.5.0 已收核心 16 台，剩下的等上面那条反代）
  - 现状：**80 个台**（2026-12-14 自动测活后）；核心 16 台（央视 8 + 卫视 7 + CGTN）点了走官网（浏览器打开，1080P 不失效），其余按 https 直链测活结果留存
  - 还缺：北京卫视、广东卫视（官网在电脑上连不通，未验证）；央视 9/10/11/12/14/15/17、CCTV-4 欧洲/美洲
  - 改进方向：等 HTTPS 反代做完，把 http / 组播源自接进来；短期只能继续找 https 直链
  - 注意：放行明文要按域名精确列出，别开全局 `usesCleartextTraffic`

- [ ] **别再盲扫公共源列表了**（2026-12-13 结论）
  - fanmingming 的 `ipv6.m3u` 全是 `http://[2409:...]` 明文 IPv6，`usesCleartextTraffic=false` 用不了；YueChan 的国内台是 `rtp://` 组播，也不可用；iptv-org 里没有央视头牌和大卫视
  - 结论：公共列表这条路已经挖到底，除非放行明文或上反代，否则加不出新台

- [ ] AList 私有网盘源（等 VPS）
- [ ] 仅 WiFi 播放开关（约半小时）
- [ ] 老机型 WebView 验证（需要一台 Android 8/9 的设备）
- [ ] 反馈后台 / 海报缓存（等 VPS 一起做）

## 已完成

- [x] 自动发版流水线（2026-12-14）：`build.ps1` 参数化 + 版本注入 + `release.yml` + `scripts/make_latest.py`
- [x] 搜源 → 初筛 → 严格测活 → 养源池（2026-12-14，Actions 手动跑通）
- [x] 片源 / 直播清单 30 分钟热更新 + 条数变化轻提示（2.5.3）
- [x] 画面比例 5 档：自适应 / 铺满 / 拉伸 / 16:9 / 4:3（2.6.3）
- [x] 字幕：OpenSubtitles 自动配对（IMDb 号优先、山寨片过滤）+ 手动搜 + 粘贴链接 + 字号/上下/±0.5s（2.6.6）
- [x] 横屏全沉浸；点画面出状态栏，再点隐藏（2.6.6）
- [x] 片源联网搜索（2.2.0）
- [x] 播放器手势分区：左亮度 / 右音量（2.2.6）
- [x] 卡顿自动换源（2.3.4）
- [x] 自动跳过贴片广告（2.3.6）
- [x] 直播频道（2.4.3，58 个 https 台，可热更新）
- [x] 核心 16 台 + 官网兜底（2.5.0）
