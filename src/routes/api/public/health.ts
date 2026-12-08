import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { error } = await supabaseAdmin.from("profiles").select("id", { head: true, count: "exact" }).limit(1);
          if (error) throw error;
          return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
        } catch {
          return Response.json({ ok: false }, { status: 500, headers: { "Cache-Control": "no-store" } });
        }
      },
    },
  },
});
