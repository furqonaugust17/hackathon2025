import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { openDb } from "../src/db.js";
import { backup } from "../src/maintenance.js";

const { dataDir } = loadConfig();
console.log(backup(openDb(join(dataDir, "app.db")), join(dataDir, "backups")));
