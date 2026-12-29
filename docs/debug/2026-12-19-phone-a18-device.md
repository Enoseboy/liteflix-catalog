# A18: preserve the live list during refresh

2026-12-19. Fixed replacement of an unchanged directory and loss of scroll/focus on changed data in app/app.js; advanced web shell cache. Real Xiaomi phone, QA upgrade 20750 → 20751 (inspectable build) → 20752 (ordinary build). Source unit tests went red before the fix, then 98/98 passed. No released app or online JSON changed.

In the real QA WebView an in-memory list of 70 synthetic channels was refreshed on cue (no synthetic URL played): identical data retained the actual card DOM node; prepending a channel kept focus on QA-19 despite its new index; removing the focused card moved focus to All; external tab focus stayed there. Actual window scroll stayed at roughly 411 or 421 CSS pixels (exact before/after per case, ±2 tolerance). This exercises the real layout and focus behavior with controlled data, not live programming or TalkBack.

The final ordinary APK, which has no debugging switch enabled, had all 17 packaged web assets byte-equal to source. Readback from installed package: SHA-256 7213f972821c3911ad47b55cbb6ec628b2fa918ace6dd886403723022e5a6e6a. Cold launch and normal Android UI touch on Live → CCTV-1 → Stay passed. No user data cleared.
