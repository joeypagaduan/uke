// Detects strum / pluck attacks on the audio thread, timestamped in AudioContext time.
class OnsetProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.fast = 0;
    this.slow = 0;
    this.prevSample = 0;
    this.lastOnset = -1;
    this.ratio = 2.5;
    this.floor = 2e-6;
    this.minGap = 0.06;
    this.levelAcc = 0;
    this.levelN = 0;
    this.started = -1; // first block time; the envelopes need a moment to learn the noise floor
    this.port.onmessage = (e) => {
      const { sensitivity } = e.data; // 1 (deaf) .. 10 (twitchy)
      if (sensitivity) {
        this.ratio = 4.2 - sensitivity * 0.3;
        this.floor = 2e-5 * Math.pow(0.55, sensitivity);
      }
    };
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    // First difference emphasises the attack transient over sustained ringing.
    let e = 0;
    let raw = 0;
    for (let i = 0; i < ch.length; i++) {
      const d = ch[i] - this.prevSample;
      this.prevSample = ch[i];
      e += d * d;
      raw += ch[i] * ch[i];
    }
    e /= ch.length;
    const blockSec = ch.length / sampleRate;
    this.fast += (e - this.fast) * Math.min(1, blockSec / 0.008);
    const slowPrev = this.slow;
    this.slow += (e - this.slow) * Math.min(1, blockSec / 0.15);

    if (this.started < 0) this.started = currentTime;
    if (
      currentTime - this.started > 0.25 &&
      this.fast > this.floor &&
      this.fast > slowPrev * this.ratio &&
      currentTime - this.lastOnset > this.minGap
    ) {
      this.lastOnset = currentTime;
      this.port.postMessage({ type: 'onset', time: currentTime, strength: this.fast });
    }

    this.levelAcc += raw / ch.length;
    this.levelN++;
    if (this.levelN >= 16) {
      this.port.postMessage({ type: 'level', rms: Math.sqrt(this.levelAcc / this.levelN) });
      this.levelAcc = 0;
      this.levelN = 0;
    }
    return true;
  }
}

registerProcessor('onset-processor', OnsetProcessor);
