<div align="center">
  <img src="docs/media/logo.png" width="128" alt="Reppy logo" />
  <h1>举举 · Reppy</h1>
  <p><b>装进口袋的 AI 哑铃私教。</b><br/>
  手机架起来，它盯着你每一个动作——姿势一变形，当场开口。</p>

  <p>
    <img alt="Android" src="https://img.shields.io/badge/Android-5.1%2B-3DDC84?logo=android&logoColor=white" />
    <img alt="Offline" src="https://img.shields.io/badge/推理-100%25%20端侧-A6FF00" />
    <img alt="Languages" src="https://img.shields.io/badge/语言-中文%20%7C%20English-2ea44f" />
    <img alt="License" src="https://img.shields.io/badge/协议-MIT-blue" />
  </p>

  <p><b>中文 · <a href="README.md">English</a></b></p>
</div>

---

## 🎬 实机演示

> **【实机演示录屏】** — *占位区块，发布前替换*
>
> <!-- 仓库推送后，把 reppy_demo_github.mp4 拖进 README 编辑框即可 -->
> <!-- GitHub 会把裸 .mp4 链接内联成播放器，同时建议传到 Release 附件 -->
>
> ```
> ⬜  reppy_demo_github.mp4  ·  16.9 秒  ·  444×960  ·  H.264
>     👉 拖动本文件到 README 编辑框，GitHub 会自动生成播放地址，替换本区块
> ```

**你会看到：** 摄像头亮起 → 33 点骨骼咬住身体 → 角落里的次数往上跳 → 某个关节闪红 → 教练开口说「下放过快了，慢一点」——整个过程三十毫秒，全程零网络请求。

---

## 📸 界面一览

<table>
  <tr>
    <td align="center"><img src="docs/media/01_home.png" width="200" /><br/><sub><b>训练首页</b> · 今日计划</sub></td>
    <td align="center"><img src="docs/media/02_tutorial.png" width="200" /><br/><sub><b>动作示范</b> · 白模循环教学</sub></td>
    <td align="center"><img src="docs/media/03_pose_live.png" width="200" /><br/><sub><b>实时纠错</b> · 端侧姿态识别</sub></td>
    <td align="center"><img src="docs/media/04_settings.png" width="200" /><br/><sub><b>设置</b> · 大模型与心率带</sub></td>
  </tr>
</table>

<details>
<summary><b>展开更多 → 个人档案与打卡</b></summary>
<p align="center">
  <img src="docs/media/05_profile.png" width="260" alt="个人档案" />
</p>
</details>

---

## ⚡ 为什么是 Reppy

市面上的姿势识别应用，绝大多数是**云端的动作检查器**：你上传视频、等一会儿、明天拿到结论。Reppy 把这件事倒过来。

| | 一般 App | **举举** |
|---|---|---|
| 视频去哪了 | 上传到服务器 | **根本不出手机** |
| 什么时候给反馈 | 练完之后 | **正在做的时候** |
| 要注册账号 | 要 | **不要** |
| 要订阅 | 要 | **不要** |
| 断网能用 | 不能 | **完全能** |
| 源码 | 闭源 | **MIT** |

五件它真能做到的事：

- **端侧逐帧识别。** MediaPipe PoseLandmarker 跑在本地 WASM 运行时上，**启动时会分别基准测试 GPU 与 CPU 两种 delegate**，留下你这台机器上更快的那一个——所以它是真的按相机帧率在追踪 33 个骨骼点，而不是靠猜。不上传、不调推理接口、没有网络延迟要迁就。
- **10 个哑铃动作，全套循环白模。** 每个动作都配一段无声无缝循环的示范 + 一段离线要领语音——「我到底该长什么样」这个问题，在你举起哑铃之前就已经回答完了。
- **188 条双语纠错配音。** 中文、英文分别录制，切到什么语言就出什么声音；单通道串行播放，一次只提醒一件事，两条语音永远不会叠在一起。
- **蓝牙心率带，零打扰。** 支持标准心率胸带（Heart Rate Service `0x180D`）。没配设备时这个功能就不存在——不弹窗、不索要定位权限。
- **15+ 大模型随便挑，Key 是你自己的。** DeepSeek、通义千问、Kimi、智谱、硅基流动、火山方舟、MiniMax、腾讯混元、Gemini、OpenAI、Anthropic、xAI、OpenRouter、Groq，以及**手机本地跑的 Ollama**（`localhost`）。Key 只存在设备本地。

