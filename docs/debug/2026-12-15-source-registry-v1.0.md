# Debug v1.0｜授权片库登记入口（离线预筛）

- 日期：2026-12-15（UTC+8）；基线 [43aef54](https://github.com/Enoseboy/liteflix-catalog/commit/43aef54e7b9036fafae9f61a20ea31d319b86635)，正式版 2.7.1，未发版。
- 现状：正式找源第 4 轮后，候选和清单有更新，直接把站点/API 连通误作视频可播是风险。本次仅加本地 opt-in 层，由人明确登记授权；原找源、测活及发布仍原样。为何选自有库、授权官方目录和公版测试的规则见[找源入口](../SOURCE_DISCOVERY.md)。
- 改动：`tools/source_registry.py`、`tests/test_source_registry.py`、`docs/SOURCE_DISCOVERY.md`、[默认全关样例](fixtures/source-registry.example.json)和本记录，与 TODO/PROGRESS 链接。

## 复现

```text
python -m unittest discover -s tests -p test_source_registry.py -v
python tools/source_registry.py --registry docs/debug/fixtures/source-registry.example.json --use qa --territory CN --as-of 2026-12-15
node --test tests/*.test.cjs
git diff --check
```

- 14 项 Python 预筛用例：全禁用样例 0 个候选、4 个排除；合成启用记录按自管/授权合作/开放从优先到后，开放目录在家庭模式仍排除；日期、用途、地区需合格。具有同样规范化域名/HTTPS 端口/路径的根地址不可重复，已禁用的也不能重名；拒绝混合链接、凭据、IP、新增字段、坏日期、重复 JSON key 与超长输入。坏输入不泄漏原值、不吐部分报告，退出码 2。
- 测试把网络 socket 与 DNS 函数强制改成失败，离线登记仍成功，只读指定文件，没有写入输出文件；CLI 报告不含真实根地址、授权编号或已可播字段。
- Node 外层原有 28/28 通过，其中子脚本内部另报 15/15；无失败或跳过。没有跑任何外部视频或新站网络测活。
- 未做真实账号、权限、分页、播放、长时和家庭网络测试。下一步先拿到一个自有或已允许使用的目录与授权证据，使用私有配置验证；不要把候选报告接进生产清单。
