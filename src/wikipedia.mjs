import { requestJson } from "./http.mjs";

export class WikipediaVerifier {
  constructor({ apiUrl, cutoff, wikipediaApiUrl, wikipediaCutoff }) {
    this.apiUrl = apiUrl ?? wikipediaApiUrl;
    this.cutoff = cutoff ?? wikipediaCutoff;
    this.cache = new Map();
  }

  async findExactArticle(artist) {
    const name = String(artist ?? "").trim();
    if (!name) return null;
    if (this.cache.has(name)) return this.cache.get(name);
    const params = new URLSearchParams({
      action: "query",
      format: "json",
      formatversion: "2",
      redirects: "no",
      titles: name,
      prop: "info|revisions",
      inprop: "url|displaytitle",
      rvprop: "timestamp",
      rvlimit: "1",
      rvdir: "older",
      rvstart: this.cutoff,
    });
    const data = await requestJson(`${this.apiUrl}?${params}`);
    const page = data.query?.pages?.[0];
    const exact = page && !page.missing && !page.redirect && page.title?.toLowerCase() === name.toLowerCase();
    const existedBeforeCutoff = exact && (page.revisions ?? []).some((revision) => revision.timestamp <= this.cutoff);
    const result = existedBeforeCutoff ? {
      title: page.title,
      pageId: page.pageid,
      url: page.fullurl,
      cutoff: this.cutoff,
    } : null;
    this.cache.set(name, result);
    return result;
  }
}

export async function verifyArtists(artists, verifier) {
  const eligibleArtists = [];
  const rejectedArtists = [];
  for (const artist of artists) {
    try {
      const article = await verifier.findExactArticle(artist);
      if (article) eligibleArtists.push({ name: article.title, inputName: artist, wikipedia: article });
      else rejectedArtists.push({ name: artist, reason: "No exact Wikipedia article present before the cutoff." });
    } catch (error) {
      rejectedArtists.push({ name: artist, reason: `Wikipedia lookup failed: ${error.message}` });
    }
  }
  return { eligibleArtists, rejectedArtists };
}
