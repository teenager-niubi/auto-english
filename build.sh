#!/bin/bash
# 单词分发 APK 构建脚本（不用 Gradle：aapt2 + javac + d8 + apksigner）
set -euo pipefail

# 路径都能用环境变量覆盖；默认值是为开发机（arm64 proot Linux）准备的
SDK=${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/root/android/sdk}}
BT=${ANDROID_BUILD_TOOLS:-$SDK/build-tools/34.0.0}
PLATFORM=${ANDROID_PLATFORM:-$SDK/platforms/android-34/android.jar}
if [ -z "${JAVA_HOME:-}" ]; then
  for candidate in /usr/lib/jvm/java-21-openjdk-arm64 /usr/lib/jvm/java-21-openjdk /usr/lib/jvm/java-17-openjdk-amd64 /usr/lib/jvm/java-17-openjdk; do
    if [ -x "$candidate/bin/javac" ]; then JAVA_HOME=$candidate; break; fi
  done
fi
if [ -z "${JAVA_HOME:-}" ] && command -v javac >/dev/null 2>&1; then
  JAVA_HOME=$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")
fi
if [ -z "${JAVA_HOME:-}" ]; then echo "找不到 JDK：请设置 JAVA_HOME"; exit 1; fi
export JAVA_HOME
PATH=$JAVA_HOME/bin:$BT:$PATH
# Google 的 aapt2/zipalign 发布包是 x86_64 的：arm64 主机用 qemu-user 跑，x86_64 主机直接跑
if [ "$(uname -m)" != "x86_64" ] && command -v qemu-x86_64-static >/dev/null 2>&1; then
  QEMU="qemu-x86_64-static -L /usr/x86_64-linux-gnu"
else
  QEMU=""
fi
AAPT2="$QEMU $BT/aapt2"
ZIPALIGN="$QEMU $BT/zipalign"

PROJECT=$(cd "$(dirname "$0")" && pwd)
OUT=$PROJECT/build
APP_NAME=${APP_NAME:-wordlesson.apk}
# 版本号以 AndroidManifest.xml 为准
VERSION_CODE=$(sed -n 's/.*android:versionCode="\([0-9]*\)".*/\1/p' "$PROJECT/AndroidManifest.xml" | head -1)
VERSION_NAME=$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' "$PROJECT/AndroidManifest.xml" | head -1)
VERSION_CODE=${VERSION_CODE:-1}
VERSION_NAME=${VERSION_NAME:-dev}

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
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
  "$OUT/res.zip"

echo "[2/6] 编译 Java"
javac -source 8 -target 8 -encoding UTF-8 \
  -classpath "$PLATFORM:$PROJECT/libs/tess-two.jar:$PROJECT/libs/java-websocket.jar:$PROJECT/libs/slf4j-api.jar:$PROJECT/libs/slf4j-nop.jar" \
  -d "$OUT/classes" \
  $(find "$PROJECT/src" -name '*.java') 2>&1 | grep -v "bootstrap class path\|deprecat" || true

echo "[3/6] dex（用 build-tools 30 的 dx：本机 JDK 21 + d8 8.2 在匿名内部类上会 NPE）"
DX_JAR=${DX_JAR:-}
if [ -z "$DX_JAR" ]; then
  for candidate in "$SDK/build-tools/30.0.3/lib/dx.jar" /root/android/bt30/android-11/lib/dx.jar; do
    if [ -f "$candidate" ]; then DX_JAR=$candidate; break; fi
  done
fi
if [ -z "$DX_JAR" ] || [ ! -f "$DX_JAR" ]; then
  echo "找不到 dx.jar：请安装 Android build-tools 30.0.3，或用 DX_JAR=... 指到 dx.jar"; exit 1
fi
# dx 不认识 jar 里的 META-INF/versions（多版本 jar），先把 class 解出来再 dex
LIBCLASSES="$OUT/libclasses"
mkdir -p "$LIBCLASSES"
for jar in "$PROJECT"/libs/*.jar; do
  unzip -q -o "$jar" -d "$LIBCLASSES" \
    -x 'META-INF/*' 'module-info.class' 'META-INF/versions/*' >/dev/null 2>&1 || true
done
"$JAVA_HOME/bin/java" -cp "$DX_JAR" com.android.dx.command.Main \
  --dex --min-sdk-version=24 --output="$OUT/dex/classes.dex" "$OUT/classes" "$LIBCLASSES"

echo "[4/6] 打包 classes.dex 与原生库（必须是 lib/<abi>/*.so，放错位置系统不会加载）"
( cd "$OUT/dex" && zip -q "$OUT/base.apk" classes.dex )
( cd "$PROJECT" && zip -q -r "$OUT/base.apk" lib/arm64-v8a )
# 守卫：native 库必须在 lib/<abi>/ 下，放 APK 根目录系统不会加载（OCR 全废且只报 TessBaseAPI 错误）
if ! unzip -l "$OUT/base.apk" | grep -q "lib/arm64-v8a/libtess.so"; then
  echo "原生库没有出现在 lib/arm64-v8a/ 下，打包路径不对，中止"; exit 1
fi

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
