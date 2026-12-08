export interface Json {
  [key: string]: unknown;
  a?: unknown;
  room?: unknown;
  id?: unknown;
  token?: unknown;
  st?: unknown;
  ev?: unknown;
  cmd?: unknown;
  hits?: unknown;
  since?: unknown;
  c?: unknown;
  on?: unknown;
  kind?: unknown;
  map?: unknown;
  yes?: unknown;
  text?: unknown;
  v?: unknown;
  dmg?: unknown;
  imp?: unknown;
  rag?: unknown;
  w?: unknown;
  d?: unknown;
  expired?: unknown;
  error?: unknown;
  ok?: unknown;
  k?: unknown;
}

export interface MpUser {
  id: string;
  username: string;
  guest: boolean;
}

export interface NetEvent {
  seq: number;
  k: string;
  from?: string;
  to?: string;
  d?: unknown;
  [key: string]: unknown;
}

interface Vote {
  id: number;
  kind: "map" | "rebuild";
  map: number;
  by: string;
  yes: string[];
  no: string[];
  expires: number;
}

interface Player {
  id: string;
  token: string;
  userId: string;
  isGuest: boolean;
  name: string;
  color: string;
  st: Json | null;
  lastSeen: number;
  pvp: boolean;
  hp: number;
  dead: boolean;
  protectUntil: number;
  combat: string[];
  kills: number;
  deaths: number;
  joinedAt: number;
}

interface KickedPlayer {
  id: string;
  reason: string;
  at: number;
}

export interface RoomState {
  code: string;
  players: Player[];
  seq: number;
  events: NetEvent[];
  worldLog: NetEvent[];
  worldLogWeight: number;
  map: number;
  vote: Vote | null;
  voteSeq: number;
  lastVoteEnd: number;
  hostId: string | null;
  kicked: KickedPlayer[];
}

export interface StatDelta {
  userId: string;
  guest: boolean;
  kills: number;
  deaths: number;
}

export interface EngineResult {
  room: RoomState | null;
  response: Json;
  stats: StatDelta[];
}

export const MAP_COUNT = 4;
export const MAX_PLAYERS = 12;
export const MAX_HP = 100;
const PLAYER_TIMEOUT_MS = 20000;
const VOTE_TIME_MS = 20000;
const VOTE_COOLDOWN_MS = 2500;
const MAX_EVENTS = 1500;
const MAX_LOG_WEIGHT = 250000;
const COLORS = ["#ff6a4d", "#4db8ff", "#7dff6a", "#ffd84a", "#d06aff", "#4dffd8", "#ff8ad8", "#ffa94d", "#a0b4ff", "#c8ff4d", "#ff4d79", "#8affc8"];
const WORLD_KINDS = new Set(["carve", "stamp", "burn", "vdmg", "vpark"]);

const now = () => Date.now();

function rid(n = 10): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let out = "";
  for (const byte of bytes) out += chars[byte % chars.length];
  return out;
}

export function cleanRoomCode(code: unknown): string {
  return String(code ?? "").toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 16) || "LOBBY";
}

function cleanName(name: unknown): string {
  return String(name ?? "").replace(/[^\w \-.!?]/g, "").trim().slice(0, 14) || `PLAYER${Math.floor(Math.random() * 900 + 100)}`;
}

export function createRoom(code: string): RoomState {
  return {
    code,
    players: [],
    seq: 0,
    events: [],
    worldLog: [],
    worldLogWeight: 0,
    map: 0,
    vote: null,
    voteSeq: 0,
    lastVoteEnd: 0,
    hostId: null,
    kicked: [],
  };
}

function push(room: RoomState, event: Omit<NetEvent, "seq">): NetEvent {
  const saved = { ...event, seq: ++room.seq } as NetEvent;
  room.events.push(saved);
  if (room.events.length > MAX_EVENTS) room.events.splice(0, room.events.length - MAX_EVENTS);
  if (WORLD_KINDS.has(saved.k)) {
    const weight = Array.isArray(saved.d) ? saved.d.length : 1;
    if (room.worldLogWeight + weight <= MAX_LOG_WEIGHT) {
      room.worldLog.push(saved);
      room.worldLogWeight += weight;
    }
  }
  return saved;
}

