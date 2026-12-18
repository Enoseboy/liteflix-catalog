# 滚动找源：公开片库候选（影子模式）

旧的日常测源不变。这个工具单独回答“今天从可枚举的官方目录发现了什么没见过的作品”，不把目录可读、页面打开或命中数量当成能播，也不找私有接口、受保护的流地址或未授权转载。

| 目录 | 实际枚举方法 | 审核边界 |
| --- | --- | --- |
| [Blender Open Movies](https://video.blender.org/c/blender_open_movies/videos) / [Studio Films](https://studio.blender.org/films/) | 首选 [公开 PeerTube 频道 JSON API](https://docs.joinpeertube.org/api-rest-reference/api/video-channels.html)，按页读本地官方 Blender 公共视频记录。结构异常或暂时网络/服务器故障时，可另查 Studio HTML 项目索引；401/403/429/451、302、非预期类型等不切备选。 | 逐件检查官方作品/许可页；官方收录不足以证明可作为 LiteFlix 直连，署名、地区、完整版和儿童适龄分别确认。 |
| [NASA Image and Video Library](https://images.nasa.gov/) | [公开 JSON 搜索接口](https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf)：地球纪录片、太空纪录片、地球科学交替检索，各自分页。 | [NASA 使用说明](https://www.nasa.gov/nasa-brand-center/images-and-media/)不是所有条目的许可；有第三方素材。仅粗筛标题明确的预告/花絮，未知语言、是否正片和使用权从不猜。 |
| [Library of Congress National Screening Room](https://www.loc.gov/collections/national-screening-room/) | [官方 API](https://www.loc.gov/apis/json-and-yaml/requests/endpoints/)按动画、纪录片分页；只用官方、无参数的作品详情 URL。 | [权利说明](https://www.loc.gov/collections/national-screening-room/about-this-collection/rights-and-access/)明确需逐件核对。本次实际收到 HTTP 403，按拒绝记录并冷却 24 小时，未更换代理或绕行。 |

## 本地试跑

在 Git 工作树以外选已有的本机专用目录，Python 3.10+，无依赖。首次运行自动创建一个本地检查点；之后复用同一目录。示例（PowerShell，目录只需建一次）：

    $state = Join-Path $env:LOCALAPPDATA 'LiteFlix-CatalogScout'
    New-Item -ItemType Directory -Force -Path $state | Out-Null
    $report = Join-Path $state ('discovery-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '.json')
    python tools/discover_public_catalogs.py --online --state-dir $state --budget 2 | Set-Content -Encoding utf8 $report

每轮最多发两次目录请求，主接口与 HTML 备用各占一次预算。可接受的请求是匿名 HTTPS 到代码固定的官方端点，不跟随跳转、列表给出的下一页链接、作品链接或任何媒体链接。每页最多 5 条（Blender 的公开索引一次读取，再在本地切页），最多扫每个查询前 64 页；单次响应上限 384 KiB，带超时。HTTP 429 尊重 Retry-After，其他暂时故障退避；失败的页不跳过。不同查询的页码独立，公平轮转不会因某目录故障只盯同一个词。目录末页回到首页找新入库作品；用“目录 + 官方 ID”去重，不用标题模糊合并不同来源。检查点保存最近的 4,096 个 ID，早期 ID 淘汰后可能再次列为候选。不自动将 Blender Studio 项目 ID 与 PeerTube 视频 ID 合并为同一作品，不承诺跨来源识别同一作品。公开频道的计数含预告、幕后或其它节目；只排除标题明确的预告/幕后等，不猜测正片、授权、年龄或原始语言。

输出是 catalog_discovery_review_only 报告。每条新候选含官方来源、名称、作品页、权利证据入口、日期和查询页码；每轮另给检查了几页、重复多少、过滤多少、失败原因和延时。退出码 0 = 至少一个目录返回合格元数据（可能本轮无新条目）；2 = 检查点/目录失败，拒绝继续；3 = 没有有效页，不能当成已完成检查。意外中止如果遗留 .lock，须先确认没有进程仍在跑，才可清理该空锁目录。

## 三道线不要合并

1. **找源**（本分支）：只查候选，reviewed、probe_allowed、publish_allowed 均固定为 false。已知可读目录与能否播放无关。不消费旧的养源状态、不写任何现有线上清单。
2. **审核＋测源**（另行实现或合并）：人工核对作品单独许可、目标使用方式、地区、期限、片长和语言/年龄口径。另行登记并核对通过后才能允许探测；验证 HTTP 之外还需目标设备真正解码推进，以及长播、首帧、换线，失败保留证据。拒绝授权不进入播放测试。
3. **发布**（本分支未接）：须另行审核实际合法播放结果，审查人核实才进现有发布流程。没有部署调度、没有修改 app/、没有写线上 JSON、没有发 APK、没有承诺央视等直播直连。

## 2026-12-19 W256 实测

同一检查点三次运行。第 1 次 Blender 第 1 页 5 条 + NASA 地球纪录片 2 条，另过滤 1 条明确预告；第 2 次 NASA 检出 2 个重复、LoC 403；第 3 次 Blender 第 2 页 5 条 + NASA 换查太空纪录片 4 条，其中另过滤 1 条不合条件题录。共 16 条不重复待审官方题录，实际媒体探测 0 次、正式新增可播放源 0 个。Blender 目录当时列出 19 个作品卡片，NASA 搜索不会等于固定片名表；样例有 [Wing It!](https://studio.blender.org/projects/wing-it/) 和 [A Tunnel Through Time](https://images.nasa.gov/details/GRC-2014-CM-0141)。未把标题当“完整视频”的证明。仅实际验证元数据读取，未验证实际画质、授权、家庭网络、电视/手机播放。

手工抽查三条作品许可页（并非脚本自动判定）：[Wing It!](https://studio.blender.org/projects/wing-it/pages/licensing/) 和 [Spring](https://studio.blender.org/projects/spring/pages/about/) 署名 CC BY 4.0；[Sprite Fright](https://studio.blender.org/projects/sprite-fright/pages/about/) 署名 CC BY 1.0，且为恐怖喜剧，不能直接打到少儿类。标识、第三方内容及另作限制的素材不纳入；这仍不是播放验收。

离线回归：python -m unittest discover -s tests -p test_discover_public_catalogs.py -v（12 项）；原有 node --test tests/*.test.cjs 不受影响。


## 结构化目录适配与桌面解码补验

续轮 W256 CLI：官方频道原始总数 23。两页实际各收 5 条目录记录，排掉 5 条标题明确的预告/制作花絮，余 5 条仍只是待审视频记录（包括 HERO showcase，不能据此推定正片）。自动阶段仍是 0 媒体探测、0 发布。遇 LoC 403 正常退避。单独核权后，Wing It! 在桌面 Chrome 限流环境实际解码 1080p 并从起点跳到 50 秒继续出帧；不等于手机/TV/生产验收。见[实测](debug/2026-12-19-official-works-qa.md#桌面-1080p-出帧与拖动补验)。

适配后离线回归 15 项；旧进度中“12 项、只验元数据”是第一轮记录，不覆盖本轮。
