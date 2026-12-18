# 2026-12-19 · 正片权限证据与小流量抽测（W256）

这份记录是 **候选审核和 HTTP 传输证据**，不是 LiteFlix 播放通过、片库源上线或家庭网络可用。没有改 App、生产 JSON、活动工作流或 APK。

## 可继续验证：同一个官方多作品目录

- [Blender 官方频道](https://video.blender.org/c/blender_open_movies/videos)和 [PeerTube 公开 API 参考](https://docs.joinpeertube.org/api-rest-reference/api/video-channels.html)。W256 本轮匿名读 [第 1 页](https://video.blender.org/api/v1/video-channels/blender_open_movies/videos?sort=-publishedAt&count=5&start=0)及 [第 2 页](https://video.blender.org/api/v1/video-channels/blender_open_movies/videos?sort=-publishedAt&count=5&start=5)，都 HTTP 200；返回的总数 23 是频道视频条数，**不是 23 部正片**。首两页有 Overgrown 1:21 预告，以及 Sintel、Caminandes、Singularity、Charge 幕后；不能按频道归属或标题带 Open Movie 自动入片库。
- 合并现有 Studio 作品列表和官方视频频道时，用逐件审核的 **作品 ID ↔ 官方视频 ID** 映射，不能用模糊片名、长度或语言猜配。相同频道是同一官方来源，并非两路独立线路。入选后仍要按 [PeerTube 视频 API 文档](https://docs.joinpeertube.org/api-rest-reference/api/video.html)逐件确认 Public、本地官方频道、下载允许、合法版本和不变的署名要求。不要读取或固化动态签名、鉴权字段；不访问有访问限制的文件。媒体 URL 可随转码变化，应从已审核、公示的标准接口读取，不把本轮对象存储地址静态写入 App。

| 作品 | 权利、节目属性 | 官方正片入口 | 本轮技术证据及决策 |
| --- | --- | --- | --- |
| Wing It! | [项目许可 CC BY 4.0](https://studio.blender.org/projects/wing-it/pages/licensing/)；署名 © Blender Foundation，并链接项目和许可证，保留完整片尾；商标、Logo 和另作例外的内容不重用。官方视频题录标记英语（未逐句听验），少儿年龄尚未核实。 | [官方完整 3:58](https://video.blender.org/w/pkDDcE7HiLU3UTGmRV1nJG) · [公开文件信息](https://video.blender.org/api/v1/videos/pkDDcE7HiLU3UTGmRV1nJG)；Public、允许下载，文件来自同一官方域。PeerTube 许可证字段 Unknown，不替代单独的官方项目许可证。 | 两次 HTTP 206：起始 262,144 B、中点 65,536 B。起始 MP4 容器实读 1920×1080、237.917 秒、有音轨；中点字节按声明范围返回。优先做后续终端解码/拖动试验；目前仅协议＋容器证据，不计已播。 |
| Spring | [作品许可 CC BY 4.0](https://studio.blender.org/projects/spring/pages/about/)；按官方要求署名 © Blender Foundation 与其项目页，保留片尾，标识/非本项目素材不复用。官方写明无对白、6+ PG；可复核到 6+ 动画，不能标英语对白动画。 | [官方完整 7:44](https://video.blender.org/w/8B5QmoLSS3mWJ4fmZZu3Ye) · [公开文件信息](https://video.blender.org/api/v1/videos/8B5QmoLSS3mWJ4fmZZu3Ye)；Public、允许下载。 | 起始、中段与末尾 3 次 HTTP 206，读取 262,144 B＋65,536 B＋262,144 B；采样未读到完整 moov，故 1920×804、464 秒仅是官方 API 声明，不是解码或 1080p 证据。 |
| Sprite Fright | [CC BY 1.0](https://studio.blender.org/projects/sprite-fright/pages/about/)；署名 © Blender Foundation 并保留出处与片尾。官方定义恐怖喜剧，不能归入少儿推荐。 | [官方完整 10:30](https://video.blender.org/w/mziZQzmf95pGMSqk7BPZvi)，官方频道题录匹配；非 2:21 制作秀。 | 为限制单轮流量，本次不请求文件、不声称可播。 |
| Big Buck Bunny / Sintel | [Big Buck Bunny：CC BY 3.0](https://peach.blender.org/about/)与 [Sintel：CC BY 3.0](https://durian.blender.org/about/)，完整播放保留片尾。为目录候选，不计本轮首三轮 16 条新增。 | [Big Buck Bunny 官方发布](https://peach.blender.org/download/)与 [Sintel 官方下载索引](https://durian.blender.org/download/)。 | 经典下载目录在 W256 返回 HTTP 403；Sintel 出版者索引列的是明文 HTTP 第三方镜像，这轮不测试、不替换域或绕行。后续可单独核验其官方 PeerTube 发布。 |

刚才网络总共读取 917,504 B 视频文件内容（5 个小范围，内存即读即丢）。所有抽测只用了官方文档列出的公开文件，未登录、不跟随跳转、未复制或下载整片、不走第三方 CDN/镜像、不触发 P2P。HTTP 字节范围证明服务器能按偏移取样，不等于播放器拖动进度、持续播放、可听音频、设备适配或网络稳定。此段仅记录最初的字节抽测；下文有单独做的桌面解码补测。未验证两个独立来源，也无手机/电视终端 QA 和发布资格。

## NASA：完整官网节目入口已确认，暂不当站内播放源

[NASA 媒体使用政策](https://www.nasa.gov/nasa-brand-center/images-and-media/)针对美国及特定使用方式，并明示第三方受保护素材不随 NASA 发布一并授予他人权利；不能拿通用政策给整部联合制作剧目授权，也不能移出官方平台时冒用 NASA 标识、暗示背书。

| 候选 | 可以确认的事实 | 仍未完成 |
| --- | --- | --- |
| [A Tunnel Through Time](https://www.nasa.gov/altitude-wind-tunnel/) | NASA Glenn 官方出版 SP-2010-4609，NASA 新闻页明确分别提供[试看节选与“Watch the full version”](https://www.nasa.gov/centers-and-facilities/glenn/inventor-of-air-conditioning-helped-chill-nasa-wind-tunnels/)。是完整纪录片，不是把预告当影片。 | 历史影像、音乐等成分用于 LiteFlix 的逐件许可和地区口径未核实；未请求媒体文件。 |
| [Our Alien Earth: Greece](https://plus.nasa.gov/video/our-alien-earth-greece/) | NASA+ 官方系列中的完整一集，不是预告。 | 未找到面向本 App 的整集再分发许可或公开官方合作接口；只保留官网入口。 |
| [Planetary Defenders](https://plus.nasa.gov/video/planetary-defenders/) | NASA+ 官发正片；另有[明确的独立预告](https://plus.nasa.gov/video/planetary-defenders-documentary-official-nasa-trailer/)，不应混入。 | 找到预约式发布及播放页，不等于取得作品音乐、影像和本地区跨站权利；只保留官网入口。 |

## 下一步（不自动发布）

先为已核权的 Wing It! 设计隔离版官方 MP4 数据适配，再按现有「真机通过才下一版」流程测首帧、实际画面与音轨时间戳、进度拖动到中段、回退和错误提示；Spring 只按无对白 6+ 动画测试。NAS/自有授权库可以扩大内容量；以上单一官方短片目录不解决商业影视库或央视直播覆盖。


## 桌面 1080p 出帧与拖动补验

W256 上用独立无现有用户状态的 Chrome 测试进程，媒体仅由临时本机测试代理读取上一节核权的同一 Blender 官方 MP4；不访问其他媒体、没有重定向、没有录屏，不使用手机或电视。上游每次最多申请 2 MiB，累计硬上限 10 MiB。3 次上游完整 206，共读到可计数的 6 MiB；另 1 个已占用预算的请求在浏览器收尾时关闭，本轮计入预算不超过 8 MiB，未存视频。

- 起播：回调在播放器到 0.227 秒时累计 6 帧，媒体帧时间 0.208 秒；Chrome 实际解码尺寸 1920×1080，媒体时长 237.917 秒。
- 拖动：设到 50.000 秒，等待 seek 完成；播放器达到 50.115 秒，媒体帧时间 50.125 秒，累计回调 10 帧，媒体错误为 null。上游确有远离文件起点的范围请求。不是只检查 HTTP 或文件头。
- 测试静音，未验听感；未验持续长播、断网、正式 App 域的 CORS、手机、电视、家庭网络或第二路源。测试用本机转发只用于控制证据采样预算，**不代表站点跨域已过，也不是产品要部署的代理方案**。
