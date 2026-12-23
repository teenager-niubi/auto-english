#!/bin/bash
# 单词分发 APK 构建脚本（不用 Gradle：aapt2 + javac + d8 + apksigner）
set -euo pipefail

SDK=/root/android/sdk
BT=$SDK/build-tools/34.0.0
PLATFORM=$SDK/platforms/android-34/android.jar
JAVA_HOME=${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk-arm64}
export JAVA_HOME
PATH=$JAVA_HOME/bin:$BT:$PATH
# Google 的 aapt2/zipalign 只有 x86_64 版本，arm64 机器上用 qemu-user 跑
QEMU="qemu-x86_64-static -L /usr/x86_64-linux-gnu"
AAPT2="$QEMU $BT/aapt2"
ZIPALIGN="$QEMU $BT/zipalign"

PROJECT=$(cd "$(dirname "$0")" && pwd)
OUT=$PROJECT/build
APP_NAME=${APP_NAME:-wordlesson.apk}

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/dex"

echo "[1/6] 资源与清单"
$AAPT2 compile --dir "$PROJECT/res" -o "$OUT/res.zip"
$AAPT2 link \
  -o "$OUT/base.apk" \
  --manifest "$PROJECT/AndroidManifest.xml" \
  -A "$PROJECT/assets" \
  -I "$PLATFORM" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code 17 \
  --version-name 0.11.1 \
  "$OUT/res.zip"

echo "[2/6] 编译 Java"
javac -source 8 -target 8 -encoding UTF-8 \
  -classpath "$PLATFORM:$PROJECT/libs/tess-two.jar:$PROJECT/libs/java-websocket.jar:$PROJECT/libs/slf4j-api.jar:$PROJECT/libs/slf4j-nop.jar" \
  -d "$OUT/classes" \
  $(find "$PROJECT/src" -name '*.java') 2>&1 | grep -v "bootstrap class path\|deprecat" || true

echo "[3/6] dex（用 build-tools 30 的 dx：本机 JDK 21 + d8 8.2 在匿名内部类上会 NPE）"
DX_JAR=/root/android/bt30/android-11/lib/dx.jar
# dx 不认识 jar 里的 META-INF/versions（多版本 jar），先把 class 解出来再 dex
LIBCLASSES="$OUT/libclasses"
mkdir -p "$LIBCLASSES"
for jar in "$PROJECT"/libs/*.jar; do
  unzip -q -o "$jar" -d "$LIBCLASSES" \
    -x 'META-INF/*' 'module-info.class' 'META-INF/versions/*' >/dev/null 2>&1 || true
done
"$JAVA_HOME/bin/java" -cp "$DX_JAR" com.android.dx.command.Main \
  --dex --min-sdk-version=24 --output="$OUT/dex/classes.dex" "$OUT/classes" "$LIBCLASSES"

echo "[4/6] 打包 classes.dex 与原生库"
( cd "$OUT/dex" && zip -q "$OUT/base.apk" classes.dex )
( cd "$PROJECT/lib" && zip -q -r "$OUT/base.apk" arm64-v8a )

echo "[5/6] 对齐"
$ZIPALIGN -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"

echo "[6/6] 签名"
KEYSTORE=$PROJECT/debug.keystore
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -alias wordlesson \
    -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Word Lesson, OU=DSH, O=DSH, C=CN" >/dev/null 2>&1
fi
apksigner sign --ks "$KEYSTORE" --ks-key-alias wordlesson \
  --ks-pass pass:android --key-pass pass:android \
  --out "$PROJECT/$APP_NAME" "$OUT/aligned.apk"
apksigner verify --print-certs "$PROJECT/$APP_NAME" | head -4

echo
echo "产物：$PROJECT/$APP_NAME"
ls -lh "$PROJECT/$APP_NAME"
$AAPT2 dump badging "$PROJECT/$APP_NAME" | head -6
