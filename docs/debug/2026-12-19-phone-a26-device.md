# a26 | 按站内线路和仅官网筛选直播

小米真机混合分类分别定位站内和官网频道、官网弹层留在App、零条站内线路提示、按分类统计且双入口不重复。是否有站内地址不代表实际可播，独立无拦截实播测试另报。

Regression: 116 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20768, SHA256 7e3364f9d4c947180b5a0646316d56353f5c6ba48d96e7ba6823dd69dacefa09. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "fixture": "direct+page, page only ×2",
    "direct": {
      "filter": "direct",
      "labels": [
        "全部入口 · 3",
        "站内线路 · 1",
        "仅官网 · 2"
      ],
      "names": [
        "A local"
      ],
      "empty": null
    },
    "onlyOfficial": {
      "filter": "page",
      "labels": [
        "全部入口 · 3",
        "站内线路 · 1",
        "仅官网 · 2"
      ],
      "names": [
        "B official",
        "C official"
      ],
      "empty": null
    },
    "pageTap": "native foreground retained, explicit dialog cancelled",
    "intersectionEmpty": {
      "filter": "direct",
      "labels": [
        "全部入口 · 1",
        "站内线路 · 0",
        "仅官网 · 1"
      ],
      "names": [],
      "empty": "本分类没有站内线路，可改选「全部入口」"
    },
    "returned": {
      "filter": "all",
      "labels": [
        "全部入口 · 1",
        "站内线路 · 0",
        "仅官网 · 1"
      ],
      "names": [
        "C official"
      ],
      "empty": null
    }
  }
]
~~~
