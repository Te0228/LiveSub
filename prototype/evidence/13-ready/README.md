# 一条中文什么时候出现在屏幕上

[项目说明](../../../README.md) · [实录 MP4](media/livesub.mp4) · [汇总](results/summary.json) · [逐条时间](results/latency.csv) · [双句内容检查](results/pairs.json)

## 怎样看这些数字

| 问题 | 本轮能回答的部分 | 还缺什么 |
| --- | --- | --- |
| 听到声音后，多久能看见中文？ | 真实英语录音按原速输入，计算估计起音到浮窗首次出现至少两个汉字的时间 | 真实系统采音、窗口合成与屏幕刷新 |
| 看见的内容够不够用？ | 另外检查三个双句里的变暖、未批准、销售增长，以及最终的方向、日期和百分比 | 每个事实的词尾对齐，用户阅读和理解测试 |
| 会不会翻错？ | 复查上轮完整 349 条识别事件经新调度器生成的最终送译文本，另做 50 条分段实验 | 全部临时字幕的语义人工打分，噪音与多人对话 |
| 看起来舒服吗？ | 默认一条短中文，检查翻页、晚到消息、拖动和位置恢复 | 不能只靠程序测试判断阅读舒适度 |

### 计时口径

在 Apple M4、32 GiB、macOS 15.7.3 上，用相同英语识别器、同一档权重和本地 llama.cpp 比较合入主线的 `a2f4f26` 与本轮改动。模型、权重哈希和语料来源见[上轮说明](../11-optimize/README.md)。每次启动独立的单槽推理服务，预热后每 20 ms 输入 320 个采样。测量过程没有读取用户的系统声音。

1. [FLEURS 语料](../10-bench/fleurs/README.md)清单从 0 编号，第一批取 `50 + 12 × i`，其中 i 为 0 到 23。补测前 48 条。两批无重复，属于开发验证集，包含已经用来调参的样本。每档每版每条跑一次。没有把两档模型当成 144 条独立录音。
2. [起音估计](onset.py)在离线计分时用整条录音的能量和开头 500 ms 的底噪估算阈值，找连续 3 帧超过阈值的第一帧。此估计从未进入在线识别或翻译。环境声可能造成误判。
3. [实时回放](replay.cjs)记录同一台机器上的单调时钟。每条前补 160 ms 静音并在计时里扣除。用生产预加载脚本、IPC 和 React，在隐藏的 Electron 窗口经过两次动画帧回调，核对对应段的 DOM 文本。逐条用 draw 减 onset，再按最近秩统计 P50 和 P95。以 72 条为例，分别取从小到大第 36 和第 69 个值。降幅为 1 减去新版分位数除以旧版同一分位数。
4. 真人录音出首段后即停止，至少两个汉字只代表有中文可看。“因此”“海洋”均可达标，仍未表达完整事实。旧版常等到更长的短语才显示，两版首段的信息量不同。每行原始计时见 CSV。迟到帧指输入超过预定时刻 20 ms 的帧。
5. [合成双句](../11-optimize/fixtures.py)使用 macOS Samantha，句间 180 ms。每组按原速跑到第二句定稿，记录首段、可辨认的谓语、是否赶在下一句前、两个定稿是否包含关键事实。这里只能做回归检查，不能外推为准确率。两组真人计时和三组合成检查分别统计。
6. 0.8B 有一轮并发识别批测干扰实时输入，最迟一帧约 953 ms，发生漏译和落后。已保留为 contended，停掉批测后完整重跑第一批。补测与首批复测之间增加了对模型求补充上下文等无效草稿的过滤。补测 0.8B 运行时还没有这项过滤。此项改动不改变定稿，但各次运行的后台负载和采样均可能有差别。

CSV 的 first_request_prefix 对照上轮完整识别结果，检查首次实际送译请求是否匹配句首的完整单词。两档模型的送译时机都由识别端决定。旧版 1 条不一致，本轮 4 条不一致。ID 1728 的 cab 后来成为 cabbage。ID 1891 两档都等待了较久，录音开头的专名仍然识别错误。这些样本保留在统计内。

2B 的第一批有一轮出现明显输入延误，另独立重放同一批并记录为 repeat，未替换 current。repeat_combined 使用复测 24 条和原有补测 48 条，不能视作独立的新增 72 条。confirm 为后台负荷下降后的同一批复核，lower_load_pairs 为负荷下降后额外一次双句检查。场景包含系统后台任务，不能据此单独推断模型大小造成的差异。

### 为什么不把英文硬拆开

在前 50 条上试过把长英文提前切成短片段，分别送译后拼接。0.8B 的 BLEU-zh 从 25.57 降到 21.68，2B 从 26.72 降到 21.37。[分段实验](results/fast3-50-quality.json)还保留了 chrF++、spBLEU 和配对抽样区间。该方案已放弃。现版保留识别上下文和定稿边界，中文按标点和词组分屏。

