function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function splitCsvLine(line) {
  const fields = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"' && line[i + 1] === '"' && quoted) {
      field += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if ((char === "," || char === "\t") && !quoted) {
      fields.push(field.trim());
      field = "";
    } else {
      field += char;
    }
  }
  fields.push(field.trim());
  return fields;
}

function parseArtistTitle(value) {
  const clean = text(value);
  const separator = clean.indexOf(" - ");
  if (separator > 0) {
    return { artist: clean.slice(0, separator).trim(), title: clean.slice(separator + 3).trim() };
  }
  return { artist: "", title: clean };
}

function normalize(item, fallbackSource = "upload") {
  const object = item && typeof item === "object" ? item : {};
  let artist = text(object.artist ?? object.artistName ?? object.artists?.[0]?.name);
  let title = text(object.title ?? object.name ?? object.trackName ?? object.song);
  if (!artist && title) {
    const parsed = parseArtistTitle(title);
    artist = parsed.artist;
    title = parsed.title;
  }
  if (!artist || !title) return null;
  return {
    id: text(object.id ?? object.trackId ?? object.videoId) || `${artist}:${title}`,
    artist,
    title,
    album: text(object.album ?? object.albumName ?? object.album?.name),
    source: text(object.source ?? object.provider) || fallbackSource,
    sourceUrl: text(object.sourceUrl ?? object.url ?? object.externalUrl ?? object.webpageUrl),
  };
}

function parseJson(data, fallbackSource) {
  const candidates = Array.isArray(data)
    ? data
    : data.items ?? data.tracks?.items ?? data.tracks ?? data.data ?? [];
  return candidates.map((item) => normalize(item.track ?? item, fallbackSource)).filter(Boolean);
}

function parseM3u(source) {
  const rows = source.split(/\r?\n/);
  const tracks = [];
  let pending = null;
  for (const row of rows) {
    const line = row.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      const label = line.slice(line.indexOf(",") + 1);
      pending = parseArtistTitle(label);
      continue;
    }
    if (line.startsWith("#")) continue;
    const parsed = pending ?? parseArtistTitle(line);
    const normalized = normalize({ ...parsed, sourceUrl: line }, "m3u");
    if (normalized) tracks.push(normalized);
    pending = null;
  }
  return tracks;
}

function parseCsv(source, fallbackSource) {
  const rows = source.split(/\r?\n/).filter((line) => line.trim());
  if (!rows.length) return [];
  const header = splitCsvLine(rows[0]).map((cell) => cell.toLowerCase());
  const artistIndex = header.findIndex((cell) => /artist|creator|author/.test(cell));
  const titleIndex = header.findIndex((cell) => /title|track|song|name/.test(cell));
  const urlIndex = header.findIndex((cell) => /url|link/.test(cell));
  if (artistIndex < 0 || titleIndex < 0) return rows.map((row) => normalize(parseArtistTitle(row), fallbackSource)).filter(Boolean);
  return rows.slice(1).map((row) => {
    const fields = splitCsvLine(row);
    return normalize({ artist: fields[artistIndex], title: fields[titleIndex], sourceUrl: fields[urlIndex] }, fallbackSource);
  }).filter(Boolean);
}

export function parsePlaylistText(source, { filename = "playlist.txt", provider = "upload" } = {}) {
  const lower = filename.toLowerCase();
  const body = String(source ?? "").replace(/^\uFEFF/, "");
  if (lower.endsWith(".json") || body.trim().startsWith("{") || body.trim().startsWith("[")) {
    return parseJson(JSON.parse(body), provider);
  }
  if (lower.endsWith(".m3u") || lower.endsWith(".m3u8") || body.trimStart().startsWith("#EXTM3U")) {
    return parseM3u(body);
  }
  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) return parseCsv(body, provider);
  return body.split(/\r?\n/).map((line) => normalize(parseArtistTitle(line), provider)).filter(Boolean);
}

export function mergeTracks(...collections) {
  const seen = new Set();
  return collections.flat().filter((track) => {
    const key = `${track.artist.toLocaleLowerCase()}\u0000${track.title.toLocaleLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
