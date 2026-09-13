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
  const lockDir = path.join(dataDir, "radio.lock");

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

  function acquireLock({ staleMs = 30 * 60 * 1000 } = {}) {
    try {
      fs.mkdirSync(lockDir);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const age = Date.now() - fs.statSync(lockDir).mtimeMs;
      if (age < staleMs) throw new Error("A radio cycle is already running.");
      fs.rmdirSync(lockDir);
      fs.mkdirSync(lockDir);
    }
    return () => {
      try { fs.rmdirSync(lockDir); } catch (error) { if (error.code !== "ENOENT") throw error; }
    };
  }

  return { file, load, save, acquireLock };
}
