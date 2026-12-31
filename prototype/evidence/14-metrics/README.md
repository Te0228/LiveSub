# LiveSub 量化评测

[16 项结果与目标](results/scorecard.md) · [首轮逐条结果](results/summary.json) · [复测](results/repeat.json) · [指标定义与研究依据](../../../docs/real-video-evaluation.md)

每档 Qwen3.5 使用相同输入，分别启动本地 llama.cpp、英语流式识别器和生产浮窗。通过隐藏 Electron 窗口采集动画帧上的字幕，评分阶段才加载参考答案。用户正常观看时不会记录这些内容。

## 怎样复算

在仓库根目录执行。随仓库提供的时间线可直接用 Node.js 复算，无需启动模型。复用质量分数时同时核对评分脚本和输入的 SHA-256，输入包括参考文本、识别定稿和翻译定稿。

| 命令 | 结果 |
| --- | --- |
| `npm run metrics` | 首轮明细，含每秒 5、7、9 字的阅读估算 |
| `npm run metrics -- --input prototype/evidence/14-metrics/results/repeat.jsonl` | 复测明细 |
| `npm run metrics:table` | 两轮 13 项工程指标、3 项语料指标及历史 349 条对照 |
| `npm run metrics:check` | 重算并检查分数、时间线、总表与 README，不一致时退出非零 |
| `METRICS_RESCORE=1 npm run metrics:check` | 跳过质量缓存，从两轮定稿和参考文本重新评分，需下述 Python 环境 |
| `npm test` | 运行评分器、管线、翻译器和启动脚本测试 |

## 怎样跑新版本

