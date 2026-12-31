# 同声传译延迟指标取证

## 公式及单位

令一段音频时长为 T 毫秒，参考译文长度为 R，系统输出长度为 H，第 i 个输出单位的时间为 dᵢ。计算至首个 dᵢ ≥ T 的输出，包含该输出。若只有早停输出，SimulEval 实现遍历所有已观察的输出。按段算 dᵢ − (i−1)T/L 的均值。

| 指标 | L 和时间口径 |
| --- | --- |
| 原始文本 AL | L=H，T 和 dᵢ 分别是源文本长度和产生第 i 个输出前已读的源词数。单位是源词。 |
| 语音 AL，SimulEval 默认 | L=R，dᵢ 读 `delays`，即发出该译词时累计读取的音频毫秒数。缺失参考或显式禁用参考长度时回退 H。 |
| LAAL，SimulEval 默认 | L=max(R,H)，其它计算沿用 AL。参考长度抑制短输出压低延迟，取较长长度也抑制长输出压低延迟。 |
| AL/LAAL 的 computation-aware 变体 | 保持公式，以 `elapsed` 代替 `delays`。语音输入实现用音频进度加从实例首次获取音频起经过的评测时间。单位仍是毫秒。 |

- Ma et al., ACL 2019，§4.2、式 (9)。原句 “in terms of the number of source words”。[论文](https://aclanthology.org/P19-1289/)
- Ma et al., EMNLP 2020，SimulEval §3.2、式 (7)–(8)。原句 “not robust for models that tend to stop hypothesis generation too early and generate translations that are too short”。[论文](https://arxiv.org/abs/2007.16193)
- Papi et al., 2022，§2、§3、§5。原句 “the reference length when the prediction is shorter […] the prediction length when the prediction is longer”。[论文](https://aclanthology.org/2022.autosimtrans-1.2/)
- 评测代码从 `delays` 或 `elapsed` 读取时钟，遇到第一项达到源时长即停止。语音实例将样本数转为毫秒，每次写入的词或字符共享本次事件的时间戳。[SimulEval scorer](https://github.com/facebookresearch/SimulEval/blob/536de8253b82d805c9845440169a5010ff507357/simuleval/evaluator/scorers/latency_scorer.py#L41-L222) · [SimulEval instance](https://github.com/facebookresearch/SimulEval/blob/536de8253b82d805c9845440169a5010ff507357/simuleval/evaluator/instance.py#L193-L221) · [语音时钟](https://github.com/facebookresearch/SimulEval/blob/536de8253b82d805c9845440169a5010ff507357/simuleval/evaluator/instance.py#L262-L334)

## StreamLAAL 与 StreamLAAL_CA

1. 推理时输入连续长音频，记录目标词或字符追加时的音频进度和可选评测运行时间。评价阶段已有参考译文和对应源音频段的起始时间、时长。
2. 评价阶段用 mWERSegmenter 将连续预测文本按参考句重新切成连续子序列，保留各预测单位原来的顺序与时间戳。算法优化分段后的词错误率。官方脚本也支持按字符重切。
3. `StreamLAAL` 将每个输出的 `delay` 减掉所属参考段的起点，早于该起点的时间裁至 0。每段用自身参考长度和源时长计算 LAAL，再按段等权平均。
4. `StreamLAAL_CA` 对每段采用处理过的 `elapsed`。SimulEval 的原始 `elapsed` 会在长音频上累计运行时间，FBK 脚本通过相邻事件的 `elapsed` 差和前次 `delay` 换算，并处理同次追加多个输出单位的相同 `elapsed`。最终也减去该参考段起始时间并裁至 0。接入其它日志格式时，应先核对时间字段的定义。CA 结果应记录评测设备、版本和采集边界。
5. 原论文公式写参考段的平均。公开实现留空译段的时间列表为空，SimulEval scorer 记录 “has no delay information. Skipped”，所以发布脚本实际平均的是有时间戳的段。需同时保留空段计数、参考段覆盖率和质量。严重漏译或字幕改写也会改变 mWER 的重切选择。mWER 对齐用于划分段落，段内每个译词仍按输出序号与均匀出词的理论时钟比较。
6. SimulEval 的写入模型追加预测及相应的时间戳。对于支持临时译文、覆盖和撤回的字幕，可规定只对不可再改的文本记录一次提交时间来计算指标，同时单独记录首次可见时间、可见到稳定耗时及修订情况。屏幕首次实际绘制和稳定绘制时间属于应用附加指标。以上为应用环节的测量建议，可结合运行日志验证。CA 的计量边界止于评测实例记录 WRITE，产品屏幕绘制需单独打点。

- Papi et al., StreamAtt，§4、§5.3、表 2。原句 “we first obtain the segmented prediction […] by applying the mWERSegmenter tool” 和 “the LAAL metric is calculated for every speech segment”。表 2 同时列出计算感知及非计算感知结果。[论文](https://arxiv.org/abs/2406.06097)
- 官方评测脚本读取两列时钟、重切参考段及输出名称。[CA 时钟转换](https://github.com/hlt-mt/FBK-fairseq/blob/4cd7c6dcda7b5e7714f611d99a5d216bbdfc20f4/examples/speech_to_text/simultaneous_translation/scripts/stream_laal.py#L142-L211) · [重分段及两列输出](https://github.com/hlt-mt/FBK-fairseq/blob/4cd7c6dcda7b5e7714f611d99a5d216bbdfc20f4/examples/speech_to_text/simultaneous_translation/scripts/stream_laal.py#L256-L302)

## 同一个手算例子

源参考段从整场音频的 10,000 ms 开始，时长 4,000 ms，参考译文 4 个单位。连续推理输出经 mWER 重切后，归入本段的 5 个单位在整场已读的音频进度为 [12000,12000,13000,13000,14000] ms。段内 d=[2000,2000,3000,3000,4000]，第 5 个输出达到段尾，因此平均 5 项。

- 语音 AL 用 4 个参考单位，理论时间是 [0,1000,2000,3000,4000]，得分 (2000+1000+1000+0+0)/5=800 ms。
- LAAL 用 5 个单位，理论时间是 [0,800,1600,2400,3200]，得分 (2000+1200+1400+600+800)/5=1200 ms。若样本只这一段，StreamLAAL 也是 1200 ms。
- 若完整流的 SimulEval `elapsed` 是 [12100,12100,13300,13300,14500] ms，第一项保留 12100 ms，同次写入的第二项继承它。第三项换算为 13300−12100+12000=13200 ms，第四项继承，末项为 14500−13300+13000=14200 ms。减参考段起点得到 [2100,2100,3200,3200,4200] ms。保留同一组 LAAL 理论时间，得 StreamLAAL_CA=(2100+1300+1600+800+1000)/5=1360 ms。
- 若只输出前两个单位，默认 LAAL 得到 (2000+1000)/2=1500 ms，同时仍有漏译。若整段输出为空，默认 scorer 跳过该段。

## IWSLT 官方口径

- 2024 “We will run the systems on the segmented blind test set.” AL、LAAL、ATD 并列报告，S2TT 定档采用 AL，英德按还原分词的词计算，英中、英日按字符计算。[IWSLT 2024](https://iwslt.org/2024/simultaneous#evaluation)
- 2025 “our evaluation will be conducted on unsegmented speech”。评测对照计算感知和非计算感知延迟，按非计算感知 StreamLAAL 定档，阈值按语言方向变化。[IWSLT 2025](https://iwslt.org/2025/simultaneous#evaluation)
- 2026 “For the main ranking, we will use LongYAAL” 和 “For consistency with the previous year, we will also include StreamLAAL”。官方说明仍对照两种计算口径，按非计算感知 LongYAAL 定档。[IWSLT 2026](https://iwslt.org/2026/simultaneous#evaluation)

核验采用原论文、IWSLT 官方任务页面及公开评测代码，无评测框架运行。手算示例只验证公式。复核时可打开上面的定位链接，对照评分函数和官方赛制中 Evaluation 一节。
