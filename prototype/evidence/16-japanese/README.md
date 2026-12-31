# 日语实时字幕初版与整段听写

> 本页记录初版的参数和历史样本。当前实现与新旧同题回放见[日语字幕评测](../17-japanese-speed/README.md)。下文的试验轮次仅指初版。

[返回 LiveSub](../../../README.md) · [安装及构建](../../../docs/mac-build.md) · [语料和授权](corpus/README.md) · [架构图](architecture.svg)

在首次引导中点「切换到日语」，或在菜单栏选择「字幕 → 视频语言 → 日语」。选中「显示日文原文」可核对专名。下次启动沿用这个选择。两档都在本机运行，语言由用户手动指定。

## 先看观看体验

选用清单中从 0 起算的第 40、110、180、250 条，即 1889、1784、1986、1978。它们参加过整段听写，没有用于调试短语策略。每档依次原速回放一次，在隐藏的 556 × 122 Electron 浮窗用动画帧记录真实 DOM。已加载模型，从首个 WAV 采样开始送帧，等待译文和翻页结束。未经过系统采音、屏幕合成或物理屏幕刷新。

[0.8B 浮窗轨迹](results/screen01-0.8B.jsonl) · [2B 浮窗轨迹](results/screen01-2B.jsonl) · [首显与定稿](results/screen.json) · [阅读及改写](results/reading.json)

| 模型 | 出现中文 | 浮窗首显 P50 / P95（ms）↓ | 5 字/秒读不完 | 7 字/秒读不完 | 9 字/秒读不完 | 每百字回删 ↓ | 前缀移动次数 ↓ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.8B | 4/4 | 2918 / 3178 | 50.0% (5/10) | 50.0% (5/10) | 50.0% (5/10) | 39.37 | 8 |
| 2B | 4/4 | 3012 / 3157 | 50.0% (5/10) | 40.0% (4/10) | 40.0% (4/10) | 83.64 | 3 |

| 模型 | 日语 CER ↓ | chrF++ / BLEU-zh ↑ | 退回原文段数 | 送帧迟到超过 20 ms 的帧数 | 最大送帧迟到（ms） | 最长渲染帧间隔（ms） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.8B | 13.02% | 7.00 / 3.78 | 1/6 | 4 | 45 | 23.5 |
| 2B | 13.02% | 6.92 / 5.53 | 2/6 | 0 | 5 | 21.1 |

四条录音中，0.8B 有 4 条至少生成了一段中文定稿，2B 有 3 条。第二档在 1978 号录音中先显示中文，最后退回了日文。出现过中文和最终译出整条是两种不同的结果。

**浮窗首显**从估计起音到页面首次出现至少两个汉字，要求同一段已经发出包含该文字的译文，排除只显示日语原文的页面。草稿仍会被修改，首显不能代表稳定语义时间。

把这 4 条录音在两档下的首条翻译事件分别与同一次回放的首帧匹配，8 次间隔均在 7–15 ms。初版这组约 3 秒的等待主要出现在首条译文发出前。这个观测不能进一步区分原句信息尚未说出、识别等待、短语确认和模型推理各占多长时间。

**预计读不完页占比** = 翻页或消失时仍未读完的页数 ÷ 显示过的总页数。沿用[英语评测的逐帧算法](../14-metrics/metrics.mjs)，每字读完时间为 `max(出现时间, 上一字读完时间) + 1000 / 每秒字数` 毫秒。页面修订只保留相同前缀的阅读进度。计标点，忽略空白。退回日文的页面也计入显示负担，同样使用这三个假设字速。它只衡量可用时间，不能证明用户理解了内容。

例如 0.8B 的 1784 号录音里，标识为 `4/1` 的第二页在 10,874.045 ms 出现，11,273.745 ms 被新段替换，实际可读 399.7 ms。17 个字符按每秒 7 字需要 2,428.6 ms，预计差 2,028.9 ms，该页计为读不完。

**每百字回删**把同页修订时旧文本从首个变化位置起的长度相加，除以各页最后一版的总字数再乘 100。前缀移动统计同页保留相同开头但首字位置变化至少 1 CSS 像素的次数。自然翻页与清屏不算回删。

## 识别、翻译与首显

### 一整段音频能听对多少

用 [Google FLEURS](corpus/README.md) 的日语测试录音和简体中文参考，按共有 ID 取首条日语录音。320 条共 4,317.9 秒。对每条原始 WAV 直接做一次识别，0 条为空。[完整输出](results/whole.jsonl) · [计数](results/whole.json)

字符错误率 CER =（替换 885 + 删除 314 + 插入 133）÷ 16,671 个参考字符 = **7.99%**。先做 Unicode NFKC 归一化、转小写，只保留字母和数字类字符，包括汉字和假名，再按录音分别计算编辑距离。此项不切段、不生成中文，也没有测量延迟。

