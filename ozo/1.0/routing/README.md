# routing/

Category root for buses, sends, and mix topology (CONVENTIONS).

- `graph/` — durable gate 0–3 schema + offline MixGraph (`source|bus(+lock)|return|master`)
- `ableton-session-adapter/` — Ozo Session Scatter `:5191` → AbletonOSC UDP 11000/11001
