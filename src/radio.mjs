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

const normalized = (value) => String(value ?? "").trim().toLowerCase();
const isPlayableUrl = (value) => {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
};

function playableUrls(result) {
  const candidates = Array.isArray(result?.song_paths) ? result.song_paths : [result?.audio_url];
  return [...new Set(candidates.filter(isPlayableUrl))];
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

export async function addManualArtist({ store, verifier, input }) {
  const artists = parseArtistList(input);
  if (artists.length !== 1) throw new Error("Add one artist at a time, then press Enter.");
  const [name] = artists;
  const state = store.load();
  const existing = state.eligibleArtists.find((artist) => [artist.name, artist.inputName, artist.wikipedia?.title]
    .filter(Boolean)
    .some((candidate) => candidate.toLowerCase() === name.toLowerCase()));
  if (existing) return { state, added: false, duplicate: true, artist: existing };

  const result = await checkManualArtists({ verifier, input: name });
  if (!result.eligibleArtists.length) {
    return { state, added: false, rejected: result.rejectedArtists[0] };
  }

  const artist = result.eligibleArtists[0];
  state.importedAt ??= new Date().toISOString();
  state.source ??= "Manual artist list";
  state.playlist.push({
    id: `manual_${Date.now()}`,
    artist: artist.name,
    title: `${artist.name} radio seed`,
    album: "",
    source: "manual artist list",
    sourceUrl: "",
  });
  state.eligibleArtists.push(artist);
  state.lastError = null;
  store.save(state);
  return { state, added: true, artist };
}

export function removeArtist({ store, name }) {
  const state = store.load();
  const target = normalized(name);
  const artist = state.eligibleArtists.find((candidate) => normalized(candidate.name) === target);
  if (!artist) return { state, removed: false };
  state.eligibleArtists = state.eligibleArtists.filter((candidate) => candidate.name !== artist.name);
  state.playlist = state.playlist.filter((track) => normalized(track.artist) !== target);
  state.jobs = state.jobs.filter((job) => normalized(job.artist) !== target && normalized(job.sourceTrack?.artist) !== target);
  state.cursor = state.playlist.length ? state.cursor % state.playlist.length : 0;
  state.lastError = null;
  store.save(state);
  return { state, removed: true, artist };
}

export function markSongPlayed({ store, jobId }) {
  const state = store.load();
  const job = state.jobs.find((candidate) => candidate.id === jobId);
  if (!job) throw new Error("Generated song not found.");
  if (!job.audioUrl) throw new Error("Generated song is not playable yet.");
  job.playedAt ??= new Date().toISOString();
  store.save(state);
  return { state, job };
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
  if (state.deniedArtists.some((artist) => normalized(artist) === normalized(name))) return null;
  return state.eligibleArtists.find((artist) => normalized(artist.name) === normalized(name));
}

function isArtistRejection(error) {
  const message = String(error?.message ?? "").toLowerCase();
  if (error?.status === 403 && /artist|tag|not allowed|unsupported|policy/.test(message)) return true;
  return /\b(artist|tag|tags)\b/.test(message)
    && /den(y|ied)|block(ed)?|reject(ed)?|invalid|unsupported|not allowed/.test(message);
}

function readyJobs(state) {
  return state.jobs.filter((job) => !job.playedAt && job.status === "SUCCESS" && isPlayableUrl(job.audioUrl));
}

function readySongCount(state) {
  return readyJobs(state).length;
}

function reportedReadySongCount(state, treblo) {
  return readySongCount(state) + (!treblo.hasKey ? state.jobs.filter((job) => job.status === "PLANNED").length : 0);
}

function songValue(value, index) {
  return Array.isArray(value) ? value[index] ?? value[0] ?? null : value ?? null;
}

function addGeneratedSongs(state, job, result) {
  const audioUrls = playableUrls(result);
  if (!audioUrls.length) throw new Error("Treblo completed without a playable audio URL.");
  job.status = "SUCCESS";
  job.audioUrl = audioUrls[0];
  job.lyrics = songValue(result.lyrics ?? result.song_lyrics, 0);
  job.result = {
    id: result.id ?? job.taskId,
    status: result.status ?? "SUCCESS",
    modelVersion: result.model_version ?? null,
    song_paths: audioUrls,
  };

  for (const [index, audioUrl] of audioUrls.slice(1).entries()) {
    state.jobs.unshift({
      ...job,
      id: `${job.id}_song_${index + 2}`,
      parentJobId: job.id,
      audioUrl,
      lyrics: songValue(result.lyrics ?? result.song_lyrics, index + 1),
    });
  }
}

function pendingJobs(state) {
  return state.jobs.filter((job) => job.taskId && !job.audioUrl && ["QUEUED", "RECEIVED", "GENERATING", "GENERATING_STREAMING_READY", "RETRYING"].includes(job.status));
}

function updateLiveJob(store, id, update) {
  const state = store.load();
  const job = state.jobs.find((candidate) => candidate.id === id);
  if (!job) return null;
  update(job, state);
  store.save(state);
  return { state, job };
}

function isTransient(error) {
  if (/completed without a playable audio url/i.test(String(error?.message))) return false;
  return !error?.status || error.status === 408 || error.status === 429 || error.status >= 500;
}

async function completeExistingJob({ store, treblo, jobId }) {
  const current = store.load().jobs.find((job) => job.id === jobId);
  if (!current?.taskId) return false;
  try {
    const result = await treblo.waitForCompletion(current.taskId, (status) => {
      updateLiveJob(store, jobId, (job) => {
        job.status = status;
        job.statusHistory = [...(job.statusHistory ?? []), { status, at: new Date().toISOString() }].slice(-24);
      });
    });
    const latest = store.load();
    const job = latest.jobs.find((candidate) => candidate.id === jobId);
    if (!job) return false;
    addGeneratedSongs(latest, job, result);
    latest.lastError = null;
    store.save(latest);
    return true;
  } catch (error) {
    updateLiveJob(store, jobId, (job, state) => {
      job.error = error.message;
      job.status = isTransient(error) ? "RETRYING" : "FAILURE";
      if (!isTransient(error)) state.lastError = error.message;
    });
    return false;
  }
}

export async function runRadioCycle({ store, treblo, styleTags, queueTarget }) {
  const release = store.acquireLock();
  try {
    return await runLockedRadioCycle({ store, treblo, styleTags, queueTarget });
  } finally {
    release();
  }
}

async function runLockedRadioCycle({ store, treblo, styleTags, queueTarget }) {
  assertStyleTags(styleTags);
  let state = store.load();
  // Dry-run placeholders are useful without credentials, but they are not
  // playable and must not prevent real generations once a key is connected.
  if (treblo.hasKey) {
    const planned = state.jobs.filter((job) => job.status === "PLANNED");
    if (planned.length) {
      state.jobs = state.jobs.filter((job) => job.status !== "PLANNED");
      store.save(state);
    }
  }
  if (!state.playlist.length) throw new Error("Import a playlist before running the radio worker.");
  if (!state.eligibleArtists.length) throw new Error("No playlist artists passed the strict Wikipedia filter.");

  if (treblo.hasKey) {
    for (const job of pendingJobs(state)) await completeExistingJob({ store, treblo, jobId: job.id });
    state = store.load();
  }

  let ready = readySongCount(state);
  let capacity = ready + pendingJobs(state).length;
  let attempts = 0;
  const maxAttempts = Math.max(state.playlist.length * 2, queueTarget * 4);
  while (capacity < queueTarget && attempts < maxAttempts) {
    state = store.load();
    if (!state.playlist.length || !state.eligibleArtists.length) break;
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
      state.jobs.unshift({
        ...job,
        id: `${job.id}_song_2`,
        parentJobId: job.id,
      });
      ready += 2;
      capacity += 2;
      store.save(state);
      continue;
    }

    try {
      const created = await treblo.createGeneration({ tags: job.tags, prompt: job.prompt });
      updateLiveJob(store, job.id, (liveJob) => {
        liveJob.taskId = created.task_id;
        liveJob.status = "RECEIVED";
      });
      capacity += 1;
      await completeExistingJob({ store, treblo, jobId: job.id });
      state = store.load();
      ready = readySongCount(state);
      capacity = ready + pendingJobs(state).length;
    } catch (error) {
      updateLiveJob(store, job.id, (liveJob, latest) => {
        if (isArtistRejection(error)) {
          liveJob.status = "SKIPPED";
          liveJob.skipReason = "Treblo rejected this artist tag; moving to the next eligible artist.";
          latest.deniedArtists = [...new Set([...latest.deniedArtists, artist.name])];
        } else {
          liveJob.status = "FAILURE";
          latest.lastError = error.message;
        }
        liveJob.error = error.message;
      });
      state = store.load();
      ready = readySongCount(state);
      capacity = ready + pendingJobs(state).length;
    }
  }
  state = store.load();
  if (!readySongCount(state) && !pendingJobs(state).length && !state.eligibleArtists.some((artist) => !state.deniedArtists.some((denied) => normalized(denied) === normalized(artist.name)))) {
    state.lastError = "No eligible artists remain for Treblo generation.";
  }
  state.lastRunAt = new Date().toISOString();
  store.save(state);
  return { state, created: attempts, ready: reportedReadySongCount(state, treblo) };
}
