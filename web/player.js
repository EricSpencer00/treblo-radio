const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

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
    setInterval(() => this.mix(), 40);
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

  // A stream has no length, so read it from the finished file.
  measure(url) {
    return new Promise((resolve) => {
      const audio = new Audio();
      audio.preload = "metadata";
      audio.onloadedmetadata = () => resolve(audio.duration);
      audio.onerror = () => resolve(undefined);
      audio.src = url;
    });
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
      this.fade(next, 1, at ? 0.2 : Math.min(fade, 1.5));
      this.fade(old, 0, fade, true);
    }, { once: true });
    next.audio.play().catch(() => {});
  }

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
