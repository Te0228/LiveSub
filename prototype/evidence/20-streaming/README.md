# 日语字幕的首屏与定稿交付

[返回项目](../../../README.md) · [冻结方案](PROTOCOL.md) · [原声来源与许可](../16-japanese/corpus/README.md) · [既有技术路线](../19-japanese-first/DESIGN.md)

本轮把两个容易混在一起的问题拆开。第一组测从开口到首屏，看到足够的汉字就停止。第二组从历史全程记录中取同一份翻译事件，分别交给不同浮窗，检查定稿能否被看到。两组使用不同语料，不能拼成同一条端到端成绩。

## 32 条新录音的第一次原速验收

延续[上轮](../19-japanese-first/FOLLOWUP.md)的排除表和散列排序，顺取第 65–96 位，每个题目选第二份录音。[音频哈希](results/blind-wav.json)、[估计开口](results/blind-onset.json)与[源码及产物哈希](results/freeze.sha256)在计时前固定。按题目隔离，未按说话人隔离。不是从未见过的领域，历史整段识别可能用过同题第一份录音。

预热后按墙钟每 20 ms 送入单声道 16 kHz PCM。以 Silero 0.50 估计的开口为零点。Electron 隐藏浮窗在动画帧第一次出现至少两个汉字、且能追溯到对应译文时计时。短词、错词也计时。不含系统采音、冷启动和物理屏幕刷新。M4，macOS 15.7.3，Electron 33.4.11。两档翻译均为本机 llama.cpp，0.8B 用 Q8_0，2B 用 Q3_K_M。

| Qwen3.5 | 版本 | 出现 / 总数 | P50 ms | P95 ms¹ | 正确信息 A | 衔接 B | 明显错 C | 不确定 D | 无中文 X | 半秒内 A | 一秒内 A |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.8B | 第七版 | 32/32 | 807 | 4798 | 14 | 3 | 8 | 7 | 0 | 1 | 10 |
| 0.8B | 新版 | 32/32 | 495 | 5362 | 12 | 6 | 8 | 6 | 0 | 5 | 10 |
| 2B | 第七版 | 32/32 | 917 | 4867 | 16 | 3 | 10 | 3 | 0 | 0 | 10 |
| 2B | 新版 | 31/32 | 514 | 4111 | 14 | 6 | 8 | 3 | 1 | 4 | 10 |

¹ 用旧规则按出现中文的条目取最近秩分位数。2B 的 1687 只得到日文，重试仍无可用译文。首版评分脚本断言 32 对齐全而退出 1，修正后保留 X，未重跑或替换录音。若把缺失排在最后，按固定 32 条取第 16、31 位，2B 新版 P95 是 **5430 ms**，其余分位数不变。项目首页采用这个更保守的 P95。

两档 P50 分别缩短 **38.7% 和 43.9%**，分别有 29/32、28/31 对更快。配对重采样 10,000 次，按出现条目计算降幅，95% 百分位区间分别为 16.5%–56.5%、13.9%–59.4%。两档各有一帧送达晚于预定时间超过 20 ms，最大分别为 27、22 ms。全部保留。两档在一秒内正确的首屏均保持 10 条，全部首屏的 A 各少两条。**未通过首显减半、覆盖不降和语义不退步的联合验收。**

[评分](results/blind-score.json) · [64 项去重复核记录](results/blind-review.jsonl) · [第七版 0.8B](results/blind-seven-0.8B.jsonl) · [新版 0.8B](results/blind-current-0.8B.jsonl) · [第七版 2B](results/blind-seven-2B.jsonl) · [新版 2B](results/blind-current-2B.jsonl)。复核按[既有规则](../19-japanese-first/REVIEW.md)隐藏时间、版本和模型，由同一个开发助手判读，未经独立人工确认。日文和简中参考只进入复核，未输入直播管线。

## 第四组 32 条已见录音的开发复测

复用[第四组](../19-japanese-first/FOLLOWUP.md)的同一批录音，对比上一候选 pilot14 与本版 sync20。每档每版各跑一次。表中时间为毫秒，A 和 C 按首屏计数。同一题目和同一屏文字沿用原判读，仅[新增 3 项](results/development-review.jsonl)。这组录音已用于开发，不计入第五组首次验收。

| Qwen3.5 | P50 | P95 | 正确信息 A | 明显错 C | 半秒内 A |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.8B | 474 → 539 | 1048 → 1927 | 14 → 15 | 10 → 9 | 7 → 7 |
| 2B | 629 → 577 | 1816 → 2570 | 19 → 16 | 7 → 9 | 7 → 6 |

