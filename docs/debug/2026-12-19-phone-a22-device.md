# a22 | 实时移除的直播分类自动恢复

用小米真机触控验证首页及播放器选台：分类下线自动回全部、显示全部四条；存续分类保持选中。四案均使用受控目录，非广播正片验收。

Regression: 108 tests passed. Physical Xiaomi 14 Pro, controlled test cases below. The final ordinary same-package APK was installed in place; code 20760, SHA256 8e528c98a0b963c4061c9b767663dfec96564b333671e5916112396f23bf0651. All 17 web assets byte-equal the source, then ordinary cold-launch ADB touchscreen Live → CCTV-1 → Stay smoke passed. No production release, no live provider rights or real programme playback claim.

~~~json
[
  {
    "case": "directory-removed",
    "before": {
      "group": "Blue",
      "rows": [
        "Fixture 0",
        "Fixture 1"
      ]
    },
    "after": {
      "group": "全部",
      "rows": [
        "Fixture 0",
        "Fixture 1",
        "Fixture 2",
        "Fixture 3"
      ]
    }
  },
  {
    "case": "directory-retained",
    "before": {
      "group": "Blue",
      "rows": [
        "Fixture 0",
        "Fixture 1"
      ]
    },
    "after": {
      "group": "Blue",
      "rows": [
        "Fixture 0",
        "Fixture 1"
      ]
    }
  },
  {
    "case": "sheet-removed",
    "before": {
      "group": "Blue",
      "rows": [
        "Fixture 0",
        "Fixture 1"
      ]
    },
    "after": {
      "group": "全部",
      "rows": [
        "Fixture 0",
        "Fixture 1",
        "Fixture 2",
        "Fixture 3"
      ]
    }
  },
  {
    "case": "sheet-retained",
    "before": {
      "group": "Blue",
      "rows": [
        "Fixture 0",
        "Fixture 1"
      ]
    },
    "after": {
      "group": "Blue",
      "rows": [
        "Fixture 0",
        "Fixture 1"
      ]
    }
  }
]
~~~
