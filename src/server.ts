import { resolve } from "node:path";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { openStore } from "./products/store.ts";

const config = readConfig();
const catalog = await openStore({
  dataFile: resolve(config.dataFile),
  ...(config.databaseUrl ? { databaseUrl: config.databaseUrl } : {}),
  ...(config.databaseUrlUnpooled ? { databaseUrlUnpooled: config.databaseUrlUnpooled } : {}),
});

const app = createApp({ store: catalog.store, config });

const server = app.listen(config.port, () => {
  console.log(`La Gospa Mater API listening on port ${config.port} (catalog engine: ${catalog.engine})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => {
      void catalog.close().finally(() => process.exit(0));
    });
  });
}
