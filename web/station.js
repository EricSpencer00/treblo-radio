import { songRequest, songTitle, streamUrl } from "./treblo.js";

const WEEK = 6.5 * 24 * 3600e3; // Treblo deletes songs after 7 days.
const SLEEP_FADE = 10;

// Keeps one song ahead of the one playing, and only while the radio is on.
export class Station {
  constructor({ client, player, settings, saved = [], played = [], save = () => {}, onChange = () => {}, now = Date.now, uuid = () => crypto.randomUUID() }) {
    Object.assign(this, { client, player, settings, save, onChange, now, uuid });
    this.queue = saved.filter((s) => now() - s.made < WEEK);
    this.played = played.filter((s) => now() - s.made < WEEK);
    this.current = null;
    this.on = false;
    this.error = null;
    this.failures = 0;
  }

  changed() {
    this.save([this.current, ...this.queue].filter(Boolean), this.played);
    this.onChange();
  }

  // Played songs stay on Treblo; only the id and title are kept here.
  setCurrent(song) {
    const past = this.current;
    this.current = song;
    if (past?.title) this.played.unshift({ task: past.task, title: past.title, styles: past.styles, made: past.made });
    this.played = this.played.filter((s, i, all) => s.task !== song?.task && all.findIndex((o) => o.task === s.task) === i);
  }

  async replay(task) {
    const song = this.played.find((s) => s.task === task);
    try {
      const url = (await this.client.song(task)).song_paths[0];
      this.setCurrent({ ...song, url });
      this.player.play(url, { fade: this.on ? 1 : 0 });
      this.changed();
    } catch (e) {
      if (e.status === 404) this.played = this.played.filter((s) => s !== song);
      else this.error = { message: e.message, status: 0 };
      return this.changed();
    }
    if (!this.on) return this.play();
  }

  setSleep(minutes) { this.sleepAt = minutes && this.on ? this.now() + minutes * 60e3 : 0; }

  play() {
    this.on = true;
    this.retry();
    this.setSleep(this.settings().sleep);
    this.player.resume();
    this.player.fadeIn();
    // A stream dies 150 seconds after its song finishes, so resume from the file.
    if (this.current?.streaming && this.current.url) this.switchToFile();
    this.changed();
    return this.tick();
  }

  pause() {
    this.on = false;
    this.sleepAt = 0;
    this.player.pause();
    this.changed();
  }

  retry() { this.error = null; this.failures = 0; this.retryAt = 0; }

  skip() {
    if (!this.on || !this.current) return;
    if (!this.next(1)) { this.player.stop(1); this.setCurrent(null); }
    this.changed();
    return this.tick();
  }

  switchToFile() {
    const at = this.player.time;
    this.current.streaming = false;
    this.player.play(this.current.url, { at });
  }

  next(fade) {
    const song = this.queue[0];
    if (!song || !(song.url || song.ready)) return false;
    this.queue.shift();
    song.streaming = !song.url;
    this.setCurrent(song);
    this.player.play(song.url ?? streamUrl(song.task), { fade });
    this.changed();
    return true;
  }

  remaining() {
    if (!this.current) return 0;
    const length = Number.isFinite(this.player.duration) ? this.player.duration : this.current.duration;
    return length ? Math.max(0, length - this.player.time) : Infinity;
  }

  onTime() {
    if (!this.on) return;
    if (this.sleepAt && this.now() >= this.sleepAt - SLEEP_FADE * 1e3) {
      if (!this.fading) { this.fading = true; this.player.fadeOut(SLEEP_FADE); }
      if (this.now() >= this.sleepAt) { this.fading = false; this.pause(); }
      return;
    }
    if (this.fading) { this.fading = false; this.player.fadeIn(); }
    const left = this.remaining();
    const { crossfade } = this.settings();
    if (left < 30 && this.queue[0]?.url) this.player.cue(this.queue[0].url);
    if (crossfade && left <= crossfade) this.next(left);
  }

  onEnd() {
    if (!this.next(0)) this.setCurrent(null);
    this.changed();
    return this.tick();
  }

  onError() {
    if (this.current?.streaming && this.current.url) return this.switchToFile();
    return this.onEnd();
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      this.onTime();
      if (!this.on) return;
      for (const song of [this.current, ...this.queue]) if (song && !song.url) await this.poll(song);
      if (this.on && !this.current) this.next(0);
      if (this.on && this.wantsSong()) await this.make();
    } finally { this.busy = false; }
  }

  wantsSong() {
    if (this.queue.length || this.now() < (this.retryAt ?? 0)) return false;
    if (this.error && this.error.status !== 0) return false;
    const left = this.remaining();
    // Skip songs that would start after the sleep timer ends.
    return !this.sleepAt || this.now() + (left === Infinity ? 120 : left) * 1e3 < this.sleepAt;
  }

  async make() {
    // The same id and body on a retry means Treblo never charges twice.
    this.request ??= { id: this.uuid(), body: songRequest(this.settings()) };
    const { id, body } = this.request;
    try {
      const { task_id } = await this.client.generate(body, id);
      this.request = null;
      this.error = null;
      this.queue.push({ task: task_id, made: this.now(), styles: body.tags ?? [] });
    } catch (e) { this.fail(e); }
    this.changed();
  }

  fail(e) {
    const transient = e.status === 0 || e.status === 429 || e.status >= 500;
    if (transient) this.retryAt = this.now() + 10e3;
    else this.request = null;
    this.error = { message: e.message, status: transient ? 0 : e.status ?? "failed" };
    if (!transient && !this.current && !this.queue.length) this.pause();
  }

  async poll(song) {
    try {
      const status = await this.client.status(song.task);
      if (status === "GENERATING_STREAMING_READY" || status === "DECOMPRESSING" || status === "SAVING") song.ready = true;
      if (status === "FAILURE") return this.drop(song, true);
      if (status !== "SUCCESS" && !(song.ready && !song.title)) return;
      const full = await this.client.song(song.task);
      if (full.lyrics || status === "SUCCESS") song.title = songTitle(full.lyrics);
      if (status === "SUCCESS") {
        song.url = full.song_paths[0];
        this.failures = 0;
        if (song === this.current) song.duration = await this.player.measure?.(song.url);
      }
      if (this.error?.status === 0) this.error = null;
      this.changed();
    } catch (e) {
      if (e.status === 404) this.drop(song);
      else if (e.status === 0) this.error = { message: e.message, status: 0 };
      else this.fail(e);
      this.changed();
    }
  }

  drop(song, failed) {
    this.queue = this.queue.filter((s) => s !== song);
    if (failed && ++this.failures >= 3) this.error = { message: "Treblo failed three songs in a row", status: "failed" };
    if (this.error?.status === "failed" && !this.current && !this.queue.length) this.pause();
    this.changed();
  }
}
