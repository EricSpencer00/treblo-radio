const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function render(state) {
  const ready = state.jobs.filter((job) => ["SUCCESS", "PLANNED"].includes(job.status)).length;
  $("#style-tags").textContent = state.config.styleTags.join("  /  ");
  $("#artist-count").textContent = `${state.eligibleArtists.length} eligible`;
  $("#queue-count").textContent = `${ready} / ${state.config.queueTarget}`;
  $("#track-total").textContent = `${state.playlist.length} TRACKS`;
  $("#worker-state").innerHTML = `<i></i> ${state.lastError ? "ERROR" : "IDLE"}`;
  $("#denied-count").textContent = state.deniedArtists.length;
  $("#worker-detail").textContent = state.config.hasTrebloKey ? "API CONNECTED" : "DRY PLAN";
  $("#source-summary").textContent = state.source ? String(state.source).toUpperCase() : "NO PLAYLIST";

  const artists = state.eligibleArtists.map((artist) => `<a class="artist-pill" href="${escapeHtml(artist.wikipedia.url)}" target="_blank" rel="noreferrer">${escapeHtml(artist.wikipedia.title)}</a>`).join("");
  $("#artists").innerHTML = artists || `<span class="empty">Import a playlist to build the artist index.</span>`;
  const rejected = state.rejectedArtists.map((artist) => `${escapeHtml(artist.name)} — ${escapeHtml(artist.reason)}`).join("<br />");
  $("#rejected").innerHTML = rejected ? `<span class="label">FILTERED OUT</span><br />${rejected}` : "";

  $("#jobs").innerHTML = state.jobs.length ? state.jobs.map((job, index) => `
    <article class="job">
      <span class="job-index">${String(index + 1).padStart(2, "0")}</span>
      <div>
        <div class="job-title">${escapeHtml(job.sourceTrack?.title)}</div>
      </div>
      <div class="job-meta">${escapeHtml(job.artist)}</div>
      <div class="job-tags">${job.tags.map(escapeHtml).join("<br />")}</div>
      <div class="job-status">${escapeHtml(job.status)}</div>
      ${job.audioUrl ? `<audio controls preload="none" src="${escapeHtml(job.audioUrl)}"></audio>` : ""}
      ${job.lyrics ? `<details class="lyrics"><summary>VIEW LYRICS</summary><pre>${escapeHtml(typeof job.lyrics === "string" ? job.lyrics : JSON.stringify(job.lyrics, null, 2))}</pre></details>` : ""}
    </article>`).join("") : `<div class="empty">No generated songs yet. Your next cycle will appear here.</div>`;
}

async function refresh() {
  const response = await fetch("/api/state");
  render(await response.json());
}

$("#import-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("#import-message");
  message.textContent = "Checking playlist and artist index...";
  const response = await fetch("/api/import", { method: "POST", body: new FormData(event.currentTarget) });
  const payload = await response.json();
  message.textContent = payload.ok ? `${payload.trackCount} tracks loaded, ${payload.eligibleArtists.length} artists eligible.` : payload.error;
  if (payload.ok) await refresh();
});

$("#check-artists-button").addEventListener("click", async (event) => {
  event.preventDefault();
  const button = event.currentTarget;
  const message = $("#artist-check-message");
  const results = $("#manual-results");
  button.disabled = true;
  button.textContent = "CHECKING...";
  message.textContent = "";
  results.innerHTML = "";
  $("#load-artists-button").hidden = true;
  const response = await fetch("/api/check-artists", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ artists: $("#artist-input").value }),
  });
  const payload = await response.json();
  if (!payload.ok) {
    message.textContent = payload.error;
  } else {
    message.textContent = `${payload.eligibleArtists.length} eligible, ${payload.rejectedArtists.length} rejected.`;
    $("#load-artists-button").hidden = payload.eligibleArtists.length === 0;
    const eligible = new Map(payload.eligibleArtists.map((artist) => [artist.name, artist]));
    const rejected = new Map(payload.rejectedArtists.map((artist) => [artist.name, artist]));
    results.innerHTML = payload.artists.map((artist) => {
      const pass = eligible.get(artist);
      const fail = rejected.get(artist);
      return `<div class="manual-result"><span>${escapeHtml(artist)}</span>${pass ? `<a class="pass" href="${escapeHtml(pass.wikipedia.url)}" target="_blank" rel="noreferrer">ELIGIBLE ↗</a>` : `<span class="fail">${escapeHtml(fail?.reason ?? "REJECTED")}</span>`}</div>`;
    }).join("");
  }
  button.disabled = false;
  button.textContent = "CHECK WIKIPEDIA";
});

$("#load-artists-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const message = $("#artist-check-message");
  button.disabled = true;
  button.textContent = "LOADING...";
  const response = await fetch("/api/load-artists", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ artists: $("#artist-input").value }),
  });
  const payload = await response.json();
  message.textContent = payload.ok
    ? `${payload.trackCount} artist seeds loaded. Run the worker to fill the queue.`
    : payload.error;
  if (payload.ok) await refresh();
  button.disabled = false;
  button.textContent = "USE ELIGIBLE ARTISTS";
});

$("#artist-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  $("#artist-file-name").textContent = file.name;
  $("#artist-input").value = await file.text();
});

$("#run-button").addEventListener("click", async () => {
  const button = $("#run-button");
  button.disabled = true;
  button.textContent = "STARTING...";
  await fetch("/api/run", { method: "POST" });
  setTimeout(async () => { await refresh(); button.disabled = false; button.textContent = "RUN WORKER"; }, 700);
});

$("#playlist-file").addEventListener("change", (event) => {
  $("#file-name").textContent = event.target.files?.[0]?.name ?? "JSON, CSV, M3U, TXT";
});

await refresh();
setInterval(refresh, 5000);