选型时在前 25 条上先试了三条路线。多语种流式 [Zipformer](https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-ar_en_id_ja_ru_th_vi_zh-2025-02-10/tree/c6726c1147387ad2a11148b33973135d92a55e6c) 的 CER 为 20.39%，[ReazonSpeech](https://huggingface.co/reazon-research/reazonspeech-k2-v2/tree/291488c8151be24d7da4bf7af26e533fad96e407) 为 11.78%，[SenseVoiceSmall](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/tree/2365baeacb507f821a0c8120fcee3d484dba7a07) 为 7.78%。前者经增益后逐帧输入并在末尾补静音，后两者整段解码。输入条件不同，数字只用于选择开发方向。[三组识别文本](results/selection.json)。320 条包含选型和调试录音。

### 边听边译时的变化

固定使用日语清单第 26–33 条，即 1704、1937、1995、1828、1675、1805、1880、1757。两档每轮各跑一次，模型已加载，参考文本不进入推理。定稿按原顺序拼回每条录音。切段后这 8 条的日语 CER 为 10.85%，样本和解码方式均与上面不同。

| 轮次 | 模型 | 有中文草稿或定稿 | 首显 P50 / P95（ms）↓ | chrF++ ↑ | BLEU-zh ↑ | 退回原文的段数 | 无中文定稿的录音 | 最差送帧迟到（ms） |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [初版](results/first.json) | 0.8B | 7/8 | 4340 / 8138 | 12.19 | 15.36 | 1/14 | 1/8 | 17 |
| [提前翻译名词](results/second.json) | 0.8B | 8/8 | 2765 / 4381 | 11.32 | 13.59 | 1/14 | 1/8 | 27 |
| [短语单独提示](results/replay.json) | 0.8B | 8/8 | 2727 / 3758 | 11.32 | 13.59 | 1/14 | 1/8 | 21 |
| [初版](results/first.json) | 2B | 8/8 | 2971 / 8286 | 14.17 | 18.78 | 2/14 | 1/8 | 9 |
| [提前翻译名词](results/second.json) | 2B | 8/8 | 2739 / 3872 | 14.38 | 17.06 | 1/14 | 0/8 | 17 |
| [短语单独提示](results/replay.json) | 2B | 8/8 | 2788 / 3885 | 14.40 | 17.04 | 2/14 | 0/8 | 43 |

首轮到第三轮，两档都更早出现中文，但 0.8B 两项定稿分数都下降，2B 的 BLEU-zh 下降。第二轮同时改了提示词与重译逻辑，第三轮也加强了假名检查，不能把差异归因给单一改动。第三轮两档最差送帧迟到均超过一帧的 20 ms 预算。这里保留全部数据，不作达标判断。

- **首显**从估计起音计到流水线发出第一条非空译文，草稿也计入。测的是字幕事件，首个词可能很短或有误。没出中文的录音从延迟分位数中排除，单独列出覆盖数。逐条结果还给出了从文件开始计时的数值。
- **质量**以同一 ID 的简体中文为唯一参考，用 SacreBLEU 2.5.1 的 chrF++ 和中文分词 BLEU 比较定稿。未通过检查而显示日文原文的段落按空译文计入，整条无中文也保留。两项分数反映字词重合程度，不能换算成翻译正确率。
- **计时**用 [20 ms RMS 门限](../13-ready/onset.py) 估计第一段连续 60 ms 达标声音的起点。背景声可能让起点偏早。分位数取从小到大第 ⌈p × n⌉ 个观测值，4 条或 8 条时 P95 就是最大值。回放使用 16 kHz 单声道 PCM，每 20 ms 送入 320 个采样，结尾补 2.5 秒静音。开发组部分回放与构建或自检并行，未隔离机器负载，不能据此给机型或模型排序。

## 初版日语处理方式

1. [音频识别](../../../src/main/asr/JapaneseRecognizer.ts)使用 SenseVoiceSmall INT8，指定日语，CPU 两线程。它是整段识别模型。应用保留 160 ms 前文，从检测到声音约 560 ms 后开始解码，随后每 200 或 320 ms 用已收到的音频重识别一次。仅保留最新待处理的预览，定稿优先。连续静音约 380 ms 后定稿。连续讲话接近 10 秒时，在最后两秒内找低能量位置切开，保留切点后的声音。
2. [短语判断](../../../src/main/pipeline/Japanese.ts)对比相邻两次识别，用日语分词找一致的词组。名词可以先译，否定词尚不完整时尽量等待。原始日语以汉字开头也会送译。
3. [翻译调度](../../../src/main/pipeline/CaptionPipeline.ts)将短草稿和完整句分开提示。模型为 Qwen3.5-0.8B Q8_0 或 Qwen3.5-2B Q3_K_M，两个包各带一档，由 [llama.cpp](https://github.com/ggml-org/llama.cpp/tree/f74e2fa6a31cc33ab4ee4ae516641cfe62df3924) 在本机执行。短语明显扩写或变成问句时丢弃草稿。出现假名残留、部分显式否定疑似漏译时，定稿在没有其他定稿排队时尝试重译一次，仍未通过就显示原文。以上都是启发式规则。
4. [字幕浮窗](../../../src/renderer/overlay/Overlay.tsx)沿用原位修订、中文分页和拖动。语言切换会清空旧字幕、取消旧请求，等待停止后再加载所选语言。应用内日语试播是 1894 号真人录音，峰值调整为 0.65。自检核对“咖喱”和食材及浮窗渲染，不能代表日常观看质量。

## 已知问题

| 录音 | 复核结果 |
| --- | --- |
| 1757，生殖细胞 | [第二轮 0.8B](results/run02-0.8B.jsonl) 把「生殖細胞に」扩写成定义并举例。[第三轮](results/run03-0.8B.jsonl) 首条只显示“生殖细胞”。 |
| 1805，公交线路 | 0.8B 先显示“新站”，最后退回日文。[2B](results/run03-2B.jsonl) 保留了 403 路，地名仍有误。 |
| 1704、1937，长句 | 2B 对两句末尾的小段退回日文。有中文开头不代表整条翻完。 |
| 1731，游艇 | [0.8B 难例复测](results/hard03-0.8B.jsonl) 将「群島」听成「軍島」，将游艇泛化为船只。到录音结束后才出现中文。 |
| 1906，告别 | 「お別れではありません」意思是“这并不是告别”。[第二轮](results/hard02-0.8B.jsonl) 和第三轮定稿都退回日文。第三轮草稿曾显示“别篇不是别篇”，说明检查否定字仍可能放过错误语义。 |

额外浮窗回放里，1784 号录音的「殺人罪」被识别成同音的「殺人材」，0.8B 将其译为“杀人材料”。识别文本中的「グリーンランド」是正确的，翻译却写成“绿岛”。2B 译对了地名，却补出了原文没有的狩猎活动。两类错误需要分别跟踪。

两条难例另测，不放进 8 条开发组。录音为单人朗读，没有测试日剧对白、相互打断、混合语言或音乐背景。现有英语指标中的稳定语义延迟、下一句前信息覆盖率和画面遮挡尚无日语对齐标注。

## 复算与重跑

测试设备为 Apple M4，32 GiB 内存，macOS 15.7.3，Node.js 24.21.0，Electron 33.4.11。使用 Python 3.12、NumPy 2.6.0、JiWER 4.0.0 和 SacreBLEU 2.5.1。已有逐条输出可以离线复算，无需模型或原始音频。

[参考文本与起音](results/references.jsonl) 取自 Alexis Conneau 等人的 Google FLEURS，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。按 ID 取首条日语测试录音，保留日语和简体中文文本，增补录音时长和估计起音。[版本、哈希及样本选择](corpus/README.md)。其余识别文本、翻译和浮窗轨迹由本机运行生成。

在本目录运行以下命令。虚拟环境和新结果保存在忽略的 `work/` 目录下。

```sh
python3.12 -m venv work/venv
. work/venv/bin/activate
python -m pip install numpy==2.6.0 jiwer==4.0.0 sacrebleu==2.5.1
python -B check.py
python -B score.py --selection results/selection.json
python -B score.py --whole results/whole.jsonl
python -B score.py results/run03-0.8B.jsonl results/run03-2B.jsonl
python -B score.py results/screen01-0.8B.jsonl results/screen01-2B.jsonl
node reading.mjs results/screen01-0.8B.jsonl results/screen01-2B.jsonl
```

重新采集时，先在仓库根目录按[构建说明](../../../docs/mac-build.md)安装依赖，运行 `npm run build`，再分别运行 `python3 -B scripts/prepare-mac.py 0.8B` 和 `python3 -B scripts/prepare-mac.py 2B`。随后回到本目录运行下列命令。若直连超时，可按语料说明指定镜像，脚本会校验固定版本哈希。

```sh
python -B corpus/prepare.py --base-url https://huggingface.co
python -B score.py --references > work/references.jsonl
cmp results/references.jsonl work/references.jsonl
node asr.cjs work/whole-new.jsonl
python -B score.py --whole work/whole-new.jsonl
for profile in 0.8B 2B; do
  node replay.cjs "$profile" trial 25 8
  ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron replay.cjs "$profile" window 1889,1784,1986,1978
done
python -B score.py work/trial-0.8B/replay.jsonl work/trial-2B/replay.jsonl
python -B score.py work/window-0.8B/replay.jsonl work/window-2B/replay.jsonl
node reading.mjs work/window-0.8B/replay.jsonl work/window-2B/replay.jsonl
```

每次采集使用新的文件名和运行标签，避免覆盖旧数据。三轮均保留当时运行的逐条输出，当前源码重跑会采用更新后的策略。各轮的事件可在 [results](results/) 查看。重跑时间会受负载影响。
