# Debug v1.0｜点播加载占位与手动播放按钮

- 日期：2026-12-15（UTC+8）。基线：[`c8157e0`](https://github.com/Enoseboy/liteflix-catalog/commit/c8157e01e29c60507ae47a37e750ced29e57618b)，正式版仍为 2.7.1。本分支是 UI 调整，未打包、未发版。
- 用户描述：加载时出现白底大图遮满播放区域；没有原始截图。可复现的 **App 自有问题**：旧「点一下开始播放」是覆盖整个舞台的透明按钮（390×219 CSS px），内部白色 SVG 为 64×64。App 自有 video 没有显式 poster。不能据此断言用户看到的白底一定来自这里，第三方播放器或 Android WebView 的原始渲染尚未证实。
- 修复：保持原 16:9 和控件位置，用暗底、无动画小状态代替大片交互遮罩。只有 `NotAllowedError`（需用户手势）才出现「播放」，实测 82×44 CSS px、图标边框尺寸 18×18。拥有可见的键盘焦点；按 Enter 后真正在 `playing` 时才更新播放状态/隐藏提示。坏源仍走既有错误/换线。点播、离线、直播三类 App 自有 video 均明确设置暗色 poster。不注入跨域样式、不盖住网页线路按钮；网页加载只是「网页已打开」，不是「视频可播」。

| 同一 390px 视口、同一模拟自动播放策略 | 截图 |
| --- | --- |
| 旧：居中的大图标，点击热区铺满播放器 | ![旧版按钮](assets/player-loading-before-390.png) |
| 新：等待连接时仅显示小状态 | ![新版等待](assets/player-loading-wait-390.png) |
| 新：需要手势时才显示可聚焦小按钮 | ![新版按钮](assets/player-loading-after-390.png) |

## 复现与结果

1. `node --check app/app.js`、`node --test tests/*.test.cjs`、`git diff --check`。Node 外层 28 项全通过，无失败/跳过，含一个独立子脚本内部 15/15；未把内外层重复相加。
2. 用 Python Playwright 运行[夹具](fixtures/player-loading.py)：`python docs/debug/fixtures/player-loading.py --out <临时目录>`。有本机 Chromium 系浏览器可传 `--browser <可执行文件>`；否则使用已安装的 Playwright Chromium。独立无头配置读取实际 App HTML/JS/CSS，拦截应用和 iframe 的虚拟本地响应，阻断外部请求；用合成 HLS 回调和媒体事件驱动状态，不解析版权内容。
3. 已实测 320×740、390×844、844×390：解析/加载小状态；`NotSupportedError` 不会出现手势按钮；`NotAllowedError` 显示小按钮；键盘聚焦与 Enter 生效；收到 `playing` 后清掉占位、保留底部控件；模拟 HLS 致命失败显示原「这部片暂时没有可用线路」；合成跨域 frame 内原按钮收到浏览器真实点击。
4. 复核 SW 外壳缓存改为 v24，避免安装在网页上的旧版继续命中旧 JS/CSS；Wi-Fi 独立 PR 此前使用 v23，整合时保留更高缓存标记。跟进线路识别/异步回调的 PR 若也改了 `mountDirect` 或 `loadLine`，合并时保留小按钮和网页可操作性，沿用其连接/首帧状态保护，再跑上面的夹具。

## 还没验证

桌面无头 Chromium 证实的是 App UI 与模拟媒体状态，不是 Android 真机白底现象、实际远端流、播放器兼容性或首帧性能。上线前做一次独立 Android QA，覆盖首次点播、自动播放被拦、真错误、换线和真实外部播放器的显示，不覆盖正式版。不改变片源、数据契约、签名或 OTA。
