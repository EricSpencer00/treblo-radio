const isPlayableUrl = (value) => {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
};

function sortJobs(left, right) {
  return String(left.createdAt).localeCompare(String(right.createdAt))
    || String(left.id).localeCompare(String(right.id));
}

export function listPlayableJobs(state) {
  return (Array.isArray(state?.jobs) ? state.jobs : [])
    .filter((job) => !job.playedAt && job.status === "SUCCESS" && isPlayableUrl(job.audioUrl))
    .sort(sortJobs);
}

export function findNextPlayableJob(state, excludedJobId = "") {
  return listPlayableJobs(state).find((job) => job.id !== excludedJobId) ?? null;
}

export async function waitForNextPlayable({
  initialState,
  excludedJobId = "",
  refill,
  refresh,
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
  maxAttempts = 900,
  intervalMs = 1_000,
  prefetch = false,
}) {
  let job = findNextPlayableJob(initialState, excludedJobId);
  if (job) {
    if (prefetch) Promise.resolve().then(refill).catch(() => {});
    return job;
  }
  if (initialState?.config && !initialState.config.hasTrebloKey) {
    throw new Error("Connect Treblo to generate a station.");
  }

  const initialLastError = initialState?.lastError ?? null;
  const initialLastRunAt = initialState?.lastRunAt ?? null;
  const configuredTimeout = Number(initialState?.config?.pollTimeoutMs);
  const attempts = Number.isFinite(configuredTimeout) && configuredTimeout > 0
    ? Math.max(1, Math.ceil(configuredTimeout / Math.max(1, intervalMs)))
    : maxAttempts;

  await refill();
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const state = await refresh();
    job = findNextPlayableJob(state, excludedJobId);
    if (job) return job;
    if (state?.lastError && state.running === false
      && (state.lastError !== initialLastError || state.lastRunAt !== initialLastRunAt)) {
      throw new Error(state.lastError);
    }
    if (attempt < attempts - 1) await sleep(intervalMs);
  }
  throw new Error("Treblo is still making the next song. Try again shortly.");
}
