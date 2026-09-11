import { requestJson } from "./http.mjs";

export class TrebloClient {
  constructor({ apiKey, baseUrl, trebloApiKey, trebloBaseUrl, model = "v3", pollIntervalMs = 5000, pollTimeoutMs = 900_000 }) {
    this.apiKey = apiKey ?? trebloApiKey;
    this.baseUrl = baseUrl ?? trebloBaseUrl;
    this.model = model;
    this.pollIntervalMs = pollIntervalMs;
    this.pollTimeoutMs = pollTimeoutMs;
  }

  get hasKey() {
    return Boolean(this.apiKey);
  }

  headers() {
    return { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" };
  }

  async createGeneration({ tags, prompt }) {
    if (!this.hasKey) throw new Error("TREBLO_API_KEY is not configured.");
    return requestJson(`${this.baseUrl}/generations/${this.model}`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        tags,
        prompt,
        enable_streaming: true,
        stream_format: "mp3",
        output_format: "mp3",
        align_lyrics: true,
      }),
    });
  }

  async getStatus(taskId) {
    return requestJson(`${this.baseUrl}/generations/status/${encodeURIComponent(taskId)}`, { headers: this.headers() });
  }

  async getGeneration(taskId) {
    return requestJson(`${this.baseUrl}/generations/${encodeURIComponent(taskId)}`, { headers: this.headers() });
  }

  async waitForCompletion(taskId, onStatus = () => {}) {
    const deadline = Date.now() + this.pollTimeoutMs;
    while (Date.now() < deadline) {
      const status = await this.getStatus(taskId);
      onStatus(status.status);
      if (status.status === "SUCCESS") return this.getGeneration(taskId);
      if (status.status === "FAILURE") throw new Error("Treblo reported FAILURE for the generation.");
      await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
    }
    throw new Error(`Timed out waiting for Treblo task ${taskId}.`);
  }
}
