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

### 从开口到第一段中文

对照版为合入主线的 `a2f4f26`。同一台 M4 Mac、同一档模型，先测 24 条真人录音，再补测不重叠的 48 条。按录音配对，P50 表示中位耗时，P95 用于看慢样本。两个模型的测试集相同。

| Qwen3.5 | P50 旧版 → 本版 | 降幅 | P95 旧版 → 本版 | 降幅 | 更早显示 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.8B · Q8_0 | 2.40 → **1.04 秒** | 56.8% | 4.36 → **2.85 秒** | 34.7% | 71/72 |
| 2B · Q3_K_M | 2.48 → **1.29 秒** | 47.9% | 4.46 → **2.94 秒** | 34.1% | 70/72 |

**0.8B 的中位耗时降幅达到 50%，两档的 P95 仍有差距。** 计时从估计起音算到隐藏 Electron 窗口首次确认至少两个汉字。短语可以修订，信息量比旧版少。该数字不含系统采音和物理屏幕显示，不能用作完整语义的到达时间。首轮有一次并发批测干扰，0.8B 的 P50 为 1.51 秒，已单列保留。

**提早出字也有代价。** 72 条里，首次送译的英文能与最终识别结果的开头逐词对上的，从 71 条降到 68 条。比如 ID 1728 先把 *cabbage* 的开头听成 *cab*，显示了“出租车”。这个检查反映草稿可能改写，不能当作翻译准确率。

### 关键意思赶上了下一句吗

下表取各档的主测轮次，三组合成双句的句间停顿 180 ms。表内计时从第一句起音开始。最后一列检查三个谓语是否在第二句起音前显示，百分比另列。

| 模型 | 变暖 | 没有批准 | 销售增长 | 增长 15% | 谓语赶上 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.8B | 1.67 秒 | 1.13 秒 | 1.14 秒 | 2.50 秒 | 3/3 |
| 2B | 3.06 秒 | 2.12 秒 | 1.28 秒 | 3.64 秒 | 1/3 |

2B 的前两次回放遇到较高系统负载，最迟输入帧分别晚了 658 和 888 毫秒。第二次还没能显示“周五”这条定稿。以下每次重跑首批 24 条与三组双句，合并计时沿用相同的 48 条补测数据。三轮没有相加，也没有剔除慢样本。

| 2B 复测 | 合并 P50 | 合并 P95 | 谓语赶上 |
| --- | ---: | ---: | ---: |
| 高负载复测 | 1.40 秒（降 43.5%） | 2.95 秒（降 33.8%） | 1/3 |
| 后台负载下降后 | 1.13 秒（降 54.3%） | 2.94 秒（降 34.1%） | 3/3 |

这是回归样例，不能推断真人对话的成功率。[逐条字幕和时间](prototype/evidence/13-ready/results/pairs.json)还保留了前后两句的定稿与迟到帧。

### 翻译质量

下表来自[上轮 349 条真人录音评测](prototype/evidence/11-optimize/results/quality.json)。词错率越低越好，后三项越高越好，均不能直接换算成人工正确率。本轮用保存的识别事件复核，521 段最终送译文本及顺序与上轮一致。没有重新测完 349 条的语音识别和翻译，也没有对全部临时字幕做人工打分。

| Qwen3.5 | 英语 WER ↓ | chrF++ ↑ | spBLEU ↑ | BLEU-zh ↑ |
| --- | ---: | ---: | ---: | ---: |
| 0.8B | 11.25% | 17.34 | 19.51 | 25.58 |
| 2B | 11.25% | 18.44 | 20.87 | 26.70 |

[评测方法、舒适度研究和复现步骤](prototype/evidence/13-ready/README.md) · [计时明细 CSV](prototype/evidence/13-ready/results/latency.csv) · [分组结果 JSON](prototype/evidence/13-ready/results/summary.json) · [历史基线与置信区间](prototype/evidence/11-optimize/README.md)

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
