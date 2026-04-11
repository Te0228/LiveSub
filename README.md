<p align="center">
  <h1 align="center">LiveSub</h1>
  <p align="center"><strong>Real-time System Audio Transcription & Chinese Subtitle Overlay</strong></p>
</p>

---

LiveSub captures system audio in real-time, transcribes speech using [whisper.cpp](https://github.com/ggerganov/whisper.cpp) with Metal GPU acceleration, translates it into Chinese, and renders live subtitles as a transparent always-on-top overlay. All processing runs **100% offline** on your machine.

## Features

- **Real-time system audio capture** — ScreenCaptureKit (macOS), no virtual audio driver needed
- **Multi-language speech recognition** — auto-detects Japanese, Korean, English, Chinese, Thai, European languages and more (99 languages supported)
- **Direct translation** — source language → Chinese via NLLB-200 (no English intermediate), with optional Ollama streaming for higher quality
- **Neural voice activity detection** — Silero VAD (ONNX) for precise speech boundary detection
- **Crash-safe architecture** — Whisper runs as a separate server process; crashes don't affect the app
- **GPU accelerated** — whisper.cpp with Apple Metal for fast inference on Apple Silicon
- **Beautiful subtitle overlay** — transparent, click-through, auto-hiding subtitles with smooth animations

## Architecture

```
System Audio (ScreenCaptureKit)
       │  Float32 PCM @ 16kHz
       ▼
  Silero VAD (ONNX)         ← Neural speech detection
       │  3s speech chunks
       ▼
  whisper.cpp Server         ← Separate process, Metal GPU, model stays loaded
       │  { text, language }
       ▼
  NLLB-200 / Ollama          ← Direct source→Chinese translation
       │  translated text
       ▼
  Overlay Window             ← Transparent, always-on-top
```

### Tech Stack

| Layer | Technology |
|---|---|
| Framework | Electron 33 + electron-vite |
| Language | TypeScript |
| Frontend | React 19 + Tailwind CSS |
| Speech Recognition | whisper.cpp (server mode, Metal GPU) |
| Translation | NLLB-200 via @huggingface/transformers + Ollama (optional) |
| Voice Detection | Silero VAD (ONNX Runtime) |
| Audio Capture | ScreenCaptureKit (Swift binary) |
| Packaging | electron-builder (DMG / NSIS) |

## Prerequisites

- **macOS 12.3+** (Apple Silicon recommended)
- **cmake** — `brew install cmake`
- **Ollama** (optional, for streaming translation) — [ollama.com](https://ollama.com)

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Compile whisper.cpp with Metal support
git clone --depth 1 https://github.com/ggerganov/whisper.cpp.git /tmp/whisper.cpp
cd /tmp/whisper.cpp
cmake -B build -DGGML_METAL=ON -DCMAKE_BUILD_TYPE=Release
cmake --build build -j$(sysctl -n hw.ncpu) --target whisper-cli whisper-server
cp build/bin/whisper-cli build/bin/whisper-server /path/to/LiveSub/resources/bin/

# 3. Download Whisper model (medium recommended for multi-language)
curl -L -o resources/models/ggml-medium.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin

# 4. Download Silero VAD model
mkdir -p resources/vad
curl -L -o resources/vad/silero_vad.onnx \
  https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model.onnx

# 5. (Optional) Start Ollama for streaming translation
ollama pull qwen2.5:7b
ollama serve

# 6. NLLB translation model downloads automatically on first launch (~600MB)
```

## Usage

```bash
# Development
npm run dev

# Build
npm run build

# Package for distribution
npm run package:mac   # macOS DMG
npm run package:win   # Windows NSIS
```

Launch the app → subtitles appear automatically when system audio contains speech. Control via the tray icon menu (start/stop/quit).

### Supported Languages

Whisper auto-detects the source language. Tested with:
- 🇯🇵 Japanese → Chinese
- 🇰🇷 Korean → Chinese
- 🇺🇸 English → Chinese
- 🇹🇭 Thai, 🇫🇷 French, 🇩🇪 German, 🇪🇸 Spanish, 🇷🇺 Russian, and 90+ more

## Configuration

Settings are stored in `~/.config/LiveSub/settings.json`:

| Setting | Default | Description |
|---|---|---|
| `whisperModel` | `medium` | Whisper model (`tiny`, `base`, `small`, `medium`, `large`) |
| `sourceLanguage` | `auto` | Source language (`auto` for detection, or ISO code) |
| `targetLanguage` | `zh` | Target language |
| `vadThreshold` | `0.5` | Speech detection sensitivity (0–1) |
| `vadSilenceDurationMs` | `500` | Silence before ending a segment (ms) |
| `overlayFontSize` | `22` | Subtitle font size |
| `overlayOpacity` | `0.8` | Subtitle background opacity |

## Project Structure

```
src/
├── main/
│   ├── index.ts                  # App bootstrap, tray, audio capture
│   ├── pipeline/
│   │   └── CaptionPipeline.ts    # VAD → Whisper → Translate → Caption
│   ├── whisper/
│   │   ├── WhisperSubprocess.ts  # whisper.cpp server management
│   │   └── VoiceActivityDetector.ts  # Silero VAD (ONNX)
│   ├── translation/
│   │   ├── NLLBTranslator.ts     # NLLB-200 direct translation
│   │   └── OllamaTranslator.ts   # Ollama streaming (optional)
│   └── settings/
│       └── SettingsStore.ts      # Persistent settings
├── preload/
│   └── overlay.ts                # IPC bridge for overlay
└── renderer/
    └── overlay/
        ├── Overlay.tsx           # Subtitle overlay component
        └── overlay.css           # Overlay styles + animations
helpers/
└── mac-audio-capture/
    └── main.swift                # ScreenCaptureKit audio capture
resources/
├── bin/                          # whisper-cli, whisper-server, mac-audio-capture
├── models/                       # Whisper GGML models (.bin)
└── vad/                          # Silero VAD ONNX model
```

## Troubleshooting

| Issue | Solution |
|---|---|
| No audio captured | Grant **Screen Recording** permission in System Preferences → Privacy & Security |
| Whisper model not found | Download a `.bin` model to `resources/models/` |
| Ollama connection failed | Run `ollama serve` or disable Ollama in settings (NLLB fallback is automatic) |
| Slow first launch | NLLB model downloads on first run (~600MB). Subsequent launches load from cache (~3s) |

## License

MIT
