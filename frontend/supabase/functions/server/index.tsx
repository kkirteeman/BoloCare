import { Hono } from "npm:hono";
import { cors } from "npm:hono/cors";
import { logger } from "npm:hono/logger";
import * as kv from "./kv_store.tsx";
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
app.put("/make-server-8647abe8/workspace/:id", async (c) => {
  if (!workspacePattern.test(c.req.param("id"))) return c.json({ error: "Invalid workspace" }, 400);
  try {
    const { store } = await c.req.json();
    if (
      !store ||
      !Array.isArray(store.patients) ||
      !Array.isArray(store.medicines) ||
      !Array.isArray(store.prescriptions) ||
      !Array.isArray(store.supplies) ||
      JSON.stringify(store).length > 100000
    ) {
      return c.json({ error: "Invalid demo records" }, 400);
    }
    await kv.set(`bolocare:${c.req.param("id")}`, store);
    return c.json({ saved: true });
  } catch {
    return c.json({ error: "Unable to save workspace" }, 500);
  }
});
Deno.serve(app.fetch);
