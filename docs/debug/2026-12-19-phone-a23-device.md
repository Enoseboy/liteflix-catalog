# a23 | 直播目录超时切镜像与请求合并

小米真机连续三次进入直播，在途请求只有一条；保留旧频道，首镜像响应头发完后停滞，在约8秒终止并从下一镜像自动刷新。本次为受控网络、非广播正片验收。

Regression: 110 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20762, SHA256 67b7ca00f64c320fc087aefe277332b0797f407a3f37be604a1aa206d9bc231d. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "case": "three real WebView tab entries coalesce; old channel stays available while mirror returns headers then stalls; app aborts response and uses second mirror",
    "seenBefore": [
      "Old safe station",
      "Old safe station"
    ],
    "eventElapsedMs": 8002,
    "events": [
      [
        "fetch",
        544
      ],
      [
        "headers",
        544
      ],
      [
        "body aborted",
        8546
      ],
      [
        "fetch",
        8547
      ]
    ],
    "after": "Refreshed station"
  }
]
~~~