两档 P95 均变慢。2B 的 P50 缩短，但正确首屏少了 3 条。测试期间存在普通后台负载，单次回放也有波动，无法把差异单独归因于短词冲突检查。[复算脚本](development.py) · [结果](results/development.json) · [0.8B 逐条记录](../19-japanese-first/results/next-sync20-0.8B.jsonl) · [2B 逐条记录](../19-japanese-first/results/next-sync20-2B.jsonl)

## 同样的译文为何会漏显

旧版沿用草稿的页号。如果观众已看到第三页，翻译器才把第二页的上限从 300 改成 30，更正可能一直留在屏幕外。新版在 DOM 提交时保存已显示的连续草稿和旧页终点。只在当前页之前的文字与记录相容时更新这份记录。定稿重新分页，再算已显示文本与定稿的最长公共前缀。若定稿页末超过公共前缀，或正好到达前缀而对应旧页曾更长，就从第一张触发条件的旧页序号开始显示。没有更早冲突便继续当前页。新段无需等待。后续文字恰好以被删字符开头时仍可能漏检。参见[决策函数](../../../src/renderer/overlay/pages.ts)、[真实提交记录](../../../src/renderer/overlay/Overlay.tsx)、[回归测试](../../../scripts/caption-correction.test.cjs)。

[38 个 FLEURS 题目](results/recordings.json)各取同一录音的两档历史输出，合计 76 条流、448 个事件、98 个定稿，其中 3 个无译文。其余 95 段按基础分页得到 194 个片段。只要规范化后的片段连续出现在同一段的显示字符串中至少 100 ms 就计入，草稿也能获得计数。相邻更新一直包含该片段时合并停留时间，出现至少两次分离的达标区间计重复。数字子串可能误命中，跨两页的语义可能漏计。该指标不能测理解或语义正确性。

| 显示策略 | 漏显片段 / 194 | 重复片段 / 194 | 全部片段出现的段 / 95 |
| --- | ---: | ---: | ---: |
| 保留旧页号 | 43 | 6 | 60 |
| 每次从头放 | 15 | 42 | 85 |
| 旧页前文有变化就从头放 | 15 | 19 | 85 |
| 只看公共前缀 | 15 | 17 | 85 |
| 同看公共前缀和页尾 | 15 | 17 | 85 |

[逐块配对](results/transitions.json)得到两边都有 146 个、仅新版有 33 个、仅旧版有 5 个、两边都没有 10 个。新版净少漏显 28 个，降幅 65.1%。5 个损失均因新段抢占。每条录音合并两档，按题目配对重采样，平均每题少漏 0.74 个，95% 区间为 0.45–1.03 个。相比全量从头放，新版少重复 25 个。相比前文变化时重放，仅少重复 2 个，区间包括零。去掉参与排错的最后 6 个题目，旧版与新版漏显为 34/160 和 11/160。全部历史流均属于开发材料，不能视作独立前瞻实验。

[确定性回放](results/display.json)和[实际窗口](results/dom-score.json)在 100、500、1000 ms 三档的缺失、重复和完整段数逐流一致。无门槛时新版一条流不同，模拟漏 12 个、重复 20 个，真实窗口漏 13 个、重复 21 个。第一批 8 对窗口关闭后 Electron 加载下一批报 ERR_FAILED，已阻止测试进程自动退出，从第 9 对继续采集。152 个隐藏窗口最大采样间隔 20.8 ms。实际窗口只比较旧版与新版。其余策略只在同一事件时钟模拟。[原始帧](results/dom.jsonl) · [配对区间](results/uncertainty.json)

**仅比较前缀与额外检查页尾在历史数据上打平。** [420 个受控用例](results/checks.json)中，去掉页尾条件会错过 168 个页尾缩短用例。样例比例由构造决定。按[每个完整片段单次连续停留至少字数除以阅读速度](results/reading.json)，在每秒 5、7、9 字时，旧版未达标数为 108、74、63，新版为 109、43、36。只在 7 和 9 字时有改善。这种保守估计忽略已读过的部分。

## 公开做法和对照的边界

