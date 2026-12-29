"use strict";
/* Son du micro -> MP3, pendant l'enregistrement (`notes.lib("mp3")`, ext-plus.js). Le même fichier sert deux fois :
   - AudioWorklet (« capture ») : regroupe le son du micro en morceaux et les envoie droit au worker, sans
     passer par la page (une page occupée ou une fenêtre réduite ne fait donc rien perdre) ;
   - Worker : encode en MP3 à débit fixe (LAME, src/vendor/lame), un format lu partout, où l'on se déplace
     exactement et qui reste bon même coupé au milieu.
   Worker, messages reçus : { start: { port, sampleRate, bitrate, rate } }, { pause: vrai / faux }, { end: true } ;
   envoyés : { ready }, { level, t } (une dizaine par seconde), { data, t } (toutes les 2 s), { data, t, end }, { error }. */

if (typeof AudioWorkletProcessor !== "undefined") {
  registerProcessor("capture", class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.buf = new Float32Array(4096);
      this.n = 0;
      this.port.onmessage = (e) => { if (e.data && e.data.port) this.to = e.data.port; };
    }
    process(inputs) {
      const ch = inputs[0];
      if (!ch || !ch.length || !this.to) return true;
      const len = ch[0].length;
      for (let i = 0; i < len; i++) {
        let v = 0;
        for (const c of ch) v += c[i];
        this.buf[this.n++] = v / ch.length;
        if (this.n === this.buf.length) {
          this.to.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(4096);
          this.n = 0;
        }
      }
      return true;
    }
  });
} else {
  importScripts("vendor/lame/WasmMediaEncoder.min.js");
  const EVERY = 2; // secondes de son entre deux envois
  let enc = null, port = null, rate = 48000, paused = false, samples = 0, sent = 0, parts = [];

  const send = (more = {}) => {
    const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { data.set(p, at); at += p.length; }
    parts = [];
    sent = samples;
    postMessage({ data, t: samples / rate, ...more }, [data.buffer]);
  };
  const feed = (e) => {
    const pcm = e.data;
    if (!enc) return;
    let max = 0;
    for (let i = 0; i < pcm.length; i += 4) { const v = Math.abs(pcm[i]); if (v > max) max = v; }
    if (!paused) {
      try { const out = enc.encode([pcm]); if (out.length) parts.push(out.slice()); } catch (err) { enc = null; postMessage({ error: String((err && err.message) || err) }); return; }
      samples += pcm.length;
    }
    postMessage({ level: Math.min(1, max), t: samples / rate });
    if (samples - sent >= EVERY * rate) send();
  };
  onmessage = async ({ data: m }) => {
    try {
      if (m.start) {
        const wasm = await (await fetch("vendor/lame/mp3.wasm")).arrayBuffer();
        enc = await WasmMediaEncoder.createEncoder("audio/mpeg", wasm);
        rate = m.start.sampleRate;
        enc.configure({ sampleRate: rate, channels: 1, bitrate: m.start.bitrate, outputSampleRate: m.start.rate });
        port = m.start.port;
        port.onmessage = feed;
        postMessage({ ready: true });
      } else if ("pause" in m) {
        paused = m.pause;
        if (paused) send();
      } else if (m.end) {
        if (port) port.onmessage = null;
        if (enc) { const out = enc.finalize(); if (out.length) parts.push(out.slice()); }
        enc = null;
        send({ end: true });
      }
    } catch (err) { postMessage({ error: String((err && err.message) || err) }); }
  };
}
