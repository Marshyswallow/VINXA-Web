// Converteix l'àudio del micròfon (Float32, qualsevol sample rate) en frames
// PCM16 mono a 16 kHz, el format que espera AssemblyAI streaming.
class Pcm16Processor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.targetRate = opts.targetSampleRate || 16000;
    this.frameSamples = opts.frameSamples || 1600; // 100 ms a 16 kHz
    this.step = sampleRate / this.targetRate;
    this.prev = 0;
    this.pos = 0;
    this.out = new Int16Array(this.frameSamples);
    this.write = 0;
  }

  push(sample) {
    const clamped = Math.max(-1, Math.min(1, sample));
    this.out[this.write++] =
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    if (this.write >= this.frameSamples) {
      const frame = this.out;
      this.port.postMessage(frame.buffer, [frame.buffer]);
      this.out = new Int16Array(this.frameSamples);
      this.write = 0;
    }
  }

  process(inputs) {
    const input = inputs[0];
    const channel = input && input[0];
    if (!channel || channel.length === 0) return true;

    const length = channel.length;
    let pos = this.pos;
    while (pos < length) {
      const index = Math.floor(pos);
      const frac = pos - index;
      const a = index === 0 ? this.prev : channel[index - 1];
      const b = channel[index];
      this.push(a + (b - a) * frac);
      pos += this.step;
    }

    this.pos = pos - length;
    this.prev = channel[length - 1];
    return true;
  }
}

registerProcessor("pcm16", Pcm16Processor);
