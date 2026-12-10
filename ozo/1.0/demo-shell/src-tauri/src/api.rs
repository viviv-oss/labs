//! Loopback HTTP control plane for Session Scatter (127.0.0.1 only).
//! Forwards commands to the webview via Tauri events; returns JSON.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Listener};

const BIND: &str = "127.0.0.1:5191";
const CMD: &str = "session-api-cmd";
const REPLY: &str = "session-api-reply";
const EVENT: &str = "session-api-event";

type Pending = Arc<Mutex<HashMap<u64, Sender<Value>>>>;
type SseClients = Arc<Mutex<Vec<Sender<String>>>>;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

pub fn start(app: AppHandle) {
  let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
  let sse: SseClients = Arc::new(Mutex::new(Vec::new()));

  // Frontend replies → unblock HTTP handlers
  let pending_reply = pending.clone();
  let _ = app.listen(REPLY, move |event| {
    if let Ok(v) = serde_json::from_str::<Value>(event.payload()) {
      if let Some(id) = v.get("id").and_then(|x| x.as_u64()) {
        if let Some(tx) = pending_reply.lock().ok().and_then(|mut m| m.remove(&id)) {
          let _ = tx.send(v);
        }
      }
    }
  });

  // Status events → SSE subscribers
  let sse_ev = sse.clone();
  let _ = app.listen(EVENT, move |event| {
    let line = format!("data: {}\n\n", event.payload());
    if let Ok(mut clients) = sse_ev.lock() {
      clients.retain(|tx| tx.send(line.clone()).is_ok());
    }
  });

  let app2 = app.clone();
  thread::spawn(move || {
    let listener = match TcpListener::bind(BIND) {
      Ok(l) => l,
      Err(e) => {
        eprintln!("session-api: bind {BIND} failed: {e}");
        return;
      }
    };
    eprintln!("session-api: listening on http://{BIND}");
    for stream in listener.incoming() {
      let Ok(mut stream) = stream else { continue };
      let app = app2.clone();
      let pending = pending.clone();
      let sse = sse.clone();
      thread::spawn(move || {
        if let Err(e) = handle_client(&mut stream, &app, &pending, &sse) {
          eprintln!("session-api: {e}");
        }
      });
    }
  });
}

fn handle_client(
  stream: &mut std::net::TcpStream,
  app: &AppHandle,
  pending: &Pending,
  sse: &SseClients,
) -> Result<(), String> {
  stream
    .set_read_timeout(Some(Duration::from_secs(5)))
    .ok();
  let mut buf = [0u8; 8192];
  let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
  if n == 0 {
    return Ok(());
  }
  let req = String::from_utf8_lossy(&buf[..n]);
  let mut lines = req.lines();
  let request_line = lines.next().unwrap_or("");
  let mut parts = request_line.split_whitespace();
  let method = parts.next().unwrap_or("");
  let path = parts.next().unwrap_or("/");

  if method == "OPTIONS" {
    return write_response(stream, 204, "text/plain", "");
  }

  // Body (naive Content-Length)
  let mut content_len = 0usize;
  for line in req.lines() {
    if let Some(v) = line
      .to_ascii_lowercase()
      .strip_prefix("content-length:")
    {
      content_len = v.trim().parse().unwrap_or(0);
    }
  }
  let body = if let Some(idx) = req.find("\r\n\r\n") {
    let start = idx + 4;
    let mut body = req[start..].as_bytes().to_vec();
    while body.len() < content_len {
      let mut more = [0u8; 4096];
      let m = stream.read(&mut more).unwrap_or(0);
      if m == 0 {
        break;
      }
      body.extend_from_slice(&more[..m]);
    }
    String::from_utf8_lossy(&body[..content_len.min(body.len())]).to_string()
  } else {
    String::new()
  };

  if method == "GET" && path == "/events" {
    return handle_sse(stream, sse);
  }

  let (op, index, bars, count) = match (method, path) {
    ("GET", "/status") | ("GET", "/") => ("status", None, None, None),
    ("POST", "/resume") => ("resume", None, None, None),
    ("POST", "/stop") => ("stop", None, None, None),
    ("POST", "/play") => ("play", None, parse_bars(&body), None),
    ("POST", "/build") => ("build", None, None, parse_count(&body)),
    ("POST", "/advance") => ("advance", None, None, None),
    ("POST", p) if p.starts_with("/scene/") => {
      let idx = p.trim_start_matches("/scene/").parse::<u64>().ok();
      ("scene", idx, None, None)
    }
    ("POST", "/scene") => ("scene", parse_index(&body), None, None),
    _ => {
      return write_response(
        stream,
        404,
        "application/json",
        &json!({"ok":false,"error":"not found","hint":"GET /status|/events  POST /resume|/play|/stop|/build|/advance|/scene/:n"}).to_string(),
      );
    }
  };

  let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
  let (tx, rx) = channel::<Value>();
  pending.lock().map_err(|e| e.to_string())?.insert(id, tx);

  let payload = json!({
    "id": id,
    "op": op,
    "index": index,
    "barsPerScene": bars,
    "count": count,
  });
  app
    .emit(CMD, payload)
    .map_err(|e| format!("emit: {e}"))?;

  let reply = rx
    .recv_timeout(Duration::from_secs(30))
    .map_err(|_| {
      pending.lock().ok().map(|mut m| m.remove(&id));
      "timeout waiting for webview (is Session booted? click window once)".to_string()
    })?;

  let status = if reply.get("ok").and_then(|x| x.as_bool()) == Some(false) {
    500
  } else {
    200
  };
  write_response(stream, status, "application/json", &reply.to_string())
}

