import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { createAuthClient, getRegisteredProfileById } from "@/lib/serverPlayer";

const loginSchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(72) });

export const Route = createFileRoute("/api/auth/login")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let input: unknown;
        try {
          input = await request.json();
        } catch {
          return Response.json({ ok: false, error: "BAD REQUEST" }, { status: 400 });
        }
        const parsed = loginSchema.safeParse(input);
        if (!parsed.success) return Response.json({ ok: false, error: "ENTER EMAIL AND PASSWORD" }, { status: 400 });
        try {
          const { data, error } = await createAuthClient().auth.signInWithPassword(parsed.data);
          if (error || !data.session || !data.user) return Response.json({ ok: false, error: "WRONG EMAIL OR PASSWORD" }, { status: 401 });
          const user = await getRegisteredProfileById(data.user.id);
          if (!user) return Response.json({ ok: false, error: "PLAYER PROFILE NOT FOUND" }, { status: 500 });
          return Response.json(
            { ok: true, user, session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          console.error("Could not log in player", error);
          return Response.json({ ok: false, error: "SERVER ERROR" }, { status: 500 });
        }
      },
    },
  },
});
