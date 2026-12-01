import { resolve } from "node:path";
import { createApp } from "./app.ts";
import { openCatalog } from "./catalog/open-catalog.ts";
import { readConfig } from "./config/runtime-config.ts";

const config = readConfig();
const catalog = await openCatalog({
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
