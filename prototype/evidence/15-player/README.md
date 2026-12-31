# 用真实播放器验证 LiveSub

[有声 MP4](media/livesub-player.mp4) · [静音预览](media/livesub-player.webp) · [返回项目](../../../README.md)

宇航员先说有人请他做后空翻，接着解释自己要侧着转一圈。听原声时可以观察两件事。第一条中文要等多久？“侧翻”改成“侧转”时，是否来得及跟上动作？

## 这次录到了什么

在 Apple 芯片的 Mac 上运行本地安装的 LiveSub 0.8B 版（代码基线 `cd75f70`，macOS 15.7.3）。录制开始前应用已开启字幕，模型已经加载。

1. [原生播放器](player.swift)用 AVKit 以 1 倍速播放 NASA 的视频，从原片 04:38.00 开始，约 04:53.47 暂停。暂停后仍录制约 3.2 秒，保留末句更新。
2. 安装版 LiveSub 通过自己的 macOS 采音进程接收系统声音，经 sherpa-onnx 流式识别和 llama.cpp 上的 Qwen3.5-0.8B 翻译，由 Electron 浮窗显示。未向应用提供逐字稿、字幕文件或参考译文。
3. 另一路 ScreenCaptureKit 录制只选中播放器和 LiveSub 的字幕窗口，不录麦克风。录制程序不向 LiveSub 传入音频或文字。系统采音仍能听到其他应用，复录时应暂停其他音源。

| 成品 | 内容 |
| --- | --- |
| 有声 MP4 | 19.43 秒，1344 × 818，30 fps，H.264 + AAC。保留完整起始等待和结尾停留。 |
| 静音 WebP | 从录屏第 3.60 秒开始的连续 8.40 秒，840 × 511，10 fps，原速循环。 |

[导出脚本](export.sh)对视频缩放、按原时钟采样和转码，将录屏声音提高 9 dB，暂停前做 100 毫秒淡出。两份成品都保留了浮窗原本的文字和修订顺序。

**逐帧检查**　有声版从第 0 帧计数，第 98 帧还没有字幕，第 99 帧首次显示“现在我们已经处于失重状态。”，即录屏时间 3.30 秒。起点是开始录屏，包含播放前等待和讲话时间。这个时间点不能当作语义延迟。后面能看到“做背部动作”被修订为“做后翻”，也有“轻微的重排”等生硬译文。

这是一次选段演示，未计入[量化评测](../14-metrics/README.md)。不同播放环境下，识别断句、译文和出现时间都会变化。

## 素材来源

NASA，2020 年 5 月 30 日，[Tour from Space: Inside the SpaceX Crew Dragon Spacecraft on Its Way to the Space Station](https://images.nasa.gov/details/Dragon%20Downlink)。原片 ID 为 `Dragon Downlink`，本次使用 [NASA 提供的 720p MP4](https://images-assets.nasa.gov/video/Dragon%20Downlink/Dragon%20Downlink~medium.mp4)。节选仅用于说明字幕软件的运行过程。NASA 及出镜人员未为 LiveSub 背书。参见 [NASA 影像使用指南](https://www.nasa.gov/nasa-brand-center/images-and-media/)。

## 本地复录

需要 Apple 芯片 Mac、macOS 15.2 以上、Swift、FFmpeg 和 WebP 工具中的 img2webp。请先安装 LiveSub，开启字幕，把浮窗放在主屏下部，确保录制工具已获系统录制许可。将上述原片保存为本目录下的 `work/dragon.mp4`，再在本目录执行下列命令。录制文件名需未被占用。

```bash
mkdir -p work
echo '7c23ce1bb47e0eedf5a35d55fc13c10085b984803098257730c15c912f1601c9  work/dragon.mp4' | shasum -a 256 -c -
swiftc -target arm64-apple-macos15.2 player.swift -o work/player
pid=$(ps -axo pid,comm | awk '$2 == "/Applications/LiveSub.app/Contents/MacOS/LiveSub" {print $1}')
work/player "$pid" work/dragon.mp4 278 15.46 work/take.mp4
```

先回看原始录屏，确认画面和声音没有其他内容。若要重新导出，在空的输出目录运行 `bash export.sh work/take.mp4 work/review`。默认输出目录为 `media`，已有成品不会被覆盖。片头预览和片尾淡出的时间按本次录屏选定，换片段或复录时需相应检查。
