"""Settings shared by the quality and interactive local benchmarks."""

import os
import urllib.request
from pathlib import Path

here = Path(__file__).resolve().parent
local_server = here.parents[2] / "resources/bin/llama-server"
exe = os.getenv("LLAMA_SERVER") or (
    str(local_server) if local_server.exists() else "llama-server"
)
directory = here.parents[2] / "resources/models/qwen"
choices = {
    "0.8B": (directory, "Qwen3.5-0.8B-Q8_0.gguf"),
    "2B": (directory, "Qwen3.5-2B.Q3_K_M.gguf"),
}
prompt = "你负责把英文实时字幕译成简体中文。只输出简洁忠实的中文译文。保留否定、时态、修正和专名，数字用阿拉伯数字，百分比用%。原文没说的信息不可补充，遇到半句不要续写。"
http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
for name in ("data", "logs", "results"):
    (here / name).mkdir(exist_ok=True)
