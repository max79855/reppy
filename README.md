<div align="center">
  <img src="docs/media/logo.png" width="128" alt="Reppy logo" />
  <h1>Reppy · 举举</h1>
  <p><b>The AI dumbbell coach that lives in your pocket.</b><br/>
  Point your phone at yourself — Reppy watches every rep, and speaks up the instant your form breaks.</p>

  <p>
    <img alt="Android" src="https://img.shields.io/badge/Android-5.1%2B-3DDC84?logo=android&logoColor=white" />
    <img alt="Offline" src="https://img.shields.io/badge/Inference-100%25%20on--device-A6FF00" />
    <img alt="Languages" src="https://img.shields.io/badge/Languages-中文%20%7C%20English-2ea44f" />
    <img alt="License" src="https://img.shields.io/badge/License-MIT-blue" />
  </p>

  <p><b><a href="README_CN.md">🇨🇳 中文文档</a> · English</b></p>
</div>

---

## 🎬 Live demo

> **【实机演示录屏 / Live screen recording】** — *placeholder, replaced before publish*
>
> <!-- Drop the file `reppy_demo_github.mp4` here once the repo is pushed. -->
> <!-- GitHub renders raw .mp4 links inline; also add it to the release assets. -->
>
> ```
> ⬜  reppy_demo_github.mp4  ·  16.9s  ·  444×960  ·  H.264
>     👉 拖动本文件到 README 编辑框，GitHub 会自动生成播放地址，替换本区块
> ```

**What you'll see:** camera opens → 33-point skeleton locks on → reps counted in the corner → a red-zone joint flashes → the coach says *"lowering too fast, slow it down"* — all in ~30 ms, no network traffic.

---

## 📸 Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/media/01_home.png" width="200" /><br/><sub><b>Home</b> · today's plan</sub></td>
    <td align="center"><img src="docs/media/02_tutorial.png" width="200" /><br/><sub><b>Tutorial</b> · looping 3D demo</sub></td>
    <td align="center"><img src="docs/media/03_pose_live.png" width="200" /><br/><sub><b>Live form check</b> · on-device pose</sub></td>
    <td align="center"><img src="docs/media/04_settings.png" width="200" /><br/><sub><b>Settings</b> · LLM + BLE strap</sub></td>
  </tr>
</table>

*Screenshots show the Chinese UI; full English UI & voice cues are built in and selectable in Settings.*

<details>
<summary><b>More → profile &amp; check-in</b></summary>
<p align="center">
  <img src="docs/media/05_profile.png" width="260" alt="Profile" />
</p>
</details>

---

## ⚡ Why Reppy

Most fitness apps are **form checkers that live in the cloud**: you upload a video, wait, and get a verdict tomorrow. Reppy inverts that.

| | Typical app | **Reppy** |
|---|---|---|
| Where video goes | uploaded to a server | **never leaves the device** |
| When you get feedback | after the set | **during the rep** |
| Needs an account | yes | **no** |
| Needs a subscription | yes | **no** |
| Works offline | no | **yes, fully** |
| Source | closed | **MIT** |

Five things it actually does:

- **On-device pose, per frame.** MediaPipe PoseLandmarker runs on a local WASM runtime and benchmarks **both GPU and CPU delegates at startup**, keeping whichever is faster on your device — so it tracks 33 landmarks at camera frame rate instead of guessing. No upload, no inference API, no latency budget to fight.
- **10 dumbbell movements, looped 3D demos.** Every exercise ships with a silent, seamless looping reference clip plus an offline voice brief — so the "what am I supposed to look like" question is answered before you start.
- **188 bilingual corrective voice lines.** Chinese and English recorded separately; the same cue fires in the language you picked, on a single audio channel, one cue at a time. No two lines ever talk over each other.
- **BLE heart rate, zero friction.** Pair a standard chest strap (Heart Rate Service `0x180D`). Never pair one and the feature simply isn't there — no nag screens, no permissions prompts.
- **15+ LLM presets, your key, your choice.** DeepSeek, Qwen, Kimi, Zhipu, SiliconFlow, Volcengine Ark, MiniMax, Tencent Hunyuan, Gemini, OpenAI, Anthropic, xAI, OpenRouter, Groq — plus **local Ollama** on `localhost`. Bring your own key; it's stored on-device only.

---

## 🧠 How it judges your form

This is not a black box that says "bad rep". Every rule is a measurable quantity with a threshold, evaluated on the skeleton:

- **Joint angles** — knee/hip/elbow flexion from 3-point vectors (e.g. knee angle `92°` drawn live on the skeleton).
- **Displacement in centimetres** — calibrated against a standing baseline, so "knees caved in 10 cm" is a real distance, not a vibe.
- **Eccentric tempo** — time under lowering, measured per rep; reps faster than the exercise's `rep_min_s` get flagged.
- **Asymmetry** — left/right divergence for movements that should be symmetric.

A cue only fires after the violation holds for **3 consecutive frames**, then the rule goes on a **cooldown**, so you get one clear instruction instead of a stuttering robot. Priorities are ranked: a knee valgus warning beats a tempo nitpick.

Everything above runs in the browser/WebView. There is no server component.

---

## 🏋️ The 10 exercises