---

## 🧠 它到底怎么判断动作

这不是一个只会说「做得不对」的黑盒。每一条规则都是**可测量的量 + 明确阈值**，直接算在骨架上：

- **关节角度** —— 用三点向量算膝/髋/肘的屈曲角（你会看到 `92°` 直接标在膝盖上）。
- **厘米级位移** —— 以站立姿态为基准做标定，「膝盖内扣 10cm」是一个真实距离，不是感觉。
- **离心节奏** —— 逐次计算下放耗时，快于该动作的 `rep_min_s` 就记一笔。
- **左右对称性** —— 该对称的动作，两侧差值超阈值就提醒。

一条提示只有在违规**连续保持 3 帧**后才会开口，随后该规则进入**冷却**——所以你听到的是一句明确指令，而不是结巴的机器人。规则之间还有优先级：膝盖内扣的警告永远压过「节奏偏快」这种小毛病。

以上全部跑在浏览器 / WebView 里，没有服务端。

---

## 🏋️ 支持的 10 个动作

| 动作 | 主要目标 |
|---|---|
| 哑铃深蹲 | 股四头肌 · 臀 · 核心 |
| 硬拉 + 直立提拉 | 腘绳肌 · 臀 · 背阔 |
| 屈膝礼弓步 | 臀中肌 · 股四头肌 |
| 后弓步抬举 | 臀 · 股四头肌 · 三角肌 |
| 俯身划船 | 背部 · 后束 |
| 哑铃地面卧推 | 胸 · 三头 |
| 侧平举 + 前平举 | 三角肌 |
| 弯举肩推 | 二头 · 三角肌 |
| 高抬腿肩推 | 股四头肌 · 核心 · 三角肌 |
| 俄罗斯旋转 | 腹斜肌 · 核心 |

---

## 🔒 隐私

- **摄像头画面与骨骼数据永不离开手机。** 没有埋点 SDK、没有崩溃上报、没有账号体系。
- **API Key 只存在本地存储。** 应用数据云备份在 manifest 层关闭，Key 不会跟着备份上云。
- **不申请定位权限。** BLE 扫描声明 `neverForLocation`，Android 11+ 上永远不会弹 GPS 授权。
- **除回环地址外，全面禁止明文。** 只有 `localhost` / `127.0.0.1` 允许 HTTP（供本地 Ollama 使用），所有公网请求强制 HTTPS。

唯一可能离开设备的，是当组的**数值摘要**（次数、平均节奏、触发的规则名）——而且只在你配了 Key 并主动点了「复盘」的情况下。

---

## 📥 下载

