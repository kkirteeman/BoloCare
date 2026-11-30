import "dotenv/config";
import path from "node:path";

function parsePort(value = "3001"): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  return port;
}

function parseOrigins(value: string | undefined): string[] {
  return (value ?? "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8443,http://127.0.0.1:8443")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export const config = {
  port: parsePort(process.env.PORT),
  host: process.env.HOST || "127.0.0.1",
  databasePath: path.resolve(process.env.DATABASE_PATH ?? "./data/bolocare.sqlite"),
  frontendOrigins: parseOrigins(process.env.FRONTEND_ORIGINS),
  allowAfterHoursBooking: process.env.ALLOW_AFTER_HOURS_BOOKING !== "false",
  resetEnabled: process.env.ENABLE_DEMO_RESET === "true" ||
    (process.env.ENABLE_DEMO_RESET === undefined && process.env.DATABASE_PATH === undefined),
};
