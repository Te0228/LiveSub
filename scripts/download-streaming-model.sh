#!/bin/bash
# Download sherpa-onnx streaming bilingual zh-en model
# Supports: Chinese + English real-time streaming ASR

set -e

MODEL_DIR="resources/models/sherpa-streaming-zh-en"
BASE_URL="https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-bilingual-zh-en-2023-02-20/resolve/main"

mkdir -p "$MODEL_DIR"

echo "Downloading streaming bilingual zh-en model..."

FILES=(
  "encoder-epoch-99-avg-1.onnx"
  "decoder-epoch-99-avg-1.onnx"
  "joiner-epoch-99-avg-1.onnx"
  "tokens.txt"
)

for f in "${FILES[@]}"; do
  if [ -f "$MODEL_DIR/$f" ]; then
    echo "  $f already exists, skipping"
  else
    echo "  Downloading $f ..."
    curl -L -o "$MODEL_DIR/$f" "$BASE_URL/$f"
  fi
done

echo "Done! Model saved to $MODEL_DIR"
