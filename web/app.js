import { trebloClient } from "./treblo.js";
import { Player } from "./player.js";
import { Station, isReady, secondsUntilReady } from "./station.js";
import { LyricsView } from "./lyrics.js";

const $ = (id) => document.getElementById(id);
const desktop = Boolean(window.__TAURI__);
const load = (name, fallback) => { try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; } };
const store = (name, value) => localStorage.setItem(name, JSON.stringify(value));

const settings = {
  key: "", styles: ["rap", "hip hop"], words: "auto", lyrics: "", prompt: "", exclude: [], excludeStrength: 2,
  length: "", variant: "", follow: "styles", strength: 2, ahead: 1, showLyrics: false, sleep: 60, volume: 0.8,
  ...load("settings", {}),
};
const client = trebloClient(() => settings.key);
const player = new Player({ onTime: () => { station.onTime(); drawProgress(); lyrics.move(player.time, player.time + station.remaining()); }, onEnd: () => station.onEnd(), onError: () => station.onError() });
const station = new Station({ client, player, settings: () => settings, saved: load("songs", []), played: load("played", []), save: (songs, played) => { store("songs", songs); store("played", played); }, onChange: draw });
const lyrics = new LyricsView($("lyrics"), (time) => { if (!station.current?.streaming) player.seek(time); });
player.setVolume(settings.volume);

function saveSettings() {
  store("settings", settings);
  station.retry();
  draw();
}

function drawProgress() {
  const left = station.remaining();
  const done = Number.isFinite(left) && station.current ? player.time / (player.time + left || 1) : 0;
  $("disc").classList.toggle("playing", done > 0);
  $("progress").style.strokeDasharray = station.current ? `${done} 1` : "";
}

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const EASE = "cubic-bezier(.22, 1, .36, 1)";

const lists = { next: new Map(), played: new Map() };
function drawList(id, songs, play) {
  const old = lists[id];
  const list = $(id).querySelector("ol");
  if (songs.length === old.size && songs.every((s, i) => list.children[i] === old.get(s.task) && old.get(s.task).look === `${s.title} ${isReady(s)}`)) return;
  const tops = new Map([...old].map(([task, item]) => [task, item.offsetTop]));
  const items = new Map(songs.map((song) => {
    const item = old.get(song.task) ?? document.createElement("li");
    if (!item.firstChild) {
      const row = Object.assign(document.createElement("button"), { className: "song" });
      row.onclick = () => { player.unlock(); play(song.task); };
      item.append(row);
      if (id === "next") item.append(Object.assign(document.createElement("span"), { className: "eta" }));
    }
    item.look = `${song.title} ${isReady(song)}`;
    const row = item.firstChild;
    const title = song.title ?? "New song";
    if (row.textContent !== title) {
      if (row.textContent) enter(row);
      row.textContent = title;
    }
    row.disabled = id === "next" && !isReady(song);
    return [song.task, item];
  }));
  lists[id] = items;
  list.replaceChildren(...items.values());
  if (calm.matches || !list.clientHeight) return;
  for (const [task, item] of items) {
    const moved = tops.has(task) ? tops.get(task) - item.offsetTop : 0;
    if (!tops.has(task)) enter(item);
    else if (moved) item.animate({ translate: [`0 ${moved}px`, "0 0"] }, { duration: 450, easing: EASE });
  }
}

function enter(node) {
  if (!calm.matches) node.animate({ opacity: [0, 1], translate: ["0 10px", "0 0"], filter: ["blur(4px)", "blur(0)"] }, { duration: 450, easing: EASE });
}

function setTitle(text) {
  if ($("title").textContent === text) return;
  $("title").textContent = text;
  enter($("title"));
}

// The disc, title and controls travel between the two layouts.
function setLyrics(open) {
  if (document.body.classList.contains("lyrics") === open) return;
  const change = () => {
    document.body.classList.toggle("lyrics", open);
    $("show-lyrics").setAttribute("aria-pressed", open);
    lyrics.active = null;
  };
  if (document.startViewTransition && !calm.matches && !document.hidden) document.startViewTransition(change).ready.catch(() => {});
  else change();
}

function drawWaits() {
  $("next").querySelectorAll(".eta").forEach((eta, i) => {
    const song = station.queue[i];
    const wait = song && secondsUntilReady(song, Date.now());
    eta.textContent = !song || isReady(song) ? "Ready" : wait ? `0:${String(wait).padStart(2, "0")}` : "Soon";
  });
}

let creditsKey;
async function drawCredits() {
  const key = `${settings.key} ${station.bought}`;
  if (key === creditsKey) return;
  creditsKey = key;
  if (!settings.key) { $("credits").textContent = ""; return; }
  const text = await client.credits().then((n) => `${n.toLocaleString()} credits`, () => "");
  if (creditsKey === key) $("credits").textContent = text;
}

async function saveSong(song) {
  const url = await station.link(song);
  song.saved = true;
  try {
    if (desktop) await window.__TAURI__.core.invoke("save", { url, name: song.title });
    else {
      const href = URL.createObjectURL(await (await fetch(url)).blob());
      Object.assign(document.createElement("a"), { href, download: `${song.title}.mp3` }).click();
      setTimeout(() => URL.revokeObjectURL(href), 10e3);
    }
  } catch (e) {
    song.saved = false;
    throw e;
  }
}

