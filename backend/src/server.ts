import { createApp } from "./app";
import { config } from "./config";
import { openDatabase, initializeDatabase } from "./db";
import { seedDemoData } from "./seed";

function startServer(): void {
  const db = openDatabase(config.databasePath);
  initializeDatabase(db);
  seedDemoData(db);

  const app = createApp(db, config.frontendOrigins, config.resetEnabled, config.allowAfterHoursBooking);
  const server = app.listen(config.port, config.host, () => {
    console.log(`BoloCare API listening on http://localhost:${config.port}`);
  });

  const shutdown = () => {
    server.close((error) => {
      db.close();
      if (error) {
        console.error("Error while shutting down the BoloCare API.", error);
        process.exitCode = 1;
      }
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

try {
  startServer();
} catch (error) {
  console.error("Failed to start the BoloCare API.", error);
  process.exitCode = 1;
}
