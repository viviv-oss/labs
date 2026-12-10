#!/usr/bin/env python3
"""Bridge Ozo Session Scatter (127.0.0.1:5191) to AbletonOSC (UDP 11000/11001).

Minimal v1 mapping from the Ableton control feasibility plan:
  POST /scene/:n  -> /live/scene/fire n
  POST /advance   -> fire next scene
  POST /play      -> start song + fire scene 0
  POST /stop      -> /live/song/stop_all_clips and /live/song/stop_playing
  GET  /events    -> SSE status; mirror songScene / playing changes onto Live

The adapter also serves the same command paths on 127.0.0.1:5192 so Live can
be driven when Session Scatter is down. Bind is loopback only.
"""

from __future__ import annotations

import argparse
import json
import socket
import struct
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

OZO_BASE = "http://127.0.0.1:5191"
OSC_HOST = "127.0.0.1"
OSC_SEND_PORT = 11000
OSC_REPLY_PORT = 11001
ADAPTER_HOST = "127.0.0.1"
ADAPTER_PORT = 5194


def _pad(data: bytes) -> bytes:
    return data + (b"\x00" * ((4 - (len(data) % 4)) % 4))


def encode_osc(address: str, args: tuple[Any, ...] = ()) -> bytes:
    packet = _pad(address.encode("utf-8") + b"\x00")
    tags = ","
    payload = b""
    for arg in args:
        if isinstance(arg, bool):
            tags += "i"
            payload += struct.pack(">i", int(arg))
        elif isinstance(arg, int):
            tags += "i"
            payload += struct.pack(">i", arg)
        elif isinstance(arg, float):
            tags += "f"
            payload += struct.pack(">f", arg)
        elif isinstance(arg, str):
            tags += "s"
            payload += _pad(arg.encode("utf-8") + b"\x00")
        else:
            raise TypeError(f"unsupported OSC arg: {arg!r}")
    packet += _pad(tags.encode("ascii") + b"\x00")
    packet += payload
    return packet


def _read_padded_string(data: bytes, offset: int) -> tuple[str, int]:
    end = data.index(b"\x00", offset)
    text = data[offset:end].decode("utf-8", errors="replace")
    offset = end + 1
    offset += (4 - (offset % 4)) % 4
    return text, offset


def decode_osc(data: bytes) -> tuple[str, tuple[Any, ...]]:
    address, offset = _read_padded_string(data, 0)
    if offset >= len(data):
        return address, ()
    tags, offset = _read_padded_string(data, offset)
    args: list[Any] = []
    for tag in tags[1:]:
        if tag == "i":
            args.append(struct.unpack(">i", data[offset : offset + 4])[0])
            offset += 4
        elif tag == "f":
            args.append(struct.unpack(">f", data[offset : offset + 4])[0])
            offset += 4
        elif tag == "s":
            text, offset = _read_padded_string(data, offset)
            args.append(text)
        elif tag == "T":
            args.append(True)
        elif tag == "F":
            args.append(False)
        else:
            break
    return address, tuple(args)


class AbletonOsc:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._sock.bind((OSC_HOST, OSC_REPLY_PORT))
        self._sock.settimeout(1.5)

    def close(self) -> None:
        self._sock.close()

    def send(self, address: str, args: tuple[Any, ...] = ()) -> None:
        self._sock.sendto(encode_osc(address, args), (OSC_HOST, OSC_SEND_PORT))

    def query(self, address: str, args: tuple[Any, ...] = (), timeout: float = 1.5) -> tuple[Any, ...]:
        with self._lock:
            self._sock.settimeout(timeout)
            # Drain stale replies.
            self._sock.settimeout(0.01)
            while True:
                try:
                    self._sock.recvfrom(65535)
                except (TimeoutError, socket.timeout, BlockingIOError):
                    break
            self._sock.settimeout(timeout)
            self.send(address, args)
            deadline = time.time() + timeout
            while time.time() < deadline:
                try:
                    data, _ = self._sock.recvfrom(65535)
                except (TimeoutError, socket.timeout):
                    break
                reply_addr, reply_args = decode_osc(data)
                if reply_addr == address or reply_addr.startswith(address):
                    return reply_args
            raise TimeoutError(f"no reply for {address}")

    def fire_scene(self, index: int) -> None:
        self.send("/live/scene/fire", (int(index),))

    def play(self) -> None:
        self.send("/live/song/start_playing")
        self.fire_scene(0)

    def stop(self) -> None:
        self.send("/live/song/stop_all_clips")
        self.send("/live/song/stop_playing")


