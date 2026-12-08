import type { Json as DatabaseJson } from "@/integrations/supabase/types";
import type { Json, MpUser, RoomState, StatDelta } from "./mpEngine";
import { cleanRoomCode, handleMp } from "./mpEngine";

interface StoredRoom {
  state: RoomState;
  version: number;
}

async function recordStats(stats: StatDelta[]): Promise<void> {
  if (!stats.length) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  for (const stat of stats) {
    const { error } = await supabaseAdmin.rpc("record_mp_stat", {
      p_player_id: stat.userId,
      p_is_guest: stat.guest,
      p_kills: stat.kills,
      p_deaths: stat.deaths,
    });
    if (error) console.error("Could not save player stats", error.message);
  }
}

async function loadRoom(code: string): Promise<StoredRoom | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("mp_rooms").select("state, version").eq("code", code).maybeSingle();
  if (error) throw error;
  return data ? { state: data.state as unknown as RoomState, version: data.version } : null;
}

async function saveRoom(code: string, stored: StoredRoom | null, room: RoomState): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  if (room.players.length === 0) {
    if (!stored) return true;
    const { data, error } = await supabaseAdmin.from("mp_rooms").delete().eq("code", code).eq("version", stored.version).select("code");
    if (error) throw error;
    return data.length > 0;
  }
  const state = room as unknown as NonNullable<DatabaseJson>;
  if (!stored) {
    const { error } = await supabaseAdmin.from("mp_rooms").insert({ code, state });
    if (!error) return true;
    if (error.code === "23505") return false;
    throw error;
  }
  const { data, error } = await supabaseAdmin
    .from("mp_rooms")
    .update({ state, version: stored.version + 1, updated_at: new Date().toISOString() })
    .eq("code", code)
    .eq("version", stored.version)
    .select("code");
  if (error) throw error;
  return data.length > 0;
}

async function removeAccountFromOtherRooms(userId: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("mp_rooms").select("code, state, version").limit(1000);
  if (error) throw error;
  for (const row of data) {
    const room = row.state as unknown as RoomState;
    const existing = room.players.find((player) => player.userId === userId);
    if (!existing) continue;
    const result = handleMp(room, { a: "leave", id: existing.id, token: existing.token, room: row.code });
    if (result.room) await saveRoom(row.code, { state: room, version: row.version }, result.room);
  }
}

export async function handleStoredMp(body: Json, user?: MpUser | null): Promise<Json> {
  const action = String(body.a ?? "");
  const code = cleanRoomCode(body.room);
  if (action === "join" && user) await removeAccountFromOtherRooms(user.id);

  for (let attempt = 0; attempt < 5; attempt++) {
    const stored = await loadRoom(code);
    const result = handleMp(stored?.state ?? null, body, user);
    if (!result.room) return result.response;
    if (result.response.expired || result.response.error === "UNKNOWN ACTION") return result.response;
    const saved = await saveRoom(code, stored, result.room);
    if (!saved) continue;
    await recordStats(result.stats);
    return result.response;
  }
  return { ok: false, error: "ROOM IS BUSY - TRY AGAIN" };
}
