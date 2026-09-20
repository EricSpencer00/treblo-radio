import { listPlayableJobs, waitForNextPlayable } from "./radio-playback.mjs";

const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

let highlightedArtist = "";
let addingArtist = false;
let currentState = null;
let playableJobs = [];
let currentJobId = "";
let radioPlaying = false;

function renderArtists(state) {
  $("#artist-roster").innerHTML = state.eligibleArtists.length
    ? state.eligibleArtists.map((artist, index) => `
      <div class="artist-row${artist.name === highlightedArtist ? " is-entering" : ""}">
        <span class="artist-number">${String(index + 1).padStart(2, "0")}</span>
        <span class="artist-name">${escapeHtml(artist.name)}</span>
        <a href="${escapeHtml(artist.wikipedia.url)}" target="_blank" rel="noreferrer">WIKIPEDIA ↗</a>
        <button class="remove-artist" type="button" data-artist="${escapeHtml(artist.name)}" aria-label="Remove ${escapeHtml(artist.name)}">REMOVE</button>
      </div>`).join("")
    : `<div class="roster-empty">Your accepted artists will appear here.</div>`;
}

function render(state) {
  currentState = state;
  playableJobs = listPlayableJobs(state);
  $("#worker-state").innerHTML = `<i></i> ${state.lastError && !playableJobs.length ? "Needs attention" : "Ready"}`;
  renderArtists(state);

  const upcoming = state.jobs.filter((job) => !job.playedAt && job.status !== "SKIPPED" && (job.audioUrl || ["QUEUED", "RECEIVED", "GENERATING", "GENERATING_STREAMING_READY", "RETRYING"].includes(job.status)));
  $("#jobs").innerHTML = upcoming.length ? upcoming.map((job, index) => `
    <article class="job">
      <span class="job-index">${String(index + 1).padStart(2, "0")}</span>
      <div>
        <div class="job-title">${escapeHtml(job.sourceTrack?.title)}</div>
      </div>
      <div class="job-meta">${escapeHtml(job.artist)}</div>
      <div class="job-tags">${job.tags.map(escapeHtml).join("<br />")}</div>
      <div class="job-status">${escapeHtml(job.status === "SUCCESS" ? "Ready" : "Making")}</div>
      ${job.audioUrl ? `<audio controls preload="none" src="${escapeHtml(job.audioUrl)}"></audio>` : ""}
      ${job.lyrics ? `<details class="lyrics"><summary>VIEW LYRICS</summary><pre>${escapeHtml(typeof job.lyrics === "string" ? job.lyrics : JSON.stringify(job.lyrics, null, 2))}</pre></details>` : ""}
    </article>`).join("") : `<div class="empty">Your next song will appear here.</div>`;
  const currentJob = playableJobs.find((job) => job.id === currentJobId);
  if (radioPlaying && currentJob) updateNowPlaying(currentJob);
}

$("#artist-roster").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-artist]");
  if (!button) return;
  button.disabled = true;
  const response = await fetch("/api/remove-artist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ artist: button.dataset.artist }) });
  const payload = await response.json();
  if (payload.ok && payload.removed) await refresh();
});

function updateNowPlaying(job) {
  $("#on-air-title").textContent = job.sourceTrack?.title || "Untitled transmission";
  $("#on-air-artist").textContent = `${job.artist} · generated in real time`;
  const player = $("#radio-player");
  if (player.dataset.jobId !== job.id) {
    player.dataset.jobId = job.id;
    player.src = job.audioUrl;
    player.load();
  }
}

async function startJob(job) {
  currentJobId = job.id;
  updateNowPlaying(job);
  $("#play-radio").textContent = "Playing";
  await $("#radio-player").play();
}

async function refillRadio() {
  const response = await fetch("/api/run", { method: "POST" });
  if (response.status === 409) return;
  const payload = await response.json();
  if (!payload.ok) throw new Error(payload.error || "Could not make the next track.");
}

async function playRadio() {
  if (!currentState?.playlist.length) throw new Error("Add an artist and connect Treblo to generate a station.");
  radioPlaying = true;
  if (currentJobId) {
    const currentJob = playableJobs.find((job) => job.id === currentJobId);
    if (currentJob) {
      await startJob(currentJob);
      return;
    }
    currentJobId = "";
  }
  $("#play-radio").textContent = "GENERATING...";
  const job = await waitForNextPlayable({
    initialState: currentState,
    refill: refillRadio,
    refresh,
    sleep: (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds)),
  });
  await startJob(job);
}

