#!/bin/bash
# Lint lalu mainkan game otomatis pada SALINAN proyek, terhadap server lokal dengan AI palsu.
# Pakai: RENPY_SDK=/path/renpy-8.4.1-sdk bash renpy/uji/uji.sh      (butuh Linux, Node, Xephyr)
set -u
SDK=${RENPY_SDK:?isi RENPY_SDK dengan folder Ren\'Py SDK}
HERE=$(cd "$(dirname "$0")" && pwd)
# hasil uji sebelumnya (salinan proyek ~300 MB, /tmp sering berupa tmpfs di RAM) dihapus; hanya yang terakhir disimpan
for d in "${TMPDIR:-/tmp}"/tmp.*; do [ -f "$d/.uji-sidang" ] && rm -rf "$d"; done
W=$(mktemp -d); touch "$W/.uji-sidang"; SP=; XP=; GAGAL=0
trap 'kill $SP $XP 2>/dev/null; echo "Hasil dan screenshot: $W"' EXIT
cp -r "$HERE/../hackathon" "$W/game"; rm -rf "$W/game/game/saves" "$W/game/game/cache"; rm -f "$W"/game/*.txt
find "$W/game" -name '*.rpyc' -delete; mkdir "$W/shot"

# UJI_NYATA=1 UJI_SERVER=http://127.0.0.1:3100 UJI_TOKEN=... UJI_PDF=... : satu skenario terhadap backend asli (tanpa server palsu)
[ -z "${UJI_NYATA:-}" ] && bash "$HERE/../../backend/scripts/test-db.sh" start >/dev/null
echo "== lint"; (cd "$SDK" && ./renpy.sh "$W/game" lint --error-code) | tee "$W/lint.txt" | head -30
[ "${PIPESTATUS[0]}" = 0 ] || { echo "LINT GAGAL"; exit 1; }

cp "$HERE/zz_autopilot.rpy" "$W/game/game/"
sed -i "s#^define server_url = .*#define server_url = \"${UJI_SERVER:-http://127.0.0.1:3777}\"#" "$W/game/game/sidang.rpy"
Xephyr :9 -screen 1280x720 >"$W/xephyr.log" 2>&1 & XP=$!
sleep 1

server() { kill $SP 2>/dev/null; sleep 1; rm -rf "$W"/data-*; node "$HERE/server.mjs" "$W" >"$W/server.log" 2>&1 & SP=$!; sleep 2; }
main() { # <skenario> <baris jejak yang harus ada>
  rm -f "$W/game/traceback.txt"
  (cd "$SDK" && DISPLAY=:9 SDL_VIDEODRIVER=x11 SDL_AUDIODRIVER=dummy UJI_DIR="$W" UJI_SKENARIO=$1 \
    timeout -s KILL 170 ./renpy.sh "$W/game" --savedir "$W/saves" run >"$W/run-$1.out" 2>&1)
  if grep -qF "$2" "$W/jejak-$1.log" 2>/dev/null && [ ! -f "$W/game/traceback.txt" ]; then echo "LULUS $1"
  else echo "GAGAL $1"; tail -15 "$W/jejak-$1.log"; head -30 "$W/game/traceback.txt" 2>/dev/null; GAGAL=1; fi
}
if [ -n "${UJI_NYATA:-}" ]; then main nyata "BERHENTI di soal 1"; exit $GAGAL; fi
server; main penuh "Nilai rata-rata: 54."
rm -rf "$W/saves"; server; main putus "BERHENTI di soal 3"
main lanjut "Anda sudah keluar."   # server dan data yang sama dengan "putus"
SHA=$(printf 'a%.0s' $(seq 64)); U=https://sidang-panic-update.furqonaugust.id
export UJI_MANIFEST="{\"latest\":\"1.1.0\",\"min\":\"1.0.0\",\"platforms\":{\"linux\":{\"url\":\"$U/desktop/sidang-1.1.0-linux.tar.bz2\",\"sha256\":\"$SHA\"}}}"
rm -rf "$W/saves"; server; main tersedia "SELESAI pembaru DONE_NO_RESTART"
rm -rf "$W/saves"; main galat "SELESAI pembaru ERROR"
export UJI_MANIFEST="{\"latest\":\"1.2.0\",\"min\":\"1.1.0\",\"platforms\":{\"android\":{\"url\":\"$U/android/sidang-1.2.0.apk\",\"sha256\":\"$SHA\"}}}"
rm -rf "$W/saves"; server; main wajib "SELESAI wajib update_required"
unset UJI_MANIFEST
kill $SP; SP=; rm -rf "$W/saves"; sleep 1; main mati "SELESAI server mati ditangani"
exit $GAGAL
