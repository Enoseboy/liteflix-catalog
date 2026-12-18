# a25 | 异常重连不替换为其他节目

小米前台真机在受控HLS故障事件下按实际2/5/10秒重试；无同台备线时保留台名并可主动换台，有同名同组、同官方页的不同线路时才自动切该备线，不会误切体育或同名不同官网。本项验收路由与操作，不是商业直播解码验收。

Regression: 114 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20766, SHA256 7483e460cf2789db303d3202aa669f09977854d8d65f0fecf1b376aeb6d2f529. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "case": "no-qualified-alternate",
    "automaticAttempts": [
      [
        "/first.m3u8",
        676
      ],
      [
        "/first.m3u8",
        2690
      ],
      [
        "/first.m3u8",
        7710
      ],
      [
        "/first.m3u8",
        17728
      ]
    ],
    "selectedDuringRecovery": "A News",
    "manualNext": "B Sport",
    "automaticStatus": "本频道暂无可用线路，将继续重试；也可手动换台（2 秒）"
  },
  {
    "case": "same-official-alternate",
    "automaticAttempts": [
      [
        "/first.m3u8",
        717
      ],
      [
        "/first.m3u8",
        2738
      ],
      [
        "/first.m3u8",
        7754
      ],
      [
        "/first.m3u8",
        17770
      ],
      [
        "/second.m3u8",
        17785
      ]
    ],
    "selectedDuringRecovery": "A News",
    "manualNext": "A News",
    "automaticStatus": "正在连接直播…"
  }
]
~~~