function draw() {
  const { on, current, error } = station;
  const making = on && !current && !error;
  $("disc").classList.toggle("on", on);
  $("disc").classList.toggle("making", making);
  $("play").setAttribute("aria-label", on ? "Pause" : "Play");
  $("skip").disabled = !on || !current;
  setTitle(making ? "Making a song" : current?.title ?? (current ? "New song" : "Treblo Radio"));
  $("error").hidden = !error;
  $("error").textContent = error?.message ?? "";
  if (error?.status === "cors") {
    const link = Object.assign(document.createElement("a"), { href: "https://github.com/EricSpencer00/treblo-radio/releases/latest", textContent: "Get the app" });
    $("error").append(". ", link);
  }
  $("key-form").hidden = Boolean(settings.key);
  $("controls").hidden = $("styles").hidden = !settings.key;
  $("save").disabled = !current?.url || Boolean(current.saved);
  $("save").setAttribute("aria-label", current?.saved ? "Saved" : "Save song");
  $("save").classList.toggle("saved", Boolean(current?.saved));
  $("show-lyrics").disabled = !current?.lyrics;
  // Between songs the lyrics view stays open and waits.
  setLyrics(Boolean(settings.showLyrics && (current ? current.lyrics !== "" : on && document.body.classList.contains("lyrics"))));
  lyrics.show(current);
  $("lists").hidden = !settings.key;
  $("played").hidden = !station.played.length;
  drawList("next", station.queue, (task) => station.jump(task));
  drawList("played", station.played, (task) => station.replay(task));
  drawWaits();
  drawCredits();
  drawProgress();
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = current && new MediaMetadata({ title: current.title ?? "New song", artist: current.styles.join(", ") });
    navigator.mediaSession.playbackState = on ? "playing" : "paused";
  }
}

function chips(box, name, placeholder) {
  const input = Object.assign(document.createElement("input"), { placeholder, spellcheck: false });
  input.setAttribute("aria-label", placeholder);
  const render = () => box.replaceChildren(...settings[name].map((tag) => {
    const chip = Object.assign(document.createElement("button"), { type: "button", className: "chip", textContent: tag });
    chip.setAttribute("aria-label", `Remove ${tag}`);
    chip.onclick = () => { settings[name] = settings[name].filter((t) => t !== tag); saveSettings(); render(); };
    return chip;
  }), input);
  const add = async () => {
    const tag = input.value.trim().toLowerCase().replace(/\s*\/\s*/g, " ");
    if (!tag || input.readOnly) return;
    if (!settings[name].includes(tag)) {
      input.readOnly = true;
      try { await client.checkStyle(tag); }
      catch (e) {
        if (e.status === 422) { input.classList.add("bad"); return; }
      } finally { input.readOnly = false; }
      settings[name] = [...settings[name], tag];
      saveSettings();
    }
    input.value = "";
    input.classList.remove("bad");
    render();
    input.focus();
  };
  input.oninput = () => input.classList.remove("bad");
  input.onkeydown = (e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } };
  render();
}
chips($("styles"), "styles", "Add style");
chips($("exclude"), "exclude", "Add style");

const fill = (range) => range.style.setProperty("--fill", `${((range.value - range.min) / (range.max - range.min)) * 100}%`);

const form = $("settings").querySelector("form");
function drawForm() {
  form.elements.lyrics.hidden = settings.words !== "mine";
  $("prompt-row").hidden = settings.words === "mine" && settings.styles.length > 0;
  $("follow").hidden = $("prompt-row").hidden;
  $("exclude-strength").hidden = !settings.exclude.length;
}
form.addEventListener("input", ({ target }) => {
  if (!target.name) return;
  settings[target.name] = target.type === "range" ? Number(target.value) : target.value.trim();
  if (target.type === "range") fill(target);
  saveSettings();
  drawForm();
});
form.addEventListener("click", drawForm);

$("open-settings").onclick = () => {
  for (const field of form.elements) if (field.name) {
    if (field.type === "radio") field.checked = settings[field.name] === field.value;
    else field.value = settings[field.name];
    if (field.type === "range") fill(field);
  }
  drawForm();
  $("settings").showModal();
};
$("settings").onclick = (e) => { if (e.target === $("settings")) $("settings").close(); };

$("key-form").onsubmit = (e) => {
  e.preventDefault();
  settings.key = $("key-first").value.trim();
  $("key-first").value = "";
  saveSettings();
};

function toggle() {
  if (station.on) return station.pause();
  if (!settings.key) return $("key-first").focus();
  if (!settings.styles.length && !settings.prompt) return $("styles").querySelector("input").focus();
  player.unlock();
  station.play();
}
$("play").onclick = toggle;
$("skip").onclick = () => station.skip();
$("save").onclick = async () => {
  try { await saveSong(station.current); } catch { station.error = { message: "Couldn’t save the song", status: 0 }; }
  station.changed();
};
$("show-lyrics").onclick = () => { settings.showLyrics = !settings.showLyrics || !document.body.classList.contains("lyrics"); store("settings", settings); draw(); };
$("ahead").append(...Array.from({ length: 10 }, (_, i) => new Option(`${i + 1} ahead`, i + 1)));
$("ahead").value = settings.ahead;
$("ahead").onchange = ({ target }) => { settings.ahead = Number(target.value); store("settings", settings); station.tick(); };
$("volume").value = settings.volume;
fill($("volume"));
$("volume").oninput = ({ target }) => { settings.volume = Number(target.value); player.setVolume(settings.volume); fill(target); store("settings", settings); };
$("sleep").value = settings.sleep;
$("sleep").onchange = ({ target }) => { settings.sleep = Number(target.value); store("settings", settings); station.setSleep(settings.sleep); };
document.addEventListener("keydown", (e) => {
  if (e.key === " " && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName) && !$("settings").open) { e.preventDefault(); toggle(); }
});
if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => { if (!station.on) toggle(); });
  navigator.mediaSession.setActionHandler("pause", () => station.pause());
  navigator.mediaSession.setActionHandler("nexttrack", () => station.skip());
}
$("promise").hidden = desktop;

draw();
setInterval(() => station.tick(), 3000);
setInterval(drawWaits, 1000);
