# LiveSub

**在 Mac 上看英语视频时，边听边看一句短中文。** LiveSub 从系统声音识别英语，在本机完成翻译。浏览器、播放器和会议软件都可以作为音源，无需先导出音频或准备字幕文件。

[![宇航员在龙飞船中演示失重翻转，LiveSub 随着英语讲解更新中文字幕。点击查看有声实录。](prototype/evidence/15-player/media/livesub-player.webp)](prototype/evidence/15-player/media/livesub-player.mp4?raw=true)

[观看有声实录 · 19 秒](prototype/evidence/15-player/media/livesub-player.mp4?raw=true)　·　[快速开始](#在-mac-上运行)　·　[架构图](#架构与设计思路)　·　[评测](#评测)

播放器正在原速播放 [NASA 的龙飞船舱内讲解](https://images.nasa.gov/details/Dragon%20Downlink)。LiveSub 从 Mac 采集系统声音，用本机 Qwen3.5-0.8B 翻译。留意宇航员翻身时，“侧翻”怎样改成了“侧转”。

上方动图从第一条中文出现后开始。有声版保留了开头的等待和实时修订，第一条中文出现在视频第 3.30 秒。字幕没有后期改写或提前。[录制与逐帧核查](prototype/evidence/15-player/README.md)

## 在 Mac 上运行

**Apple 芯片的 Mac · macOS 15 或更高版本**　首次使用推荐 **0.8B 版**。安装包内含英语识别和中文翻译模型，装好即可离线使用。

1. **安装**　双击 `LiveSub-0.8B-arm64.dmg`，将 **LiveSub** 拖到 **Applications（应用程序）**，然后从「应用程序」打开。
2. **试一试**　选择「先听示例」，等待本地模型加载，就能听到一段英语并看到实时生成的中文。首次加载可能需要十几秒。试播无需录音权限，也可以直接选「开始字幕」。
3. **看自己的视频**　选择「开始字幕」，按 macOS 提示允许录制系统声音。播放英语视频，中文字幕会出现在屏幕下方。屏幕顶部的 **字幕 ●** 表示正在采音。

> 当前为本地预览版，暂未公开发布安装包。拿到 DMG 的用户无需安装开发工具或下载模型。想从源码构建，请看[开发者指南](docs/mac-build.md)。

<details>
<summary>首次打开受阻，或能试播却看不到视频字幕？</summary>

- **macOS 无法验证开发者**　预览版只有本地签名，尚未经过 Apple 公证。只在确认安装包来源可信时，按 [Apple 的说明](https://support.apple.com/zh-cn/102445)处理「隐私与安全性」里的提示。
- **能试播，视频没有字幕**　点菜单栏「字幕 → 打开系统录音权限设置」，在「屏幕与系统录音」中允许 LiveSub。若系统要求重新打开应用，请按提示操作，再点「开始字幕」。请确认视频里有清晰的英语人声。
- **换版后开关已打开，仍然无法采音**　本地签名可能随版本变化。先退出旧版 LiveSub Preview 和 LiveSub，在「屏幕与系统录音」中移除旧的 LiveSub 条目，再从「应用程序」启动新版，选择「开始字幕」并重新授权。注意区分 LiveSub 与 LiveSub Preview。
- **只看到菜单栏**　LiveSub 是菜单栏应用。点屏幕顶部「字幕」选择「开始字幕」，或选择「恢复字幕位置」。
- **拿到两个文件**　0.8B 和 2B 是两个独立安装包，选一个即可。切换版本时先退出 LiveSub，再用另一版替换「应用程序」里的同名应用。
</details>

## 使用体验

- **看当前一句**　默认只留一条中文。长句优先在标点和词组处分屏，目标约 16 个汉字宽。需要对照时，在菜单栏勾选「显示英文原文」。
- **直接拖动**　按住字幕移到空白处，松手保存。菜单里的「恢复字幕位置」可回到底部居中。字幕外的透明区域保留播放器操作。
- **随时暂停**　点菜单栏「字幕 → 暂停字幕」，应用会停止采集系统声音并关闭本地翻译进程。需要时再点「开始字幕」。

## 架构与设计思路

![LiveSub 本地架构，从采音、双路识别、翻译调度到字幕浮窗](prototype/evidence/13-ready/media/architecture.svg)

一句话里，哪些内容可以先让观众看到？以 *We did not approve the new budget* 为例。

| 已经听到 | 窗口中的内容 | 处理原则 |
| --- | --- | --- |
| We did not | 等待动词 | 单独的否定还没有说清发生了什么 |
| We did not approve | 我们没有批准 | 动作和否定已经明确，可以先译 |
| …the new budget | 我们没有批准新的预算 | 在原位置补齐宾语，保留整句语境 |

**让识别持续听，让翻译尽早开始。** ScreenCaptureKit 输出 16 kHz 单声道音频。[识别管线](src/main/pipeline/CaptionPipeline.ts)每 20 ms 接收一帧。主识别器持续保留上下文，句首另取已收到的音频，在临时识别流补静音。多次识别相符且兼容主识别时，[短语检查](src/main/pipeline/Phrases.ts)允许先翻译可修订的部分。还没说完的数字、否定和部分词尾需要多等一点。

**把翻译上下文和屏幕长度分开。** 直接切碎英文会丢掉上下文。50 条试验中，0.8B 的 BLEU-zh 从 25.57 降到 21.68，2B 从 26.72 降到 21.37。因此保留完整定稿，由[浮窗](src/renderer/overlay/Overlay.tsx)按中文词组控制每屏长度。新段优先，连续快语时可能来不及读完上一段末页。

**避免过期任务排队。** 已确认的段落优先翻译，待处理的临时译文只保留最新请求。相同结果可复用。llama.cpp 通过本机回环提供推理，关闭思考。[翻译器](src/main/translation/LlamaTranslator.ts)检查流式响应后再显示，不把残缺响应当成定稿。识别和短语翻译仍可能出错，尤其是人名、地名和数字。

## 评测

[16 项指标与计算公式](prototype/evidence/14-metrics/results/scorecard.md) · [采集与复现](prototype/evidence/14-metrics/README.md) · [评测设计](docs/real-video-evaluation.md)

<!-- livesub-metrics:begin -->

每档各跑两轮，每轮使用同一批 **3 条 FLEURS 真人录音、3 组合成双句和 1 条演示音轨**。本机 llama.cpp 实际推理，隐藏 Electron 窗口记录字幕。下表的目标用于开发回归，两档目标依次为 0.8B 和 2B。

**下一句开始前能看到多少信息？**　两档两轮的结果相同。基本意思上屏 3/3，包含关键细节 1/3，补齐所有限定信息 0/3。例如“销售额增长”“销售额增长 15%”“去年销售额增长 15%”分别对应这三层。

| 量化指标 | 0.8B 首轮 | 0.8B 复测 | 2B 首轮 | 2B 复测 | 试行目标 |
| --- | ---: | ---: | ---: | ---: | --- |
| 下一句前预计读完率 ↑ | 0.0% (0/3) | 0.0% (0/3) | 0.0% (0/3) | 0.0% (0/3) | ≥1/3 |
| 下一句前上屏率 ↑ | 33.3% (1/3) | 33.3% (1/3) | 33.3% (1/3) | 33.3% (1/3) | ≥2/3 |
| 每句平均迟到 ↓ | 105.4 ms | 103.2 ms | 113.2 ms | 131.7 ms | ≤74 / 55 ms |
| 参考词组命中率 ↑ | 77.8% (7/9) | 77.8% (7/9) | 77.8% (7/9) | 77.8% (7/9) | ≥8/9 |
| 指定错句可见时长 ↓ | 633.7 ms | 666.6 ms | 1266.7 ms | 1266.7 ms | 0 ms |
| 预计读不完页占比 ↓ | 37.5% (3/8) | 37.5% (3/8) | 40.0% (4/10) | 40.0% (4/10) | ≤18.75% / 25% |
| 每百字回删数 ↓ | 180.19 | 180.19 | 124.58 | 126.50 | ≤90 / 50 |
| 波形区域相交时长占比 ↓ | 74.81% | 74.99% | 74.79% | 74.54% | 0% |
| 细节延迟 P50 / P95 ↓ | 461.6 ms / 505.1 ms | 461.7 ms / 497.4 ms | 540.7 ms / 655.6 ms | 584.6 ms / 665.4 ms | ≤300 / 500 ms |
| 最大音频输入迟到 ↓ | 23.4 ms | 24.7 ms | 17.1 ms | 18.0 ms | ≤20 ms |
| 每秒新增字数 | 5.39 | 5.39 | 5.21 | 5.09 | 观察分布 |
| 每秒改写字数 ↓ | 2.66 | 2.65 | 2.23 | 2.14 | ≤1.33 / 0.89 |
| 每页阅读缺口均值 / P95 ↓ | 428.0 ms / 1685.7 ms | 432.2 ms / 1685.6 ms | 222.6 ms / 816.7 ms | 266.6 ms / 1257.1 ms | 均值 ≤214 / 148 ms |
| WER ↓ | 4.48% | 4.48% | 4.48% | 4.48% | 同集不升 |
| chrF++ ↑ | 24.28 | 24.28 | 27.40 | 27.40 | 同集不降 |
| BLEU-zh ↑ | 33.43 | 33.43 | 37.74 | 37.74 | 同集不降 |

**读数范围**　跟句和细节延迟取合成双句，英文词尾由离线模型估计。三条样本的 P95 就是最大值。阅读负担、回删和错句用真人录音统计，阅读速度按每秒 7 字估算。词组命中率只检查预先指定的表达。表中有 2/4 组超过 20 ms 输入预算，保留所有样本，不能据此判定发布达标或模型优劣。

**受控布局**　波形区域位于项目演示播放器的 1440 × 720 画面内。把浮窗上移 122 像素后，四组相交时长均为 0%。这里只计算矩形相交，不代表真实视频内容不可辨认的比例。

**质量回归**　表中 WER、chrF++ 和 BLEU-zh 只取 3 条真人录音的定稿。另列[历史 349 条 FLEURS 分数](prototype/evidence/11-optimize/results/quality.json)，请在相同语料上比较版本。

| 历史全量结果 | WER ↓ | chrF++ ↑ | BLEU-zh ↑ |
| --- | ---: | ---: | ---: |
| 0.8B | 11.25% | 17.34 | 25.58 |
| 2B | 11.25% | 18.44 | 26.70 |

[复现说明](prototype/evidence/14-metrics/README.md) · [首轮 JSON](prototype/evidence/14-metrics/results/summary.json) · [复测 JSON](prototype/evidence/14-metrics/results/repeat.json) · [词尾标注](prototype/evidence/14-metrics/results/alignment.json)

<!-- livesub-metrics:end -->

运行 `npm run metrics:table` 复算上表，`npm run metrics:check` 检查结果文件与 README 是否同步。配置好模型和语料后，`npm run metrics:run -- trial01` 会重新采集两轮。

[历史 72 条首段计时](prototype/evidence/13-ready/README.md) · [逐条时间](prototype/evidence/13-ready/results/latency.csv) · [349 条质量评测与置信区间](prototype/evidence/11-optimize/README.md)

## 开发与验证

[从源码运行、制作离线安装包并校验](docs/mac-build.md) · [重跑量化评测](prototype/evidence/14-metrics/README.md) · [随应用附带的第三方许可](build/licenses/THIRD_PARTY_NOTICES.txt)

[早期交互原型](prototype/LiveSub.html) · [历史字幕回放](prototype/LiveSub-实测回放.html)。两份 HTML 都可离线打开，使用预设或历史数据。

## License

代码采用 MIT 许可。模型和数据集遵循各自许可。

播放器演示节选自 NASA 的 [Tour from Space](https://images.nasa.gov/details/Dragon%20Downlink)，用于展示字幕运行过程。见[素材来源与录制说明](prototype/evidence/15-player/README.md#素材来源)。

应用内试播和历史回放使用 Alexis Conneau 等人的 [Google FLEURS](https://huggingface.co/datasets/google/fleurs) 英语测试音频，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。试播取自英语测试集第 1746 号录音。[历史回放](prototype/evidence/13-ready/README.md#实录范围与许可)包含两段录音，经过拼接、补静音、响度调整、转码及字幕和波形叠加。
