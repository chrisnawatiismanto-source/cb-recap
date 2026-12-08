// Admin-only user management: create a login with a starting password, or remove one.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: me } = await admin.auth.getUser(token);
    const myEmail = me?.user?.email?.toLowerCase();
    if (!myEmail) return json({ error: "Not logged in" }, 401);
    const { data: row } = await admin.from("app_users").select("is_admin").eq("email", myEmail).maybeSingle();
    if (!row?.is_admin) return json({ error: "Only admins can manage users" }, 403);

    const { action, email: rawEmail, password, is_admin } = await req.json();
    const email = String(rawEmail || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Enter a valid email" }, 400);

    if (action === "create") {
      if (!password || String(password).length < 8) return json({ error: "Starting password must be at least 8 characters" }, 400);
      const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error && !/already/i.test(error.message)) return json({ error: error.message }, 400);
      if (error) { // existing login: reset its password so the new starting password works
        const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
        const u = list?.users.find((x) => x.email?.toLowerCase() === email);
        if (u) await admin.auth.admin.updateUserById(u.id, { password });
      }
      const { error: e2 } = await admin.from("app_users").upsert({ email, is_admin: !!is_admin });
      if (e2) return json({ error: e2.message }, 400);
      return json({ ok: true });
    }
    if (action === "remove") {
      if (email === myEmail) return json({ error: "You cannot remove yourself" }, 400);
      await admin.from("app_users").delete().eq("email", email); // access ends here (database rules check this list)
      const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
      const u = list?.users.find((x) => x.email?.toLowerCase() === email);
      if (u) await admin.auth.admin.deleteUser(u.id);
      return json({ ok: true });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
