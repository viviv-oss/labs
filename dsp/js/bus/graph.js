/**
 * Portable routing graph (data only).
 * Mirrors ozo bus ideas: channels → buses → master, with sends and taps.
 */

export const MASTER = "master";

export function createGraph() {
  return {
    nodes: {
      [MASTER]: { id: MASTER, kind: "master", name: "Master", sends: [], inserts: [] },
    },
  };
}

export function addChannel(graph, id, name = id) {
  graph.nodes[id] = { id, kind: "channel", name, sends: [], inserts: [], out: MASTER };
  return graph.nodes[id];
}

export function addBus(graph, id, name = id) {
  graph.nodes[id] = { id, kind: "bus", name, sends: [], inserts: [], out: MASTER };
  return graph.nodes[id];
}

/** Post-fader send from → to (db). */
export function send(graph, from, to, { db = -12, pre = false } = {}) {
  const n = graph.nodes[from];
  if (!n) throw new Error(`unknown node ${from}`);
  if (!graph.nodes[to]) throw new Error(`unknown target ${to}`);
  n.sends = n.sends.filter((s) => s.to !== to);
  n.sends.push({ to, db, pre, on: true });
}

export function dbToGain(db) {
  return db <= -120 ? 0 : Math.pow(10, db / 20);
}

export function listNodes(graph) {
  return Object.values(graph.nodes);
}
