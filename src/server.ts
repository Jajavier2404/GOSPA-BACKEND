import { resolve } from "node:path";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { JsonProductStore } from "./products.ts";

const config = readConfig();
const store = await JsonProductStore.open(resolve(config.dataFile));
const app = createApp({ config, store });

app.listen(config.port, () => {
  console.log(`La Gospa Mater API listening on port ${config.port}`);
});
