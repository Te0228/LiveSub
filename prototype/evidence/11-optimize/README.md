# 英译中实时字幕评测

[项目和架构](../../../README.md) · [交互回放](../../LiveSub-实测回放.html) · [质量和置信区间](results/quality.json) · [送译时机](results/requests.json) · [双句时钟](results/verified-latency.json)

## 数据与计分

[Google FLEURS](../10-bench/fleurs/README.md) 取固定版本 `70bb2e84b976b7e960aa89f1c648e09c59f894dd`。英文测试集 350 个不同 ID，中文 349 个。按交集保留全部 349 个 ID，依英文 TSV 首次出现顺序取每个 ID 的第一条有效录音。录音为 16 kHz 单声道 Float32。资料来源为 Conneau 等人的 [FLEURS](https://arxiv.org/abs/2205.12446)，遵循 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。仓库只提供取数、校验和计分程序。

| 对照条件 | agc | app |
| --- | --- | --- |
| 识别 | 旧中英 Zipformer，2023-02-20 | 英语 Zipformer，2023-06-21 |
| 流式音量 | 20 ms 帧，峰值包络 2 秒，最高 64 倍 | 相同 |
| 端点 | rule2 为 0.4 秒，rule3 为 10 秒 | rule2 为 0.85 秒，rule3 为 20 秒，至少 3 词后遇到 160 ms 近静音提前冲刷 |
| 翻译 | 每个识别定稿独立送译 | 相同，按新版实际定稿切段 |

旧识别器未调增益时，349 条曾有 205 条空识别，WER 达 75.65%。为隔离增益带来的巨大差异，本轮将两边都调到相同增益后再比较。前 50 条参与选择识别器。完整结果之外，`after_first_50` 提供余下 299 条的复核，同一批数据已用于迭代，不能当作独立盲测。

1. [speech.cjs](speech.cjs) 为每条 WAV 前置 160 ms 静音、末尾追加 2 秒静音，每条重建流。加速喂入音频，时间戳为音频偏移量，扣除人为添加的前导时间，保留文件自带的静音。新管线接即时返回的占位翻译器，仅用于记录可发请求的时刻和真实 ASR 切段。
2. [request_times.py](request_times.py) 记录旧方案首个定稿和新方案首次送译的音频时间。另计首次送译英文能否作为最终英文的字符前缀及完整单词前缀。前缀一致只能说明识别没有改写该处，不能判断语义正确。
3. [segments.py](segments.py) 把每条录音的识别定稿用空格拼接，参考和识别用相同的 EnglishTextNormalizer 规范化，jiwer 按录音对齐。WER = (替换 + 删除 + 插入) / 参考词总数。翻译时分别把每个真实分段发给两档 Qwen，完全相同的输入复用同一次结果。中文参考仅用于评分。失败分段保留为空，中文按原 ID 直接拼接。
4. [score.py](score.py) 用 SacreBLEU 2.5.1 计算语料级 chrF++、spBLEU（flores200）和 BLEU-zh，签名见 JSON。配对 bootstrap 按录音有放回抽取 2,000 次，种子 42。取每次新版减旧版的分数差的 2.5% 与 97.5% 分位，区间单位为分。相对提升 = 新分 / 旧分 − 1。WER 和延迟降幅 = 1 − 新值 / 旧值。区间不覆盖硬件差异和调参偏差。

### 提前翻译会不会用到残缺词

第一版在词尾尚未确定时也会送译。例如英语识别只读到 “Popular sports include foot”，下一步才成为 “football”。新版常规预译等待一个词的右边界。只有两个独立音频截点都得到相同短语、且与主识别结果兼容时，才可以提前使用末词。

| 指标 | [未等词边界](results/pre-boundary-requests.json) | [等待词边界](results/requests.json) |
| --- | ---: | ---: |
| 首次送译英文是定稿的完整单词前缀 | 257/349 | 344/349 |
| 早于本段识别定稿发起翻译 | 333/349 | 329/349 |
| 首次送译时间 P50 / P95 | 2.50 / 3.78 秒 | 2.82 / 4.42 秒 |

两轮逐条比对，349 条识别事件完全一致。新版修复了大量词尾不完整的问题，中位送译时间增加了 320 ms。和旧识别器等首段定稿相比，新版 P50 从 6.66 秒变为 2.82 秒，P95 从 10.82 秒变为 4.42 秒。只有 298/349 条比旧版更早触发送译。这是录音时钟上的请求时机，不包括翻译计算或上屏时间。

### 已知失败与取舍

- 两个系统的原始识别首个中间结果 P50 都是 1.54 秒。P95 从 2.82 秒降到 2.18 秒。首个识别定稿 P50 从 6.66 秒变成 7.62 秒，P95 从 10.82 秒变成 12.76 秒。新版切出 521 段，对照为 644 段。因而“首个定稿”变慢时仍需看句中是否已提供可读的草稿。
- 旧管线与新管线各 349 条，去重后每档实际送译 1,087 个不同片段。0.8B 有两段触发重复重试，2B 有两段触发重复重试、另有一段在对照中达到输出上限，按空段计分。新版两档的 521 个定稿片段均返回了译文。
- FLEURS ID 1704 的年份为 1990，识别为 “Ninety ninety”，2B 重试虽然退出了循环，却给出了“90 分”。不能把有输出当作译对。应另做数字、否定、人名和多语夹杂的人工标注与稳定字幕评测。草稿被修订的负担也未计入最终翻译分数。

### 推理条件

Apple M4，32 GiB，macOS 15.7.3，Node.js 24.21.0，sherpa-onnx-node 1.12.38，CPU 两线程贪心解码，llama.cpp `f74e2fa`，Metal。仅使用以下两个 GGUF。

| 模型 | SHA-256 |
| --- | --- |
| 0.8B Q8_0 | `37ae482d336108d23516fa35e8e0c4126688d81018b87178a18d752a1357814f` |
| 2B Q3_K_M | `c72e711de66aae090cd8e72a08c0e6cfb914e690961680120b0c5505d8f23e77` |

温度 0.1，随机种子 42，关闭思考，输出上限 96 token。检测到 2–16 个字符的片段连续重复四次时，把重复惩罚从 1.0 改为 1.18，仅重试一次。质量批处理为非流式请求，8 槽并发，每槽 1,024 token。它不反映实际字幕排队和超时，不能当作实时延迟。不同构建、量化或批次安排可能改变结果。

## 实时计时

[基线摘要](results/baseline.json) 是同机历史实验的计时摘录。`first` 为等识别定稿后返回的第一个中文块，`last` 为整段翻译结束，`preview` 取短语翻译完成与识别器读到后继词两者中较晚的时间。旧预译实验只做首段，没有持续分段定稿。旧版的识别输入为 Float32，新版从同一组合成语音的 16 位 WAV 还原 Float32。声学输入精度、识别器、断句和草稿确认策略都有变化。

[timed.cjs](timed.cjs) 用单槽、2,048 token、真实 SSE，预热后按 1 倍速每 20 ms 放出一帧，记录主进程字幕事件。草稿允许修订。每档 3 组双句 × 3 次，句间停顿 180 ms。所有轮次都用于统计，最近秩 P95 即每档最大值。首段时间从第一句起音算起。领先量为第二句起音减首段时间，正数表示赶上。尾延迟从第二句话音结束算到该段定稿。脚本还检查两段定稿、否定、日期、方向和百分比等关键内容。例句曾用于调试，不能据此估计一般场景的准确率或高分位延迟。

[0.8B 事件](results/verified-0.8B.jsonl) · [2B 事件](results/verified-2B.jsonl) · [音频校验值](results/fixtures.json)

## 复现

先按根目录 README 安装依赖，准备两档权重和 llama-server。英语识别器与中英对照都要安装。在仓库根目录执行下列命令。需要 Python 3.12、uv、FFmpeg 和 macOS Samantha 语音。

```sh
python3 scripts/download-english-model.py
bash scripts/download-streaming-model.sh
cd prototype/evidence/11-optimize
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python sacrebleu==2.5.1 sentencepiece==0.2.3 numpy==2.6.0 jiwer==4.0.0 whisper-normalizer==0.1.12
.venv/bin/python ../10-bench/fleurs/prepare.py --download
node speech.cjs agc
node speech.cjs app
.venv/bin/python request_times.py
.venv/bin/python segments.py
```

SacreBLEU 首次使用 flores200 分词器可能需要网络。下载与本机推理是不同阶段。批处理按模型、可执行文件、提示、参数和输入摘要缓存。更换环境后请用新目录留存新一轮结果。分数写入 `results/quality.json`，中间文本、数据和服务日志不进入 Git。

实时计时单独运行。可先用已随仓库提供的事件重算，再用新名称录制，避免覆盖历史记录。

```sh
.venv/bin/python latency.py verified
.venv/bin/python fixtures.py
.venv/bin/python timed.py rerun
.venv/bin/python latency.py rerun
```

本机生成的语音受系统语音版本影响。核对 `data/clock.json` 和 [fixtures.json](results/fixtures.json)。若时长不同，脚本仅报告本轮结果。若时长相同但哈希不同，也不宜直接比较。以上过程都不采集设备声音。真实长视频、屏幕出字时间、背景噪声、多人插话、人工语义和改写负担还需专项验证。
