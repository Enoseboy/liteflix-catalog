# AGENTS.md

这是给接手本仓库的 agent（Codex、Claude Code、Gemini CLI 等）的入口。完整规则在 `docs/AGENTS.md`，架构与数据契约在 `docs/HANDOFF.md`，开工前各读一遍。

## 三条不能破的规矩

1. **推 `app/**` 进 `main` 等于立刻发版**到用户手机。开发走 `feat/<主题>` 分支 + PR；确实要推 `main` 但不想发版，提交信息写 `[skip ci]`。
2. **签名文件与密码永远不进仓库**（`app/android/signing/` 已在 `.gitignore`）。新克隆打不出 APK 是正常的，出包交给 CI。
3. **改完更新 `docs/PROGRESS.md` 顶部**：日期、版本、改动文件、验证方式、留给下一位的坑。

## 先跑一遍

```bash
node --test tests/*.test.cjs   # 43 项，不需要 Android SDK
```

## 现状

- 版本 2.7.1；发版全自动，推 `app/**` 即发，补丁位 +1
- 待办：`docs/TODO.md`
- 目录：`app/` 源码、`tests/` 测试、`scripts/` CI 脚本、`tools/` 本地脚本、`docs/` 文档；根目录 JSON 是线上数据契约，改字段等于线上故障
- 网页界面全部内联在 `app/index.html`，无前端构建，改完刷新即见
