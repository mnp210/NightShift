import { loadConfig } from "@reponight/shared";
import { createApp } from "./app.js";

const config = loadConfig();
const app = createApp({ config });

const server = app.listen(config.PORT, "127.0.0.1", () => {
  console.log(
    `RepoNight API listening on http://127.0.0.1:${config.PORT} (env=${config.NODE_ENV})`
  );
});

function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close((err) => {
    if (err) {
      console.error(err);
      process.exit(1);
    }
    process.exit(0);
  });
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
