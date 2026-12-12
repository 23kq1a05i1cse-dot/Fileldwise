class FieldwiseSarvamPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sampleStep = sampleRate / 16000;
    this.position = 0;
    this.pendingSamples = new Int16Array(1600);
    this.pendingCount = 0;
    this.port.onmessage = (event) => {
      if (event.data?.type === "flush") {
        this.flushPendingSamples();
        this.port.postMessage({ type: "flushed" });
      }
    };
  }

  flushPendingSamples() {
    if (!this.pendingCount) return;
    const chunk = this.pendingSamples.slice(0, this.pendingCount);
    this.port.postMessage(
      { type: "audio", buffer: chunk.buffer },
      [chunk.buffer]
    );
    this.pendingSamples = new Int16Array(1600);
    this.pendingCount = 0;
  }

  process(inputs, outputs) {
    for (const output of outputs) {
      for (const channel of output) channel.fill(0);
    }

    const input = inputs[0]?.[0];
    if (!input) return true;

    while (this.position < input.length) {
      const lower = Math.floor(this.position);
      const upper = Math.min(lower + 1, input.length - 1);
      const fraction = this.position - lower;
      const sample = input[lower] * (1 - fraction) + input[upper] * fraction;
      const normalized = Math.max(-1, Math.min(1, sample));
      this.pendingSamples[this.pendingCount] = Math.round(
        normalized < 0 ? normalized * 0x8000 : normalized * 0x7fff
      );
      this.pendingCount += 1;
      if (this.pendingCount === this.pendingSamples.length) {
        this.flushPendingSamples();
      }
      this.position += this.sampleStep;
    }
    this.position -= input.length;
    return true;
  }
}

registerProcessor("fieldwise-sarvam-pcm", FieldwiseSarvamPcmProcessor);