function sys(room: RoomState, text: string, to?: string, tone = "info"): void {
  push(room, { k: "msg", text, to, tone });
}

function pickHost(room: RoomState): void {
  if (room.hostId && room.players.some((player) => player.id === room.hostId)) return;
  const sorted = [...room.players].sort((a, b) => a.joinedAt - b.joinedAt);
  room.hostId = sorted[0]?.id ?? null;
}

function hasCombat(room: RoomState, player: Player): boolean {
  player.combat = player.combat.filter((id) => {
    const other = room.players.find((candidate) => candidate.id === id);
    return !!other && !other.dead;
  });
  return player.combat.length > 0;
}

function clearCombatWith(room: RoomState, id: string): void {
  for (const other of room.players) other.combat = other.combat.filter((playerId) => playerId !== id);
  const player = room.players.find((candidate) => candidate.id === id);
  if (player) player.combat = [];
}

function removePlayer(room: RoomState, id: string, reason: string): void {
  const player = room.players.find((candidate) => candidate.id === id);
  if (!player) return;
  room.players = room.players.filter((candidate) => candidate.id !== id);
  clearCombatWith(room, id);
  if (room.vote) {
    room.vote.yes = room.vote.yes.filter((playerId) => playerId !== id);
    room.vote.no = room.vote.no.filter((playerId) => playerId !== id);
  }
  push(room, { k: "leave", id });
  sys(room, `${player.name} ${reason}`);
  pickHost(room);
}

function resolveVote(room: RoomState): void {
  const vote = room.vote;
  if (!vote) return;
  const total = room.players.length;
  let result: "pass" | "fail" | null = null;
  if (vote.yes.length * 2 > total) result = "pass";
  else if (vote.no.length * 2 >= total) result = "fail";
  else if (now() > vote.expires) result = "fail";
  if (!result) return;
  room.vote = null;
  room.lastVoteEnd = now();
  const label = vote.kind === "map" ? `MAP CHANGE (${vote.map + 1}/${MAP_COUNT})` : "REBUILD";
  push(room, { k: "voteEnd", vote: vote.id, result, kind: vote.kind, yes: vote.yes.length, no: vote.no.length, total });
  if (result === "pass") {
    sys(room, `VOTE PASSED: ${label}`, undefined, "good");
    room.worldLog = [];
    room.worldLogWeight = 0;
    if (vote.kind === "map") room.map = vote.map;
    for (const player of room.players) {
      if (vote.kind === "map") {
        player.hp = MAX_HP;
        player.dead = false;
        player.combat = [];
        player.protectUntil = now() + 3000;
      }
    }
    push(room, { k: "reset", map: room.map, rebuild: vote.kind === "rebuild" });
  } else {
    sys(room, `VOTE FAILED: ${label}`, undefined, "bad");
  }
}

function sweep(room: RoomState): void {
  const time = now();
  room.kicked = room.kicked.filter((player) => time - player.at <= 60000);
  for (const player of [...room.players]) {
    if (time - player.lastSeen > PLAYER_TIMEOUT_MS) removePlayer(room, player.id, "disconnected");
  }
  resolveVote(room);
}

function publicPlayer(player: Player, room: RoomState): Json {
  return {
    id: player.id,
    name: player.name,
    color: player.color,
    pvp: player.pvp,
    hp: Math.round(player.hp),
    dead: player.dead,
    combat: hasCombat(room, player),
    kills: player.kills,
    deaths: player.deaths,
    prot: player.protectUntil > now(),
    host: room.hostId === player.id,
    st: player.st,
  };
}

