"""Full-set quality run. Do not use concurrent batch timings as interactive latency."""

import concurrent.futures
import hashlib
import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

import local_config as cfg

here = Path(__file__).resolve().parent

root = here / "data"


def run(model_name, corpus, src, penalty=1.0):
    if not src:
        return []
    logs = here / "logs"
    system = cfg.prompt
    logs.mkdir(parents=True, exist_ok=True)
    base, pattern = cfg.choices[model_name]
    model = (
        Path(os.environ["QWEN_" + model_name.replace(".", "_")])
        if "QWEN_" + model_name.replace(".", "_") in os.environ
        else next(base.glob(pattern))
    )
    # The key covers weights, prompt, generation config and every input. Only resume identical jobs.
    template = dict(
        stream=False,
        max_tokens=96,
        temperature=0.1,
        repeat_penalty=penalty,
        seed=42,
        cache_prompt=True,
        chat_template_kwargs={"enable_thinking": False},
    )
    slots = 8

    def checksum(path):
        with open(path, "rb") as f:
            return hashlib.file_digest(f, "sha256").hexdigest()

    ident = json.dumps(
        [
            checksum(model),
            checksum(shutil.which(cfg.exe)),
            system,
            template,
            slots,
            src,
        ],
        ensure_ascii=False,
    )
    key = hashlib.sha256(ident.encode()).hexdigest()[:14]
    out = root / (corpus + "-" + model_name + "-" + key + ".jsonl")
    results = {}
    if out.is_file():
        for l in out.read_text().splitlines():
            r = json.loads(l)
            results[r["idx"]] = r
    pending = [i for i in range(len(src)) if i not in results]
    print(
        "START",
        time.strftime("%T"),
        model_name,
        corpus,
        "cache",
        key,
        "pending",
        len(pending),
        flush=True,
    )
    if pending:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = "http://127.0.0.1:" + str(port)
        args = [
            str(cfg.exe),
            "-m",
            str(model),
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "-ngl",
            "99",
            "-c",
            str(slots * 1024),
            "-np",
            str(slots),
            "--jinja",
            "--no-webui",
            "--reasoning",
            "off",
            "--chat-template-kwargs",
            '{"enable_thinking":false}',
            "--cache-ram",
            "0",
        ]

        def request(i):
            x = src[i]
            if not x.strip():
                return dict(idx=i, translation="", status="asr_missing")
            payload = dict(
                template,
                messages=[
                    {"role": "system", "content": system},
                    {"role": "user", "content": "请翻译成中文：" + x},
                ],
            )
            req = urllib.request.Request(
                url + "/v1/chat/completions",
                json.dumps(payload).encode(),
                headers={"Content-Type": "application/json"},
            )
            with cfg.http.open(req, timeout=180) as response:
                row = json.load(response)
            choice = row["choices"][0]
            message = choice["message"]
            assert not message.get("reasoning_content")
            return dict(
                idx=i,
                translation=(message.get("content") or "").strip(),
                status=choice["finish_reason"],
                nt=row["usage"]["completion_tokens"],
            )

        with (
            open(logs / (corpus + "-" + model_name + "-server.log"), "a") as log,
            out.open("a") as fp,
        ):
            t = time.monotonic()
            proc = subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT)
            try:
                while True:
                    if proc.poll() != None or time.monotonic() - t > 90:
                        raise RuntimeError("backend startup failed")
                    try:
                        with cfg.http.open(url + "/health", timeout=2) as f:
                            if json.load(f)["status"] == "ok":
                                break
                    except OSError:
                        time.sleep(0.1)
                with concurrent.futures.ThreadPoolExecutor(slots) as pool:
                    for row in pool.map(request, pending):
                        results[row["idx"]] = row
                        print(json.dumps(row, ensure_ascii=False), file=fp, flush=True)
                        if len(results) % 50 == 0 or len(results) == 8:
                            print(
                                model_name,
                                corpus,
                                len(results),
                                round(time.monotonic() - t, 1),
                                "sec",
                                flush=True,
                            )
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()
    assert len(results) == len(src)
    import collections

    status = collections.Counter(x["status"] for x in results.values())
    ordered = [results[i] for i in range(len(src))]

    print("DONE", time.strftime("%T"), model_name, corpus, len(src), status, flush=True)
    return ordered
