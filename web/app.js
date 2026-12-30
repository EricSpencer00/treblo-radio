import { trebloClient } from "./treblo.js";
import { Player } from "./player.js";
import { Station } from "./station.js";

const $ = (id) => document.getElementById(id);
const desktop = Boolean(window.__TAURI__);
const load = (name, fallback) => { try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; } };
const store = (name, value) => localStorage.setItem(name, JSON.stringify(value));

const settings = {
  key: "", styles: ["rap", "hip hop"], words: "auto", lyrics: "", prompt: "", exclude: [], excludeStrength: 2,
  length: "", variant: "", follow: "styles", strength: 2, crossfade: 6, sleep: 60, volume: 0.8,
  ...load("settings", {}),
};
const client = trebloClient(() => settings.key);
const player = new Player({ onTime: () => { station.onTime(); drawProgress(); }, onEnd: () => station.onEnd(), onError: () => station.onError() });
const station = new Station({ client, player, settings: () => settings, saved: load("songs", []), played: load("played", []), save: (songs, played) => { store("songs", songs); store("played", played); }, onChange: draw });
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

function draw() {
  const { on, current, error } = station;
  const making = on && !current && !error;
  $("disc").classList.toggle("on", on);
  $("disc").classList.toggle("making", making);
  $("play").setAttribute("aria-label", on ? "Pause" : "Play");
  $("skip").disabled = !on || !current;
  $("title").textContent = making ? "Making a song" : current?.title ?? (current ? "New song" : "Treblo Radio");
  $("error").hidden = !error;
  $("error").textContent = error?.message ?? "";
  if (error?.status === "cors") {
    const link = Object.assign(document.createElement("a"), { href: "https://github.com/EricSpencer00/treblo-radio/releases/latest", textContent: "Get the app" });
    $("error").append(". ", link);
  }
  $("key-form").hidden = Boolean(settings.key);
  $("controls").hidden = $("styles").hidden = !settings.key;
  $("played").hidden = !station.played.length;
  $("played-list").replaceChildren(...station.played.map(({ task, title }) => {
    const row = Object.assign(document.createElement("button"), { textContent: title });
    row.onclick = () => { player.unlock(); station.replay(task); };
    const item = document.createElement("li");
    item.append(row);
    return item;
  }));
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

async function drawCredits() {
  $("credits").textContent = "–";
  if (settings.key) $("credits").textContent = await client.credits().then((n) => n.toLocaleString(), (e) => e.message);
}
form.elements.key.addEventListener("change", drawCredits);
$("open-settings").onclick = () => {
  for (const field of form.elements) if (field.name) {
    if (field.type === "radio") field.checked = settings[field.name] === field.value;
    else field.value = settings[field.name];
    if (field.type === "range") fill(field);
  }
  drawForm();
  drawCredits();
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
