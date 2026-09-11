import { fetchSpotifyPlaylist } from "./spotify.mjs";
import { fetchAppleMusicPlaylist } from "./apple-music.mjs";
import { fetchYouTubePlaylist } from "./youtube.mjs";

export function detectProvider(input) {
  const value = String(input).toLowerCase();
  if (value.includes("spotify.com") || value.startsWith("spotify:")) return "spotify";
  if (value.includes("music.apple.com") || value.includes("itunes.apple.com")) return "apple-music";
  if (value.includes("youtube.com") || value.includes("youtu.be")) return "youtube";
  throw new Error("Could not detect a supported playlist provider from that URL.");
}

export async function fetchProviderPlaylist(input, config) {
  const provider = detectProvider(input);
  if (provider === "spotify") return fetchSpotifyPlaylist(input, config.spotifyAccessToken);
  if (provider === "apple-music") return fetchAppleMusicPlaylist(input, {
    developerToken: config.appleMusicDeveloperToken,
    userToken: config.appleMusicUserToken,
    storefront: config.appleMusicStorefront,
  });
  return fetchYouTubePlaylist(input, config.youtubeApiKey);
}