function voteView(room: RoomState): Json | null {
  const vote = room.vote;
  if (!vote) return null;
  return {
    id: vote.id,
    kind: vote.kind,
    map: vote.map,
    by: room.players.find((player) => player.id === vote.by)?.name ?? "?",
    yes: vote.yes.length,
    no: vote.no.length,
    total: room.players.length,
    left: Math.max(0, Math.round((vote.expires - now()) / 1000)),
    yesIds: vote.yes,
    noIds: vote.no,
  };
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function runCommand(room: RoomState, player: Player, command: Json): void {
  switch (command.c) {
    case "pvp": {
      const want = !!command.on;
      if (player.dead) return sys(room, "YOU ARE DEAD", player.id, "bad");
      if (!want && player.pvp && hasCombat(room, player)) {
        const names = player.combat.map((id) => room.players.find((candidate) => candidate.id === id)?.name).filter(Boolean).join(", ");
        return sys(room, `IN COMBAT - CAN'T DISABLE PVP (${names})`, player.id, "bad");
      }
      if (player.pvp !== want) {
        player.pvp = want;
        sys(room, `${player.name} ${want ? "ENABLED" : "DISABLED"} PVP`, undefined, want ? "bad" : "info");
      }
      return;
    }
    case "propose": {
      const kind = command.kind === "map" ? "map" : "rebuild";
      if (room.vote) return sys(room, "A VOTE IS ALREADY RUNNING", player.id, "bad");
      if (now() - room.lastVoteEnd < VOTE_COOLDOWN_MS) return sys(room, "WAIT A MOMENT BEFORE THE NEXT VOTE", player.id, "bad");
      const map = kind === "map" ? ((Math.floor(num(command.map)) % MAP_COUNT) + MAP_COUNT) % MAP_COUNT : room.map;
      room.vote = { id: ++room.voteSeq, kind, map, by: player.id, yes: [player.id], no: [], expires: now() + VOTE_TIME_MS };
      push(room, { k: "voteStart", vote: room.vote.id, kind, map, by: player.name });
      sys(room, `${player.name} STARTED A VOTE: ${kind === "map" ? `CHANGE MAP (${map + 1}/${MAP_COUNT})` : "REBUILD"} - [Y] YES / [N] NO`, undefined, "vote");
      resolveVote(room);
      return;
    }
    case "vote": {
      const vote = room.vote;
      if (!vote) return;
      if (command.yes) {
        vote.no = vote.no.filter((id) => id !== player.id);
        if (!vote.yes.includes(player.id)) vote.yes.push(player.id);
      } else {
        vote.yes = vote.yes.filter((id) => id !== player.id);
        if (!vote.no.includes(player.id)) vote.no.push(player.id);
      }
      resolveVote(room);
      return;
    }
    case "respawn": {
      if (!player.dead) return;
      player.dead = false;
      player.hp = MAX_HP;
      player.protectUntil = now() + 3000;
      push(room, { k: "respawn", id: player.id });
      return;
    }
    case "chat": {
      const text = String(command.text ?? "").slice(0, 120);
      if (text) push(room, { k: "chat", from: player.id, name: player.name, text });
      return;
    }
  }
}

function applyHit(room: RoomState, attacker: Player, hit: Json, stats: StatDelta[]): void {
  const victim = room.players.find((player) => player.id === String(hit.v));
  if (!victim || victim.id === attacker.id || attacker.dead || victim.dead) return;
  if (!attacker.pvp || !victim.pvp || victim.protectUntil > now()) return;
  const damage = Math.max(0, Math.min(150, num(hit.dmg)));
  if (damage <= 0) return;
  victim.hp = Math.max(0, victim.hp - damage);
  if (!attacker.combat.includes(victim.id)) attacker.combat.push(victim.id);
  if (!victim.combat.includes(attacker.id)) victim.combat.push(attacker.id);
  const impulse = Array.isArray(hit.imp) ? hit.imp.slice(0, 3).map((value) => Math.max(-40, Math.min(40, num(value)))) : [0, 0, 0];
  const died = victim.hp <= 0;
  push(room, { k: "hit", a: attacker.id, v: victim.id, hp: Math.round(victim.hp), dmg: Math.round(damage), rag: !!hit.rag || died, imp: impulse, w: String(hit.w ?? "").slice(0, 12), died });
  if (died) {
    victim.dead = true;
    victim.deaths++;
    attacker.kills++;
    stats.push({ userId: attacker.userId, guest: attacker.isGuest, kills: 1, deaths: 0 });
    stats.push({ userId: victim.userId, guest: victim.isGuest, kills: 0, deaths: 1 });
    clearCombatWith(room, victim.id);
    push(room, { k: "kill", killer: attacker.id, victim: victim.id, killerName: attacker.name, victimName: victim.name, w: String(hit.w ?? "").slice(0, 12) });
  }
}

export function handleMp(original: RoomState | null, body: Json, user?: MpUser | null): EngineResult {
  const room = original ?? createRoom(cleanRoomCode(body.room));
  const stats: StatDelta[] = [];
  sweep(room);
  const action = String(body.a ?? "");

  if (action === "join") {
    if (!user) return { room: original, response: { ok: false, error: "NOT SIGNED IN" }, stats };
    for (const existing of [...room.players]) {
      if (existing.userId === user.id) {
        room.kicked.push({ id: existing.id, reason: "SIGNED IN FROM ANOTHER DEVICE", at: now() });
        removePlayer(room, existing.id, "RECONNECTED");
      }
    }
    const taken = new Set(room.players.map((player) => player.name.toLowerCase()));
    if (taken.has(user.username.toLowerCase())) return { room, response: { ok: false, error: "NAME ALREADY IN THIS ROOM" }, stats };
    if (room.players.length >= MAX_PLAYERS) return { room, response: { ok: false, error: "ROOM IS FULL" }, stats };
    const used = new Set(room.players.map((player) => player.color));
    const color = COLORS.find((value) => !used.has(value)) ?? COLORS[room.players.length % COLORS.length] ?? COLORS[0]!;
    const player: Player = {
      id: rid(8),
      token: rid(20),
      userId: user.id,
      isGuest: user.guest,
      name: cleanName(user.username),
      color,
      st: null,
      lastSeen: now(),
      pvp: false,
      hp: MAX_HP,
      dead: false,
      protectUntil: now() + 3000,
      combat: [],
      kills: 0,
      deaths: 0,
      joinedAt: now(),
    };
    room.players.push(player);
    pickHost(room);
    push(room, { k: "join", id: player.id, name: player.name });
    sys(room, `${player.name} JOINED`, undefined, "good");
    return {
      room,
      stats,
      response: { ok: true, id: player.id, token: player.token, room: room.code, name: player.name, color: player.color, map: room.map, seq: room.seq, log: room.worldLog },
    };
  }

  if (!original) return { room: null, response: { ok: false, error: "SESSION EXPIRED", expired: true }, stats };
  const player = room.players.find((candidate) => candidate.id === String(body.id ?? ""));
  if (!player || player.token !== body.token) {
    const kicked = room.kicked.find((candidate) => candidate.id === String(body.id ?? ""));
    return { room, response: { ok: false, error: kicked?.reason ?? "SESSION EXPIRED", expired: true }, stats };
  }
  player.lastSeen = now();

  if (action === "leave") {
    removePlayer(room, player.id, "LEFT");
    return { room, response: { ok: true }, stats };
  }

  if (action === "sync") {
    if (body.st && typeof body.st === "object" && !Array.isArray(body.st)) player.st = body.st as Json;
    const events = Array.isArray(body.ev) ? (body.ev as Json[]).slice(0, 200) : [];
    for (const event of events) {
      const kind = String(event.k ?? "");
      if (!kind || ["hit", "kill", "respawn", "reset", "msg", "chat", "join", "leave"].includes(kind) || kind.startsWith("vote")) continue;
      push(room, { ...event, k: kind, from: player.id });
    }
    const commands = Array.isArray(body.cmd) ? (body.cmd as Json[]).slice(0, 20) : [];
    for (const command of commands) runCommand(room, player, command);
    const hits = Array.isArray(body.hits) ? (body.hits as Json[]).slice(0, 40) : [];
    for (const hit of hits) applyHit(room, player, hit, stats);
    resolveVote(room);
    pickHost(room);
    const since = num(body.since);
    const outgoing = room.events.filter((event) => event.seq > since && (!event.to || event.to === player.id) && event.from !== player.id);
    const players = room.players.filter((other) => other.id !== player.id).map((other) => publicPlayer(other, room));
    const me = publicPlayer(player, room);
    delete me.st;
    return {
      room,
      stats,
      response: { ok: true, seq: room.seq, t: now(), me, host: room.hostId, players, evs: outgoing, vote: voteView(room), map: room.map, count: room.players.length },
    };
  }

  return { room, response: { ok: false, error: "UNKNOWN ACTION" }, stats };
}
