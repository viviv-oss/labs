#!/usr/bin/env bash
# Labs harness stress wrapper. Canonical engine names → Rust MVP flags.
# Product trees are frozen; TS/DSP engines live under ../engines (kebab-case).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

ENGINES_ROOT="$(cd "$ROOT/../engines" && pwd)"

engine_path() {
  case "$1" in
    pipip) echo "$ENGINES_ROOT/synths/pipip/dsp" ;;
    tumut) echo "$ENGINES_ROOT/drums/tumut/dsp" ;;
    tabat) echo "$ENGINES_ROOT/synths/tabat" ;;
    vox) echo "$ENGINES_ROOT/vocal/vox" ;;
    vovov) echo "$ENGINES_ROOT/vocal/vovov" ;;
    delay) echo "$ENGINES_ROOT/effects/delay" ;;
    rezer) echo "$ENGINES_ROOT/effects/rezer" ;;
    dilid) echo "$ENGINES_ROOT/effects/dilid/dsp" ;;
    humuh) echo "$ENGINES_ROOT/synths/humuh" ;;
    *) echo "" ;;
  esac
}

# Legacy product / early-harness names → canonical.
canon() {
  case "$1" in
    wavetable|wt) echo tabat ;;
    tama|drums) echo tumut ;;
    additive) echo humuh ;;
    ozo-fm|ozofm|fm-vovov) echo vovov ;;
    *) echo "$1" ;;
  esac
}

list_engines() {
  for k in pipip tumut tabat vox vovov delay rezer dilid humuh; do
    printf '  %-7s %s\n' "$k" "$(engine_path "$k")"
  done
  echo "legacy aliases: wavetable|wt→tabat  tama|drums→tumut  additive→humuh  ozo-fm→vovov"
  echo "Rust MVP flags today: --tumut|--tama   --tabat N|--wavetable N"
}

N=1000
if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
  N="$1"
  shift
fi

args=()
has_tumut=0
has_tabat=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --list-engines)
      list_engines
      exit 0
      ;;
    --tumut|--tama)
      # was: tama / drums → labs tumut
      args+=(--tama)
      has_tumut=1
      shift
      ;;
    --tabat|--wavetable|--wt)
      # was: wavetable → labs tabat
      count=20
      if [[ "${2:-}" =~ ^[0-9]+$ ]]; then
        count="$2"
        shift 2
      else
        shift
      fi
      args+=(--wavetable "$count")
      has_tabat=1
      ;;
    --humuh|--additive)
      echo "note: humuh ($(engine_path humuh)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --pipip)
      echo "note: pipip ($(engine_path pipip)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --vox)
      echo "note: vox ($(engine_path vox)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --vovov|--ozo-fm)
      echo "note: vovov ($(engine_path vovov)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --delay|--rezer|--dilid)
      name="$(canon "${1#--}")"
      echo "note: $name ($(engine_path "$name")) EffectDsp — use ../demo-shell" >&2
      shift
      ;;
    *)
      args+=("$1")
      shift
      ;;
  esac
done

# Prior default shape: drums + melodic poly load (tama + wavetable 20).
if [[ "$has_tumut" -eq 0 ]]; then
  args+=(--tama)
fi
if [[ "$has_tabat" -eq 0 ]]; then
  args+=(--wavetable 20)
fi

export OZO_ENGINES_ROOT="$ENGINES_ROOT"
export OZO_ENGINE_PIPIP="$(engine_path pipip)"
export OZO_ENGINE_TUMUT="$(engine_path tumut)"
export OZO_ENGINE_TABAT="$(engine_path tabat)"
export OZO_ENGINE_VOX="$(engine_path vox)"
export OZO_ENGINE_VOVOV="$(engine_path vovov)"
export OZO_ENGINE_DELAY="$(engine_path delay)"
export OZO_ENGINE_REZER="$(engine_path rezer)"
export OZO_ENGINE_DILID="$(engine_path dilid)"
export OZO_ENGINE_HUMUH="$(engine_path humuh)"

echo "engines_root=$ENGINES_ROOT"
echo "stress: channels=$N  tumut←tama/drums  tabat←wavetable  (--list-engines for paths)"

# --dashboard / --watch only when requested (demo-shell API runs headless).
want_dash=0
dur=30
filtered=()
i=0
while [[ $i -lt ${#args[@]} ]]; do
  a="${args[$i]}"
  case "$a" in
    --dashboard|--watch) want_dash=1 ;;
    --duration)
      i=$((i + 1))
      dur="${args[$i]:-$dur}"
      filtered+=(--duration "$dur")
      i=$((i + 1))
      continue
      ;;
    *) filtered+=("$a") ;;
  esac
  i=$((i + 1))
done

cargo_args=(
  --stress
  --midi-channels "$N" --audio-channels "$N" --instruments 1
  --sample-rate 48000 --buffer-size 256
  --duration "$dur" --midi-rate 1000
)
(( want_dash )) && cargo_args+=(--dashboard)
cargo_args+=("${filtered[@]}")

cargo run --release -- "${cargo_args[@]}"

# Examples:
#   ./harness-stress.sh 500
#   ./harness-stress.sh 1000 --tumut --tabat 20 --offline
#   ./harness-stress.sh 1000 --tama --wavetable 20   # legacy aliases
#   ./harness-stress.sh --list-engines
