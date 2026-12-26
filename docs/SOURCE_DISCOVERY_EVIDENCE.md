# 官方片库找源流水线（Evidence Scout v0.1）

这条独立工作流只做可公开访问的节目**元数据发现**，不等于媒体播放可用、不会修改现有线上契约、不获取真实音视频文件，也不会触发发版、旧找源/测活或自动发布。当前业务安全边界是私用有明确权限的节目，音乐轨含义或权利未知时不能下载/解码。复用的是 HolyArrs 的模块分工思想，不使用其源代码、下载机制或外部索引服务。

## 动态路径

| 路径 | 方法 | 约束 |
|---|---|---|
| [Open Images](https://www.openbeelden.nl/api.en) | OAI-PMH `oai_oi`，近期滚动7天、EYE 历史档按实际 OAI 修改日期的7天窗口推进；服务器返回的续页 token 作为不可信数据按长度和字符校验后 urllib 编码 | `set=eye` 已由 ListSets 真实核对。逐记录 ID、标题、许可声称和时长入待审队列；不是画质或内容授权证明。小于90秒的明确短素材不列节目候选。 |
| [Blender PeerTube 官方频道](https://video.blender.org/c/blender_open_movies/videos) / [API](https://docs.joinpeertube.org/api-rest-reference/api/video-channels.html) | 固定官方 REST 频道，分页取节目记录，核公开状态、官方频道及本地发布者，过滤标题明确的花絮或预告 | 不下载视频，不用媒体 URL、不把片名证明为完整版 |
| [NASA Image and Video Library API](https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf) | 地球/太空主题轮转搜索、分页，按官方 nasa_id 存题录 | NASA 一般政策不足以证明逐片权利、音轨或第三方素材权利 |

以目录+官方 ID 去重，绝不以片名猜测同一节目；同条目的变化更新元数据，删除标记保留历史但退出活跃优先队列。JSON 目录每主题最多100页，此限制不代表完整覆盖。最多4096条，不静默驱逐旧证据，达到上限报告阻塞。每次工作流2次元数据请求（命令行预算最多4次）。HTTPS 固定域名/路径，标准系统证书验证；连接/DNS/TLS 合计耗时单列，并区分 TLS 错误、HTTP/网络异常。单次响应上限768 KiB、socket 超时7秒、总读取计时15秒（最后一次阻塞读可能延长到一个 socket 超时）；Actions 外层5分钟上限。禁止跳转、不访问目录中嵌入的媒体 URL、不读取音视频 MIME 内容。401/403/429/451 不回避、不绕行且尊重 Retry-After；瞬时网络异常退避至少1小时。EYE 历史查询超时/超尺寸则在冷却后尝试更窄日期窗，不跳日期、不把 HTTP200 当成功记录。连续历史扫描可跨月推进。

## 分层准入

- 元数据只产生待审题录；实际媒体、整片、独立双线、两端真机、正式可用数全部独立记录，本工作流中均固定0。报告还区分累计元数据、本轮新增、活跃和撤回。
- `review_gate` 是尚未接入任何媒体执行器的纯规则接口。必须有同作品ID的逐件证据、完整正片、符合私用范围的明确授权/公版、且逐版本确认不含受保护的音乐；即便通过评审也不改变自动题录的 probe/publish false。
- `independent_service_count` 是仅对可信外部证据的纯规则：需经核验的独立运营主体、同一剪辑版本、已通过媒体技术验证和实际宽高至少1920×1080；不是按域名、多个编码或同源 CDN 计数。
- 元数据排序倾向完整长节目和公版/宽松许可声称，受限制许可不加分；真正的分辨率、音频/字幕语言、实际质量/长播及家庭网络由后续独立验收。既有 Jellyfin 离线合同 V0.1 可作为后续私有库接口，不需要在此工作流放入凭据。不能使用模拟测试或服务器存活填真实设备指标。

## 本地运行与工作流

```powershell
# 选仓库外的专用目录；离线和线上游标分开。
python scripts/authorized_source_discovery.py --state-dir <专用目录> --budget 4
python scripts/authorized_source_discovery.py --online --state-dir <专用目录> --budget 2
python -m unittest discover -s tests -p test_authorized_source_discovery.py -v
node --test tests/*.test.cjs
```

候选工作流 `.github/workflows/authorized-source-discovery-evidence.yml` 仅 `workflow_dispatch`；默认 synthetic dry-run，选择 online 后只查固定官方元数据端点；`contents:read` 且 checkout 不留凭据。Online 缓存只保存 branch-scoped 目录游标/题录并严格验证恢复数据，输出 evidence JSON artifacts（30天）。缓存可能过期/驱逐，报告计数即这个已恢复的检查点，不冒充外部累积台账；状态报错则停止，不默认清空。GitHub 手动新工作流需要默认分支存在对应工作流定义后才可从 Actions 页面触发，分支文件单独存在不能当作已执行。仓库规则要求 owner 可用的工作流权限，若普通分支推送被拒绝，不绕过权限；保留本地文件供审核。

## W256 2026-12-26 实测记录

- 基线从实际最新远端 main `783ec1892a09f8a8514fa4a0aaa4c513f1a4e41e` 开隔离分支，不触碰原工作树。
- 初始一般目录两轮：4次匿名 HTTPS 元数据请求(均200)：Open Images最近7日0、Blender 5条原记录/2待审、NASA地球3/2、Open Images历史8/6；累计10元数据题录，含明确短素材，非成品片源。
- 筛选修订后使用独立新检查点再两轮：4次均200；Blender 5/2、NASA地球3/2、近期 Open Images 0、历史 EYE 2014-11 窗口0；该检查点累计4，不能和初始10相加。
- 实际 `ListSets` 公共元数据 200：14个馆藏，其中 EYE setSpec `eye`；官方 `GetRecord` 200（作品 ID `oai:openimages.eu:685757`，datestamp `2013-12-02T20:58:32Z`、set `eye`）。2013-12整月定向查询请求 HTTP200，连接/DNS/TLS合计970ms、到响应头2938ms，正文读取达到总时限，0有效页、0新条目；尊重1小时冷却，不继续反复尝试。已改为7天起始窗口、超时缩半，后续在冷却到期后才能实测该最终归档查询。此前所有代码阶段的线上媒体请求/实际播放均0。
- 最终 schema4 离线合成运行：4页3虚构候选、更新1（跨 lane 同 ID），全部媒体相关正式计数0；Python 35/35 通过。
- 原有工作流、App、sources/live/candidates/nurture/catalog/config/latest JSON 未改。真实媒体/手机/电视/正式入库均0；没有 APK 发布。

逐轮已保存的 JSON 证据：[debug/2026-12-26-authorized-discovery-v01.json](debug/2026-12-26-authorized-discovery-v01.json)。