两个安装包都在 **[最新 Release](https://github.com/max79855/reppy/releases/latest)** 里。

### 安卓 —— 已签名 APK

> [`Reppy-v1.0.1-release.apk`](https://github.com/max79855/reppy/releases/download/v1.0.1/Reppy-v1.0.1-release.apk) · 28.6 MB

| | |
|---|---|
| 系统要求 | Android 5.1+（API 22），arm64 |
| 体积 | 约 28.6 MB —— 模型、WASM、全部语音都打进包里，断网零依赖 |
| 签名 | 正式 release 签名（v1 + v2），关闭 `allowBackup`，禁止明文流量 |

浏览器里直接装，不用应用商店、不用注册账号。

### iOS —— 未签名 IPA（自备签名）

> [`Reppy-ios-unsigned.ipa`](https://github.com/max79855/reppy/releases/download/v1.0.1/Reppy-ios-unsigned.ipa) · 25.5 MB

每次推送 `v*` 标签，[iOS 工作流](.github/workflows/build-ios.yml) 会在 macOS 云机器上从源码重新编译。这个包**没有签名**，iOS 会直接拒绝安装，需要用侧载工具自己签：

| 工具 | 说明 |
|---|---|
| [Sideloadly](https://sideloadly.io/) | Windows / macOS · 免费 Apple ID 即可 · 证书 7 天，到期重签 |
| [AltStore](https://altstore.io/) | macOS / Windows · 到期前自动续签 |
| Xcode → Devices & Simulators | 直接拖入 IPA · 长期使用需付费开发者账号 |

签完就能正常用——相机和蓝牙心率带的权限说明已经写进包里，不会再额外弹窗问你要不要。

---

## 🛠️ 从源码构建

**环境要求：** Node 20.19+、JDK 17、Android SDK 35。

```bash
git clone https://github.com/max79855/reppy.git
cd reppy
npm install
npm run dev          # https://localhost:5173 — 摄像头需要 HTTPS 或 localhost
```

**Web 产物**

```bash
npm run build        # → dist/
```

**安卓 Release APK**

```bash
npm run build && npx cap sync android
cd android
./gradlew assembleRelease    # → Reppy-v1.0.1-release.apk
```

Release 签名读取 `android/keystore.properties`（已加入 gitignore）。自己生成一份：

```bash
keytool -genkeypair -v -keystore android/reppy-release.jks \
  -alias reppy -keyalg RSA -keysize 2048 -validity 10000
```

**iOS** *（需要 macOS + Xcode）*

```bash
npm i @capacitor/ios && npx cap add ios
npm run build && npx cap sync ios
```

在 `Info.plist` 中补上 `NSCameraUsageDescription`、`NSBluetoothAlwaysUsageDescription`、`NSBluetoothPeripheralUsageDescription`。屏幕常亮走 Web Wake Lock API（iOS 16.4+）。

**不开摄像头调试**

```
https://localhost:5173/?debug=1
```

用静态帧跑完整检测链路，适合在桌面端量帧率、验规则。

---

## 🗺️ Roadmap

- [x] 端侧姿态 + 10 个动作 + 双语语音
- [x] BLE 心率带接入
- [x] 15+ 大模型服务商，离线优先
- [x] **iOS 版本** —— macOS 云端 CI 编译，每次 `v*` 标签自动把未签名 IPA 挂到 Release
- [ ] **2.0 对话教练** —— 直接问「我深蹲为什么膝盖疼」，基于你自己的训练历史回答
- [ ] 自定义动作（自己写阈值）
- [ ] Apple Watch / Wear OS 心率中继

---

## 🧱 技术栈

| 层 | 选型 |
|---|---|
| 界面 | Vite 7 + 原生 ES Modules（无框架、无虚拟 DOM） |
| 姿态 | `@mediapipe/tasks-vision` —— WASM，启动基准测试后自动选 GPU / CPU delegate，模型随包分发 |
| 壳 | Capacitor 6（Android 已发布，iOS 待编译） |
| 语音 | 预渲染离线 MP3，每语言 188 条 |
| 存储 | `localStorage` —— 没有数据库，没有云同步 |
| 大模型 | OpenAI 兼容 HTTP，Key 留在设备 |

---

## 🤝 参与贡献

欢迎 Issue 和 PR。两条底线：

1. **别给识别链路加网络依赖。** 一个功能如果在飞行模式下不能用，它就不该进核心路径。
2. **别加埋点。** 哪怕是「匿名统计」也不行。隐私承诺就是这个产品本身。

动作的判定阈值都在 `public/rules.json` 里——你可以拿自己的录像调参，改完把 diff 和一段视频一起发过来最好。

---

## 📄 协议

[MIT](LICENSE) © 2026 Reppy (举举)

*举举是训练辅助工具，不是医生。哪儿疼就停下来，去看专业的。*
