#!/bin/bash
# 一次跑完 App 的两套测试：JS（jsdom）+ Java（WAV 拼接）
set -euo pipefail
cd "$(dirname "$0")/.."

echo "— JS：界面与记忆逻辑"
node test/app-smoke.mjs

echo
echo "— 真实浏览器：排版与可读性"
if [ -d node_modules/playwright ] && [ -d "$HOME/.cache/ms-playwright" ]; then
  node test/ui-audit.mjs
else
  echo "  （没装 playwright，跳过；npm i playwright && npx playwright install chromium）"
fi

echo
echo "— 负控：确认冲突检测不是永远通过"
if [ -d node_modules/playwright ]; then
  node test/negctl.mjs
fi

echo
echo "— Java：内置在线语音（需要联网，失败会跳过）"
if node -e "require('dns').lookup('speech.platform.bing.com',()=>process.exit(0))" >/dev/null 2>&1; then
  WORK_EDGE=$(mktemp -d)
  javac -source 8 -target 8 -encoding UTF-8 -cp libs/java-websocket.jar:libs/slf4j-api.jar \
    -d "$WORK_EDGE" src/com/dsh/wordlesson/GecV2.java src/com/dsh/wordlesson/EdgeTts.java \
    test/com/dsh/wordlesson/EdgeTtsProbe.java
  java -cp "$WORK_EDGE:libs/java-websocket.jar:libs/slf4j-api.jar:libs/slf4j-nop.jar" com.dsh.wordlesson.EdgeTtsProbe || true
  rm -rf "$WORK_EDGE"

  echo
  echo "— Java：备用音源（有道词典发音，需要联网）"
  WORK_HTTP=$(mktemp -d)
  javac -source 8 -target 8 -encoding UTF-8 -d "$WORK_HTTP" \
    src/com/dsh/wordlesson/HttpTts.java test/com/dsh/wordlesson/HttpTtsProbe.java
  java -cp "$WORK_HTTP" com.dsh.wordlesson.HttpTtsProbe || true
  rm -rf "$WORK_HTTP"
else
  echo "  （没有网络，跳过在线语音测试）"
fi

echo
echo "— Java：备用音源的文本边界（离线）"
WORK_VT=$(mktemp -d)
javac -d "$WORK_VT" src/com/dsh/wordlesson/VoiceText.java test/com/dsh/wordlesson/VoiceTextTest.java
java -cp "$WORK_VT" com.dsh.wordlesson.VoiceTextTest
rm -rf "$WORK_VT"

echo
echo "— Java：WAV 拼接"
WORK=$(mktemp -d)
javac -d "$WORK" src/com/dsh/wordlesson/WavConcat.java test/com/dsh/wordlesson/WavConcatTest.java
java -cp "$WORK" com.dsh.wordlesson.WavConcatTest
rm -rf "$WORK"
