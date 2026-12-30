import { songRequest, songTitle, streamUrl } from "./treblo.js";

const WEEK = 6.5 * 24 * 3600e3; // Treblo deletes songs after 7 days.
const SLEEP_FADE = 10;
const LEAD = 0.2;
const ENDING = 4;
const STREAMABLE = ["GENERATING_STREAMING_READY", "DECOMPRESSING", "SAVING", "SUCCESS"];
const TYPICAL = { start: 20e3, length: 150 };

// Keeps `ahead` songs made beyond the one playing, and only while the radio is on.
export class Station {
  constructor({ client, player, settings, saved = [], played = [], save = () => {}, onChange = () => {}, now = Date.now, uuid = () => crypto.randomUUID() }) {
    Object.assign(this, { client, player, settings, save, onChange, now, uuid });
    this.queue = saved.filter((s) => now() - s.made < WEEK);
    this.played = played.filter((s) => now() - s.made < WEEK);
    this.current = null;
    this.on = false;
    this.error = null;
    this.failures = 0;
    this.bought = 0;
  }

  // Songs stay on Treblo; only ids, titles and links are kept here.
  changed() {
    const keep = ({ task, title, styles, made, url, saved }) => ({ task, title, styles, made, url, saved });
    this.save([this.current, ...this.queue].filter(Boolean).map(keep), this.played);
    this.onChange();
  }

  setCurrent(song) {
    const past = this.current;
    this.current = song;
    if (past?.title) this.played.unshift({ task: past.task, title: past.title, styles: past.styles, made: past.made, saved: past.saved });
    this.played = this.played.filter((s, i, all) => s.task !== song?.task && all.findIndex((o) => o.task === s.task) === i);
  }

  async replay(task) {
    const song = this.played.find((s) => s.task === task);
    try {
      const url = await this.link(song);
      this.setCurrent({ ...song, url });
      this.player.play(url, { fade: this.on ? 0.6 : 0 });
      this.changed();
    } catch (e) {
      if (e.status === 404) this.played = this.played.filter((s) => s !== song);
      else this.error = { message: e.message, status: 0 };
      return this.changed();
    }
    return this.on ? this.tick() : this.play();
  }

  async link(song) { return song.url ?? (await this.client.song(song.task)).song_paths[0]; }

  jump(task) {
    const song = this.queue.find((s) => s.task === task);
    if (!isReady(song)) return;
    this.queue = [song, ...this.queue.filter((s) => s !== song)];
    this.next(0.6);
    return this.on ? this.tick() : this.play();
  }

  setSleep(minutes) { this.sleepAt = minutes && this.on ? this.now() + minutes * 60e3 : 0; }

  play() {
    this.on = true;
    this.retry();
    this.setSleep(this.settings().sleep);
    this.player.resume();
    this.player.fadeIn();
    if (this.current) this.current.ending = false;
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
    if (!this.next(0.6)) { this.player.stop(0.6); this.setCurrent(null); }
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
    if (!isReady(song)) return false;
    this.queue.shift();
    song.streaming = !song.url;
    this.setCurrent(song);
    this.player.play(song.url ?? streamUrl(song.task), { fade, at: song.url ? song.cue?.in : 0 });
    this.changed();
    return true;
  }

  // Seconds until the song goes silent, which is often before its file ends.
  remaining() {
    if (!this.current) return 0;
    const length = this.current.cue?.out ?? this.player.duration;
    return Number.isFinite(length) ? Math.max(0, length - this.player.time) : Infinity;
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
    if (left < 30 && this.queue[0]?.url) this.player.cue(this.queue[0].url);
    if (this.current?.cue?.abrupt && this.current.ending !== left <= ENDING) {
      if (left <= ENDING) this.player.fadeOut(left);
      else if (this.current.ending) this.player.fadeIn();
      this.current.ending = left <= ENDING;
    }
    if (this.current && left <= LEAD) this.next(LEAD);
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
      await Promise.all([this.current, ...this.queue].filter((s) => s && !s.complete).map((s) => this.poll(s)));
      if (this.on && !this.current) this.next(0);
      if (this.on && this.wantsSong()) await this.make();
    } finally { this.busy = false; }
  }

  wantsSong() {
    if (this.queue.length >= this.settings().ahead || this.now() < (this.retryAt ?? 0)) return false;
    if (this.error && this.error.status !== 0) return false;
    if (!this.sleepAt) return true;
    // Skip songs that would start after the sleep timer ends.
    const left = this.remaining();
    const booked = (left === Infinity ? TYPICAL.length : left) + this.queue.reduce((sum, s) => sum + (s.cue?.out ?? TYPICAL.length), 0);
    return this.now() + booked * 1e3 < this.sleepAt;
  }

  async make() {
    // The same id and body on a retry means Treblo never charges twice.
    this.request ??= { id: this.uuid(), body: songRequest(this.settings()) };
    const { id, body } = this.request;
    try {
      const { task_id } = await this.client.generate(body, id);
      this.request = null;
      this.error = null;
      this.bought += 1;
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
      const full = await this.client.song(song.task);
      if (full.status === "FAILURE") return this.drop(song, true);
      if (full.lyrics || full.status === "SUCCESS") {
        song.lyrics = full.lyrics ?? "";
        song.title = songTitle(full.lyrics);
      }
      song.ready = STREAMABLE.includes(full.status);
      if (full.status === "SUCCESS") {
        song.url = full.song_paths[0];
        song.words = full.word_aligned_lyrics;
        song.complete = Boolean(song.words) || full.alignment_status !== "REQUESTED";
        this.failures = 0;
        if (!song.measured) {
          song.measured = true;
          this.player.measure(song.url).then((cue) => { song.cue = cue; }, () => {});
        }
      }
      if (this.error?.status === 0) this.error = null;
    } catch (e) {
      if (e.status === 404) return this.drop(song);
      this.fail(e);
    }
    this.changed();
  }

  drop(song, failed) {
    this.queue = this.queue.filter((s) => s !== song);
    if (failed && ++this.failures >= 3) this.error = { message: "Treblo failed three songs in a row", status: "failed" };
    if (this.error?.status === "failed" && !this.current && !this.queue.length) this.pause();
    this.changed();
  }
}

export const isReady = (song) => Boolean(song && (song.url || song.ready));
export const secondsUntilReady = (song, now) => Math.max(0, Math.ceil((song.made + TYPICAL.start - now) / 1e3));
