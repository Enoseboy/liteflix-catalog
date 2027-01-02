# 持续授权资源发现 v1 · 2027-01-02

## 目标与边界
独立 feat 分支试运行。保持原有 sources/live/candidates/nurture JSON 和现有脚本 CLI 原样；
新命令使用独立持久状态目录，不修改 app/**、latest.json、main 或 APK。
仅对经过人工批准且有明确分发/接入权利证据的公开 HTTPS 资源发送请求，不探测未经审核的历史聚合源。
TV 共享目录，但播放证据单独统计。本方案不部署开放代理、不绕过 CORS、鉴权、地区限制、DRM 或付费限制。

## 渠道
- TVBox：解析获准的配置 JSON，字符串内 URL、注释和末尾逗号处理；只登记 type=1 且符合现有 CMS 根地址契约的候选。
  文档中 cluntop/tvbox、xingheyewang/tvbox-config、liu673cn/box、gaotianliuyun/gao 和其他聚合渠道属于待审名单，不自动请求。
  多仓子地址须独立审批，不能因它出现在配置里就获得访问许可。
- M3U：支持权利方授权的直播目录，按线路 URL 独立登记，不用频道名计失败。
- JSON：支持自有或授权的 CMS/直播目录；不猜域名。
- Emby/Jellyfin：自有或获明确授权的服务器属于未来独立客户端接口；不收集公共账号/密码，不接入当前 CMS 格式。
- 网盘：仅自有或明确许可的媒体；不采集公开分享索引。当前不修改 app，因此不宣称支持网盘/4K客户端接入。

## 批准配置
在 config/authorized_upstreams.json 填入权利方证据 URL、approved_by、rights、expires（ISO8601 带时区）。
feeds 仅登记权利方允许查询的公开 HTTPS 目录：name、url、format (tvbox/m3u/json)、approved_by、evidence_url、expires。
approvals 逐条批准，须含 kind (cms/live)、name、api (CMS HTTPS root) 或 url (live HTTPS HLS)、
media_hosts（精确 HTTPS 主机名清单）、approved_by、rights、evidence_url、expires。
CMS 还必须明确 catalog_authorized:true、sample_title、sample_id、sample_media（授权样例的精确地址）。
live 必须明确 channel_authorized:true。样例获准并不等于整站获准。
任何实际条目要求 owner 审核证据；此文件初始 feeds/approvals 为空，不假造合法来源。
不允许含 query 的登记 URL（避免公开临时令牌），现有含 query 的行仍原样保留。
对授权记录过期停止测活与新提案；保留历史证据，待 owner 重新确认。

## 执行
```bash
python scripts/authorized_pipeline.py --offline --dry
python scripts/authorized_pipeline.py --dry
python scripts/authorized_pipeline.py --state source-state
python scripts/authorized_pipeline.py --rollback --state source-state
python -B -m unittest discover -s tests -p '*test*.py'
node --test tests/*.test.cjs
```
--dry 永不写盘；--offline 跳过全部外网请求。--pool 指向既有 candidates.json；--sources 和 --live 分别为正式输入。
原 CLI（--file/--pool/--dry 等）仍存在，但旧流水线不具备授权门槛，切换前由 owner 停用它，避免双流水线冲突。
新流程分别为 CMS/live 保留 active 40、new 25、recovery 15 个配额，最久未测优先轮询。
两次通过至少隔 12 小时才可提案，三次确认失败（间隔至少 12 小时）隔离；权限、网络、HTTP 兼容、CORS 问题归待确认，不判源死亡。
检查 API 及 HLS 清单、各受限变体、两段媒体、实际 FFmpeg 视频解码帧和真实分辨率；加密、fMP4、复杂音轨等未支持特性留待验证。
4K 样本解码不等于原生 4K 制作、更不等于手机/电视长播验收。仅 H.264 采样通过可以新增提案，其他编码兼容待验。
每轮保留 last_checked、last_result、来源、首次发现、计分、失败次数，生成 report.json。
报告区分正式数量、登记数量、授权数、测活、解码、失败、待验证、提案；无测量时 null，实际测量数量 0 可确认。
proposal.json 一对源清单为加法提案，绝不改真实清单；保留原 ID、字段、未授权旧记录和顺序，隔离老源只列审核清单。
snapshot.json 含原输入对及 SHA256 校验，rollback 只恢复候选提案，不接触正式目录。长期快照由状态分支 Git 历史保存。
实际增长、恢复效果以及真机长播数量尚待授权样本和真机执行，此分支不会自动上线。

## 持续执行工作流
仓库 docs/AGENTS.md 限制 workflow 只能由 owner 在网页提交。因此提供 docs/authorized-probe-lists.yml 模板。
完成评审后 owner 创建 feat/authorized-source-state，部署模板替换旧 probe-lists.yml（停止旧流程）。
每 4 小时运行，UTC :17，先执行专项回归，读 main 的生产清单，写独立状态分支，只提交 source-state/，
产出工作流摘要及报告 artifact。没有推送 main、没有发布、没有客户端变动。
需由 owner 确认授权配置及状态分支后才能启用；本 PR 不自动修改 .github/workflows/。