- [Macháček 与 Bojar 2020](https://ceur-ws.org/Vol-2718/paper23.pdf) 已会回退到离开窗口的更正。[Subtitler](https://github.com/ufal/subtitler/blob/91d85aa2220a169f61726bbc411e5517b448fed1/src/subtitler.js#L420-L455) 从第一个改变的词重建后缀。[Liu 等 2023](https://doi.org/10.1145/3544549.3585609) 对齐旧换行以减少闪烁。这里研究已提交前缀和旧页终点共同决定离散页号的行为，未实跑这些完整系统。
- [Google 重译](https://arxiv.org/abs/1912.03393)和 [Pinch-AST](https://aclanthology.org/2026.iwslt-1.30/) 启发了两个后处理对照。相同上游事件中，草稿隐藏末两字或仅追加连续两次一致的前缀，定稿均可覆盖。漏显分别为 13 和 8，首次两汉字的配对中位额外等待为 1138 和 1870 ms。73 条可计时流。遮罩按字符实现，未复现原系统的模型、解码或训练。
- [IWSLT 2026 同传](https://iwslt.org/2026/simultaneous)与[官方表 36](https://aclanthology.org/2026.iwslt-1.39.pdf#page=78)评估长音频、XCOMET-XL 与 LongYAAL，没有同口径日译中。不能将英中赛道的秒数与本项目日语首屏排名。
- [日语前两字诊断](results/source.json)重用第五组首屏前的非空 ASR 回调，超过 100 ms 或定稿时清空。连续两次相同在半秒内分别匹配 14、13 条，错 17、18 条。按词界和语法选择两档均匹配 16 条、错 3 条。新增短词竞争检查本组无额外命中。轨迹在首屏后截断，未通过者可能仍在等待。此处只计日文前两字字面匹配。
- [Voxtral Mini Realtime 4-bit](https://huggingface.co/mlx-community/Voxtral-Mini-4B-Realtime-2602-4bit/tree/fdebf7b2af834a1db4b8a3c99ab7480b333adf9e)仅作 ASR 筛查。MLX Audio 0.6.13 每次仅喂已到达的 80 ms 原声。240 ms 档前三条都比播放慢，完成第四条后主动中止长跑，退出 130。两档均保留原顺序前四条，未将计划的 32 条宣称为已跑。共 51.84 秒原声，240/480 ms 档实际耗时 81.12/81.39 秒，RTF 1.565/1.570，CER 8.93%/7.14%。同四条离线整段 SenseVoice CER 15.48%。任务时钟不同，小样本不作模型排名，未随应用分发额外模型。[明细](results/vox.json)
- 本地字幕模式直接使用播放器已有时间轴，独立于直播。两档真实引擎分别跑英日 SRT 和 WebVTT，8 个文件 16 个条目的时间轴保留。译文仍可能不自然，例如 0.8B 输出“明天没有下雨”。[结果](results/files.jsonl)

## 离线复算

项目根目录先运行 `npm ci`。实测 Node 24.21.0、ICU 78.3、Python 3.12、NumPy 2.6.0。下面的命令核对记录，无需模型。未加写入参数时不覆盖结果。

```sh
python3 -m venv prototype/evidence/20-streaming/work/venv-check
cd prototype/evidence/20-streaming
py=work/venv-check/bin/python
"$py" -m pip install numpy==2.6.0 jiwer
for s in display reading checks transitions dom-score source; do node "$s.cjs" || exit 1; done
for s in uncertainty score vox_score development; do "$py" -B "$s.py" || exit 1; done
```

重采时使用独立副本。按[打包说明](../../../docs/mac-build.md)准备两档权重和服务，在根目录执行 `npm run build`。按[语料说明](../16-japanese/corpus/README.md)准备语料。然后在本目录运行 `bash recreate.sh` 从补丁还原 pilot14 和第七版的独立构建，运行 `python3 ../17-japanese-speed/fetch-vad.py`、`python3 -B sample.py`，再用 `node onsets.cjs` 核对开口。原测试按[冻结清单](results/freeze.sha256)前后校验，版本或依赖不同时要单独标记为新实验。

`bash bench.sh` 需要将副本内已有四个 blind-{版本}-{档位}.jsonl 另存到 work，且对应工作目录尚不存在。重新生成首屏后按 `score.py --mask` 提取隐藏项目，按行写入 work/review.txt 的序号、类别和理由，另存副本内原 blind-review.jsonl 后再用 `score.py --label --write`。复测不能覆盖首次结论。窗口重采需在副本中先另存 results/dom.jsonl，再执行 `ELECTRON_RUN_AS_NODE= ../../../node_modules/.bin/electron dom.cjs`。已有部分记录时会从其末尾接续。

`node files.cjs` 使用 bench.sh 建好的本地模型目录，在新工作目录运行一次。Voxtral 筛查另需按前文固定版本将模型放到 work/vox，按[第四组](../19-japanese-first/FOLLOWUP.md)解出 work/next 录音。使用装有 mlx-audio、tokenizers 与 scipy 的隔离环境运行 `python native.py 240 480`，原始结果同样须先另存。原始录音、权重、构建和机器日志均不进入 Git。
