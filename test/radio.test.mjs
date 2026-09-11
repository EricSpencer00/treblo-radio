import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parsePlaylistText } from "../src/providers/playlist.mjs";
import { createStore } from "../src/store.mjs";
import { buildGenerationTags, buildOriginalPrompt, loadManualArtists, prepareRadio, runRadioCycle } from "../src/radio.mjs";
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
  const verifier = { findExactArticle: async (name) => name === "Yeat"
    ? { title: name, pageId: 1, url: "https://en.wikipedia.org/wiki/Yeat" }
    : null };
  const result = await loadManualArtists({ store, verifier, input: "Yeat\nNot An Artist" });
  assert.deepEqual(result.state.eligibleArtists.map((artist) => artist.name), ["Yeat"]);
  assert.equal(result.state.playlist[0].title, "Yeat radio seed");
  assert.equal(result.state.source, "Manual artist list");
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
