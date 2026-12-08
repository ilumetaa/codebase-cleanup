import { createFileRoute } from "@tanstack/react-router";
import { clearGuestCookie, signOut } from "@/lib/serverPlayer";

export const Route = createFileRoute("/api/auth/logout")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          await signOut(request);
          return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store", "Set-Cookie": clearGuestCookie(request) } });
        } catch (error) {
          console.error("Could not log out player", error);
          return Response.json({ ok: false, error: "SERVER ERROR" }, { status: 500 });
        }
      },
    },
  },
});
