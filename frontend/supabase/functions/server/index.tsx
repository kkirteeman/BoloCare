import { Hono } from "npm:hono";
import { cors } from "npm:hono/cors";
import { logger } from "npm:hono/logger";
import * as kv from "./workspace-store.ts";
const app = new Hono();

// Enable logger
app.use("*", logger(console.log));

// Enable CORS for all routes and methods
app.use(
  "/*",
  cors({
    origin: "*",
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    exposeHeaders: ["Content-Length"],
    maxAge: 600,
  }),
);

// Health check endpoint
app.get("/make-server-8647abe8/health", (c) => {
  return c.json({ status: "ok" });
});

// Isolated, unlisted demo workspaces. Never use this endpoint for real patient data.
const workspacePattern = /^[a-f0-9-]{36}$/;
app.get("/make-server-8647abe8/workspace/:id", async (c) => {
  if (!workspacePattern.test(c.req.param("id"))) return c.json({ error: "Invalid workspace" }, 400);
  try {
    const store = await kv.get(`bolocare:${c.req.param("id")}`);
    return c.json({ store: store ?? null });
  } catch {
    return c.json({ error: "Unable to load workspace" }, 500);
  }
});
function isDemoStore(store: Record<string, unknown> | null | undefined) {
  const collections = ["patients", "medicines", "prescriptions", "supplies"];
  return Boolean(store) &&
    collections.every((key) => Array.isArray(store?.[key])) &&
    JSON.stringify(store).length <= 100000;
}

app.put("/make-server-8647abe8/workspace/:id", async (c) => {
  if (!workspacePattern.test(c.req.param("id"))) return c.json({ error: "Invalid workspace" }, 400);
  try {
    const { store } = await c.req.json();
    if (!isDemoStore(store)) {
      return c.json({ error: "Invalid demo records" }, 400);
    }
    await kv.set(`bolocare:${c.req.param("id")}`, store);
    return c.json({ saved: true });
  } catch {
    return c.json({ error: "Unable to save workspace" }, 500);
  }
});
Deno.serve(app.fetch);
