# A27 R2: CGTN Documentary on a physical Xiaomi

Unmetered Wi-Fi; ordinary installed in-place QA release, versionCode 20772. The application was already unlocked and in the foreground. Test used the ordinary live directory, tapped the in-app station, and returned to the list after sampling. No new package, catalogue, or source was installed.

Seconds are measured from just after tap dispatch returned (not precise first-frame latency). Each reading required foreground and unmetered Wi-Fi before and after UI inspection.

| Seconds | Player status |
|---:|---|
| 6.41 | 缓冲中 |
| 12.91 | 正在播 |
| 33.88 | 正在播 |
| 64.69 | 正在播 |
| 123.18 | 正在播 |
| 183.11 | 正在播 |
| 243.13 | 正在播 |
| 303.02 | 正在播 |
| 363.11 | 正在播 |
| 423.04 | 正在播 |
| 483.22 | 正在播 |
| 543.11 | 正在播 |
| 603.1 | 正在播 |
| 663.15 | 正在播 |
| 723.11 | 正在播 |
| 783.08 | 正在播 |
| 843.1 | 正在播 |
| 913.35 | 正在播 |

At 6.41 s the UI reported media data received and still waiting for a picture. The next 17 samples, from 12.91 through 913.35 seconds, reported playing. No retry/failure text was present in those observations. The badge does not prove continuous decoding between samples.

Separate Android SurfaceFlinger observation of the LiteFlix MAIN WINDOW measured approximately 25 presentations/s across four 4.08–4.28 s windows: 04:08:44, 04:09:00, 04:09:15, and 04:09:31 UTC. No isolated video SurfaceView was identifiable. This is window composition timing only, not a video frame counter. No screenshots, recorded audio, URLs, or programme content were retained.

Does not certify audio, quality, stall-free playback, other channels, home networks, cellular, or in-app CCTV-1. No change to main, APK, or release.
