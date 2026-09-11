export async function requestJson(url, {
  method = "GET",
  headers = {},
  body,
  timeoutMs = 30_000,
} = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers: {
        Accept: "application/json",
        ...headers,
      },
      body,
      signal: controller.signal,
    });
    const raw = await response.text();
    let payload;
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      payload = { raw };
    }
    if (!response.ok) {
      const detail = payload?.error?.message ?? payload?.error ?? payload?.message ?? raw;
      const error = new Error(`${response.status} ${response.statusText}: ${detail}`);
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  } finally {
    clearTimeout(timeout);
  }
}