async function refresh() {
  const response = await fetch("/api/state");
  const state = await response.json();
  render(state);
  return state;
}

function setMessage(element, text, isError = false) {
  element.textContent = text;
  element.classList.toggle("is-error", isError);
}

$("#artist-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (addingArtist) return;
  const input = $("#artist-entry");
  const message = $("#artist-message");
  const artist = input.value.trim();
  if (!artist) return;

  addingArtist = true;
  input.disabled = true;
  input.value = "";
  setMessage(message, `CHECKING ${artist.toUpperCase()}...`);
  try {
    const response = await fetch("/api/add-artist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artist }),
    });
    const payload = await response.json();
    if (!payload.ok) {
      setMessage(message, payload.error, true);
    } else if (payload.added) {
      highlightedArtist = payload.artist.name;
      setMessage(message, `${payload.artist.name} ADDED`);
      await refresh();
      window.setTimeout(() => { highlightedArtist = ""; }, 500);
    } else if (payload.duplicate) {
      setMessage(message, `${payload.artist.name} IS ALREADY IN YOUR RADIO`);
    } else {
      setMessage(message, `${artist} WASN’T ADDED. ${payload.rejected?.reason ?? "No eligible Wikipedia article."}`, true);
    }
  } catch (error) {
    setMessage(message, error.message, true);
  } finally {
    addingArtist = false;
    input.disabled = false;
    input.focus();
  }
});

$("#import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#import-message");
  setMessage(message, "CHECKING PLAYLIST...");
  const response = await fetch("/api/import", { method: "POST", body: new FormData(event.currentTarget) });
  const payload = await response.json();
  if (!payload.ok) {
    setMessage(message, payload.error, true);
    return;
  }
  setMessage(message, `${payload.trackCount} tracks loaded, ${payload.eligibleArtists.length} artists accepted.`);
  await refresh();
});

$("#artist-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const message = $("#import-message");
  setMessage(message, `CHECKING ${file.name.toUpperCase()}...`);
  try {
    const response = await fetch("/api/load-artists", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artists: await file.text() }),
    });
    const payload = await response.json();
    if (!payload.ok) {
      setMessage(message, payload.error, true);
      return;
    }
    setMessage(message, `${payload.trackCount} artists loaded from ${file.name}.`);
    await refresh();
  } catch (error) {
    setMessage(message, error.message, true);
  }
});

$("#run-button").addEventListener("click", async () => {
  const button = $("#run-button");
  button.disabled = true;
  button.textContent = "FILLING...";
  const response = await fetch("/api/run", { method: "POST" });
  const payload = await response.json();
  if (!payload.ok) $("#worker-state").innerHTML = `<i></i> Needs attention`;
  await new Promise((resolve) => window.setTimeout(resolve, 700));
  await refresh();
  button.disabled = false;
  button.textContent = "Make more";
});

$("#play-radio").addEventListener("click", async () => {
  try { await playRadio(); } catch (error) {
    radioPlaying = false;
    $("#on-air-artist").textContent = error.message;
    $("#play-radio").textContent = "Play radio";
  }
});

$("#radio-player").addEventListener("ended", async () => {
  const finishedJobId = currentJobId;
  currentJobId = "";
  if (finishedJobId) {
    await fetch("/api/mark-played", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: finishedJobId }),
    });
  }
  await refresh();
  $("#play-radio").textContent = "GENERATING...";
  $("#on-air-artist").textContent = "Making the next track.";
  try {
    const job = await waitForNextPlayable({
      initialState: currentState,
      excludedJobId: finishedJobId,
      refill: refillRadio,
      refresh,
      sleep: (milliseconds) => new Promise((resolve) => window.setTimeout(resolve, milliseconds)),
      prefetch: true,
    });
    await startJob(job);
  } catch (error) {
    radioPlaying = false;
    $("#play-radio").textContent = "Play radio";
    $("#on-air-artist").textContent = error.message;
  }
});

await refresh();
window.setInterval(refresh, 5000);
