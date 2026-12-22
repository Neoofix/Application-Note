"use strict";
/* Dessine les schémas Mermaid dans un « worker » (rendus.js) : pas de page, pas d'accès à Notes
   ni au réseau, et le travail peut être arrêté s'il dure trop longtemps. */
importScripts("vendor/mermaid/mermaid.min.js");
for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts", "indexedDB", "caches", "Worker", "BroadcastChannel", "WebTransport"]) {
  try { Object.defineProperty(self, k, { value: undefined, configurable: false, writable: false }); } catch { /* absent */ }
}
onmessage = async (e) => {
  const { job, id, text, config } = e.data;
  try {
    mermaid.initialize(config);
    const r = await mermaid.render(id, text);
    postMessage({ job, svg: r.svg, width: r.width, height: r.height });
  } catch (err) {
    postMessage({ job, error: String((err && err.message) || err), code: (err && err.code) || "", line: (err && err.line) || 0 });
  }
};
postMessage({ ready: true });
