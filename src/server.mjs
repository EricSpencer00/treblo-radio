import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.mjs";
import { createStore } from "./store.mjs";
import { parsePlaylistText, mergeTracks } from "./providers/playlist.mjs";
import { fetchProviderPlaylist } from "./providers/index.mjs";
import { WikipediaVerifier } from "./wikipedia.mjs";
import { TrebloClient } from "./treblo.mjs";
import { addManualArtist, checkManualArtists, loadManualArtists, markSongPlayed, prepareRadio, removeArtist, runRadioCycle } from "./radio.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(root, "../public");
const store = createStore(config.dataDir);
const verifier = new WikipediaVerifier(config);
const treblo = config.trebloMode === "ui"
  ? new (await import("./treblo-ui.mjs")).TrebloUiClient(config)
  : new TrebloClient(config);
let running = false;

function send(res, status, payload, headers = {}) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  res.writeHead(status, { "Content-Type": typeof payload === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8", ...headers });
  res.end(body);
}

function safeStaticPath(urlPath) {
  const requested = urlPath === "/" ? "/index.html" : urlPath;
  const file = path.resolve(publicDir, `.${requested}`);
  return file.startsWith(`${publicDir}${path.sep}`) ? file : null;
}

function contentType(file) {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

async function parseImport(req, url) {
  const type = req.headers["content-type"] ?? "";
  if (type.includes("application/json")) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return { tracks: parsePlaylistText(JSON.stringify(body.tracks ?? body), { filename: "playlist.json", provider: body.provider ?? "upload" }), source: body.source ?? "JSON upload" };
  }
  const request = new Request(`http://${req.headers.host ?? "localhost"}${url.pathname}`, { method: req.method, headers: req.headers, body: req, duplex: "half" });
  const form = await request.formData();
  const providerUrl = String(form.get("providerUrl") ?? "").trim();
  if (providerUrl) return { tracks: await fetchProviderPlaylist(providerUrl, config), source: providerUrl };
  const file = form.get("playlist");
  if (!file || typeof file.text !== "function") throw new Error("Choose a playlist file or provide a supported playlist URL.");
  return { tracks: parsePlaylistText(await file.text(), { filename: file.name || "playlist.txt", provider: "upload" }), source: file.name || "uploaded playlist" };
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function handle(req, res) {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  if (req.method === "GET" && url.pathname === "/api/health") return send(res, 200, { ok: true, running });
  if (req.method === "GET" && url.pathname === "/api/state") {
    const state = store.load();
    return send(res, 200, {
      ...state,
      running,
      config: {
        styleTags: config.styleTags,
        queueTarget: config.queueTarget,
        pollTimeoutMs: config.pollTimeoutMs,
        hasTrebloKey: treblo.hasKey,
        providerKeys: {
          spotify: Boolean(config.spotifyAccessToken),
          appleMusic: Boolean(config.appleMusicDeveloperToken),
          youtube: Boolean(config.youtubeApiKey),
        },
      },
    });
  }
  if (req.method === "POST" && url.pathname === "/api/check-artists") {
    try {
      const body = await readJson(req);
      const result = await checkManualArtists({ verifier, input: body.artists });
      return send(res, 200, { ok: true, ...result });
    } catch (error) {
      return send(res, 400, { ok: false, error: error.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/load-artists") {
    try {
      const body = await readJson(req);
      const result = await loadManualArtists({ store, verifier, input: body.artists });
      return send(res, 200, {
        ok: true,
        trackCount: result.state.playlist.length,
        eligibleArtists: result.eligibleArtists,
        rejectedArtists: result.rejectedArtists,
      });
    } catch (error) {
      return send(res, 400, { ok: false, error: error.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/add-artist") {
    try {
      const body = await readJson(req);
      const result = await addManualArtist({ store, verifier, input: body.artist });
      return send(res, 200, {
        ok: true,
        added: result.added,
        duplicate: result.duplicate ?? false,
        artist: result.artist ?? null,
        rejected: result.rejected ?? null,
        trackCount: result.state.playlist.length,
        eligibleArtists: result.state.eligibleArtists,
      });
    } catch (error) {
      return send(res, 400, { ok: false, error: error.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/remove-artist") {
    try {
      const body = await readJson(req);
      const result = removeArtist({ store, name: body.artist });
      return send(res, 200, { ok: true, removed: result.removed, artist: result.artist ?? null });
    } catch (error) {
      return send(res, 400, { ok: false, error: error.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/mark-played") {
    try {
      const body = await readJson(req);
      const result = markSongPlayed({ store, jobId: body.jobId });
      return send(res, 200, { ok: true, job: result.job });
    } catch (error) {
      return send(res, 400, { ok: false, error: error.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/import") {
    try {
      const { tracks, source } = await parseImport(req, url);
      const state = await prepareRadio({ store, verifier, tracks: mergeTracks(tracks), source });
      return send(res, 200, { ok: true, trackCount: state.playlist.length, eligibleArtists: state.eligibleArtists, rejectedArtists: state.rejectedArtists });
    } catch (error) {
      return send(res, 400, { ok: false, error: error.message });
    }
  }
  if (req.method === "POST" && url.pathname === "/api/run") {
    if (running) return send(res, 409, { ok: false, error: "A radio cycle is already running." });
    running = true;
    runRadioCycle({ store, treblo, styleTags: config.styleTags, queueTarget: config.queueTarget })
      .catch((error) => {
        const state = store.load();
        state.lastError = error.message;
        store.save(state);
      })
      .finally(() => { running = false; });
    return send(res, 202, { ok: true, message: "Radio cycle started." });
  }
  if (req.method === "GET") {
    const file = safeStaticPath(url.pathname);
    if (file && fs.existsSync(file)) {
      res.writeHead(200, { "Content-Type": contentType(file), "Cache-Control": "no-cache" });
      return fs.createReadStream(file).pipe(res);
    }
  }
  return send(res, 404, { ok: false, error: "Not found" });
}

http.createServer((req, res) => {
  handle(req, res).catch((error) => send(res, 500, { ok: false, error: error.message }));
}).listen(config.port, "127.0.0.1", () => {
  console.log(`Treblo Radio listening at http://127.0.0.1:${config.port}`);
});
