import cors from "cors";
import express, { type Express, type Request } from "express";
import { AppError, errorHandler, notFoundHandler } from "./errors";
import type { SqliteDatabase } from "./db";
import { createRoutes } from "./routes";
import { createWorkflowRoutes } from "./workflow";

export function createApp(
  db: SqliteDatabase,
  allowedOrigins: string[],
  resetEnabled = false,
  allowAfterHoursBooking = false,
): Express {
  const app = express();

  app.use(
    cors<Request>((request, callback) => {
      const origin = request.get("Origin");
      const sameOrigin = `${request.protocol}://${request.get("Host")}`;
      if (!origin || origin === sameOrigin || allowedOrigins.includes(origin)) {
        callback(null, { origin: origin ?? false });
        return;
      }
      callback(new AppError("Origin is not allowed by CORS.", 403));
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

  app.use("/api", createRoutes(db, allowAfterHoursBooking));
  app.use("/api", createWorkflowRoutes(db, resetEnabled));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
