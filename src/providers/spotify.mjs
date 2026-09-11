import { requestJson } from "../http.mjs";
import { parsePlaylistText, mergeTracks } from "./playlist.mjs";

function playlistId(input) {
  const match = String(input).match(/playlist[/:]([A-Za-z0-9]+)/);
  return match?.[1] ?? String(input).trim();
}

export async function fetchSpotifyPlaylist(input, accessToken) {
  if (!accessToken) throw new Error("SPOTIFY_ACCESS_TOKEN is required for Spotify playlist imports.");
  const id = playlistId(input);
  let next = `https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}/tracks?limit=100`;
  const tracks = [];
  while (next) {
    const page = await requestJson(next, { headers: { Authorization: `Bearer ${accessToken}` } });
    tracks.push(...page.items.map((item) => ({
      id: item.track?.id,
      artist: item.track?.artists?.[0]?.name,
      title: item.track?.name,
      album: item.track?.album?.name,
      source: "spotify",
      sourceUrl: item.track?.external_urls?.spotify,
    })));
    next = page.next;
  }
  return mergeTracks(parsePlaylistText(JSON.stringify(tracks), { filename: "spotify.json", provider: "spotify" }));
}
