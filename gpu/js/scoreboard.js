/**
 * Scoreboard rendering — Geekbench-inspired side-by-side metrics.
 */

import { formatMs, formatRate, speedup } from "./timing.js";

export function renderGpuBanner(el, info, error) {
  if (error) {
    el.innerHTML = `<span class="pill warn">GPU unavailable</span> <span class="muted">${escapeHtml(error)}</span>`;
    return;
  }
  const label = [info.vendor, info.architecture, info.device]
    .filter((s) => s && s !== "unknown")
    .join(" · ") || "WebGPU adapter ready";
  el.innerHTML = `<span class="pill ok">WebGPU</span> <span class="muted">${escapeHtml(label)}</span>`;
}

/**
 * @param {HTMLElement} tbody
 * @param {Array<{
 *   id: string,
 *   name: string,
 *   detail: string,
 *   cpuMs?: number,
 *   gpuMs?: number,
 *   throughputCpu?: { value: number, unit: string },
 *   throughputGpu?: { value: number, unit: string },
 *   note?: string,
 *   status?: 'idle'|'running'|'done'|'error',
 *   error?: string
 * }>} rows
 */
export function renderScoreboard(tbody, rows) {
  tbody.replaceChildren(
    ...rows.map((row) => {
      const tr = document.createElement("tr");
      tr.dataset.id = row.id;
      tr.className = row.status === "running" ? "is-running" : "";

      const factor =
        row.cpuMs != null && row.gpuMs != null ? speedup(row.cpuMs, row.gpuMs) : null;

      const cpuCell =
        row.status === "error" && row.error && row.cpuMs == null
          ? `<span class="err">${escapeHtml(row.error)}</span>`
          : row.cpuMs != null
            ? metricBlock(formatMs(row.cpuMs), row.throughputCpu)
            : row.status === "running"
              ? `<span class="pulse">running…</span>`
              : `<span class="muted">—</span>`;

      const gpuCell =
        row.error && row.gpuMs == null && row.cpuMs != null
          ? `<span class="err">${escapeHtml(row.error)}</span>`
          : row.gpuMs != null
            ? metricBlock(formatMs(row.gpuMs), row.throughputGpu)
            : row.status === "running"
              ? `<span class="pulse">running…</span>`
              : `<span class="muted">—</span>`;

      const bar =
        factor != null
          ? speedBar(factor)
          : `<div class="bar empty"></div>`;

      const suite =
        row.suite === "ozo-starfield"
          ? `<span class="suite-tag">ozo / starfield</span>`
          : row.suite === "audio-bus"
            ? `<span class="suite-tag audio">audio / bus</span>`
            : `<span class="suite-tag classic">classic</span>`;

      tr.innerHTML = `
        <td class="col-name">
          <div class="bench-name">${suite}${escapeHtml(row.name)}</div>
          <div class="bench-detail">${escapeHtml(row.detail)}</div>
          ${row.note ? `<div class="bench-note">${escapeHtml(row.note)}</div>` : ""}
        </td>
        <td class="col-cpu mono">${cpuCell}</td>
        <td class="col-gpu mono">${gpuCell}</td>
        <td class="col-factor mono">
          ${
            factor != null
              ? `<span class="factor ${factor >= 1 ? "win" : "lose"}">${factor.toFixed(2)}×</span>`
              : `<span class="muted">—</span>`
          }
          ${bar}
        </td>
        <td class="col-actions">
          <button type="button" class="btn ghost" data-run="${row.id}" ${
            row.status === "running" ? "disabled" : ""
          }>Run</button>
        </td>
      `;
      return tr;
    })
  );
}

function metricBlock(timeLabel, throughput) {
  const rate =
    throughput != null
      ? `<div class="rate">${escapeHtml(formatRate(throughput.value, throughput.unit))}</div>`
      : "";
  return `<div class="time">${escapeHtml(timeLabel)}</div>${rate}`;
}

function speedBar(factor) {
  // Cap visual bar at 50× so extreme wins don't break the layout.
  const pct = Math.min(100, (Math.max(0, factor) / 50) * 100);
  return `<div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>`;
}

export function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function logLine(logEl, message, kind = "info") {
  const line = document.createElement("div");
  line.className = `log-line ${kind}`;
  const stamp = new Date().toLocaleTimeString();
  line.textContent = `[${stamp}] ${message}`;
  logEl.prepend(line);
}
