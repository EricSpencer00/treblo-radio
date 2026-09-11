import { requestJson } from "../http.mjs";
import { mergeTracks, parsePlaylistText } from "./playlist.mjs";

function playlistId(input) {
  try {
    const url = new URL(input);
    return url.searchParams.get("list") ?? input;
  } catch {
    return String(input).trim();
  }
}

export async function fetchYouTubePlaylist(input, apiKey) {
  if (!apiKey) throw new Error("YOUTUBE_API_KEY is required for YouTube playlist imports.");
  const id = playlistId(input);
  let pageToken = "";
  const tracks = [];
  do {
    const params = new URLSearchParams({ part: "snippet", playlistId: id, maxResults: "50", key: apiKey });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await requestJson(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`);
    tracks.push(...(page.items ?? []).map((item) => ({
      id: item.snippet?.resourceId?.videoId,
      title: item.snippet?.title,
      artist: item.snippet?.videoOwnerChannelTitle?.replace(/\s+-\s+Topic$/, ""),
      source: "youtube",
      sourceUrl: item.snippet?.resourceId?.videoId ? `https://www.youtube.com/watch?v=${item.snippet.resourceId.videoId}` : "",
    })));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return mergeTracks(parsePlaylistText(JSON.stringify(tracks), { filename: "youtube.json", provider: "youtube" }));
}
