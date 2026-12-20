# a19 | 直播列表更新不串台

播放器按频道身份定位而非旧序号；列表前插或删除频道不会把别的频道标作当前台，过期面板选台仍按实际点击目标。四个真机案例用了模拟目录及截留的媒体请求，未播放在线节目。

Regression: 101 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20754, SHA256 f0718c9ac04cc92434a5275242bd9fd21d60f5ba123de02750d47790f8f40910. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "scenario": "highlight",
    "selected": "Live-B",
    "requestedFixture": "https://example.invalid/B.m3u8",
    "highlight": "Live-B"
  },
  {
    "scenario": "next",
    "selected": "Live-C",
    "requestedFixture": "https://example.invalid/C.m3u8",
    "highlight": "Live-C"
  },
  {
    "scenario": "stale-sheet",
    "selected": "Live-C",
    "requestedFixture": "https://example.invalid/C.m3u8",
    "highlight": "Live-C"
  },
  {
    "scenario": "removed",
    "selected": "Live-B",
    "requestedFixture": "https://example.invalid/B.m3u8",
    "highlight": null
  }
]
~~~
