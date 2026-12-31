# FLEURS 日语语音到简体中文测试集

`../work/corpus/manifest.jsonl` 保存 320 个共有 ID。每行包含整型 `id`、相对 `../work/corpus/` 的 `audio` 路径、日语原文 `ja` 和简体中文参考 `zh`。音频来自 `ja_jp` 测试归档的真人朗读，保留原始 16 kHz、单声道、32 位浮点 WAV。

Google FLEURS 的固定版本为 `70bb2e84b976b7e960aa89f1c648e09c59f894dd`。Conneau 等人将 FLORES 的跨语言平行句用于 FLEURS 语音数据，数据卡标注 CC BY 4.0。 [固定版本数据卡](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/README.md) · [FLEURS 论文](https://arxiv.org/abs/2205.12446) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| 来源 | 校验 |
| --- | --- |
| [日语测试 WAV](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/ja_jp/audio/test.tar.gz) | 448,762,391 字节，官方 LFS SHA-256 `5de465fa7aaafc4e2c13aba44771550b8cd2dd29bb9b265daeb6d92ca8e0c136` |
| [日语测试 TSV](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/ja_jp/test.tsv) | 官方 Git 对象 `f4b9cacaa2cd31d44a25d80bdc1a9653497e816f`，SHA-256 `5dd9643511437414681ad3f23508596c621cdf78978724a09f1f06fefe9d300b` |
| [简体中文测试 TSV](https://huggingface.co/datasets/google/fleurs/blob/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/cmn_hans_cn/test.tsv) | 复用同版本的 `../../10-bench/fleurs/data/cmn_hans_cn-test.tsv`，官方 Git 对象 `3c520b03f63be24c7096021605a95a351038d541`，SHA-256 `5734461648f816181d7dab5fc79204b18c4b9bc2cd5138225b25c72d18385d21` |

本机尝试直连 Hugging Face 时在 TCP 443 连接超时（`curl` 退出码 28）。本次通过 `hf-mirror.com` 下载同版本的日语 WAV 归档、日语 TSV 和数据卡。镜像下载日志保存在 `../work/corpus/`。

## 取样与复现

日语测试 TSV 有 650 行、321 个 ID。简体中文测试 TSV 有 945 行、349 个 ID。按首列 ID 取交集，保留各自第三列原始文本。输出按日语 TSV 中 ID 首次出现排序，每个 ID 只取日语 TSV 首条录音。日语 ID `1923` 缺少中文测试参考，共保留 320 条。脚本检查 WAV 格式和 TSV 采样数，对缺失或损坏的首条音频报错。

独立复核确认 320 个 WAV 均与归档原文件逐字节一致，双语文本与 TSV 完全一致。前 10 条还经 `ffprobe` 检查格式及采样数，并由 `ffmpeg` 完整解码。结果见 `../work/corpus/verification.json`，样本总时长和清单哈希见 `../work/corpus/preparation.json`。

使用 Python 3.11 或以上。在 `16-japanese/` 下运行以下命令。已有源文件时可省略 `--base-url`，也可指定 `https://huggingface.co` 复现官方直连下载。所有数据均留在被 Git 忽略的 `work/corpus/`。

```sh
mkdir -p work/corpus
python3 corpus/prepare.py --base-url https://hf-mirror.com > work/corpus/preparation.json
```
