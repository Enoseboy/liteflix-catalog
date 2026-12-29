# A27 R2 authorized full-program VOD gate

## Verified

- Xiaomi displayed the installed ordinary QA package (versionCode 20772). No reinstall, device input, or modification was made in this check. The package exposes no Android VIEW handler to feed a media URL into the app. Its ordinary WebView had no test/debug socket.
- [MAC episode parser](../../app/mac-source.js#L152) only admits a .m3u8 URL. A network-free test of the actual module rejected an MP4 test URL and the public Morevna original WebM; an HLS fixture was admitted (0/0/1). This is format eligibility, not a claim that any URL plays.
- [VOD mounting](../../app/app.js#L1575) uses hls.js or device HLS support. Existing [device QA page](../../app/qa.html) resolves local fixture paths only, not public progressive assets. [Android routing](../../app/android/AndroidManifest.xml) launches the app, not arbitrary media.
- 119/119 local regressions passed. Neither progressive title was fed into the ordinary app, so physical full-program/seek/resume acceptance remains open. This is an integration gap, not a codec incompatibility finding.

## Narrow candidate

[Blender Studio Wing It! attribution and CC BY 4.0 terms](https://studio.blender.org/projects/wing-it/pages/licensing/), including its exclusions. [Morevna episode 6 CC BY-SA 4.0](https://morevnaproject.org/pepper-and-carrot/episode-6/) and [the exact published English WebM with credits](https://commons.wikimedia.org/wiki/File:Morevna_Project_-_Pepper%26Carrot_%28animated_comic%29_-_Episode_6_-_The_Potion_Contest.webm) give a separate test candidate. Store per-title title/language/rights/credits and exact approved HTTPS host/path, media format and MIME separately. Do not treat trailers or website URLs as sources and do not infer terms from the publisher alone.

Build an explicit curated progressive-media path for those reviewed assets, leaving the HLS resolver and production catalogues unchanged until tested. Route the candidate through a normal reviewed-title UI to the same proof-of-play/seek/pause controls; pass media directly to the video element, not through the HLS parser. Keep failure on that title, avoid false playable status on headers alone, and do not substitute third-party/rerouted content. Test valid byte-range seek, after-seek progress, pause/resume at the same position, audio/subtitles as separate observations, and recorded credits. Compile and authorize a same-package in-place candidate only after fixture verification. A short program cannot satisfy the separate 15-minute continuous-play criterion.

Documentation only. No A28 package, changed player code, publication, or update to main.
