import { requestJson } from "../http.mjs";
import { parsePlaylistText, mergeTracks } from "./playlist.mjs";

function playlistId(input) {
  const match = String(input).match(/playlist\/[^/?#]+\/([^/?#]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : String(input).trim();
}

export async function fetchAppleMusicPlaylist(input, { developerToken, userToken, storefront = "us" }) {
  if (!developerToken) throw new Error("APPLE_MUSIC_DEVELOPER_TOKEN is required for Apple Music imports.");
  const id = playlistId(input);
  let next = `https://api.music.apple.com/v1/catalog/${encodeURIComponent(storefront)}/playlists/${encodeURIComponent(id)}/tracks?limit=100`;
  const tracks = [];
  while (next) {
    const page = await requestJson(next, {
      headers: {
        Authorization: `Bearer ${developerToken}`,
        ...(userToken ? { "Music-User-Token": userToken } : {}),
      },
    });
    tracks.push(...(page.data ?? []).map((item) => ({
      id: item.id,
      artist: item.attributes?.artistName,
      title: item.attributes?.name,
      album: item.attributes?.albumName,
      source: "apple-music",
      sourceUrl: item.attributes?.url,
    })));
    next = page.next ? new URL(page.next, next).toString() : null;
  }
  return mergeTracks(parsePlaylistText(JSON.stringify(tracks), { filename: "apple.json", provider: "apple-music" }));
}
