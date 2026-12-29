# a24 | 直播目录可手动重试且反馈独立于播放

小米真机：本机缓存不触网；三节点失败后保留旧台并给出重试，手动三次连击只发一次，回包后显示新台并清除忙碌状态。目录更新不代表媒体已播放。

Regression: 112 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20764, SHA256 75cc989ed64af9de2df8a01f0756317c85fce05f9eb7a21604d200b01b7e442c. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "case": "fresh cache on entry; visible manual refresh fails on 3 fixture mirrors without data loss; 3 taps during one successful retry only issue one more request",
    "cached": {
      "status": "已读取本机清单",
      "busy": "false",
      "row": "Saved channel",
      "hits": 0
    },
    "failure": {
      "status": "刷新失败，仍可使用当前清单",
      "busy": "false",
      "row": "Saved channel",
      "hits": 3
    },
    "waiting": {
      "status": "正在更新清单…",
      "busy": "true",
      "row": "Saved channel",
      "hits": 4
    },
    "updated": {
      "status": "频道清单已更新",
      "busy": "false",
      "row": "Updated channel",
      "hits": 4
    }
  }
]
~~~
