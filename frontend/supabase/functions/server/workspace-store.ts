import { createClient } from "jsr:@supabase/supabase-js@2.49.8";

// Keep using the existing Supabase table so saved demo workspaces stay accessible.
// Schema: key TEXT PRIMARY KEY, value JSONB NOT NULL.
const table = "kv_store_8647abe8";

function client() {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) throw new Error("Supabase storage is not configured.");
  return createClient(url, serviceRoleKey);
}

export async function set(key: string, value: unknown): Promise<void> {
  const { error } = await client().from(table).upsert({ key, value });
  if (error) throw new Error(error.message);
}

export async function get(key: string): Promise<unknown> {
  const { data, error } = await client().from(table).select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value;
}
