// A streaming WebM (Matroska) scanner for MediaRecorder output: finds the init segment (EBML header, Segment start,
// Info, Tracks) and where each Cluster starts, its timecode, and whether its first video block is a keyframe. That
// is enough to cut the last N seconds out of a live recording as a file that plays: the init segment, then every
// byte from a keyframe cluster on. No DOM, no app imports.

const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, CLUSTER = 0x1f43b675, TRACKS = 0x1654ae6b, TRACK_ENTRY = 0xae;
const TRACK_NUMBER = 0xd7, TRACK_TYPE = 0x83, TIMECODE = 0xe7, SIMPLE_BLOCK = 0xa3, BLOCK_GROUP = 0xa0, BLOCK = 0xa1;
const INFO = 0x1549a966, TIMECODE_SCALE = 0x2ad7b1;
/** Masters we step into rather than over. */
const DESCEND = new Set([SEGMENT, CLUSTER, TRACKS, TRACK_ENTRY, BLOCK_GROUP, INFO]);

export interface ClusterMark {
  /** Byte offset of the Cluster's ID in the whole stream. */
  offset: number;
  /** Cluster timecode in ms (after the timecode scale). */
  ms: number;
  /** True when the cluster's first video block is a keyframe (or there is no video track). */
  key: boolean;
}

function readId(b: Uint8Array, p: number): [number, number] | null {
  const first = b[p];
  if (first === undefined) return null;
  const len = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
  if (!len) throw new Error('webm: bad element id');
  if (p + len > b.length) return null;
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + b[p + i]!;
  return [id, len];
}

/** A size vint: [value, length], value -1 for "unknown size". */
function readSize(b: Uint8Array, p: number): [number, number] | null {
  const first = b[p];
  if (first === undefined) return null;
  let len = 1, mask = 0x80;
  while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
  if (len > 8) throw new Error('webm: bad size');
  if (p + len > b.length) return null;
  let v = first & (mask - 1), all = v === mask - 1;
  for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]!; if (b[p + i] !== 0xff) all = false; }
  return [all ? -1 : v, len];
}

const uint = (b: Uint8Array, p: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p + i]!; return v; };

export class WebmScanner {
  /** Bytes of the stream before the first Cluster: the init segment. Complete once `ready`. */
  head: Uint8Array = new Uint8Array(0);
  ready = false;
  clusters: ClusterMark[] = [];
  private buf = new Uint8Array(0); // unparsed tail
  private base = 0; // stream offset of buf[0]
  private skip = 0; // bytes of a known-size element still to step over
  private scale = 1_000_000; // ns per timecode unit
  private videoTrack = -1;
  private trackNo = -1;
  private trackType = -1;
  private inCluster: ClusterMark | null = null;
  private sawVideoBlock = false;

  /** Feed the next bytes of the stream. */
  push(chunk: Uint8Array): void {
    if (!this.ready) { const h = new Uint8Array(this.head.length + chunk.length); h.set(this.head); h.set(chunk, this.head.length); this.head = h; }
    if (this.skip >= chunk.length) { this.skip -= chunk.length; this.base += chunk.length; return; }
    if (this.skip) { chunk = chunk.subarray(this.skip); this.base += this.skip; this.skip = 0; }
    const b = new Uint8Array(this.buf.length + chunk.length);
    b.set(this.buf); b.set(chunk, this.buf.length);
    let p = 0;
    for (;;) {
      const id = readId(b, p);
      if (!id) break;
      const size = readSize(b, p + id[1]);
      if (!size) break;
      const [eid] = id, [len, slen] = size, hdr = id[1] + slen;
      const at = this.base + p;
      if (eid === CLUSTER) {
        if (!this.ready) { this.head = this.head.slice(0, at); this.ready = true; }
        this.inCluster = { offset: at, ms: 0, key: this.videoTrack < 0, };
        this.sawVideoBlock = false;
        this.clusters.push(this.inCluster);
        p += hdr; continue;
      }
      if (DESCEND.has(eid) || eid === EBML) {
        if (eid === EBML) { if (p + hdr + len > b.length) break; p += hdr + len; continue; } // header: skip whole
        if (eid === TRACK_ENTRY) { this.trackNo = -1; this.trackType = -1; }
        p += hdr; continue;
      }
      // leaf (or a master we don't need): need its body for the few we read, else step over
      const want = eid === TIMECODE || eid === TRACK_NUMBER || eid === TRACK_TYPE || eid === TIMECODE_SCALE
        || ((eid === SIMPLE_BLOCK || eid === BLOCK) && this.inCluster && !this.sawVideoBlock);
      if (len < 0) throw new Error('webm: unknown size on a leaf');
      if (want) {
        const need = eid === SIMPLE_BLOCK || eid === BLOCK ? Math.min(len, 4) : len;
        if (p + hdr + need > b.length) break;
        const q = p + hdr;
        if (eid === TIMECODE && this.inCluster) this.inCluster.ms = (uint(b, q, len) * this.scale) / 1e6;
        else if (eid === TIMECODE_SCALE) this.scale = uint(b, q, len);
        else if (eid === TRACK_NUMBER) { this.trackNo = uint(b, q, len); this.noteTrack(); }
        else if (eid === TRACK_TYPE) { this.trackType = uint(b, q, len); this.noteTrack(); }
        else if (this.inCluster) {
          const tn = readSize(b, q); // track number vint (no 'unknown' here)
          if (tn && tn[0] === this.videoTrack) {
            this.sawVideoBlock = true;
            // SimpleBlock flags: after track vint and the 2-byte relative timecode; 0x80 = keyframe. A Block (in a
            // BlockGroup) without a ReferenceBlock is a keyframe too; take it as one.
            if (eid === SIMPLE_BLOCK) { if (q + tn[1] + 3 > b.length) break; this.inCluster.key = (b[q + tn[1] + 2]! & 0x80) !== 0; }
            else this.inCluster.key = true;
          }
        }
      }
      const next = p + hdr + len;
      if (next > b.length) { this.skip = next - b.length; p = b.length; break; }
      p = next;
    }
    this.buf = b.slice(p);
    this.base += p;
  }

  private noteTrack(): void { if (this.trackType === 1 && this.trackNo > 0) this.videoTrack = this.trackNo; }

  /** Forget clusters before stream offset `offset` (their bytes were dropped). */
  dropBefore(offset: number): void { this.clusters = this.clusters.filter((c) => c.offset >= offset); }
}
