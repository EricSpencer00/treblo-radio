import test from "node:test";
import assert from "node:assert/strict";
import { songRequest, songTitle, trebloClient } from "../web/treblo.js";
import { Station } from "../web/station.js";
import { cuePoints } from "../web/player.js";
import { lyricLines } from "../web/lyrics.js";

const base = { styles: ["yeat", "rap"], words: "auto", lyrics: "", prompt: "", exclude: [], excludeStrength: 2, length: "", variant: "", follow: "styles", strength: 2, ahead: 1, sleep: 0 };

test("one song per request, never a twin pair", () => {
  assert.equal(songRequest(base).num_songs, 1);
});

test("requests only use combinations Treblo accepts", () => {
  assert.equal(songRequest(base).prompt, "");
  const mine = songRequest({ ...base, words: "mine", lyrics: "la", prompt: "x" });
  assert.equal(mine.lyrics, "la");
  assert.ok(!("prompt" in mine));
  const none = songRequest({ ...base, words: "none", lyrics: "la" });
  assert.equal(none.instrumental, true);
  assert.ok(!("lyrics" in none));
  for (const follow of ["styles", "prompt"]) {
    const b = songRequest({ ...base, follow });
    assert.equal([b.style_scale, b.prompt_strength].filter((n) => n > 1).length, 1);
  }
  assert.deepEqual(songRequest({ ...base, length: "60-120" }).length_range, [60, 120]);
});

test("title is the hook", () => {
  assert.equal(songTitle("[Verse]\nOne line\n[Chorus]\nBig hook (hey)\nother\nBig hook"), "Big hook");
  assert.equal(songTitle(null), "Instrumental");
});

function rig(over = {}, saved = []) {
  const r = { t: 1e12, made: [], status: "GENERATING", plays: [], settings: { ...base, ...over } };
  const player = {
    time: 0, duration: NaN, resume() {}, pause() {}, fadeIn() {}, cue() {}, stop() {},
    fadeOut() { r.faded = true; }, measure: async () => ({ in: 0.5, out: 170 }),
    play(url, o) { r.plays.push([url, o]); this.time = o.at ?? 0; this.duration = url.includes("stream") ? Infinity : 180; },
  };
  const client = {
    generate: async (body, id) => { r.made.push(id); if (r.fail) throw r.fail; return { task_id: `t${r.made.length}` }; },
    song: async (id) => ({ status: r.status, alignment_status: "SUCCESS", lyrics: "hook\nhook", song_paths: r.status === "SUCCESS" ? [`cdn/${id}`] : null }),
  };
  let n = 0;
  r.player = player;
  r.station = new Station({ client, player, saved, settings: () => r.settings, now: () => r.t, uuid: () => `id${++n}` });
  return r;
}

test("streams the first song, keeps exactly one ahead, starts the next when it goes silent", async () => {
  const r = rig();
  await r.station.play();
  assert.equal(r.made.length, 1);
  r.status = "GENERATING_STREAMING_READY";
  await r.station.tick();
  assert.match(r.plays[0][0], /stream\/t1$/);
  assert.equal(r.made.length, 2);
  r.status = "SUCCESS";
  for (let i = 0; i < 5; i++) await r.station.tick();
  assert.equal(r.made.length, 2);
  r.player.time = 168;
  r.station.onTime();
  assert.equal(r.plays.length, 1);
  r.player.time = 169.9;
  r.station.onTime();
  assert.deepEqual(r.plays[1], ["cdn/t2", { fade: 0.2, at: 0.5 }]);
  await r.station.tick();
  assert.equal(r.made.length, 3);
});

test("paused radio makes nothing", async () => {
  const r = rig();
  await r.station.play();
  r.station.pause();
  r.station.queue = [];
  await r.station.tick();
  assert.equal(r.made.length, 1);
});

test("sleep timer stops the radio and skips songs nobody would hear", async () => {
  const r = rig({ sleep: 30 });
  r.status = "SUCCESS";
  await r.station.play();
  await r.station.tick();
  assert.equal(r.made.length, 2);
  r.station.queue = [];
  r.t += 28 * 60e3;
  await r.station.tick();
  assert.equal(r.made.length, 2);
  r.t += 115e3;
  r.station.onTime();
  assert.ok(r.faded);
  r.t += 10e3;
  r.station.onTime();
  assert.equal(r.station.on, false);
});