[定稿检查](segments.cjs)把旧版保存的 349 条 ASR 事件逐个重放到新版调度器，核对 521 段原文与完整分段哈希。这能确认在同一识别输入下定稿文本一致，不能证明实际显示过的草稿正确，也没有重跑全部语音识别和模型翻译。旧版质量数字和例外详见[质量评测](../11-optimize/results/quality.json)。抢先翻译可能让短词、专名和数字先错后改。旧画面不会无限排队，新段到来时尚未读完的末页可能被替换。

### 怎样定义舒适

- [一项包含 50 名参与者的脑磁图研究](https://doi.org/10.1523/JNEUROSCI.0065-18.2018)发现，听者能先保留语音细节，再用后续信息消解歧义。实验中的约 450 ms 描述特定语音类别判断的时间尺度，不能直接用作字幕延迟标准。
- [Google 的 123 人实验](https://research.google/blog/modeling-and-improving-text-stability-in-live-captions/)显示，减少已显示文字反复跳动能改善阅读舒适度，减轻分心和疲劳。
- [Netflix 简体中文字幕指南](https://partnerhelp.netflixstudios.com/hc/en-us/articles/215986007-Chinese-Simplified-Timed-Text-Style-Guide)给普通成人节目每行 16 字、每秒最多 9 字的制作参考。LiveSub 以约 16 个汉字宽为目标，优先在标点处分屏，按约 8 字/秒估算连续翻页时间。数字、英文、标点和实时修订会产生例外。
- [CHI 2026 的虚拟会议实验](https://doi.org/10.1145/3772318.3791389)测试了 0、1.5、3、4.5、6 秒的字幕延迟，超过 3 秒时主观难度明显上升。实验没有比较 0.3 和 0.8 秒，不能用来证明亚秒级阈值。
- 下一轮建议对齐英文关键词结束与对应中文首次正确出现的时间。先以中位 300 ms、P95 500 ms 为工程目标，同时统计否定和数字改错、每秒擦除字数、未读完换页比例。让观众盲看同一批随机顺序的片段，分别评估理解题正确率、分心和跟读感受。这个目标与从开口计算的首段时间要分开报告。

## 实录范围与许可

[录制脚本](record.cjs)按 1 倍速把两条独立的 FLEURS 真人英语 WAV 送进 PcmFrames，每条开始前重置管线。实际运行 sherpa-onnx、Qwen3.5-0.8B 和 Electron 字幕浮窗。播放器背景只显示音频波形、时钟和模型名。字幕由应用生成，没有输入参考译文或事后调整出字时机。逐帧截取窗口后用采集时刻编码，混入对应的原声，两段分别调整播放音量，模型输入不变，另转一份静音 GIF。视频从 PCM 输入开始，未演示 ScreenCaptureKit 权限及采集过程。展示用的两条样例单独选择，不参与本轮 72 条延迟统计。

音频来自 Alexis Conneau 等人的 [Google FLEURS](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd)，英语 en_us 测试集 ID 1746、1906，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 许可使用。所做的处理包括拼接、补静音、播放响度调整、转码、生成字幕及叠加音频波形。

## 复测

先按根目录准备两档模型、llama-server 和英语识别器，按[评测环境](../11-optimize/README.md)准备 Python 虚拟环境、FLEURS 和合成双句。需 Node、npm、Python 3.12、NumPy、FFmpeg。以下在本目录执行，使用新的空输出目录或更换标签以保留历史记录。基线需与当前版各构建一次。

```sh
mkdir -p baseline logs data results
git -C ../../.. archive a2f4f26 | tar -x -C baseline
(cd baseline && npm ci && npm run build)
(cd ../../.. && npm run build)
../11-optimize/.venv/bin/python onset.py
unset ELECTRON_RUN_AS_NODE
BASE=1 python3 measure.py base 24
BASE=1 EXTRA=1 SKIP_PAIRS=1 python3 measure.py extraBase 48
python3 measure.py retry 24
EXTRA=1 SKIP_PAIRS=1 python3 measure.py extraFocus 48
node segments.cjs ../11-optimize/data/app.jsonl > data/matched.jsonl
python3 report.py
DEMO=1 MODELS=0.8B python3 measure.py take 0
bash video.sh take data
```

需要额外检验负载波动时，可在统计前用 `MODELS=2B python3 measure.py alone 24` 和 `MODELS=2B python3 measure.py confirm 24` 追加同样的回放。用 `MODELS=2B python3 measure.py checkLoad 0` 可仅复核三组双句。

统计程序需要旧版的逐条 ASR 事件。若无缓存，先在基线目录按旧版说明生成 app.jsonl，使用同一份语料和英语模型。核对 manifest 和录音哈希后，将上面的输入路径指向该文件。只有存在额外的并发压力回放文件时，报告才包含 contended 行。
