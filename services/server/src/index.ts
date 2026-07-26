import { createServer } from "node:http";
import { config } from "./config.js";
import { closeDatabase, connectDatabase } from "./database.js";
import { createApplication } from "./app.js";

await connectDatabase();

const httpServer = createServer();
createApplication(httpServer);

httpServer.listen(config.PORT, "0.0.0.0", () => {
  console.info(`Access OS API listening on ${config.PUBLIC_API_URL}`);
});

async function shutdown(): Promise<void> {
  httpServer.close();
  await closeDatabase();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