class Bridge:
    def __init__(self) -> None:
        self.osc = AbletonOsc()
        self.scene_index = 0
        self.last_action = "idle"
        self.last_error = ""
        self.ozo_reachable = False
        self._follow_stop = threading.Event()

    def status(self) -> dict[str, Any]:
        tempo = None
        scenes = None
        try:
            tempo_reply = self.osc.query("/live/song/get/tempo")
            tempo = tempo_reply[0] if tempo_reply else None
            scenes_reply = self.osc.query("/live/song/get/num_scenes")
            scenes = scenes_reply[0] if scenes_reply else None
            live_ok = True
            live_error = ""
        except Exception as exc:  # noqa: BLE001 — surface the exact OSC error
            live_ok = False
            live_error = f"{type(exc).__name__}: {exc}"
        return {
            "ok": live_ok,
            "adapter": "ableton-session-adapter",
            "ozo": OZO_BASE,
            "ozoReachable": self.ozo_reachable,
            "liveOk": live_ok,
            "liveError": live_error,
            "tempo": tempo,
            "numScenes": scenes,
            "sceneIndex": self.scene_index,
            "lastAction": self.last_action,
            "lastError": self.last_error,
        }

    def apply_scene(self, index: int) -> dict[str, Any]:
        self.osc.fire_scene(index)
        self.scene_index = int(index)
        self.last_action = f"scene:{index}"
        return {"ok": True, "action": self.last_action, "scene": self.scene_index}

    def apply_advance(self) -> dict[str, Any]:
        nxt = self.scene_index + 1
        try:
            count = self.osc.query("/live/song/get/num_scenes")
            total = int(count[0]) if count else 0
            if total > 0:
                nxt = nxt % total
        except Exception:
            pass
        return self.apply_scene(nxt)

    def apply_play(self) -> dict[str, Any]:
        self.osc.play()
        self.scene_index = 0
        self.last_action = "play"
        return {"ok": True, "action": "play", "scene": 0}

    def apply_stop(self) -> dict[str, Any]:
        self.osc.stop()
        self.last_action = "stop"
        return {"ok": True, "action": "stop"}

    def follow_ozo(self) -> None:
        last_scene: int | None = None
        last_playing: bool | None = None
        while not self._follow_stop.is_set():
            try:
                with urllib.request.urlopen(OZO_BASE + "/status", timeout=1.0) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
                self.ozo_reachable = True
                status = payload.get("status", payload)
                scene = status.get("songScene")
                playing = status.get("playing")
                if not isinstance(playing, bool):
                    playing = bool(status.get("running")) or int(status.get("playingCount") or 0) > 0
                stopped = isinstance(scene, int) and scene < 0 and isinstance(last_scene, int) and last_scene >= 0
                if stopped or (playing is False and last_playing is True):
                    self.apply_stop()
                elif isinstance(scene, int) and scene >= 0 and scene != last_scene:
                    self.apply_scene(scene)
                if isinstance(scene, int):
                    last_scene = scene
                if isinstance(playing, bool):
                    last_playing = playing
            except Exception as exc:  # noqa: BLE001
                self.ozo_reachable = False
                self.last_error = f"{type(exc).__name__}: {exc}"
            self._follow_stop.wait(0.4)

    def close(self) -> None:
        self._follow_stop.set()
        self.osc.close()


BRIDGE: Bridge | None = None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"adapter: {self.address_string()} {fmt % args}")

    def _json(self, code: int, body: dict[str, Any]) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        assert BRIDGE is not None
        if self.path in ("/", "/status"):
            self._json(200, BRIDGE.status())
            return
        self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        assert BRIDGE is not None
        length = int(self.headers.get("content-length") or 0)
        raw = self.rfile.read(length) if length else b""
        body: dict[str, Any] = {}
        if raw:
            try:
                parsed = json.loads(raw.decode("utf-8"))
                if isinstance(parsed, dict):
                    body = parsed
            except json.JSONDecodeError:
                self._json(400, {"ok": False, "error": "invalid json"})
                return
        try:
            if self.path == "/play":
                self._json(200, BRIDGE.apply_play())
                return
            if self.path == "/stop":
                self._json(200, BRIDGE.apply_stop())
                return
            if self.path == "/advance":
                self._json(200, BRIDGE.apply_advance())
                return
            if self.path == "/scene":
                index = int(body.get("index", 0))
                self._json(200, BRIDGE.apply_scene(index))
                return
            if self.path.startswith("/scene/"):
                index = int(self.path.split("/")[-1])
                self._json(200, BRIDGE.apply_scene(index))
                return
            self._json(404, {"ok": False, "error": "not found"})
        except Exception as exc:  # noqa: BLE001
            BRIDGE.last_error = f"{type(exc).__name__}: {exc}"
            self._json(500, {"ok": False, "error": BRIDGE.last_error})


def main() -> None:
    global BRIDGE
    parser = argparse.ArgumentParser(description="Ozo Session Scatter to AbletonOSC adapter")
    parser.add_argument("--port", type=int, default=ADAPTER_PORT)
    parser.add_argument("--no-follow", action="store_true")
    args = parser.parse_args()

    BRIDGE = Bridge()
    if not args.no_follow:
        thread = threading.Thread(target=BRIDGE.follow_ozo, name="ozo-follow", daemon=True)
        thread.start()
    server = ThreadingHTTPServer((ADAPTER_HOST, args.port), Handler)
    print(f"ableton-session-adapter listening on http://{ADAPTER_HOST}:{args.port}", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        BRIDGE.close()


if __name__ == "__main__":
    main()
