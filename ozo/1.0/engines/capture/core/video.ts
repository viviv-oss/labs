// The look-back buffer for video: a MediaRecorder over any MediaStream (a canvas's captureStream plus its audio),
// its WebM chunks kept in memory only, trimmed to the last N seconds and a byte cap. A capture is the init segment
// plus every byte from the newest keyframe cluster at or before N seconds ago, so the file plays on its own. Nothing
// is written anywhere until something calls capture(). Browser only (MediaRecorder); no app imports.
import { WebmScanner } from './webm';

export interface VideoRingOptions {
  /** Seconds to keep. Default 30. */
  seconds?: number;
  /** Hard cap on bytes held (whichever comes first). Default 200 MB. */
  maxBytes?: number;
  /** Video bits per second. Default 4 Mb/s. */
  videoBitsPerSecond?: number;
  /** A keyframe at least this often, ms (Chrome honours it). Default 2000. */
  keyframeMs?: number;
  /** MediaRecorder timeslice, ms. Default 500. */
  sliceMs?: number;
}

/** WebM types worth trying, best first. */
export const WEBM_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export function pickWebm(supported: (t: string) => boolean): string | null {
  return WEBM_TYPES.find(supported) ?? null;
}

interface Piece { offset: number; bytes: Uint8Array; at: number }

export class VideoRing {
  private rec: MediaRecorder | null = null;
  private scanner = new WebmScanner();
  private pieces: Piece[] = [];
  private total = 0; // bytes written so far (stream offset of the next byte)
  private held = 0; // bytes in pieces
  private chain: Promise<void> = Promise.resolve();
  readonly seconds: number;
  readonly maxBytes: number;
  mime = '';
  error = '';

  constructor(private stream: MediaStream, private o: VideoRingOptions = {}) {
    this.seconds = o.seconds ?? 30;
    this.maxBytes = o.maxBytes ?? 200 * 1024 * 1024;
  }

  get running(): boolean { return !!this.rec && this.rec.state === 'recording'; }
  get bytes(): number { return this.held; }
  /** Seconds of video held now (from the oldest kept keyframe cluster). */
  heldSeconds(): number {
    const c = this.scanner.clusters;
    if (c.length < 1) return 0;
    const newest = c[c.length - 1]!.ms, oldest = c[0]!.ms;
    return Math.min(this.seconds, Math.max(0, (newest - oldest) / 1000));
  }

  start(): boolean {
    if (this.rec) return true;
    const mime = pickWebm((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) { this.error = 'this browser cannot record WebM'; return false; }
    this.mime = mime;
    this.o.sliceMs ??= 500;
    const opts = { mimeType: mime, videoBitsPerSecond: this.o.videoBitsPerSecond ?? 4_000_000, audioBitsPerSecond: 160_000, videoKeyFrameIntervalDuration: this.o.keyframeMs ?? 2000 } as MediaRecorderOptions;
    try { this.rec = new MediaRecorder(this.stream, opts); } catch (e) { this.error = (e as Error).message; return false; }
    this.rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      // keep order: blobs are read one after another
      this.chain = this.chain.then(async () => this.add(new Uint8Array(await e.data.arrayBuffer())));
    };
    this.rec.onerror = (e) => { this.error = String((e as unknown as { error?: Error }).error?.message ?? 'recorder error'); };
    this.rec.start(this.o.sliceMs);
    return true;
  }

  private add(bytes: Uint8Array): void {
    try { this.scanner.push(bytes); } catch (e) { this.error = (e as Error).message; }
    this.pieces.push({ offset: this.total, bytes, at: performance.now() });
    this.total += bytes.length;
    this.held += bytes.length;
    this.evict();
  }