按[开发者指南](../../../docs/mac-build.md)准备两档权重、英语识别器和 llama-server。按[语料说明](../10-bench/fleurs/README.md)准备 FLEURS，按[双句说明](../11-optimize/README.md#复现)准备合成音频。生成音频的 macOS 语音版本需与[固定时钟和哈希](../11-optimize/results/fixtures.json)一致。首次生成新的定稿分数需要 Python 环境。

```sh
cd prototype/evidence/11-optimize
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python sacrebleu==2.5.1 jiwer==4.0.0 whisper-normalizer==0.1.12
cd ../../..
export METRICS_PYTHON="$PWD/prototype/evidence/11-optimize/.venv/bin/python"
npm run metrics:run -- trial01
npm run metrics:table -- trial01-1 trial01-2
npm run metrics:update -- trial01-1 trial01-2
npm run metrics:check
```

`metrics:run` 先构建，再运行两轮。始终使用新标签。两轮各跑两个模型，第一轮完整结束后再跑第二轮。原始事件和进程日志保存在被 Git 忽略的 `runs/` 中。`metrics:update` 才将指定两轮设为当前结果，同时更新 [README 评测区](../../../README.md#评测)与本目录中的分数、时间线和质量缓存。新标签不能复用已有运行。

## 每轮使用什么输入

| 输入 | 取数方式 | 指标 |
| --- | --- | --- |
| FLEURS 英语录音 1783、1752、1711 | [固定清单](../10-bench/fleurs/README.md)第 50、62、74 项，从 0 编号。使用同 ID 英文和简中参考 | 参考词组、指定错句、阅读、改写、WER、chrF++、BLEU-zh |
| [三组合成双句](../11-optimize/fixtures.py) | 两句相隔 180 ms。每组第一句计一次，下一句起音由 WAV 样本索引确定 | 提前上屏、预计读完、平均迟到、细节稳定延迟 |
| [演示播放器](../13-ready/player.html) | 按原有演示顺序拼接 FLEURS 1746、1906，音轨时长 17.74 秒，核对原始 PCM 哈希 | 波形区域相交时长占比，单独做上移对照 |
| 全部 7 条输入 | 每 20 ms 输入 320 个采样，记录实际与计划时间之差 | 最大输入迟到、超过投递周期的帧数 |

重复回放以上 7 条输入不增加独立样本数。保留输入迟到和字幕空白的结果，两轮都报告。3 条语料的自动分数只用于固定输入的开发回归。真实视频中信息是否可辨认、观众理解与物理显示延迟均未测。

## 固定目标

以下 5 项以 v0.2 首轮开发回放 `full02` 为起点，目标降低 50%。数值按 0.8B、2B 排列。毫秒及每百字回删目标向下取整。该轮存在音频输入迟到，目标只供工程迭代，不能用它证明性能提升。更新当前结果时保持此表不变。

| 指标 | 0.8B 起点 | 2B 起点 | 0.8B 目标 | 2B 目标 |
| --- | ---: | ---: | ---: | ---: |
| 每句平均迟到 | 148.54 ms | 110.01 ms | ≤74 ms | ≤55 ms |
| 预计读不完页占比 | 37.5% | 50% | ≤18.75% | ≤25% |
| 每百字回删数 | 180.19 | 100.83 | ≤90 | ≤50 |
| 每秒改写字数 | 2.66 | 1.78 | ≤1.33 | ≤0.89 |
| 每页阅读缺口均值 | 428.04 ms | 296.18 ms | ≤214 ms | ≤148 ms |

## 计算口径

**延迟。** [离线标注](results/alignment.json)对每条合成 WAV 使用本地 mlx-whisper 0.4.3 和固定版本 Whisper large-v3-turbo 生成词级时间，不参与在线识别或翻译。三个取点依次为 year、budget、百分号对应语音的结束时刻。中文须连续满足[词组规则](references.json)至少 100 ms，同页撤回时重计，显式冲突触发重计并单列。稳定时刻减取点得到带符号延迟，分位数只取成功命中的非负延迟，提前量按 0 计。报告命中数、标注总数和 500 ms 内完成数。P95 在 3 条时等于最大值。词尾与词组匹配均为估计，不能当作人工语义时间。独立验证可在安装了 `mlx-whisper==0.4.3`、`mlx==0.33.0`、`mlx-metal==0.33.0` 和 `numpy==2.5.5` 并缓存对应模型的环境运行 `python align.py`，与 [alignment.json](results/alignment.json) 比对。

**跟句。** 基本意思为海洋变暖、未批准、销售增长。关键细节再要求每年、预算、15%。完整限定再要求新预算、去年。判定同一页上是否命中这些必要词组，要求命中起点严格早于下一句。平均迟到只累计正的迟到量，提前不抵扣，任何细节未命中则平均迟到留空。漏译仍在上屏率和读完率的分母中。

**阅读和稳定性。** 逐字按 `max(出现时间, 上一字读完时间) + 1000 / 字速` 推进。修改从变化处重读，保持相同前缀的阅读进度。句首加字可能导致估算过于保守。阅读缺口含已读完页的 0 值。可见字数忽略空白，计入标点。每百字回删按最长公共前缀计算，可能超过 100。每秒新增和改写则按最长公共子序列保留旧字，合计后除以非空可见秒数。换页与清空不计回删。[逐帧代码](metrics.mjs)和[算例](../../../docs/real-video-evaluation.md)给出了边界处理。

**布局。** [播放器测试](player.cjs)实际读取 720 × 360 页面里的波形 DOM 边界，再按演示 MP4 的 1440 × 720 尺寸映射。工作区固定为 1440 × 720，调用应用的默认位置算法，将波形矩形换算为浮窗局部坐标。分母为波形从音轨起始到结束的时间，分子为浮窗非透明字幕卡矩形与其有面积相交的时间并集。上移 122 像素仅对同一条时间线重新投影，不改变应用默认位置。该场景下波形横跨画面下部，结果不能代表通常视频的实际遮挡概率。

**定稿质量。** [质量评分器](quality.py)只取三条指定真人录音的最终事件，按分段号拼接。英文使用 whisper-normalizer 和 jiwer，中文用 SacreBLEU 2.5.1 计算语料级 CHRF(word_order=2) 和 BLEU(tokenize="zh")。空结果保留。已知错句复查独立于定稿分数，属于对历史开发样例的检查。历史 349 条使用[独立来源](../11-optimize/results/quality.json)，可在本目录使用 `"$METRICS_PYTHON" quality.py --verify-history` 对此前保存的完整清单、识别和翻译结果重新评分，不会重新推理。

**数据来源。** [首轮时间线](results/traces.jsonl)与[复测时间线](results/repeat.jsonl)含测试录音产生的字幕。FLEURS 来自 Alexis Conneau 等人，[固定数据版本](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。选取了上述样本及其对应的英语和简中参考文本，进行了本地识别、翻译和时间标注。合成双句由项目脚本生成。
