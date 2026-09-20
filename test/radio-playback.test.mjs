import test from "node:test";
import assert from "node:assert/strict";
import { findNextPlayableJob, listPlayableJobs, waitForNextPlayable } from "../public/radio-playback.mjs";

const job = (id, createdAt = id) => ({
  id,
  createdAt,
  status: "SUCCESS",
  audioUrl: `https://cdn.example/${id}.mp3`,
});

test("playback queue keeps only unplayed, valid audio jobs in order", () => {
  const state = {
    jobs: [
      job("later", "2024-02-01"),
      { ...job("played", "2024-01-01"), playedAt: "2024-02-02T00:00:00Z" },
      { ...job("invalid", "2024-01-02"), audioUrl: "not-a-url" },
      job("first", "2024-01-01"),
    ],
  };

  assert.deepEqual(listPlayableJobs(state).map(({ id }) => id), ["first", "later"]);
  assert.equal(findNextPlayableJob(state, "first").id, "later");
});

test("playback can prefetch while handing off to an already-ready song", async () => {
  let refills = 0;
  const result = await waitForNextPlayable({
    initialState: { jobs: [job("next")] },
    refill: async () => { refills += 1; },
    refresh: async () => ({ jobs: [] }),
    prefetch: true,
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(result.id, "next");
  assert.equal(refills, 1);
});

test("prefetch failures do not interrupt a ready handoff", async () => {
  const result = await waitForNextPlayable({
    initialState: { jobs: [job("next")] },
    refill: async () => { throw new Error("worker unavailable"); },
    refresh: async () => ({ jobs: [] }),
    prefetch: true,
  });

  assert.equal(result.id, "next");
  await new Promise((resolve) => setImmediate(resolve));
});

test("playback waits for an asynchronous refill before starting the next song", async () => {
  let state = { jobs: [] };
  let refreshCount = 0;
  const events = [];
  const next = job("next");

  const result = await waitForNextPlayable({
    initialState: state,
    refill: async () => events.push("refill"),
    refresh: async () => {
      refreshCount += 1;
      events.push(`refresh-${refreshCount}`);
      if (refreshCount === 2) state = { jobs: [next] };
      return state;
    },
    sleep: async () => events.push("wait"),
    maxAttempts: 3,
    intervalMs: 0,
  });

  assert.equal(result.id, "next");
  assert.deepEqual(events, ["refill", "refresh-1", "wait", "refresh-2"]);
});

test("playback ignores a stale error while the new refill is running", async () => {
  let refreshCount = 0;
  const result = await waitForNextPlayable({
    initialState: {
      jobs: [],
      lastError: "previous worker failure",
      lastRunAt: "before",
      config: { hasTrebloKey: true, pollTimeoutMs: 3_000 },
    },
    refill: async () => {},
    refresh: async () => {
      refreshCount += 1;
      return refreshCount === 1
        ? { jobs: [], running: true, lastError: "previous worker failure", lastRunAt: "before" }
        : { jobs: [job("next")], running: false, lastError: null, lastRunAt: "after" };
    },
    sleep: async () => {},
    maxAttempts: 1,
    intervalMs: 1_000,
  });

  assert.equal(result.id, "next");
  assert.equal(refreshCount, 2);
});

test("playback honors the configured generation timeout for slow refills", async () => {
  let refreshCount = 0;
  const result = await waitForNextPlayable({
    initialState: { jobs: [], config: { hasTrebloKey: true, pollTimeoutMs: 3_000 } },
    refill: async () => {},
    refresh: async () => {
      refreshCount += 1;
      return refreshCount === 3 ? { jobs: [job("slow")] } : { jobs: [], running: true };
    },
    sleep: async () => {},
    maxAttempts: 1,
    intervalMs: 1_000,
  });

  assert.equal(result.id, "slow");
  assert.equal(refreshCount, 3);
});
