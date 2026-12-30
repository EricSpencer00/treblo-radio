const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

// Trims quiet heads and tails, measured against the song's own loudness.
export function cuePoints(samples, rate) {
  const step = Math.round(rate / 20);
  const levels = [];
  for (let i = 0; i + step <= samples.length; i += step) {
    let sum = 0;
    for (let j = i; j < i + step; j++) sum += samples[j] * samples[j];
    levels.push(Math.sqrt(sum / step));
  }
  const loud = levels.toSorted((x, y) => x - y)[Math.floor(levels.length * 0.75)];
  const length = samples.length / rate;
  const first = levels.findIndex((l) => l > loud * 0.15) / 20;
  const last = (levels.findLastIndex((l) => l > loud * 0.25) + 1) / 20;
  return { in: Math.min(8, Math.max(0, first - 0.05)), out: Math.max(length - 15, last) };
}

// Two decks with plain element volume. Web Audio plays Treblo's live streams silently in WebKit.
export class Player {
  constructor({ onTime, onEnd, onError }) {
    this.volume = 1;
    this.live = 0;
    this.decks = [0, 1].map((index) => {
      const audio = new Audio();
      const deck = { audio, level: 0, fade: null };
      const when = (fn) => () => { if (this.live === index && this.loaded) fn(); };
      // Audio events keep fades moving when a hidden window slows its timers.
      audio.addEventListener("timeupdate", () => this.mix());
      audio.addEventListener("timeupdate", when(onTime));
      audio.addEventListener("ended", when(() => { this.loaded = false; onEnd(); }));
      audio.addEventListener("error", when(() => { this.loaded = false; onError(); }));
      return deck;
    });
    setInterval(() => { this.mix(); if (this.loaded) onTime(); }, 50);
  }

  // Safari lets an element play later only if it first played inside a click.
  unlock() {
    for (const { audio } of this.decks) if (!audio.src) {
      audio.src = SILENCE;
      audio.play().catch(() => {});
    }
  }

  setVolume(v) { this.volume = v; this.apply(); }
  apply() { for (const { audio, level } of this.decks) audio.volume = this.volume * level; }

  mix() {
    const now = performance.now();
    for (const deck of this.decks) {
      if (!deck.fade) continue;
      const { from, to, start, ms, stop } = deck.fade;
      const x = ms ? Math.min(1, (now - start) / ms) : 1;
      // Equal power: the overlap stays at one loudness.
      deck.level = Math.sqrt(from * from + (to * to - from * from) * x);
      if (x === 1) {
        deck.fade = null;
        if (stop) deck.audio.pause();
      }
    }
    this.apply();
  }

  fade(deck, to, seconds, stop) {
    deck.fade = { from: deck.level, to, start: performance.now(), ms: seconds * 1000, stop };
    this.mix();
  }

  get deck() { return this.decks[this.live]; }
  get time() { return this.loaded ? this.deck.audio.currentTime : 0; }
  get duration() { return this.loaded ? this.deck.audio.duration : NaN; }

  // Decoded in memory only, to find where the music starts and ends.
  async measure(url) {
    const bytes = await (await fetch(url)).arrayBuffer();
    const audio = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(bytes);
    return cuePoints(audio.getChannelData(0), audio.sampleRate);
  }

  cue(url) {
    const { audio, fade } = this.decks[1 - this.live];
    if (audio.src === url || fade) return;
    audio.preload = "auto";
    audio.src = url;
  }

  play(url, { fade = 0, at = 0 } = {}) {
    const old = this.deck;
    this.live = 1 - this.live;
    this.loaded = true;
    const next = this.deck;
    if (next.audio.src !== url || next.audio.error) next.audio.src = url;
    if (at) next.audio.currentTime = at;
    this.fade(next, 0, 0);
    next.audio.addEventListener("playing", () => {
      if (this.deck !== next) return;
      this.fade(next, 1, 0.1);
      this.fade(old, 0, fade, true);
    }, { once: true });
    next.audio.play().catch(() => {});
  }

  seek(time) { if (this.loaded) this.deck.audio.currentTime = time; }

  pause() { for (const { audio } of this.decks) audio.pause(); }
  resume() { if (this.loaded) this.deck.audio.play().catch(() => {}); }
  fadeOut(seconds) { if (this.loaded) this.fade(this.deck, 0, seconds); }
  fadeIn() { if (this.loaded) this.fade(this.deck, 1, 0.5); }

  stop(seconds = 0) {
    if (!this.loaded) return;
    this.loaded = false;
    this.fade(this.deck, 0, seconds, true);
  }
}
