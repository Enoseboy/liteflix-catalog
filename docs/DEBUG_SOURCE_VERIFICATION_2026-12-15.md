# 片源验证：离线影子报告（未接管线上）

2026-12-15 UTC+8；LiteFlix 2.7.1 基线 `43aef54`。不发布、不接入自动找源、不改现行留源规则。

## 现状及不易误判的标准

[Actions #49343875149](https://github.com/Enoseboy/liteflix-catalog/actions/runs/49343875149) 成功完成找源、点播/直播测活和清单提交。点播清单保留 8 个入口，其中只有 1 个真实样本清单在这次探测报告中呈现 m3u8 正常；这不等于其余 7 家已经确认不可播，也不等于成功样本已在手机出画。旧任务以接口成功保留点播站，不能用它的总数算播放成功率。线上仍按既有逻辑运行。

| 检查层 | 通过代表什么 | 不代表什么 |
| --- | --- | --- |
| 目录 | 至少两页不同条目，稳定条目 ID，抽样详情能返回同一条目的播放入口 | 有正版播放权、整个目录可播 |
| HLS 交付 | 清单能识别成 media，或 master → 列出的 media variant；同一 media playlist 中至少两种分片 URI，有 HTTP 响应和符合 TS/fMP4 的字节前缀 | 完整分片已下载、真实解码、手机 CORS、可播时间或清晰度 |
| 安卓实播 | 有获准在目标设备和家庭 Wi-Fi 的手工实测记录，视频帧、时间轴、观察到的清晰度、缓冲/恢复指标达标 | 自动遥测、持续稳定率、其他标题均通过 |

**建议验收（候选线，不改变旧规则）**：每条拟入选线路从真实目录抽 3 个获得授权的节目，至少覆盖老片/新片（或不同长度片目），间隔高峰/非高峰；至少在目标家庭 Wi-Fi 测 5 冷 + 5 热，按每次统计通过率并报告样本数。冷启动首帧 ≤5 秒、同网络热启 ≤3 秒；5 秒以上黑屏或报错另记。每个样片 1080p 或更高至少 15 分钟，且不是只看 manifest 声明；每次故障后恢复 ≤5 秒、累计卡顿 ≤9 秒/15 分钟，另实际拖动、暂停恢复和手动换线后续播。验收不是要求正常播放时人为断网 15 分钟，故障场景是单独有控制的切换检查。遇授权中止、DRM/限制或来源异常停测，不绕过。无目标网络或真机证据时保持未验证。

第二路不只看域名不同：两条线路分别记录授权提供方、源站/媒体存储、配送/CDN（用匿名角色标签，不放真实地址）；验证 A 不可用时 B 同节目仍能播，切换沿用时间点并确认字幕/集号一致。若共享存储/CDN/账号令牌入口，只算同一故障域，不能宣传为独立备份。可调优先级为授权匹配→节目覆盖→实播→故障隔离，不按站点数量排名。授权入口登记、发布审批和留源规则不属于本报告。

## 在本机运行（本轮不抓源）

`python -B tools/source_verification_shadow.py <本地已授权证据.json>`（也可传 `-` 读标准输入）。输出只有小写匿名 candidate_id、三层状态和有限原因码，每层 pass/fail/pending 可同时独立出现；不做自动收录、自动淘汰或总体“可播”结论。不能把内部结果回写根目录 JSON。

输入为单条证据，最多 512 KiB，不可提交实际取证文件：
- `candidate_id`：自定非敏感短 ID，可与本地授权登记一致。 `evidence_kind`：`synthetic` 或确有权的 `authorized_local`。这个标记不是权利验证。
- `catalog`：`http_status`、`pages`（最多送必要的前两页 ID，不要名称）、`sample_item_id`（组内一致）、`detail_item_id`、`playback_entry_present`。
- `delivery`：同一个 `sample_item_id`、`manifest`（`http_status`、`text`）、master 时加 `variant`（同字段+在 master 中匹配的 `uri`），`segments` 中恰好 2 个不同的 `uri`、`http_status`、`prefix_hex`，超时可给 `timeout:true`。仅检查已有本地证据；URI 可用一致的代号，勿带令牌或外网地址。
- `client` 只接收目标 Wi-Fi 的 `device_manual` 安卓样本：同 ID，`platform:android`、`network:target_wifi`、`cache:cold/warm`，以及 `frames_presented`、`media_seconds_advanced`、`observed_height`、`startup_ms`、`rebuffer_ms`、`recovery_ms`、`seek_ok`、`resume_ok`。毫秒数据和恢复测试结果需来自经批准的现场记录，缺数据用未验证，不补 0。合成的证据无论参数如何都不能报安卓通过。

报告输入为人工提供的可信采样记录，工具不会读取手机、抓日志或自行证明这些字段真实，也不能替代版权审批。未处理密钥、加密播放、完整 HLS 规范、独立音轨、精确码率或多路径自动验证。

## 实际回归

- `python -B -m unittest discover -s tests -p test_source_verification_shadow.py -v`：11/11。两页/同一详情、假 HTTP 200 HTML、空清单、master 与 media 对应、TS/fMP4 前缀、分片 403/超时/假 200、重复分片、加密不尝试、安卓阈值、同条目对应、stdout 脱敏和线上契约字节未改。媒体字节和安卓字段都由本地测试造，不含正片；“通过”只指被验证的行为。
- `node --test tests/*.test.cjs`：改前改后均为外层 28 全绿，其中一个包装用例内层 15 全绿。
- `git diff --cached --check`，确认无 app、workflow、现有测活脚本、根 JSON 改动；未提交 main。
