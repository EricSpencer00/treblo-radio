import fs from "node:fs";
import path from "node:path";

function loadDotEnv() {
  const file = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
}

loadDotEnv();

const list = (value, fallback = []) => (value ?? fallback.join(","))
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

const number = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const config = {
  port: number(process.env.PORT, 4173),
  dataDir: path.resolve(process.env.RADIO_DATA_DIR ?? ".data"),
  trebloApiKey: process.env.TREBLO_API_KEY ?? "",
  trebloBaseUrl: (process.env.TREBLO_API_BASE_URL ?? "https://api.treblo.com/v1").replace(/\/$/, ""),
  trebloModel: process.env.TREBLO_MODEL ?? "v3",
  styleTags: list(process.env.RADIO_STYLE_TAGS, ["rap", "hip hop"]),
  queueTarget: Math.max(1, number(process.env.RADIO_QUEUE_TARGET, 2)),
  pollIntervalMs: Math.max(500, number(process.env.RADIO_POLL_INTERVAL_MS, 5000)),
  pollTimeoutMs: Math.max(10_000, number(process.env.RADIO_POLL_TIMEOUT_MS, 900_000)),
  wikipediaCutoff: process.env.WIKIPEDIA_CUTOFF ?? "2025-01-01T00:00:00Z",
  wikipediaApiUrl: process.env.WIKIPEDIA_API_URL ?? "https://en.wikipedia.org/w/api.php",
  spotifyAccessToken: process.env.SPOTIFY_ACCESS_TOKEN ?? "",
  appleMusicDeveloperToken: process.env.APPLE_MUSIC_DEVELOPER_TOKEN ?? "",
  appleMusicUserToken: process.env.APPLE_MUSIC_USER_TOKEN ?? "",
  appleMusicStorefront: process.env.APPLE_MUSIC_STOREFRONT ?? "us",
  youtubeApiKey: process.env.YOUTUBE_API_KEY ?? "",
  trebloLoginUrl: process.env.TREBLO_LOGIN_URL ?? "https://treblo.com/login",
  chromeProfile: path.resolve(process.env.TREBLO_CHROME_PROFILE ?? ".data/treblo-chrome-profile"),
  trebloMode: process.env.TREBLO_MODE ?? "api",
  trebloUiUrl: process.env.TREBLO_UI_URL ?? "https://treblo.com/create",
  uiActionDelayMs: Math.max(800, number(process.env.TREBLO_UI_ACTION_DELAY_MS, 1500)),
  uiCooldownMs: Math.max(15_000, number(process.env.TREBLO_UI_COOLDOWN_MS, 30_000)),
};

export function assertStyleTags(styleTags = config.styleTags) {
  if (!Array.isArray(styleTags) || styleTags.length !== 2 || styleTags.some((tag) => !tag)) {
    throw new Error("RADIO_STYLE_TAGS must contain exactly two non-empty style tags.");
  }
  return styleTags;
}
