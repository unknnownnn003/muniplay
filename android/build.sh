#!/usr/bin/env bash
# Packs a built Studio directory into a signed APK without Gradle.
# usage: android/build.sh <studio build directory> <out.apk>
# ANDROID_HOME needs platforms/android-34 and build-tools/34.0.0; JAVA_HOME a JDK 17.
# MUNIPLAY_KEYSTORE and MUNIPLAY_KEYSTORE_PASS_FILE name the signing key (alias muniplay). Keep the same
# key between builds, or Android refuses to update an installed app.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
web=$1 out=$2
tools=$ANDROID_HOME/build-tools/34.0.0
jar=$ANDROID_HOME/platforms/android-34/android.jar
export PATH=$JAVA_HOME/bin:$PATH
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work"/{assets,classes,gen}
cp -r "$web" "$work/assets/www"
"$tools/aapt2" compile --dir "$here/res" -o "$work/res.zip"
"$tools/aapt2" link -o "$work/app.apk" -I "$jar" --manifest "$here/AndroidManifest.xml" \
  -A "$work/assets" --java "$work/gen" "$work/res.zip"
find "$here/src" "$work/gen" -name '*.java' -print0 |
  xargs -0 javac -nowarn -Xlint:-options -source 11 -target 11 -classpath "$jar" -d "$work/classes"
find "$work/classes" -name '*.class' -print0 |
  xargs -0 "$tools/d8" --release --min-api 26 --lib "$jar" --output "$work"
(cd "$work" && zip -q app.apk classes.dex)
"$tools/zipalign" -f 4 "$work/app.apk" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$MUNIPLAY_KEYSTORE" --ks-key-alias muniplay \
  --ks-pass "file:$MUNIPLAY_KEYSTORE_PASS_FILE" --v4-signing-enabled false --out "$out" "$work/aligned.apk"
"$tools/apksigner" verify "$out"
