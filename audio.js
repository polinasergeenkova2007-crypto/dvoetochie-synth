'use strict';

class SynthEngine {
  constructor() {
    this.context = new AudioContext();
    this.master = this.context.createGain();
    const compressor = this.context.createDynamicsCompressor();
    this.master.connect(compressor).connect(this.context.destination);
    this.notes = new Map();
    this.voices = [this.createVoice(0), this.createVoice(1)];
  }

  createVoice(index) {
    const context = this.context;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = index === 0 ? 1.8 : 2.7;
    const delay = context.createDelay(1);
    const feedback = context.createGain();
    const wet = context.createGain();
    const pan = context.createStereoPanner();
    const level = context.createGain();
    feedback.gain.value = index === 0 ? 0.24 : 0.37;
    filter.connect(pan);
    filter.connect(delay).connect(wet).connect(pan);
    delay.connect(feedback).connect(delay);
    pan.connect(level).connect(this.master);
    return {filter, delay, wet, pan, level};
  }

  setMaster(volume) {
    this.master.gain.setTargetAtTime(volume * 0.85, this.context.currentTime, 0.015);
  }

  setVoice(index, state) {
    const {filter, wet, pan, level} = this.voices[index];
    const now = this.context.currentTime;
    filter.frequency.setTargetAtTime(state.cutoff, now, 0.035);
    wet.gain.setTargetAtTime(state.echo * 0.65, now, 0.035);
    pan.pan.setTargetAtTime(state.pan, now, 0.035);
    level.gain.setTargetAtTime(state.muted ? 0 : 1, now, 0.015);
  }

  schedule(index, midi, time, secondsPerBeat, accented) {
    const context = this.context;
    const voice = this.voices[index];
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const duration = secondsPerBeat * (index === 0 ? 0.38 : 0.68);
    oscillator.type = index === 0 ? 'sawtooth' : 'triangle';
    oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    const peak = (index === 0 ? 0.22 : 0.28) * (accented ? 1 : 0.69);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(peak, time + 0.014);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    voice.delay.delayTime.setTargetAtTime(secondsPerBeat * (index === 0 ? 0.5 : 0.75), time, 0.03);
    oscillator.connect(envelope).connect(voice.filter);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
      this.notes.delete(oscillator);
    };
    this.notes.set(oscillator, envelope);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.01);
  }

  stop() {
    const now = this.context.currentTime;
    for (const [oscillator, envelope] of this.notes) {
      envelope.gain.cancelScheduledValues(now);
      envelope.gain.setTargetAtTime(0.0001, now, 0.008);
      oscillator.stop(now + 0.025);
    }
    for (const {delay} of this.voices) {
      delay.delayTime.cancelScheduledValues(now);
    }
  }
}
