#!/bin/sh
# Mix a voice line over music: music ducked by 8 dB, voice starts at <delay> seconds, master to -14 LUFS.
# Usage: sh mix_voice.sh music.wav voice.wav out.wav [delay_seconds=0.5] [duck_db=8]
# Needs ffmpeg on PATH. Output length = music length.
[ $# -ge 3 ] || { sed -n 2,4p "$0"; exit 2; }
delay=${4:-0.5}; duck=${5:-8}; ms=$(awk "BEGIN{printf \"%d\", $delay*1000}")
ffmpeg -y -loglevel error -i "$1" -i "$2" -filter_complex \
 "[0:a]volume=-${duck}dB[m];[1:a]adelay=${ms}|${ms}[v];[m][v]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[o]" \
 -map "[o]" -ar 48000 "$3" && echo "wrote $3"
