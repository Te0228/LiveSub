# 从源码运行和打包 LiveSub

已拿到 DMG 的用户请直接看[安装说明](../README.md#在-mac-上运行)。以下命令供维护者在仓库根目录执行。

## 制作离线安装包

需要 Apple 芯片、macOS 15+、Xcode 命令行工具、Git、CMake、Python 3 和 Node.js。实际构建环境为 M4、macOS 15.7.3 和 Node.js 24。全新构建需要联网获取依赖和模型。

```sh
npm ci
npm run package:mac
bash scripts/verify-mac-dmg.sh
```

默认产物是 `dist/mac-en-ja-0.8B/LiveSub-0.8B-arm64.dmg` 和同名的 `.sha256`。第二档单独构建，不会把两个翻译模型装进同一个包。

```sh
npm run package:mac -- 2B
bash scripts/verify-mac-dmg.sh 2B
```

第二档产物在 `dist/mac-en-ja-2B/`。两个包都使用同一个应用名和标识。构建不会替换已安装的应用，也不会上传文件。每次构建前请退出需要被替换的构建目录中的进程。

1. [准备脚本](../scripts/prepare-mac.py)优先复用本地资源，校验英语 Zipformer、日语 SenseVoiceSmall INT8 和指定 GGUF 的 SHA-256。缺少模型时自动下载，可用 `HF_ENDPOINT` 指定 Hugging Face 镜像。首次还需从 GitHub 获取 ONNX Runtime 第三方许可文件。
2. 默认复用 `resources/bin/llama-server`。缺少时在 `dist/llama.cpp/` 拉取[固定提交](https://github.com/ggml-org/llama.cpp/tree/f74e2fa6a31cc33ab4ee4ae516641cfe62df3924)，以静态库和内嵌 Metal 内核构建服务，关闭内置网页、OpenSSL 和 OpenMP。可通过 `LIVESUB_MAC_SERVER` 指定同版本独立可执行文件。打包前检查架构和动态依赖。
3. [打包脚本](../scripts/mac-builder.cjs)在独立临时目录准备应用，仅打入浮窗、两项 sherpa-onnx 包、采音助手、翻译服务、两种语言的识别模型、一个 GGUF、两段试播录音和许可。日语译文使用的 opencc-js 繁转简字典已编入主进程，安装后无需下载。权重及构建产物不进入 Git。
4. 构建时先检查本地签名，分别运行英语和日语试播。检查 FLEURS 英语 1746 和日语 1894 的译文与隐藏浮窗，核对“光合作用”和“咖喱”等关键词。通过后才创建 DMG，校验磁盘映像并输出哈希。
5. [挂载校验脚本](../scripts/verify-mac-dmg.sh)只读挂载 DMG，检查 Applications 链接、内部签名、模型档位，再从挂载点运行两种语言的隐藏浮窗自检。自检静音，不采集桌面或麦克风。

**分发限制**　上述命令使用本地临时签名。签名完整性检查不能代替 Developer ID 签名、Apple 公证或另一台 Mac 的首次授权测试。正式发布前应完成这些步骤，核对[第三方许可与样例署名](../build/licenses/THIRD_PARTY_NOTICES.txt)，并实测从下载到首次字幕的流程。

## 从源码运行

完成 `npm ci` 后，选择一档模型。需要复现两档评测时，分别运行两次准备脚本。

```sh
python3 -B scripts/prepare-mac.py 0.8B
npm run dev:local -- 0.8B
```

| 档位 | 翻译模型 | 准备命令 |
| --- | --- | --- |
| 0.8B | [Q8_0](https://huggingface.co/ggml-org/Qwen3.5-0.8B-GGUF/blob/807dfd9a6fadbf703207aac3bfb0b2b3040d077c/Qwen3.5-0.8B-Q8_0.gguf) | `python3 -B scripts/prepare-mac.py 0.8B` |
| 2B | [Q3_K_M](https://huggingface.co/mradermacher/Qwen3.5-2B-GGUF/blob/064259e76b8b1f0ab1b0f5d948f58cf911507933/Qwen3.5-2B.Q3_K_M.gguf) | `python3 -B scripts/prepare-mac.py 2B` |

开发模式启动后直接尝试系统采音。`dev:local` 依次查找 `LLAMA_SERVER`、`resources/bin/llama-server`、PATH。可通过 `QWEN_0_8B`、`QWEN_2B`、英语 `LIVESUB_ASR_DIR` 和日语 `LIVESUB_JA_ASR_DIR` 指定已有资源。日语目录需包含经过校验的 `model.int8.onnx` 与 `tokens.txt`。已有本机服务可用 `LIVESUB_LLAMA_URL=http://127.0.0.1:8080 npm run dev`。开发服务端口没有鉴权，请勿向网络转发。

安装版由用户选择开始采音或试播。应用按需启动独立推理进程，仅监听本机随机端口，每次启动使用新密钥。暂停、试播结束或退出时关闭进程。试播播放所选语言的内置原声，将相同音频直接交给字幕管线，实际系统采音由用户另行授权。

## 回归检查

```sh
npm test
npm run build
npm run test:overlay
npm run metrics:check
```

启动测试模拟首次打开、无权限试播、采音就绪、语言切换、授权失败和重试。日语测试覆盖句首预取、语法草稿、星期核对、数字冲突、地名方向、句末否定、静音、跨窗口连续音频和异步取消。进程测试模拟加载、鉴权、启动取消和异常退出。浮窗测试覆盖中文修订、分页、拖动、位置恢复和清屏。[英语量化评测](../prototype/evidence/14-metrics/README.md)和[日语评测](../prototype/evidence/17-japanese-speed/README.md)另有复算和重新采集说明。
