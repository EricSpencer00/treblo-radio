import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parsePlaylistText } from "../src/providers/playlist.mjs";
import { createStore } from "../src/store.mjs";
import { addManualArtist, buildGenerationTags, buildOriginalPrompt, loadManualArtists, markSongPlayed, prepareRadio, removeArtist, runRadioCycle } from "../src/radio.mjs";
import { TrebloClient } from "../src/treblo.mjs";

test("parses Spotify-like JSON exports", () => {
  const tracks = parsePlaylistText(JSON.stringify({ items: [{ track: { id: "1", name: "The Boxer", artists: [{ name: "Simon & Garfunkel" }] } }] }), { filename: "export.json", provider: "spotify" });
  assert.deepEqual(tracks[0], {
    id: "1",
    artist: "Simon & Garfunkel",
    title: "The Boxer",
    album: "",
    source: "spotify",
    sourceUrl: "",
  });
});

test("parses M3U artist/title metadata", () => {
  const tracks = parsePlaylistText("#EXTM3U\n#EXTINF:200,Simon & Garfunkel - The Boxer\nhttps://example.test/boxer.mp3", { filename: "radio.m3u" });
  assert.equal(tracks[0].artist, "Simon & Garfunkel");
  assert.equal(tracks[0].title, "The Boxer");
  assert.equal(tracks[0].sourceUrl, "https://example.test/boxer.mp3");
});

test("enforces one artist tag plus exactly two style tags", () => {
  assert.deepEqual(buildGenerationTags("Simon & Garfunkel", ["folk", "warm"]), ["Simon & Garfunkel", "folk", "warm"]);
  assert.throws(() => buildGenerationTags("Artist", ["only-one"]), /exactly two/);
});

test("generation prompt requests original lyrics", () => {
  const prompt = buildOriginalPrompt({ title: "The Boxer" });
  assert.match(prompt, /wholly original/);
  assert.match(prompt, /do not quote/);
});

test("Treblo client reads the app config names", () => {
  const client = new TrebloClient({ trebloApiKey: "test-key", trebloBaseUrl: "https://example.test/v1" });
  assert.equal(client.hasKey, true);
  assert.equal(client.baseUrl, "https://example.test/v1");
});

test("dry-run worker fills a queue without an API key", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = {
    findExactArticle: async (name) => name === "Simon & Garfunkel"
      ? { title: name, pageId: 1, url: "https://en.wikipedia.org/wiki/Simon_%26_Garfunkel" }
      : null,
  };
  await prepareRadio({
    store,
    verifier,
    source: "fixture",
    tracks: [{ id: "1", artist: "Simon & Garfunkel", title: "The Boxer", source: "upload" }],
  });
  const result = await runRadioCycle({ store, treblo: { hasKey: false }, styleTags: ["folk", "warm"], queueTarget: 2 });
  assert.equal(result.ready, 2);
  assert.equal(store.load().jobs.every((job) => job.status === "PLANNED"), true);
  assert.deepEqual(store.load().jobs[0].tags, ["Simon & Garfunkel", "folk", "warm"]);
});

test("manual artist lists are capped at 100 unique names", async () => {
  const { parseArtistList } = await import("../src/radio.mjs");
  assert.deepEqual(parseArtistList("Simon & Garfunkel, Simon & Garfunkel"), ["Simon & Garfunkel"]);
  assert.throws(() => parseArtistList(Array.from({ length: 101 }, (_, index) => `Artist ${index}`).join("\n")), /100 artists/);
});

test("manual eligible artists can become a radio source", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = { findExactArticle: async (name) => name.toLowerCase() === "yeat"
    ? { title: name, pageId: 1, url: "https://en.wikipedia.org/wiki/Yeat" }
    : null };
  const result = await loadManualArtists({ store, verifier, input: "Yeat\nNot An Artist" });
  assert.deepEqual(result.state.eligibleArtists.map((artist) => artist.name), ["Yeat"]);
  assert.equal(result.state.playlist[0].title, "Yeat radio seed");
  assert.equal(result.state.source, "Manual artist list");
});

test("manual artist entry verifies and appends one radio source", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = { findExactArticle: async (name) => name.toLowerCase() === "yeat"
    ? { title: "Yeat", pageId: 1, url: "https://en.wikipedia.org/wiki/Yeat" }
    : null };
  const result = await addManualArtist({ store, verifier, input: "yeat" });
  assert.equal(result.added, true);
  assert.equal(result.artist.name, "Yeat");
  assert.equal(store.load().playlist.length, 1);
});

