// Hands-free voice mode: hands the mic's sound to the page (src/scripts/ears.ts) in 20 ms pieces.
// A file of its own because the page's security policy (src/middleware.ts) only runs scripts from this app.
registerProcessor('ears', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(Math.round(sampleRate * 0.02)); this.n = 0; }
  process([[x]]) {
    if (x) for (const v of x) { this.b[this.n++] = v; if (this.n === this.b.length) { this.port.postMessage(this.b.slice()); this.n = 0; } }
    return true;
  }
});
