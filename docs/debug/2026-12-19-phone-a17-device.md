# A17 Xiaomi QA: offline live-directory fallback (2026-12-19)

Source: 3ab23dc3c46214c452ea89dfab075b9c299a9956; Node 95/95. Exact bundled web assets, opt-in external page, not a new streaming provider. No official-channel A/V claim.

- Android Xiaomi 14 Pro, real device. Existing QA application identity retained for upgrade: 20747 → 20749 (inspection build) → 20750 (normal). No data clear/uninstall. Installed ordinary package re-read SHA-256: 4609c53d622a9fdfe840006bd5cc984adfc529920ffffda0db5626984a011898. All 17 bundled ordinary web assets byte-match Git source; ordinary WebView debugging disabled.
- In test build on the device, only the live cache read/write and the live-list network were simulated. Test cases: empty live cache and a fresh cache containing only unusable rows. All three refresh attempts failed in a controlled way, ten baked-in cards visible; CCTV-1 said “仅官网”. WebView touch opened an in-app choice and cancel stayed in LiteFlix in both cases. Confirming the explicit browser button in the second case switched to the Android browser; back returned to the QA app. Not a physical network outage test. No user cache reset.
- Final ordinary APK cold-launched on-device. Real ADB input taps using accessible UI bounds: Live → CCTV-1 → Stay. Dialog contained both choices and success returned to channel list. No production release; no root JSON changes.

