const API = "https://api.treblo.com/v1";
const desktop = globalThis.__TAURI__?.core;

export class TrebloError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

function explain(status, detail) {
  if (status === 402) return "Out of Treblo credits";
  if (status === 400 && /key|auth/i.test(JSON.stringify(detail ?? ""))) return "Treblo rejected this API key";
  if (Array.isArray(detail)) return detail.map((d) => d.msg.replace("Value error, ", "")).join(". ");
  return typeof detail === "string" ? detail : `Treblo error ${status}`;
}

// Desktop requests go through Rust, which can reach api.treblo.com and nothing else.
async function send(key, method, path, body, idempotencyKey) {
  const json = body && JSON.stringify(body);
  if (desktop) {
    const [status, text] = await desktop.invoke("treblo", { key, method, path, body: json, idempotencyKey });
    return [status, text];
  }
  const headers = { Authorization: `Bearer ${key}` };
  if (json) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const response = await fetch(API + path, { method, headers, body: json, cache: "no-store", signal: AbortSignal.timeout(60_000) });
  return [response.status, await response.text()];
}

export function trebloClient(getKey, transport = send) {
  async function call(method, path, body, idempotencyKey) {
    let status, text;
    try { [status, text] = await transport(getKey(), method, path, body, idempotencyKey); }
    catch {
      const blocked = !desktop && transport === send && await fetch(API, { mode: "no-cors" }).then(() => true, () => false);
      throw blocked ? new TrebloError("Treblo blocks browsers from its API", "cors") : new TrebloError("Can’t reach Treblo", 0);
    }
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (status < 200 || status > 299) throw new TrebloError(explain(status, data?.detail), status);
    return data;
  }
  return {
    credits: async () => {
      const b = await call("GET", "/credits/balance");
      return b.num_credits + b.num_credits_payg;
    },
    // Free endpoint that validates tags.
    checkStyle: (tag) => call("POST", "/generations/v3/lyrics-length", { lyrics: "la", tags: [tag] }),
    generate: (body, id) => call("POST", "/generations/v3", body, id),
    song: (task) => call("GET", `/generations/${task}`),
  };
}

export const streamUrl = (task) => `https://api-stream.treblo.com/stream/${task}`;

// Styles, prompt and lyrics cannot all be sent together: own lyrics win over the prompt.
export function songRequest(s) {
  const body = {
    // One song per request: a pair shares its lyrics, and each song costs the same either way.
    num_songs: 1,
    output_format: "mp3",
    enable_streaming: true,
    stream_format: "mp3",
    align_lyrics: true,
    // Treblo wants exactly one of these above 1.
    style_scale: s.follow === "prompt" ? 1 : s.strength,
    prompt_strength: s.follow === "prompt" ? s.strength : 1,
  };
  const ownLyrics = s.words === "mine" && s.lyrics.trim();
  if (s.styles.length) body.tags = s.styles;
  if (ownLyrics) body.lyrics = s.lyrics.trim();
  if (s.words === "none") body.instrumental = true;
  if (!(ownLyrics && s.styles.length)) body.prompt = s.prompt.trim();
  if (s.exclude.length) {
    body.negative_tags = s.exclude;
    body.negative_tags_strength = s.excludeStrength;
  }
  if (s.length === "clip") body.clip = true;
  else if (s.length) body.length_range = s.length.split("-").map(Number);
  if (s.variant) body.variants = [s.variant];
  return body;
}

// Treblo returns no title, so use the hook: the most repeated lyric line.
export function songTitle(lyrics) {
  let lines = (lyrics ?? "").split("\n")
    .map((l) => l.replace(/\(.*?\)|\[.*?\]/g, "").replace(/[\s,.;:!?–—-]+$/, "").trim())
    .filter(Boolean);
  if (!lines.length) return "Instrumental";
  const phrases = lines.filter((l) => l.split(/\s+/).length > 2);
  if (phrases.length) lines = phrases;
  const count = new Map();
  for (const l of lines) count.set(l.toLowerCase(), (count.get(l.toLowerCase()) ?? 0) + 1);
  const top = Math.max(...count.values());
  const hook = lines.find((l) => count.get(l.toLowerCase()) === top);
  return hook.length > 48 ? hook.slice(0, 48).replace(/\s+\S*$/, "") + "…" : hook;
}
