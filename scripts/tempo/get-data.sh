#!/usr/bin/env bash
# Downloads GTZAN (~1.2 GB, from the Hugging Face mirror marsyas/gtzan) and the TempoBeatDownbeat
# tempo/beat annotations (github.com/TempoBeatDownbeat/gtzan_tempo_beat) into scripts/tempo/.data
# (or $TEMPO_DATA). Research data only: it is never shipped with the app.
set -euo pipefail
D="${TEMPO_DATA:-$(cd "$(dirname "$0")" && pwd)/.data}"
mkdir -p "$D/ann" "$D/data"
if [ ! -d "$D/data/genres" ]; then
  curl -fL -o "$D/data/genres.tar.gz" https://huggingface.co/datasets/marsyas/gtzan/resolve/main/data/genres.tar.gz
  tar xzf "$D/data/genres.tar.gz" -C "$D/data" 2>/dev/null
  rm "$D/data/genres.tar.gz"
fi
A=https://raw.githubusercontent.com/TempoBeatDownbeat/gtzan_tempo_beat/main
for g in blues classical country disco hiphop jazz metal pop reggae rock; do
  for i in $(seq -w 0 99); do
    n="gtzan_${g}_000$i"
    for k in "tempo/$n.bpm" "beats/$n.beats"; do
      f="$D/ann/$(basename "$k")"
      [ -s "$f" ] || curl -sf -o "$f" "$A/$k" || true
    done
  done &
done
wait
echo "Data in $D: $(ls "$D/ann" | wc -l) annotation files"
