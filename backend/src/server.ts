import { app } from "./app.js";
import { config } from "./config.js";
import { migrate, pool, waitForDb } from "./db.js";

async function main() {
  await waitForDb();
  await migrate();
  const server = app.listen(config.port, () => {
    console.log(`API listening on :${config.port} (version ${config.appVersion})`);
  });

  // Graceful shutdown for docker stop / K8s pod termination
  const shutdown = () => {
    console.log("Shutting down...");
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