test("artists can be removed from the active radio", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = { findExactArticle: async (name) => ({ title: name, pageId: name, url: "https://example.test" }) };
  await prepareRadio({ store, verifier, source: "fixture", tracks: [{ artist: "Yeat", title: "seed" }, { artist: "Other", title: "seed" }] });
  const result = removeArtist({ store, name: "yeat" });
  assert.equal(result.removed, true);
  assert.deepEqual(store.load().eligibleArtists.map((artist) => artist.name), ["Other"]);
  assert.deepEqual(store.load().playlist.map((track) => track.artist), ["Other"]);
});

test("removing an artist also removes their generated songs", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = { findExactArticle: async (name) => ({ title: name, pageId: name, url: "https://example.test" }) };
  await prepareRadio({ store, verifier, source: "fixture", tracks: [{ artist: "Yeat", title: "seed" }, { artist: "Other", title: "seed" }] });
  const state = store.load();
  state.jobs = [
    { id: "yeat-song", artist: "Yeat", sourceTrack: { artist: "Yeat" }, status: "SUCCESS", audioUrl: "https://cdn.example/yeat.mp3" },
    { id: "other-song", artist: "Other", sourceTrack: { artist: "Other" }, status: "SUCCESS", audioUrl: "https://cdn.example/other.mp3" },
  ];
  store.save(state);
  removeArtist({ store, name: "YEAT" });
  assert.deepEqual(store.load().jobs.map((job) => job.id), ["other-song"]);
});

test("played songs leave the active radio queue", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const state = store.load();
  state.jobs = [{ id: "song-1", status: "SUCCESS", audioUrl: "https://cdn.example/one.mp3" }];
  store.save(state);
  const result = markSongPlayed({ store, jobId: "song-1" });
  assert.ok(result.job.playedAt);
});

test("a Treblo artist denial skips that artist and advances", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = { findExactArticle: async (name) => ({ title: name, pageId: name, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(name)}` }) };
  await prepareRadio({
    store,
    verifier,
    source: "fixture",
    tracks: [
      { id: "a", artist: "Artist A", title: "First", source: "upload" },
      { id: "b", artist: "Artist B", title: "Second", source: "upload" },
    ],
  });
  const treblo = {
    hasKey: true,
    createGeneration: async ({ tags }) => {
      if (tags[0] === "Artist A") {
        const error = new Error("400 Bad Request: artist tag not allowed");
        error.status = 400;
        throw error;
      }
      return { task_id: "task-b" };
    },
    waitForCompletion: async () => ({ song_paths: ["https://cdn.example/song.mp3"], lyrics: "new words" }),
  };
  const result = await runRadioCycle({ store, treblo, styleTags: ["folk", "warm"], queueTarget: 1 });
  assert.equal(result.ready, 1);
  assert.equal(store.load().deniedArtists[0], "Artist A");
  assert.equal(store.load().jobs.some((job) => job.status === "SKIPPED"), true);
  assert.equal(store.load().jobs.some((job) => job.artist === "Artist B" && job.status === "SUCCESS"), true);
});

test("one Treblo generation adds every returned song to the queue", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = { findExactArticle: async (name) => ({ title: name, pageId: name, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(name)}` }) };
  await prepareRadio({
    store,
    verifier,
    source: "fixture",
    tracks: [{ id: "a", artist: "Artist A", title: "First", source: "upload" }],
  });
  const treblo = {
    hasKey: true,
    createGeneration: async () => ({ task_id: "task-a" }),
    waitForCompletion: async () => ({
      song_paths: ["https://cdn.example/one.mp3", "https://cdn.example/two.mp3"],
      lyrics: ["first lyrics", "second lyrics"],
    }),
  };
  const result = await runRadioCycle({ store, treblo, styleTags: ["folk", "warm"], queueTarget: 2 });
  const jobs = store.load().jobs;
  assert.equal(result.created, 1);
  assert.equal(result.ready, 2);
  assert.deepEqual(jobs.map((job) => job.audioUrl).sort(), ["https://cdn.example/one.mp3", "https://cdn.example/two.mp3"]);
  assert.equal(jobs.find((job) => job.audioUrl.endsWith("two.mp3")).parentJobId !== undefined, true);
});

test("an invalid audio result does not count as a ready song", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "treblo-radio-"));
  const store = createStore(dataDir);
  const verifier = { findExactArticle: async (name) => ({ title: name, pageId: name, url: "https://example.test" }) };
  await prepareRadio({ store, verifier, source: "fixture", tracks: [{ artist: "Artist A", title: "First" }] });
  const treblo = {
    hasKey: true,
    createGeneration: async () => ({ task_id: "task-a" }),
    waitForCompletion: async () => ({ song_paths: ["", null] }),
  };
  const result = await runRadioCycle({ store, treblo, styleTags: ["folk", "warm"], queueTarget: 1 });
  assert.equal(result.ready, 0);
  assert.equal(store.load().jobs.some((job) => job.status === "FAILURE"), true);
});
