const plain = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Splits lyrics into lines and gives each word its time from Treblo's flat word list.
export function lyricLines(lyrics, timings) {
  // Treblo glues section labels to words: "[Verse 1]\nHey".
  const timed = (timings ?? []).map((t) => ({ ...t, word: plain(t.word.replace(/\[[^\]]*\]/g, "")) })).filter((t) => t.word);
  let at = 0;
  let sung = 0;
  return (lyrics ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !/^\[.*\]$/.test(l)).map((line) => {
    const words = line.split(/\s+/).map((text) => {
      const key = plain(text);
      const hit = key ? timed.slice(at, at + 8).findIndex((t) => t.word === key) : -1;
      if (hit < 0) return { text };
      at += hit + 1;
      return { text, start: timed[at - 1].start, end: timed[at - 1].end };
    });
    const times = words.map((w) => w.start).filter((t) => t !== undefined);
    const start = times[0];
    // Focus arrives a moment early, but never before the previous line's last word.
    const focus = start === undefined ? undefined : Math.min(start, Math.max(start - 0.25, sung + 0.15));
    sung = times.at(-1) ?? sung;
    return { words, start, focus };
  });
}

const EASE = "cubic-bezier(.22, 1, .36, 1)";
const calm = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");

export class LyricsView {
  constructor(box, onSeek) {
    this.box = box;
    this.onSeek = onSeek;
    for (const type of ["wheel", "touchmove"]) box.addEventListener(type, () => { this.held = Date.now() + 4000; }, { passive: true });
  }

  show(song) {
    const key = song && `${song.task} ${song.lyrics?.length} ${Boolean(song.words)}`;
    if (key === this.key) return;
    const sameSong = song?.task === this.task;
    this.key = key;
    this.task = song?.task;
    this.active = null;
    this.lines = lyricLines(song?.lyrics, song?.words);
    this.synced = this.lines.some((l) => l.start !== undefined);
    this.box.classList.toggle("synced", this.synced);
    this.box.replaceChildren(...this.lines.map((line) => {
      const p = document.createElement("p");
      for (const word of line.words) {
        word.node = Object.assign(document.createElement("span"), { textContent: word.text });
        word.node.style.setProperty("--sing", `${Math.max(0.12, (word.end ?? 0) - (word.start ?? 0))}s`);
        p.append(word.node, " ");
      }
      if (line.start !== undefined) p.onclick = () => { this.held = 0; this.onSeek(line.start); };
      line.node = p;
      return p;
    }));
    if (sameSong) return;
    this.held = 0;
    this.box.scrollTop = 0;
    if (!calm.matches) this.lines.slice(0, 12).forEach(({ node }, i) =>
      node.animate({ opacity: [0, getComputedStyle(node).opacity], translate: ["0 40px", "0 0"] }, { duration: 600, delay: i * 45, easing: EASE, fill: "backwards" }));
  }

  // Lines travel one after another, each a beat behind the line above.
  glideTo(top) {
    const from = this.box.scrollTop;
    this.box.scrollTop = top;
    const moved = this.box.scrollTop - from;
    if (!moved || calm.matches) return;
    const view = this.box.clientHeight;
    let order = 0;
    for (const { node } of this.lines) {
      const y = node.offsetTop - this.box.scrollTop;
      if (y + node.offsetHeight < -Math.abs(moved) || y > view + Math.abs(moved)) continue;
      node.animate({ translate: [`0 ${moved}px`, "0 0"] }, { duration: 650, delay: order++ * 28, easing: EASE, fill: "backwards" });
    }
  }

  move(time, length) {
    if (!this.box.clientHeight) return;
    const free = !(Date.now() < this.held);
    if (!this.synced) {
      // No timings from Treblo: drift with the song and highlight nothing.
      const last = this.lines.at(-1)?.node;
      if (last && free && Number.isFinite(length)) this.box.scrollTop = last.offsetTop * Math.min(1, time / length) - this.box.clientHeight * 0.3;
      return;
    }
    const active = this.lines.findLast((l) => l.focus <= time) ?? null;
    if (active !== this.active) {
      this.active?.node.classList.remove("active");
      active?.node.classList.add("active");
      this.active = active;
      if (active && free) this.glideTo(active.node.offsetTop - this.box.clientHeight * 0.3);
    }
    this.box.classList.toggle("held", !free);
    for (const w of active?.words ?? []) w.node.classList.toggle("sung", (w.start ?? active.start) <= time + 0.05);
  }
}
