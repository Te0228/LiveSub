# LiveSub

**在 Mac 上看英语视频时，边听边看一句短中文。** LiveSub 从系统声音识别英语，在本机完成翻译。浏览器、播放器和会议软件都可以作为音源，无需先导出音频或准备字幕文件。

[![LiveSub 真人英语回放，点击播放有声 MP4](prototype/evidence/13-ready/media/livesub.gif)](prototype/evidence/13-ready/media/livesub.mp4)

[播放有声实录 · 18 秒](prototype/evidence/13-ready/media/livesub.mp4)　·　[快速开始](#在-mac-上运行)　·　[架构图](#架构与设计思路)　·　[评测](#评测)

上方是实录的静音预览。两条 [Google FLEURS 真人英语录音](prototype/evidence/13-ready/README.md#实录范围与许可)按原速送入应用，字幕由本机 Qwen3.5-0.8B 生成。波形和时钟用于对照原声。录制从音频帧输入开始，不含 macOS 系统采音。

## 使用体验

- **看当前一句**　默认只留一条中文。长句优先在标点和词组处分屏，目标约 16 个汉字宽。需要对照时，在菜单栏勾选「显示英文原文」。
- **直接拖动**　按住字幕移到空白处，松手保存。菜单里的「恢复字幕位置」可回到底部居中。字幕外的透明区域保留播放器操作。
- **随时暂停**　菜单栏可暂停、恢复或退出。翻译服务不可用时，识别定稿先显示英文。首次开启需要系统录音权限。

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

## 在 Mac 上运行

已验证环境为 Apple M4、32 GiB、macOS 15.7.3、Node.js 24、Python 3.12。仓库中的采音程序面向 macOS 15+ arm64。准备支持 Qwen3.5、`--reasoning off` 和 `--chat-template-kwargs` 的 [llama-server](https://github.com/ggml-org/llama.cpp/releases)，本次使用构建 `f74e2fa`。

```sh
npm ci
python3 scripts/download-english-model.py
mkdir -p resources/models/qwen
```

按需下载下面任一 GGUF 到 `resources/models/qwen/`，保留下表的文件名。下载脚本仅安装英语识别器，支持设置 `HF_ENDPOINT`，并校验固定版本的 SHA-256。

| 用途 | GGUF 文件 | 启动命令 |
| --- | --- | --- |
| 较快出字 | [Qwen3.5-0.8B-Q8_0.gguf](https://huggingface.co/ggml-org/Qwen3.5-0.8B-GGUF/blob/807dfd9a6fadbf703207aac3bfb0b2b3040d077c/Qwen3.5-0.8B-Q8_0.gguf) | `npm run dev:local -- 0.8B` |
| 较高翻译分数 | [Qwen3.5-2B.Q3_K_M.gguf](https://huggingface.co/mradermacher/Qwen3.5-2B-GGUF/blob/064259e76b8b1f0ab1b0f5d948f58cf911507933/Qwen3.5-2B.Q3_K_M.gguf) | `npm run dev:local -- 2B` |

启动器依次查找 `LLAMA_SERVER`、`resources/bin/llama-server`、PATH。已有权重可用 `QWEN_0_8B` 或 `QWEN_2B` 指定路径，`LIVESUB_ASR_DIR` 可指定识别目录。开发启动时服务只监听本机随机端口，健康检查通过后启动 Electron。退出时清理启动器创建的进程。

首次启动需在 macOS 的「隐私与安全性 → 屏幕与系统录音」中允许系统音频采集。应用启动后会开始采音。若已有兼容的本机服务，可用 `LIVESUB_LLAMA_URL=http://127.0.0.1:8080 npm run dev`。本地服务端口没有鉴权，勿向网络转发。打包不附带 GGUF 和 llama-server。

## 开发与验证

```sh
npm test
npm run build
npm run test:overlay
```

浮窗测试在隐藏的 Electron 窗口中验证草稿修订、单条显示、长句翻页、英文开关、拖动、保存、位置恢复和清屏。测试不采集系统音频。

[早期交互原型](prototype/LiveSub.html) · [历史字幕回放](prototype/LiveSub-实测回放.html)。两份 HTML 都可离线打开，使用预设或历史数据。

## License

代码采用 MIT 许可。模型和数据集遵循各自许可。演示使用 Alexis Conneau 等人的 [Google FLEURS](https://huggingface.co/datasets/google/fleurs) 英语测试音频，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权，已拼接、补静音、调整播放响度、转码并叠加字幕和波形。
