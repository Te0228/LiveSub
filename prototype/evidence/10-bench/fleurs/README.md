# FLEURS 英语语音到简体中文测试集

`data/manifest.jsonl` 有 349 条。每条包含 `id`（整数句子 ID）、`wav`（相对本目录的路径）、`en`（英语原始参考）和 `zh`（简体中文原始参考）。英语取 `en_us` 测试 WAV，中文参考取 `cmn_hans_cn` 测试 TSV。原始 WAV 为 16 kHz 单声道 float32，总时长 3,461.12 秒。

### 来源与许可

Google FLEURS 固定版本为 `70bb2e84b976b7e960aa89f1c648e09c59f894dd`。数据卡标注 CC BY 4.0。FLEURS 由 Alexis Conneau 等人发布，使用 FLORES 的跨语言平行句录音。本地保留的数据卡为 `data/google-fleurs-README.md`。 [固定版本数据卡](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/README.md) · [FLEURS 论文](https://arxiv.org/abs/2205.12446) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| 数据 | 字节数 | 官方 Git 对象或 LFS 内容哈希 |
| --- | ---: | --- |
| [英语测试 TSV](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/en_us/test.tsv) | 367,864 | Git `bcd7e3e4ecb8ad2a4d9754fc6be14dd6d3364b54` |
| [简体中文测试 TSV](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/cmn_hans_cn/test.tsv) | 491,487 | Git `3c520b03f63be24c7096021605a95a351038d541` |
| [英语测试 WAV 归档](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/en_us/audio/test.tar.gz) | 289,851,356 | LFS SHA-256 `d9c2e37b41aacd41bc283554a0a82b5476b36887049774ecb2819dcaaa55a356` |

Hugging Face 直连 API 在本机超时，本次下载使用 `hf-mirror.com` 的同一数据集和版本。三份下载文件均与固定版本的仓库对象或 LFS 内容哈希匹配。下载范围仅包含表中三个数据文件以及数据卡。

### 对齐与验证

1. 两份测试 TSV 按首列的 FLEURS 平行句 ID 对齐，文本保留各自第三列。脚本检查同一语言内同一 ID 的原始文本一致。
2. 英语测试 TSV 有 647 条录音、350 个 ID。简体中文测试 TSV 有 945 条录音、349 个 ID。两者共有 349 个 ID，英语 ID `1923` 缺少本次中文测试参考。
3. 清单按英语测试 TSV 中 ID 首次出现的顺序排列，每个共有 ID 选其第一条可用录音。全部 349 条都选中首条录音。独立复核确认所有参考文本与对应 TSV 完全一致，349 个 WAV 与归档内的字节完全一致。最短、中位和最长三条又经 `ffprobe` 核对并由 `ffmpeg` 完整解码。
4. 首次提取记录的磁盘峰值为 512,916,243 字节。清单 SHA-256 为 `827da775d04d0ac2f9e6af4f00c51b3b29afc42a152d083075de5fc2a8f316d8`。详见 `data/preparation.json` 和 `data/verification.json`。

### 复现

在本目录运行。脚本要求 Python 3.11 及以上，下载使用 `curl`。`data/` 由上层 Git 忽略规则覆盖。

```sh
mkdir -p data
python3 prepare.py --download > data/preparation.json
```

如果直连受阻，可指定本次使用的镜像。已有三份数据文件时，可直接运行 `python3 prepare.py`。

```sh
python3 prepare.py --download --base-url https://hf-mirror.com
```
