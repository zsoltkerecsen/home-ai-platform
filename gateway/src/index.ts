import { loadConfig } from "./config.js";
import type { Deps } from "./chat.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { MockProvider } from "./providers/mock.js";
import { OpenAICompatProvider } from "./providers/openaiCompat.js";
import type { Provider } from "./providers/types.js";
import { claudeClassifier } from "./router.js";
import { buildServer } from "./server.js";
import { PgStore } from "./store.js";

const config = loadConfig();
const store = new PgStore(config.databaseUrl);

const providers = new Map<string, Provider>();
if (config.keys.anthropic) providers.set("anthropic", new AnthropicProvider(config.keys.anthropic));
if (config.keys.google) providers.set("google", new OpenAICompatProvider("google", config.keys.google, config.googleBaseUrl));
if (config.keys.openai) providers.set("openai", new OpenAICompatProvider("openai", config.keys.openai, config.openaiBaseUrl));
if (config.mockProvider) providers.set("mock", new MockProvider());

const classifierDef = config.models.models.find((m) => m.id === config.models.classifierModel);
const deps: Deps = {
  config,
  store,
  providers,
  classifier:
    classifierDef?.provider === "anthropic" && config.keys.anthropic
      ? claudeClassifier(config.keys.anthropic, classifierDef)
      : undefined,
};

for (let attempt = 1; ; attempt++) {
  try {
    await store.migrate();
    break;
  } catch (err) {
    if (attempt >= 30) throw err;
    console.warn(`database not ready (${attempt}/30), retrying…`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const app = buildServer(deps);
app.log.info({ providers: [...providers.keys()], mock: config.mockProvider }, "providers configured");
if (providers.size === 0) app.log.warn("no provider API key set: every request will get an error message");

const shutdown = async () => {
  await app.close();
  await store.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

await app.listen({ port: config.port, host: config.host });
