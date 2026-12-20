# a20 | 直播状态按解码进度显示

未出画不标正在播。小米自制 HLS 首分片截留时 0 帧；真正解码 1920×1080 后显示正在播，暂停及继续状态也与实际媒体进度一致。仅合成样片，不是线上节目。

Regression: 103 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20756, SHA256 e4e4e7eb514b08bfd81b5216e07c4d0367593f624c42c0d4921f03e1a61fc787. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "case": "synthetic-1080p-HLS via real decoder; held first segments, release, pause, resume",
    "initial": {
      "label": "缓冲中",
      "width": 0,
      "height": 0,
      "time": 0,
      "frames": 0,
      "held": 1,
      "paused": false,
      "wait": "正在连接直播…立即重试"
    },
    "playing": {
      "label": "正在播",
      "width": 1920,
      "height": 1080,
      "time": 0.483713,
      "frames": 10,
      "held": 1,
      "paused": false,
      "wait": "立即重试"
    },
    "pause": {
      "label": "已暂停",
      "width": 1920,
      "height": 1080,
      "time": 0.579154,
      "frames": 11,
      "held": 1,
      "paused": true,
      "wait": "立即重试"
    },
    "resume": {
      "label": "正在播",
      "width": 1920,
      "height": 1080,
      "time": 0.994635,
      "frames": 17,
      "held": 1,
      "paused": false,
      "wait": "立即重试"
    }
  }
]
~~~
