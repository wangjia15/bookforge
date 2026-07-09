#!/usr/bin/env bash
# ============================================================
#  build-audio.sh —— 无图 EPUB → 带章节标记的 m4b 有声书
#  依赖：edge-tts（或你的自建 TTS 网关）、pandoc、ffmpeg
#  零成本、全本地，不依赖 ElevenReader 云端
# ============================================================
set -euo pipefail

EPUB_IN="${1:?用法: build-audio.sh <input.epub> <output.m4b>}"
M4B_OUT="${2:?缺少输出路径}"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

# 中文拟真音色，可换 zh-CN-YunxiNeural / zh-CN-XiaoyiNeural 等
VOICE="${TTS_VOICE:-zh-CN-XiaoxiaoNeural}"
RATE="${TTS_RATE:-+8%}"

# edge-tts 路径（venv 或全局）。顺序：$EDGE_TTS_BIN > /opt/bookforge-venv/bin/edge-tts > PATH
EDGE_TTS_BIN="${EDGE_TTS_BIN:-}"
if [ -z "$EDGE_TTS_BIN" ]; then
  for cand in /opt/bookforge-venv/bin/edge-tts /usr/local/bin/edge-tts /usr/bin/edge-tts "$(command -v edge-tts 2>/dev/null)"; do
    [ -x "$cand" ] && EDGE_TTS_BIN="$cand" && break
  done
fi
if [ -z "$EDGE_TTS_BIN" ]; then
  echo "  ✗ edge-tts 未找到。请 pip install edge-tts 或设置 EDGE_TTS_BIN。" >&2
  exit 127
fi

echo "  · 拆分章节…"
# 按 h1 切成独立文本，每章一段音频，便于生成章节标记
# 用 markdown 输出（保留 # 标题），再按 "^# " 切分。
pandoc "$EPUB_IN" -t markdown --wrap=none \
  | csplit -z -f "$WORKDIR/ch" -b "%02d.md" - '/^# /' '{*}' \
  2>/dev/null || cp <(pandoc "$EPUB_IN" -t markdown --wrap=none) "$WORKDIR/ch00.md"

echo "  · 逐章合成…"
i=0
: > "$WORKDIR/concat.txt"
: > "$WORKDIR/chapters.meta"
echo ";FFMETADATA1" >> "$WORKDIR/chapters.meta"
offset=0
for f in "$WORKDIR"/ch*.md; do
  [ -s "$f" ] || continue
  out="$WORKDIR/$(printf 'a%03d' "$i").mp3"
  # 若你有自建 TTS 网关，把这一行替换成对应的 curl 调用
  # edge-tts 读 .md 时会朗读 "# " 前缀;先做 strip:取出 H1 后的纯文本作为"标题"
  body=$(sed -e 's/^# *//' -e '/^$/d' "$f" | head -c 6000)
  echo "$body" > "$WORKDIR/body.txt"
  "$EDGE_TTS_BIN" --voice "$VOICE" --rate "$RATE" --file "$WORKDIR/body.txt" --write-media "$out" 2>&1 | sed 's/^/      /'
  echo "file '$out'" >> "$WORKDIR/concat.txt"
  # 记录章节起止（毫秒），用于 m4b 章节跳转
  dur=$(ffprobe -v quiet -show_entries format=duration -of csv=p=0 "$out")
  start=$offset
  offset=$(awk "BEGIN{print $offset + $dur*1000}")
  # 章节标题取文件第一行（去掉 # 与空白）
  title=$(head -n1 "$f" | sed -e 's/^# *//' -e 's/[[:space:]]*$//' | cut -c1-40)
  [ -z "$title" ] && title="章节 $i"
  printf '[CHAPTER]\nTIMEBASE=1/1000\nSTART=%.0f\nEND=%.0f\ntitle=%s\n' \
    "$start" "$offset" "$title" >> "$WORKDIR/chapters.meta"
  i=$((i+1))
done

echo "  · 拼接并封装 m4b…"
ffmpeg -y -v error -f concat -safe 0 -i "$WORKDIR/concat.txt" \
  -i "$WORKDIR/chapters.meta" -map_metadata 1 \
  -c:a aac -b:a 96k "$M4B_OUT"