  /** Drop whole pieces before the newest keyframe cluster that still leaves N seconds (or the byte cap) held. */
  private evict(): void {
    const c = this.scanner.clusters;
    if (!this.scanner.ready || c.length < 2) return;
    const newest = c[c.length - 1]!.ms;
    // the latest keyframe cluster that is at least N seconds old (so N seconds stay playable)
    let keep = -1;
    for (let i = c.length - 1; i >= 0; i--) if (c[i]!.key && newest - c[i]!.ms >= this.seconds * 1000) { keep = i; break; }
    // byte cap: move forward to keyframe clusters until under the cap
    const bytesFrom = (off: number) => this.total - off;
    if (bytesFrom(c[Math.max(0, keep)]!.offset) > this.maxBytes) {
      for (let i = Math.max(0, keep); i < c.length; i++) if (c[i]!.key && bytesFrom(c[i]!.offset) <= this.maxBytes) { keep = i; break; }
    }
    if (keep <= 0) return;
    const cut = c[keep]!.offset;
    this.scanner.dropBefore(cut);
    while (this.pieces.length && this.pieces[0]!.offset + this.pieces[0]!.bytes.length <= cut) {
      this.held -= this.pieces[0]!.bytes.length;
      this.pieces.shift();
    }
  }

  /** The last N seconds as a playable WebM, or null when nothing is held yet. Recording carries on. */
  async capture(seconds = this.seconds): Promise<Blob | null> {
    if (this.rec?.state === 'recording') {
      // flush what the recorder holds now, then wait for it to land
      await new Promise<void>((r) => { const t = setTimeout(r, 400); this.rec!.addEventListener('dataavailable', () => { clearTimeout(t); setTimeout(r, 0); }, { once: true }); this.rec!.requestData(); });
    }
    await this.chain;
    const c = this.scanner.clusters;
    if (!this.scanner.ready || !c.length) return null;
    const newest = c[c.length - 1]!.ms;
    let from = c.findIndex((x) => x.key && newest - x.ms <= seconds * 1000);
    if (from < 0) from = c.findIndex((x) => x.key);
    if (from < 0) return null;
    const cut = c[from]!.offset;
    const parts: BlobPart[] = [this.scanner.head as BlobPart];
    for (const p of this.pieces) {
      const end = p.offset + p.bytes.length;
      if (end <= cut) continue;
      parts.push((p.offset >= cut ? p.bytes : p.bytes.subarray(cut - p.offset)) as BlobPart);
    }
    return new Blob(parts, { type: this.mime.split(';')[0] });
  }

  /** Stop and forget everything held. */
  stop(): void {
    if (this.rec && this.rec.state !== 'inactive') { this.rec.ondataavailable = null; this.rec.stop(); }
    this.rec = null;
    this.pieces = [];
    this.held = 0;
    this.total = 0;
    this.scanner = new WebmScanner();
  }
}

/** A video capture as files for a sink: the WebM and a JSON sidecar. */
export async function captureVideo(ring: VideoRing, meta: { source: { id: string; name: string }; app?: string; tool?: string; seconds?: number }): Promise<import('./session').CaptureResult | null> {
  const blob = await ring.capture(meta.seconds);
  if (!blob || !blob.size) return null;
  const { stamp, safeName } = await import('./session');
  const when = new Date();
  const base = `${safeName(meta.source.name)} capture ${stamp(when)}`;
  const info = { kind: 'capture', video: true, app: meta.app ?? null, tool: meta.tool ?? null, source: meta.source, tags: ['capture', ...(meta.tool ? [meta.tool] : []), meta.source.id], capturedAt: when.toISOString(), window: meta.seconds ?? ring.seconds, bytes: blob.size, mime: ring.mime };
  return { base, info, files: [{ name: `${base}.webm`, type: blob.type, data: blob }, { name: `${base}.json`, type: 'application/json', data: new TextEncoder().encode(JSON.stringify(info, null, 2)) }] };
}

/** A canvas's frames plus (optionally) the sound of an AudioNode as one stream for a VideoRing. `release()` stops the
 *  tracks and unhooks the audio. */
export function canvasStream(canvas: HTMLCanvasElement, audio?: AudioNode | null, fps = 30): { stream: MediaStream; release(): void } {
  const video = canvas.captureStream(fps);
  let dest: MediaStreamAudioDestinationNode | null = null;
  if (audio && audio.context instanceof AudioContext) {
    dest = audio.context.createMediaStreamDestination();
    audio.connect(dest);
  }
  const stream = new MediaStream([...video.getVideoTracks(), ...(dest?.stream.getAudioTracks() ?? [])]);
  return {
    stream,
    release() {
      for (const t of stream.getTracks()) t.stop();
      if (dest && audio) { try { audio.disconnect(dest); } catch { /* gone */ } }
    },
  };
}
