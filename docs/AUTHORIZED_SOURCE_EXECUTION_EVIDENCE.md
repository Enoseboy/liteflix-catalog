# 2027-01-02 执行证据（本地，非 GitHub Actions / 真机）

基线: Enoseboy/liteflix-catalog main 93e548d483e66b50024ccd94c97774c64d3b340e。
TV 基线: Enoseboy/liteflix-tv main 41d3cfce66939f5e5e95366d18ec3687ebae80d1。
从 GitHub 连线读取指定提交的文本源码、清单及测试，未获取第三方媒体。
 
- 旧 Node 测试：208/208，通过。
- 新专项 Python：18/18，通过（含真实合成 TS 本地 FFmpeg 解码 320x180）。
- 生产输入 sha256sum -c：sources/live/candidates/nurture 四个文件全 OK，dry-run、暂存及 rollback 后无变化。
- rollback 提案的 sources/live 与原输入逐字段相等。
- TV 只读检查：4/4，通过。共享目录 9 站、116 频道（按名称）、71 HTTPS 直连、1 HTTP 待兼容、47 仅官网入口。TV 实播未测。
- 没有真实授权批准项；没有网络实播请求、没有新入库、没有确认失效/4K/长播；以下 decode/failed null 表示本轮未测。
- 当前离线导入仅登记无查询参数的地址；历史三条含查询参数的直连仍保留在正式目录，不将登记数混作总数。

## Dry-run 输出
```json
{
  "as_of": "2027-01-02T05:20:55.474351+00:00",
  "cms": {
    "approved": 0,
    "decode_4k_sample_count": null,
    "decode_pass_this_run": null,
    "device_playback_verified": null,
    "new_registry": 12,
    "pending_or_unapproved": 12,
    "probe_failed_this_run": null,
    "quarantined": 0,
    "reason_counts": {},
    "registered_existing_unique": 9,
    "registry_unique": 12,
    "staged_additions": 0,
    "status_counts": {
      "authorization_pending": 12
    },
    "tested_this_run": 0
  },
  "delta": {
    "cms": {},
    "live": {}
  },
  "device_playback_verified": null,
  "feed_errors": [],
  "live": {
    "approved": 0,
    "decode_4k_sample_count": null,
    "decode_pass_this_run": null,
    "device_playback_verified": null,
    "new_registry": 82,
    "pending_or_unapproved": 82,
    "probe_failed_this_run": null,
    "quarantined": 0,
    "reason_counts": {},
    "registered_existing_unique": 69,
    "registry_unique": 82,
    "staged_additions": 0,
    "status_counts": {
      "authorization_pending": 82
    },
    "tested_this_run": 0
  },
  "live_channel_names": 116,
  "official_page_only": 47,
  "offline": true,
  "previous_as_of": null,
  "priorities": [
    "P0: obtain rights evidence for unapproved sources",
    "P1: investigate failed/degraded samples without bypassing access restrictions",
    "P2: review staged proposal before any production change"
  ],
  "production_changed": false,
  "production_delta": {},
  "production_live_direct_urls": 72,
  "production_sites": 9,
  "quarantine_review": [],
  "source_ref": "93e548d483e66b50024ccd94c97774c64d3b340e"
}
```
