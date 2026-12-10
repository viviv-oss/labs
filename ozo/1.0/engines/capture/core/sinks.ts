// Where a capture goes. A sink takes the files capture() built and saves them somewhere; pages pick one (or offer
// several). Two come with the core: a browser download, and a POST of the files to an HTTP endpoint (an app's own
// server). No app imports.
import type { CaptureResult } from './session';

export interface SaveResult { where: string; id?: string; files?: string[] }

export interface CaptureSink {
  id: string;
  /** Button words: "Save to Staging", "Download". */
  label: string;
  save(r: CaptureResult): Promise<SaveResult>;
}

/** Downloads each file (the browser may ask once to allow several). */
export function downloadSink(label = 'Download'): CaptureSink {
  return {
    id: 'download', label,
    async save(r) {
      for (const f of r.files) {
        const blob = f.data instanceof Blob ? f.data : new Blob([f.data as BlobPart], { type: f.type });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = f.name; a.rel = 'noopener';
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        await new Promise((ok) => setTimeout(ok, 150));
      }
      return { where: 'your Downloads folder', files: r.files.map((f) => f.name) };
    },
  };
}

/** POSTs the files as multipart form data (field per file, `info` as JSON) to `url`; the server answers
 *  `{ where, id?, files? }` or `{ error }`. Same origin only. */
export function httpSink(url: string, label: string, id = 'http'): CaptureSink {
  return {
    id, label,
    async save(r) {
      const form = new FormData();
      form.set('base', r.base);
      form.set('info', JSON.stringify(r.info));
      for (const f of r.files) form.append('file', f.data instanceof Blob ? f.data : new Blob([f.data as BlobPart], { type: f.type }), f.name);
      const res = await fetch(url, { method: 'POST', body: form, credentials: 'same-origin' });
      const out = (await res.json().catch(() => ({}))) as SaveResult & { error?: string };
      if (!res.ok || out.error) throw new Error(out.error ?? `save failed (${res.status})`);
      return out;
    },
  };
}
