#!/usr/bin/env bash
# Labs harness stress wrapper. Canonical engine names → Rust MVP flags.
# Product trees are frozen; TS/DSP engines live under ../engines (kebab-case).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

ENGINES_ROOT="$(cd "$ROOT/../engines" && pwd)"

# Legacy nicknames → descriptive labs ids.
canon() {
  case "$1" in
    pipip) echo chip-tracker ;;
    tumut|tama|drums) echo drum-machine ;;
    tabat|wavetable|wt) echo wavetable-synth ;;
    vox) echo formant-synth ;;
    vovov|ozo-fm|ozofm|fm-vovov) echo fm-vocal ;;
    delay) echo tape-delay ;;
    rezer) echo analog-filter ;;
    dilid) echo stretch ;;
    humuh|additive) echo additive-synth ;;
    *) echo "$1" ;;
  esac
}

engine_path() {
  case "$(canon "$1")" in
    chip-tracker) echo "$ENGINES_ROOT/synths/chip-tracker/dsp" ;;
    drum-machine) echo "$ENGINES_ROOT/drums/drum-machine/dsp" ;;
    wavetable-synth) echo "$ENGINES_ROOT/synths/wavetable-synth" ;;
    formant-synth) echo "$ENGINES_ROOT/vocal/formant-synth" ;;
    fm-vocal) echo "$ENGINES_ROOT/vocal/fm-vocal" ;;
    tape-delay) echo "$ENGINES_ROOT/effects/tape-delay" ;;
    analog-filter) echo "$ENGINES_ROOT/effects/analog-filter" ;;
    stretch) echo "$ENGINES_ROOT/effects/stretch/dsp" ;;
    additive-synth) echo "$ENGINES_ROOT/synths/additive-synth" ;;
    *) echo "" ;;
  esac
}

list_engines() {
  for k in chip-tracker drum-machine wavetable-synth formant-synth fm-vocal tape-delay analog-filter stretch additive-synth; do
    printf '  %-16s %s\n' "$k" "$(engine_path "$k")"
  done
  echo "legacy aliases: pipip→chip-tracker  tumut|tama→drum-machine  tabat|wavetable→wavetable-synth"
  echo "                vox→formant-synth  vovov→fm-vocal  delay→tape-delay  rezer→analog-filter  dilid→stretch  humuh→additive-synth"
  echo "Rust MVP flags today: --drum-machine|--tumut|--tama   --wavetable-synth N|--tabat N|--wavetable N"
}

N=1000
if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
  N="$1"
  shift
fi

args=()
has_tumut=0
has_tabat=0
dur=30

while [[ $# -gt 0 ]]; do
  case "$1" in
    --list-engines)
      list_engines
      exit 0
      ;;
    --drum-machine|--tumut|--tama)
      args+=(--tama)
      has_tumut=1
      shift
      ;;
    --wavetable-synth|--tabat|--wavetable|--wt)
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
    --additive-synth|--humuh|--additive)
      echo "note: additive-synth ($(engine_path additive-synth)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --chip-tracker|--pipip)
      echo "note: chip-tracker ($(engine_path chip-tracker)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --formant-synth|--vox)
      echo "note: formant-synth ($(engine_path formant-synth)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --fm-vocal|--vovov|--ozo-fm)
      echo "note: fm-vocal ($(engine_path fm-vocal)) not in Rust MVP yet — use ../demo-shell" >&2
      shift
      ;;
    --tape-delay|--delay|--analog-filter|--rezer|--stretch|--dilid)
      name="$(canon "${1#--}")"
      echo "note: $name ($(engine_path "$name")) EffectDsp — use ../demo-shell" >&2
      shift
      ;;
    --duration)
      # Owned by cargo_args below. Do not also forward this flag.
      if [[ "${2:-}" =~ ^[0-9]+([.][0-9]+)?$ ]]; then
        dur="$2"
        shift 2
      else
        echo "harness-stress: --duration needs a number" >&2
        exit 2
      fi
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
export OZO_ENGINE_CHIP_TRACKER="$(engine_path chip-tracker)"
export OZO_ENGINE_DRUM_MACHINE="$(engine_path drum-machine)"
export OZO_ENGINE_WAVETABLE_SYNTH="$(engine_path wavetable-synth)"
export OZO_ENGINE_FORMANT_SYNTH="$(engine_path formant-synth)"
export OZO_ENGINE_FM_VOCAL="$(engine_path fm-vocal)"
export OZO_ENGINE_TAPE_DELAY="$(engine_path tape-delay)"
export OZO_ENGINE_ANALOG_FILTER="$(engine_path analog-filter)"
export OZO_ENGINE_STRETCH="$(engine_path stretch)"
export OZO_ENGINE_ADDITIVE_SYNTH="$(engine_path additive-synth)"
export OZO_ENGINE_PIPIP="$OZO_ENGINE_CHIP_TRACKER"
export OZO_ENGINE_TUMUT="$OZO_ENGINE_DRUM_MACHINE"
export OZO_ENGINE_TABAT="$OZO_ENGINE_WAVETABLE_SYNTH"
export OZO_ENGINE_VOX="$OZO_ENGINE_FORMANT_SYNTH"
export OZO_ENGINE_VOVOV="$OZO_ENGINE_FM_VOCAL"
export OZO_ENGINE_DELAY="$OZO_ENGINE_TAPE_DELAY"
export OZO_ENGINE_REZER="$OZO_ENGINE_ANALOG_FILTER"
export OZO_ENGINE_DILID="$OZO_ENGINE_STRETCH"
export OZO_ENGINE_HUMUH="$OZO_ENGINE_ADDITIVE_SYNTH"

echo "engines_root=$ENGINES_ROOT"
echo "stress: channels=$N  drum-machine←tama  wavetable-synth←wavetable  duration=${dur}s  (--list-engines for paths)"

# --dashboard / --watch only when requested (demo-shell API runs headless).
want_dash=0
filtered=()
i=0
while [[ $i -lt ${#args[@]} ]]; do
  a="${args[$i]}"
  case "$a" in
    --dashboard|--watch) want_dash=1 ;;
    --duration)
      # Safety net: take the value, never forward a second --duration.
      i=$((i + 1))
      dur="${args[$i]:-$dur}"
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
