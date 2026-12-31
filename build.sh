#!/usr/bin/env bash
# Compila el APK de Wil Chat Ws sin Gradle (aapt2 + javac + d8 + apksigner)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
T="$ROOT/.tools"
export JAVA_HOME="$T/jdk"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="$T/sdk"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
A="$ROOT/app/android"
OUT="$ROOT/build"
KS="$ROOT/wilchat.keystore"
mkdir -p "$ROOT/dist"

echo "==> Copiando archivos web a assets"
rm -rf "$A/assets/www" app/www/dl
mkdir -p "$A/assets"
cp -r "$ROOT/app/www" "$A/assets/www"

echo "==> Compilando recursos"
rm -rf "$OUT"; mkdir -p "$OUT/res" "$OUT/classes" "$OUT/dex" "$OUT/gen"
"$BT/aapt2" compile --dir "$A/res" -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$PLATFORM" \
  --manifest "$A/AndroidManifest.xml" -A "$A/assets" \
  --java "$OUT/gen" --min-sdk-version 24 --target-sdk-version 34 "$OUT/res.zip"

echo "==> Compilando Java"
find "$A/java" "$OUT/gen" -name "*.java" > "$OUT/sources.txt"
javac -source 8 -target 8 -Xlint:-options -bootclasspath "$PLATFORM" -classpath "$PLATFORM" -d "$OUT/classes" @"$OUT/sources.txt"

echo "==> Generando classes.dex"
find "$OUT/classes" -name "*.class" > "$OUT/classes.txt"
"$BT/d8" --release --min-api 24 --lib "$PLATFORM" --output "$OUT/dex" @"$OUT/classes.txt"
(cd "$OUT/dex" && zip -q -j "$OUT/base.apk" classes.dex)

echo "==> Alineando y firmando"
"$BT/zipalign" -f 4 "$OUT/base.apk" "$OUT/aligned.apk"
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -alias wilchat -storepass wilchat123 -keypass wilchat123 \
    -dname "CN=Wil Chat Ws, O=Wil Chat, C=VE" -keyalg RSA -keysize 2048 -validity 10000 >/dev/null 2>&1
fi
"$BT/apksigner" sign --ks "$KS" --ks-key-alias wilchat --ks-pass pass:wilchat123 --key-pass pass:wilchat123 \
  --out "$ROOT/dist/WilChatWs-1.0.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify --verbose "$ROOT/dist/WilChatWs-1.0.apk" | head -5
ls -la "$ROOT/dist/"
echo "APK listo: dist/WilChatWs-1.0.apk"
