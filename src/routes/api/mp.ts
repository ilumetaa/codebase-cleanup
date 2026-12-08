import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { handleStoredMp } from "@/lib/mpStore";
import { getOrCreatePlayer } from "@/lib/serverPlayer";
import type { MpUser } from "@/lib/mpEngine";

const eventSchema = z.record(z.string(), z.unknown());
const requestSchema = z.object({
  a: z.enum(["join", "sync", "leave"]),
  room: z.string().max(16).optional(),
  id: z.string().max(32).optional(),
  token: z.string().max(64).optional(),
  since: z.number().finite().nonnegative().max(1000000000).optional(),
  st: eventSchema.optional(),
  ev: z.array(eventSchema).max(200).optional(),
  cmd: z.array(eventSchema).max(20).optional(),
  hits: z.array(eventSchema).max(40).optional(),
}).passthrough();

export const Route = createFileRoute("/api/mp")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let input: unknown;
        try {
          const raw = await request.text();
          if (raw.length > 2_000_000) return Response.json({ ok: false, error: "REQUEST TOO LARGE" }, { status: 413 });
          input = raw ? JSON.parse(raw) : {};
        } catch {
          return Response.json({ ok: false, error: "BAD REQUEST" }, { status: 400 });
        }
        const parsed = requestSchema.safeParse(input);
        if (!parsed.success) return Response.json({ ok: false, error: "BAD REQUEST" }, { status: 400 });
        try {
          let user: MpUser | null = null;
          let cookie: string | undefined;
          if (parsed.data.a === "join") {
            const session = await getOrCreatePlayer(request);
            user = session.user;
            cookie = session.cookie;
          }
          const result = await handleStoredMp(parsed.data, user);
          return Response.json(result, { headers: { "Cache-Control": "no-store", ...(cookie ? { "Set-Cookie": cookie } : {}) } });
        } catch (error) {
          console.error("Multiplayer request failed", error);
          return Response.json({ ok: false, error: "SERVER ERROR" }, { status: 500, headers: { "Cache-Control": "no-store" } });
        }
      },
    },
  },
});