test("a network retry reuses its id; no credits stops making", async () => {
  const r = rig();
  r.fail = Object.assign(new Error("x"), { status: 0 });
  await r.station.play();
  r.t += 11e3;
  await r.station.tick();
  assert.deepEqual(r.made, ["id1", "id1"]);
  r.fail = Object.assign(new Error("Out"), { status: 402 });
  r.t += 11e3;
  await r.station.tick();
  r.t += 60e3;
  await r.station.tick();
  assert.equal(r.made.length, 3);
});

test("three failed songs stop the station", async () => {
  const r = rig();
  r.status = "FAILURE";
  await r.station.play();
  for (let i = 0; i < 10; i++) await r.station.tick();
  assert.equal(r.made.length, 3);
});

test("reopening plays leftover songs before making more", async () => {
  const r = rig({}, [{ task: "old", url: "cdn/old", made: 1e12, styles: [] }, { task: "gone", url: "cdn/gone", made: 0, styles: [] }]);
  await r.station.play();
  assert.equal(r.plays[0][0], "cdn/old");
  assert.equal(r.plays.length, 1);
});

test("played songs replay from Treblo without a new song", async () => {
  const r = rig();
  r.status = "SUCCESS";
  await r.station.play();
  await r.station.tick();
  await r.station.tick();
  await r.station.skip();
  assert.deepEqual(r.station.played.map((s) => s.task), ["t1"]);
  assert.ok(!("url" in r.station.played[0]));
  await r.station.tick();
  const made = r.made.length;
  await r.station.replay("t1");
  await r.station.tick();
  assert.equal(r.plays.at(-1)[0], "cdn/t1");
  assert.deepEqual(r.station.played.map((s) => s.task), ["t2"]);
  assert.equal(r.made.length, made);
});

test("errors are readable", async () => {
  const client = trebloClient(() => "k", async () => [402, '{"detail":"no"}']);
  await assert.rejects(client.credits(), { message: "Out of Treblo credits", status: 402 });
});

test("makes as many songs ahead as asked, and no more", async () => {
  const r = rig({ ahead: 4 });
  r.status = "SUCCESS";
  await r.station.play();
  for (let i = 0; i < 12; i++) await r.station.tick();
  assert.equal(r.station.queue.length, 4);
  assert.equal(r.made.length, 5);
  const last = r.station.queue[3].task;
  await r.station.jump(last);
  assert.equal(r.station.current.task, last);
});

const tone = (seconds, level) => Float32Array.from({ length: seconds * 1000 }, (_, i) => level(i / 1000) * (i % 2 ? 1 : -1));

test("fade-outs play in full; only silence is skipped", () => {
  const cue = cuePoints(tone(60, (t) => (t < 2 || t > 55 ? 0 : t < 40 ? 0.5 : 0.5 * (1 - (t - 40) / 15))), 1000);
  assert.ok(Math.abs(cue.in - 1.95) < 0.1 && cue.out > 54 && cue.out < 55.1, JSON.stringify(cue));
  assert.equal(cue.abrupt, false);
  assert.equal(cuePoints(tone(30, () => 0.5), 1000).abrupt, true);
});

test("a song that stops dead is faded out before the next starts", async () => {
  const r = rig();
  r.status = "SUCCESS";
  await r.station.play();
  for (let i = 0; i < 3; i++) await r.station.tick();
  r.station.current.cue = { in: 0, out: 170, abrupt: true };
  r.player.time = 160;
  r.station.onTime();
  assert.ok(!r.faded);
  r.player.time = 166.5;
  r.station.onTime();
  assert.ok(r.faded);
  assert.equal(r.plays.length, 1);
});

test("lyric lines take their times from the flat word list", () => {
  const words = [["[Verse]\nHey", 1], ["you", 1.5], ["Go", 3]].map(([word, start]) => ({ word, start, end: start + 0.2 }));
  const lines = lyricLines("[Verse]\nHey, you\n\nGo", words);
  assert.deepEqual(lines.map((l) => l.start), [1, 3]);
  assert.equal(lines[1].focus, 2.75);
  const quick = lyricLines("a b\nc", [["a", 1], ["b", 1.9], ["c", 2]].map(([word, start]) => ({ word, start, end: start })));
  assert.equal(quick[1].focus, 2);
  assert.equal(lyricLines("One", null)[0].start, undefined);
});
