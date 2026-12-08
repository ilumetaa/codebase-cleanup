import { describe, expect, it } from "vitest";
import { handleMp, type RoomState } from "@/lib/mpEngine";

function join(room: RoomState | null, id: string, username: string) {
  const result = handleMp(room, { a: "join", room: "TEST" }, { id, username, guest: true });
  expect(result.response.ok).toBe(true);
  const player = result.room?.players.find((candidate) => candidate.userId === id);
  expect(player).toBeDefined();
  return { room: result.room!, player: player! };
}

function sync(room: RoomState, player: { id: string; token: string }, extra: Record<string, unknown> = {}) {
  return handleMp(room, { a: "sync", room: "TEST", id: player.id, token: player.token, since: 0, ...extra });
}

describe("multiplayer room rules", () => {
  it("limits a room to 12 players", () => {
    let room: RoomState | null = null;
    for (let index = 0; index < 12; index++) room = join(room, `user-${index}`, `Player${index}`).room;
    const rejected = handleMp(room, { a: "join", room: "TEST" }, { id: "user-13", username: "Player13", guest: true });
    expect(rejected.response).toMatchObject({ ok: false, error: "ROOM IS FULL" });
  });

  it("requires a valid player token for synchronization", () => {
    const { room, player } = join(null, "user-1", "SwiftFox");
    const result = handleMp(room, { a: "sync", room: "TEST", id: player.id, token: "wrong", since: 0 });
    expect(result.response).toMatchObject({ ok: false, expired: true });
  });

  it("applies damage only when both players enable PvP and records a knockout", () => {
    const first = join(null, "user-1", "Attacker");
    const second = join(first.room, "user-2", "Victim");
    const room = second.room;
    for (const player of room.players) player.protectUntil = 0;

    const blocked = sync(room, first.player, { hits: [{ v: second.player.id, dmg: 100 }] });
    expect(blocked.room?.players.find((player) => player.id === second.player.id)?.hp).toBe(100);

    sync(room, first.player, { cmd: [{ c: "pvp", on: true }] });
    sync(room, second.player, { cmd: [{ c: "pvp", on: true }] });
    const hit = sync(room, first.player, { hits: [{ v: second.player.id, dmg: 100 }] });
    expect(hit.room?.players.find((player) => player.id === second.player.id)).toMatchObject({ hp: 0, dead: true });
    expect(hit.stats).toEqual([
      { userId: "user-1", guest: true, kills: 1, deaths: 0 },
      { userId: "user-2", guest: true, kills: 0, deaths: 1 },
    ]);
  });

  it("locks PvP during combat and requires more than half the room to pass a vote", () => {
    const first = join(null, "user-1", "Attacker");
    const second = join(first.room, "user-2", "Victim");
    const room = second.room;
    for (const player of room.players) player.protectUntil = 0;
    sync(room, first.player, { cmd: [{ c: "pvp", on: true }] });
    sync(room, second.player, { cmd: [{ c: "pvp", on: true }] });
    sync(room, first.player, { hits: [{ v: second.player.id, dmg: 10 }] });
    const locked = sync(room, first.player, { cmd: [{ c: "pvp", on: false }] });
    expect(locked.room?.players.find((player) => player.id === first.player.id)?.pvp).toBe(true);

    const proposed = sync(room, first.player, { cmd: [{ c: "propose", kind: "map", map: 1 }] });
    expect(proposed.room?.map).toBe(0);
    expect(proposed.room?.vote).not.toBeNull();
    const passed = sync(room, second.player, { cmd: [{ c: "vote", yes: true }] });
    expect(passed.room?.map).toBe(1);
    expect(passed.room?.vote).toBeNull();
  });
});
