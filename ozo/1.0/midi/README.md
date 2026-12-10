# midi/

Category root for MIDI concerns (CONVENTIONS).

- `pipe/` — durable live event pipe (gates 4–5): ring, inserts, route, Web MIDI ingress, MIDI↔audio join
- `clip-library/` — SMF packs by key (`keys/<key-slug>/…`), `library.json` — **IO adapter material**, not the pipe model
- `clip-library/generated/` — script-generated test material (arps)

Demo-shell Session packs browser reads `clip-library` via `/api/midi-packs`.
