import fs from "node:fs";
import path from "node:path";

function initialState() {
  return {
    importedAt: null,
    source: null,
    playlist: [],
    eligibleArtists: [],
    rejectedArtists: [],
    deniedArtists: [],
    jobs: [],
    cursor: 0,
    lastRunAt: null,
    lastError: null,
  };
}

export function createStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, "radio.json");

  function load() {
    if (!fs.existsSync(file)) return initialState();
    try {
      return { ...initialState(), ...JSON.parse(fs.readFileSync(file, "utf8")) };
    } catch (error) {
      throw new Error(`Could not read ${file}: ${error.message}`);
    }
  }

  function save(state) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
    return state;
  }

  return { file, load, save };
}
