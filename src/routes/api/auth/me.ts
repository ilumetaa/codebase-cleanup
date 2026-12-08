import { createFileRoute } from "@tanstack/react-router";
import { getOrCreatePlayer } from "@/lib/serverPlayer";

export const Route = createFileRoute("/api/auth/me")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const session = await getOrCreatePlayer(request);
          return Response.json(
            { ok: true, user: session.user },
            { headers: { "Cache-Control": "no-store", ...(session.cookie ? { "Set-Cookie": session.cookie } : {}) } },
          );
        } catch (error) {
          console.error("Could not load player", error);
          return Response.json({ ok: false, error: "SERVER ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
        }
      },
    },
  },
});
