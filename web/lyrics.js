const plain = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Splits lyrics into lines and gives each word its time from Treblo's flat word list.
export function lyricLines(lyrics, timings) {
  // Treblo glues section labels to words: "[Verse 1]\nHey".
  const timed = (timings ?? []).map((t) => ({ ...t, word: plain(t.word.replace(/\[[^\]]*\]/g, "")) })).filter((t) => t.word);
  let at = 0;
  return (lyrics ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !/^\[.*\]$/.test(l)).map((line) => {
    const words = line.split(/\s+/).map((text) => {
      const key = plain(text);
      const hit = key ? timed.slice(at, at + 8).findIndex((t) => t.word === key) : -1;
      if (hit < 0) return { text };
      at += hit + 1;
      return { text, start: timed[at - 1].start };
    });
    return { words, start: words.find((w) => w.start !== undefined)?.start };
  });
}

export class LyricsView {
  constructor(box, onSeek) {
    this.box = box;
    this.onSeek = onSeek;
    for (const type of ["wheel", "touchmove"]) box.addEventListener(type, () => { this.held = Date.now() + 4000; }, { passive: true });
  }

  show(song) {
    const key = song && `${song.task} ${song.lyrics?.length} ${Boolean(song.words)}`;
    if (key === this.key) return;
    this.key = key;
    this.active = null;
    this.lines = lyricLines(song?.lyrics, song?.words);
    this.synced = this.lines.some((l) => l.start !== undefined);
    this.box.classList.toggle("synced", this.synced);
    this.box.replaceChildren(...this.lines.map((line) => {
      const p = document.createElement("p");
      for (const word of line.words) {
        word.node = Object.assign(document.createElement("span"), { textContent: `${word.text} ` });
        p.append(word.node);
      }
      if (line.start !== undefined) p.onclick = () => this.onSeek(line.start);
      line.node = p;
      return p;
    }));
    this.box.scrollTop = 0;
  }

  move(time) {
    if (!this.synced) return;
    const active = this.lines.findLast((l) => l.start !== undefined && l.start <= time + 0.2) ?? null;
    if (active !== this.active) {
      this.active?.node.classList.remove("active");
      active?.node.classList.add("active");
      this.active = active;
      if (active && !(Date.now() < this.held)) {
        this.box.scrollTo({ top: active.node.offsetTop - this.box.clientHeight * 0.3, behavior: "smooth" });
      }
    }
    for (const w of active?.words ?? []) w.node.classList.toggle("sung", (w.start ?? active.start) <= time + 0.1);
  }
}
