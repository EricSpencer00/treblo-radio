import { config } from "./config.mjs";
import { createStore } from "./store.mjs";
import { TrebloClient } from "./treblo.mjs";
import { runRadioCycle } from "./radio.mjs";

const store = createStore(config.dataDir);
const treblo = config.trebloMode === "ui"
  ? new (await import("./treblo-ui.mjs")).TrebloUiClient(config)
  : new TrebloClient(config);
const client = await treblo;

try {
  const result = await runRadioCycle({
    store,
    treblo: client,
    styleTags: config.styleTags,
    queueTarget: config.queueTarget,
  });
  console.log(JSON.stringify({ ok: true, created: result.created, ready: result.ready, stateFile: store.file }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: error.message, stateFile: store.file }, null, 2));
  process.exitCode = 1;
} finally {
  if (typeof client.close === "function") await client.close();
}
