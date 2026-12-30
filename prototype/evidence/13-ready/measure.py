import os
import re
import socket
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, "../11-optimize")
import local_config as cfg


def measure(name, tag, reps):
    assert name in ["0.8B", "2B"] and re.fullmatch(r"[a-zA-Z0-9_-]+", tag)
    root, pattern = cfg.choices[name]
    path = os.getenv("QWEN_" + name.replace(".", "_")) or str(next(root.glob(pattern)))
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    url = "http://127.0.0.1:" + str(port)
    target = Path("../14-metrics/runs") if os.getenv("LIVESUB_TRACE") == "1" else Path(".")
    for subdir in ("logs", "results"):
        (target / subdir).mkdir(parents=True, exist_ok=True)
    mode = "x" if os.getenv("LIVESUB_TRACE") == "1" else "w"
    with open(target / "logs" / (tag + "-" + name + ".server.log"), mode) as log:
        proc = subprocess.Popen(
            [
                str(cfg.exe),
                "-m",
                path,
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "-ngl",
                "99",
                "-c",
                "2048",
                "-np",
                "1",
                "--jinja",
                "--no-webui",
                "--reasoning",
                "off",
                "--chat-template-kwargs",
                '{"enable_thinking":false}',
                "--cache-ram",
                "0",
            ],
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            start = time.monotonic()
            while proc.poll() is None and time.monotonic() - start < 90:
                try:
                    with cfg.http.open(url + "/health", timeout=2) as response:
                        if response.status == 200:
                            break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError("backend startup failed")
            subprocess.run(
                [
                    "../../../node_modules/.bin/electron",
                    "record.cjs" if os.getenv("DEMO") else "replay.cjs",
                    ("data/" + tag)
                    if os.getenv("DEMO")
                    else str(target / "results" / (tag + "-" + name + ".jsonl")),
                    str(reps),
                ],
                check=True,
                env=dict(os.environ, LIVESUB_LLAMA_URL=url),
            )
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


if __name__ == "__main__":
    for model in os.getenv("MODELS", "0.8B,2B").split(","):
        measure(model, sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 3)
