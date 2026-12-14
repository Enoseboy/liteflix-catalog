# 离线找源登记 → 证据验收

2026-12-15（UTC+8）；基线 LiteFlix 2.7.1，main 的 43aef54；在隔离分支联合 PR #5 89ff364 与 PR #6 5852d55，保留各自历史与交接。

## 启用方式、证据边界

明确指定两个本地 JSON，仅写标准输出，不联网、不改线上、不自动收录、淘汰或发版：

```text
python -B tools/source_intake_qualification.py --registry <私有登记.json> --evidence <脱敏证据.json> --use household --territory CN
```

- 登记输入沿用 [候选登记](../SOURCE_DISCOVERY.md)；登记默认关闭，权利不明时不填写成已获准。节点只暴露候选匿名 ID（建议最长 39 字符），不回显端点、权利引用、条目 ID 或 CDN 标签。
- 证据输入采用 `{"schema_version":1,"qualification":[...]}`。每条含 `candidate_id`、`evidence`、可选 `rights_review` 与 `dependencies`；两个本地文件各 ≤64 KiB。候选 ID 在直接证据内须完全一致、且已登记且不重复，否则拒绝整个输入。
- `rights_review` 为人工核权记录，字段 `evidence_ref`、`use`、`territory`、`reviewed_on`、`sample_item_id`。须与所申请用途、地区、登记授权编号和目录样片同一，30 天内的审核才认可。本工具不会读真实合同，也不证明权利已获授。过期登记即排除，缺审核、错范围等保持待核；未知权利类型直接拒绝。
- `evidence` 沿用 [分层证据](../DEBUG_SOURCE_VERIFICATION_2026-12-15.md)，在入口先将目录、条目、variant、segment 替换为一致的匿名代号；不要附完整链接、密钥、账号、签名查询串、原始日志。脚本拒绝常见原始 URL 写法/未知字段，不能代替人工脱敏。裁剪清单只保留类型、variant/分片关系和必要标签，HTTP 请求不属于这个工具。`client.tested_on` 为 YYYY-MM-DD（不早于核权日期，且验收看近 7 天）。`--as-of` 仅作复现历史，不能作为现在放行依据。
- `dependencies` 用匿名 `operator`、`origin`、`cdn` 三键，用一致的词典。同一角色值相同，或通过多个候选间接重合，即标同一故障组。两个域名即使均可访问仍可能共用后台；未见同组不等于已独立，须有真实故障注入和切换验证。
- 只有权利记录通过、目录+分片+近期安卓报告达标且有依赖标签，才列为 `ready_for_manual_review`。单条报告不足以认定稳定，更不会改线上。合成证据始终待实播，真实人工证据的可靠性/来源仍要复核。

## 适合的下一轮

先从自有 / 已授权家庭节目做闭环；有明确授权的官方目录次之。开放档案先做 QA，按片核权，不把公共论坛链接当长期片库。相同节目要在两条独立线路上验证。每线路至少 3 部，覆盖峰谷；真机家庭 Wi-Fi 1080p ≥15 分钟、冷/热首帧 ≤5/3 秒、每次恢复 ≤5 秒、累计卡顿 ≤9 秒/15 分钟；另验证跳转、字幕和 A 故障转 B 后播放进度。得出稳定结论前保留样本数、实际画质、失败原因及最后验收日期。部署/入选另行审批。

## 回归（未拿真实账户、未取样线上流）

- 端到端：合成获准候选 → 两页不同条目 → 同 ID 详情 → master 指向 1080p variant → 两个不同的 TS 字节前缀，两层通过，安卓仍待核，不提升。测试包括权利缺失/过期/未知、样片和候选 ID 不相符、过旧或未来记录、路径/字段脱敏、不同域名同 CDN 的传递分组。
- `python -B -m unittest discover -s tests -p 'test_source*.py' -v`：登记 14、影子验证 11、集成 11。备查：`node --test tests/*.test.cjs` 外层 28/28、内层 mac-source 15/15，前后相同。
- CLI 测试对根 JSON 六项做前后 SHA-256 对比相同；`git diff --cached --check` 干净。无 App、工作流、签名、现行扫描器或上线清单改动。