| Exercise | Primary targets |
|---|---|
| Dumbbell Squat 哑铃深蹲 | quads · glutes · core |
| Deadlift + Upright Row 硬拉 + 直立提拉 | hamstrings · glutes · lats |
| Curtsy Lunge 屈膝礼弓步 | glute med · quads |
| Reverse Lunge Raise 后弓步抬举 | glutes · quads · delts |
| Bent-over Row 俯身划船 | back · rear delts |
| Floor Press 哑铃地面卧推 | chest · triceps |
| Lateral + Front Raise 侧平举 + 前平举 | delts |
| Curl & Press 弯举肩推 | biceps · delts |
| High-knee Press 高抬腿肩推 | quads · core · delts |
| Russian Twist 俄罗斯旋转 | obliques · core |

---

## 🔒 Privacy

- **Camera frames and pose data never leave the phone.** There is no analytics SDK, no crash reporter, no account system.
- **API keys live in local storage.** App data backup is disabled at the manifest level so keys can't ride along to a cloud backup.
- **No location permission.** BLE scanning is declared `neverForLocation`; on Android 11+ the app never asks for GPS.
- **Cleartext blocked everywhere except loopback.** Only `localhost` / `127.0.0.1` may use plain HTTP, so a local Ollama works while every public request stays HTTPS.

The only thing that can leave the device is the **numeric set summary** (rep count, average tempo, triggered rule names) — and only if you configured an LLM key and tapped *review*.

---

## 📥 Download

Both artifacts live on the **[latest release](https://github.com/max79855/reppy/releases/latest)**.

### Android — signed APK

> [`Reppy-v1.0.1-release.apk`](https://github.com/max79855/reppy/releases/download/v1.0.1/Reppy-v1.0.1-release.apk) · 28.6 MB

| | |
|---|---|
| Requires | Android 5.1+ (API 22), arm64 |
| Size | ~28.6 MB — the pose model, WASM bundle and every voice line ship inside, so it runs with zero network |
| Signature | release key (v1 + v2 schemes), `allowBackup` off, cleartext blocked |

Install it straight from the browser — no Play Store, no account.

### iOS — unsigned IPA (bring your own signing)

> [`Reppy-ios-unsigned.ipa`](https://github.com/max79855/reppy/releases/download/v1.0.1/Reppy-ios-unsigned.ipa) · 25.5 MB

Rebuilt from source on every `v*` tag by the [iOS workflow](.github/workflows/build-ios.yml) on a macOS runner. It is **not signed** — iOS refuses to install it as-is. Sign it yourself with a sideloading tool:

| Tool | Notes |
|---|---|
| [Sideloadly](https://sideloadly.io/) | Windows / macOS · a free Apple ID works · 7-day certificate, re-sign weekly |
| [AltStore](https://altstore.io/) | macOS / Windows · auto re-signs before the 7-day limit |
| Xcode → Devices & Simulators | drag the IPA in · needs a paid Apple Developer account for longer validity |

Bluetooth heart-rate straps and the camera work normally once signed — the usage descriptions are already baked into the bundle.

---

## 🛠️ Build from source

**Requirements:** Node 20.19+, JDK 17, Android SDK 35.

```bash
git clone https://github.com/max79855/reppy.git
cd reppy
npm install
npm run dev          # https://localhost:5173 — camera needs HTTPS or localhost
```

**Web bundle**

```bash
npm run build        # → dist/
```

**Android release APK**

```bash
npm run build && npx cap sync android
cd android
./gradlew assembleRelease    # → Reppy-v1.0.1-release.apk
```

Release signing reads `android/keystore.properties` (gitignored). Generate your own:

```bash
keytool -genkeypair -v -keystore android/reppy-release.jks \
  -alias reppy -keyalg RSA -keysize 2048 -validity 10000
```

**iOS** *(macOS + Xcode)*

```bash
npm i @capacitor/ios && npx cap add ios
npm run build && npx cap sync ios
```

Add `NSCameraUsageDescription`, `NSBluetoothAlwaysUsageDescription` and `NSBluetoothPeripheralUsageDescription` to `Info.plist`. Screen wake lock uses the Web Wake Lock API (iOS 16.4+).

**Debug without a camera**

```
https://localhost:5173/?debug=1
```

Runs the whole detection pipeline against a still frame — useful for measuring FPS and verifying rules on a desktop.

---

## 🗺️ Roadmap

- [x] On-device pose + 10 exercises + bilingual voice
- [x] BLE heart-rate strap integration
- [x] 15+ LLM providers, offline-first
- [x] **iOS build** — macOS CI builds an unsigned IPA on every `v*` tag and attaches it to the release
- [ ] **2.0 conversational coach** — ask "why does my knee hurt on squats?" and get an answer grounded in your own rep history
- [ ] Custom exercise authoring (bring your own thresholds)
- [ ] Apple Watch / Wear OS heart-rate relay

---

## 🧱 Tech stack

| Layer | Choice |
|---|---|
| UI | Vite 7 + vanilla ES modules (no framework, no virtual DOM) |
| Pose | `@mediapipe/tasks-vision` — WASM, GPU/CPU delegate auto-selected by startup benchmark, model bundled |
| Shell | Capacitor 6 (Android shipped, iOS pending) |
| Voice | pre-rendered offline MP3, 188 lines per language |
| Storage | `localStorage` — no database, no sync |
| LLM | OpenAI-compatible HTTP, key held on device |

---

## 🤝 Contributing

Issues and PRs are welcome. Two rules:

1. **Don't add a network dependency to the detection path.** If a feature can't work in airplane mode, it doesn't belong in the core.
2. **Don't add analytics.** Not even "anonymous". The privacy claim is the product.

Exercise thresholds live in `public/rules.json` — tune them against your own footage and send the diff with a clip if you can.

---

## 📄 License

[MIT](LICENSE) © 2026 Reppy (举举)

*Reppy is a training aid, not a physician. If something hurts, stop and see a professional.*
