import { assertStyleTags } from "./config.mjs";
import { verifyArtists } from "./wikipedia.mjs";

export function buildGenerationTags(artist, styleTags) {
  return [artist, ...assertStyleTags(styleTags)];
}

export function buildOriginalPrompt(track) {
  return [
    "Create a wholly original radio song inspired by the listener's playlist metadata.",
    `The reference track is titled \"${track.title}\".`,
    "Use the supplied artist tag as metadata only; do not imitate a living performer.",
    "Write original lyrics and do not quote, interpolate, or reproduce any existing song lyrics.",
  ].join(" ");
}

function uniqueArtists(tracks) {
  return [...new Set(tracks.map((track) => track.artist).filter(Boolean))];
}

export function parseArtistList(input) {
  const artists = [...new Set(String(input ?? "")
    .split(/[\r\n,]+/)
    .map((artist) => artist.trim())
    .filter(Boolean))];
  if (!artists.length) throw new Error("Enter at least one artist.");
  if (artists.length > 100) throw new Error("Enter no more than 100 artists at a time.");
  return artists;
}

export async function checkManualArtists({ verifier, input }) {
  const artists = parseArtistList(input);
  const result = await verifyArtists(artists, verifier);
  return { artists, ...result };
}

export async function loadManualArtists({ store, verifier, input }) {
  const result = await checkManualArtists({ verifier, input });
  const tracks = result.eligibleArtists.map((artist, index) => ({
    id: `manual_${index + 1}`,
    artist: artist.name,
    title: `${artist.name} radio seed`,
    album: "",
    source: "manual artist list",
    sourceUrl: "",
  }));
  if (!tracks.length) throw new Error("No artists passed the strict Wikipedia filter.");
  const state = await prepareRadio({ store, verifier, tracks, source: "Manual artist list" });
  return { state, ...result };
}

export async function prepareRadio({ store, verifier, tracks, source }) {
  if (!tracks.length) throw new Error("The playlist did not contain any artist/title pairs.");
  const { eligibleArtists, rejectedArtists } = await verifyArtists(uniqueArtists(tracks), verifier);
  const state = store.load();
  state.importedAt = new Date().toISOString();
  state.source = source;
  state.playlist = tracks;
  state.eligibleArtists = eligibleArtists;
  state.rejectedArtists = rejectedArtists;
  state.deniedArtists = [];
  state.jobs = [];
  state.cursor = 0;
  state.lastError = null;
  store.save(state);
  return state;
}

function findEligibleArtist(state, name) {
  if (state.deniedArtists.includes(name)) return null;
  return state.eligibleArtists.find((artist) => artist.name === name);
}

function isArtistRejection(error) {
  const message = String(error?.message ?? "").toLowerCase();
  if (error?.status === 403 && /artist|tag|not allowed|unsupported|policy/.test(message)) return true;
  return /\b(artist|tag|tags)\b/.test(message)
    && /den(y|ied)|block(ed)?|reject(ed)?|invalid|unsupported|not allowed/.test(message);
}

function readyJobs(state) {
  return state.jobs.filter((job) => ["SUCCESS", "PLANNED", "SUBMITTED"].includes(job.status));
}

export async function runRadioCycle({ store, treblo, styleTags, queueTarget }) {
  assertStyleTags(styleTags);
  const state = store.load();
  if (!state.playlist.length) throw new Error("Import a playlist before running the radio worker.");
  if (!state.eligibleArtists.length) throw new Error("No playlist artists passed the strict Wikipedia filter.");

  let ready = readyJobs(state).length;
  let attempts = 0;
  const maxAttempts = Math.max(state.playlist.length * 2, queueTarget * 4);
  while (ready < queueTarget && attempts < maxAttempts) {
    attempts += 1;
    const track = state.playlist[state.cursor % state.playlist.length];
    state.cursor = (state.cursor + 1) % state.playlist.length;
    const artist = findEligibleArtist(state, track.artist);
    if (!artist) continue;

    const job = {
      id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      sourceTrack: track,
      artist: artist.name,
      tags: buildGenerationTags(artist.wikipedia.title, styleTags),
      prompt: buildOriginalPrompt(track),
      status: treblo.hasKey ? "QUEUED" : "PLANNED",
      taskId: null,
      audioUrl: null,
      lyrics: null,
      statusHistory: [],
    };
    state.jobs.unshift(job);
    store.save(state);

    if (!treblo.hasKey) {
      job.note = "Dry plan only: set TREBLO_API_KEY to submit this generation.";
      ready += 1;
      store.save(state);
      continue;
    }

    try {
      const created = await treblo.createGeneration({ tags: job.tags, prompt: job.prompt });
      job.taskId = created.task_id;
      job.status = "RECEIVED";
      store.save(state);
      const result = await treblo.waitForCompletion(job.taskId, (status) => {
        job.status = status;
        job.statusHistory.push({ status, at: new Date().toISOString() });
        store.save(state);
      });
      job.status = "SUCCESS";
      job.audioUrl = result.song_paths?.[0] ?? result.audio_url ?? null;
      job.lyrics = result.lyrics ?? result.song_lyrics ?? null;
      job.result = result;
      ready += 1;
      store.save(state);
    } catch (error) {
      if (isArtistRejection(error)) {
        job.status = "SKIPPED";
        job.skipReason = "Treblo rejected this artist tag; moving to the next eligible artist.";
        state.deniedArtists = [...new Set([...state.deniedArtists, artist.name])];
      } else {
        job.status = "FAILURE";
      }
      job.error = error.message;
      state.lastError = error.message;
      store.save(state);
    }
  }
  state.lastRunAt = new Date().toISOString();
  store.save(state);
  return { state, created: attempts, ready: readyJobs(state).length };
}
