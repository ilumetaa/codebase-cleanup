import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { createAuthClient, getOrCreatePlayer, getRegisteredProfileById, usernameTaken, validUsername } from "@/lib/serverPlayer";

const registrationSchema = z.object({
  username: z.string().trim().min(3).max(14),
  email: z.string().trim().email().max(254),
  password: z.string().min(6).max(72),
});

export const Route = createFileRoute("/api/auth/register")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let input: unknown;
        try {
          input = await request.json();
        } catch {
          return Response.json({ ok: false, error: "BAD REQUEST" }, { status: 400 });
        }
        const parsed = registrationSchema.safeParse(input);
        if (!parsed.success) return Response.json({ ok: false, error: "ENTER A VALID EMAIL, USERNAME AND PASSWORD (6+ CHARACTERS)" }, { status: 400 });
        const { username, email, password } = parsed.data;
        if (!validUsername(username)) return Response.json({ ok: false, error: "USERNAME: 3-14 LETTERS, NUMBERS, _ OR -" }, { status: 400 });
        try {
          const current = await getOrCreatePlayer(request);
          if (await usernameTaken(username, current.user.guest ? current.user.id : undefined)) {
            return Response.json({ ok: false, error: "USERNAME ALREADY TAKEN" }, { status: 409 });
          }
          const auth = createAuthClient();
          const { data, error } = await auth.auth.signUp({
            email,
            password,
            options: { emailRedirectTo: new URL(request.url).origin, data: { username } },
          });
          if (error) return Response.json({ ok: false, error: error.message.includes("already") ? "ACCOUNT ALREADY EXISTS" : "COULD NOT CREATE ACCOUNT" }, { status: 400 });
          if (!data.user) return Response.json({ ok: false, error: "COULD NOT CREATE ACCOUNT" }, { status: 500 });
          const headers = { "Cache-Control": "no-store", ...(current.cookie ? { "Set-Cookie": current.cookie } : {}) };
          if (!data.session) return Response.json({ ok: true, needsConfirmation: true }, { headers });
          const user = await getRegisteredProfileById(data.user.id);
          return Response.json({ ok: true, needsConfirmation: false, user, session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } }, { headers });
        } catch (error) {
          console.error("Could not register player", error);
          return Response.json({ ok: false, error: "SERVER ERROR" }, { status: 500 });
        }
      },
    },
  },
});
