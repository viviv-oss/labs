# ableton-session-adapter

Local bridge from Ozo Session Scatter (`127.0.0.1:5191`) to AbletonOSC (`UDP 11000` / replies `11001`).

```bash
python3 ozo/1.0/routing/ableton-session-adapter/ableton-session-adapter.py
```

Serves the scene-mirror commands on `127.0.0.1:5194` (`5192` is already used on this machine):

| Adapter | AbletonOSC |
| --- | --- |
| `GET /status` | tempo, scene count, last action |
| `POST /scene/:n` | `/live/scene/fire n` |
| `POST /advance` | fire next scene |
| `POST /play` | `/live/song/start_playing` + scene 0 |
| `POST /stop` | `/live/song/stop_all_clips` + `/live/song/stop_playing` |

When Session Scatter is up, the adapter polls `GET /status` and mirrors `songScene` / `playing` onto the open Live set.
