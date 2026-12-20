# a21 | 直播首帧前允许手动暂停

拦住自制 HLS 清单，用户在零帧点暂停；放行后真机已缓冲解码但时间仍为零，直到用户点播放后 1080p 才前进。未改变系统锁屏或清理数据。

Regression: 106 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20758, SHA256 9584b044d9d97f3b39fde0e3b57f90366d7a7854757f3c0ac2a80935cbffe6a3. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "case": "held synthetic HLS manifest; tapped pause before attachment, released manifest, then explicitly resumed real decode",
    "initial": {
      "label": "正在连接",
      "width": 0,
      "height": 0,
      "time": 0,
      "frames": 0,
      "held": 1,
      "paused": true,
      "wait": "正在连接直播…立即重试"
    },
    "userHold": {
      "label": "已暂停",
      "width": 0,
      "height": 0,
      "time": 0,
      "frames": 0,
      "held": 1,
      "paused": true,
      "wait": "正在连接直播…立即重试"
    },
    "afterManifest": {
      "label": "已暂停",
      "width": 1920,
      "height": 1080,
      "time": 0,
      "frames": 4,
      "held": 1,
      "paused": true,
      "wait": "正在连接直播…立即重试"
    },
    "userResume": {
      "label": "正在播",
      "width": 1920,
      "height": 1080,
      "time": 0.550529,
      "frames": 11,
      "held": 1,
      "paused": false,
      "wait": "立即重试"
    }
  }
]
~~~
