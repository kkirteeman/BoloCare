import cors from "cors";
import express, { type Express } from "express";
import { AppError, errorHandler, notFoundHandler } from "./errors";
import type { SqliteDatabase } from "./db";
import { createRoutes } from "./routes";

export function createApp(
  db: SqliteDatabase,
  allowedOrigins: string[],
): Express {
  const app = express();

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError("Origin is not allowed by CORS.", 403));
      },
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_request, response) => {
    db.prepare("SELECT 1").get();
    response.json({
      status: "ok",
      database: "ok",
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api", createRoutes(db));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
