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

echo "==> Sincronizando archivos web publicados"
# La web publicada es la fuente mas reciente de la app (web y APK comparten los mismos archivos).
SYNC_BASE="${WILCHAT_SYNC_BASE:-https://wil-chat-ws-l38trv-preview.freebuff.site}"
if [ "${WILCHAT_SYNC:-1}" = "1" ]; then
  mkdir -p "$ROOT/app/www/css" "$ROOT/app/www/js"
  for f in index.html version.json icon.png css/app.css js/config.js js/core.js js/sounds.js js/media.js js/chat.js js/social.js js/calls.js js/bots.js js/groups.js audio/send.wav audio/recv.wav audio/notify.wav audio/hangup.wav audio/ring.wav wallpapers/bg1.jpg wallpapers/bg2.jpg wallpapers/bg3.jpg wallpapers/bg4.jpg wallpapers/bg5.jpg wallpapers/splash.jpg stickers/s1.svg stickers/s2.svg stickers/s3.svg stickers/s4.svg stickers/s5.svg stickers/s6.svg stickers/s7.svg stickers/s8.svg; do
    mkdir -p "$(dirname "$ROOT/app/www/$f")"
    curl -fsSL --retry 3 "$SYNC_BASE/$f" -o "$ROOT/app/www/$f" || { echo "Fallo al descargar $f"; exit 1; }
  done
  if ! grep -q "APP_VERSION = '1.0.19'" "$ROOT/app/www/js/core.js"; then echo "Version web inesperada"; exit 1; fi
  echo "Web sincronizada desde $SYNC_BASE"
fi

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