fn handle_sse(
  stream: &mut std::net::TcpStream,
  sse: &SseClients,
) -> Result<(), String> {
  let headers = concat!(
    "HTTP/1.1 200 OK\r\n",
    "Content-Type: text/event-stream\r\n",
    "Cache-Control: no-cache\r\n",
    "Connection: keep-alive\r\n",
    "Access-Control-Allow-Origin: *\r\n",
    "\r\n",
  );
  stream
    .write_all(headers.as_bytes())
    .map_err(|e| e.to_string())?;
  stream.flush().ok();

  let (tx, rx) = channel::<String>();
  sse.lock().map_err(|e| e.to_string())?.push(tx);

  // hello
  let hello = format!(
    "data: {}\n\n",
    json!({"ok":true,"hello":true,"port":5191})
  );
  stream.write_all(hello.as_bytes()).ok();
  stream.flush().ok();

  while let Ok(line) = rx.recv() {
    if stream.write_all(line.as_bytes()).is_err() {
      break;
    }
    stream.flush().ok();
  }
  Ok(())
}

fn write_response(
  stream: &mut std::net::TcpStream,
  code: u16,
  ctype: &str,
  body: &str,
) -> Result<(), String> {
  let reason = match code {
    200 => "OK",
    204 => "No Content",
    404 => "Not Found",
    500 => "Error",
    _ => "OK",
  };
  let header = format!(
    "HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET,POST,OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\n\r\n",
    body.len()
  );
  stream
    .write_all(header.as_bytes())
    .map_err(|e| e.to_string())?;
  stream
    .write_all(body.as_bytes())
    .map_err(|e| e.to_string())?;
  Ok(())
}

fn parse_index(body: &str) -> Option<u64> {
  serde_json::from_str::<Value>(body)
    .ok()
    .and_then(|v| v.get("index").and_then(|x| x.as_u64()))
}

fn parse_bars(body: &str) -> Option<u64> {
  serde_json::from_str::<Value>(body)
    .ok()
    .and_then(|v| v.get("barsPerScene").and_then(|x| x.as_u64()))
}

fn parse_count(body: &str) -> Option<u64> {
  serde_json::from_str::<Value>(body)
    .ok()
    .and_then(|v| v.get("count").and_then(|x| x.as_u64()))
}
