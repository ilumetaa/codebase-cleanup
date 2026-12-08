import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { MpUser } from "./mpEngine";

const GUEST_COOKIE = "smashdown_guest";
const USERNAME_RE = /^[A-Za-z0-9_-]{3,14}$/;
const ADJECTIVES = ["Swift", "Brave", "Lucky", "Rusty", "Sneaky", "Mighty", "Jolly", "Fuzzy", "Wild", "Epic", "Salty", "Crazy", "Tiny", "Atomic", "Pixel", "Turbo", "Blazing", "Cosmic", "Dizzy", "Grumpy"];
const NOUNS = ["Fox", "Wolf", "Bear", "Panda", "Tiger", "Otter", "Hawk", "Moose", "Goat", "Shark", "Crab", "Newt", "Toad", "Bison", "Yak", "Lynx", "Rhino", "Gecko", "Robot", "Ninja"];

type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
type GuestRow = Database["public"]["Tables"]["guests"]["Row"];

export interface PlayerSession {
  user: MpUser & { kills: number; deaths: number };
  cookie?: string;
}

export function validUsername(username: string): boolean {
  return USERNAME_RE.test(username);
}

function publicUrlAndKey() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("Account service is not configured");
  return { url, key };
}

export function createAuthClient(accessToken?: string) {
  const { url, key } = publicUrlAndKey();
  return createClient<Database>(url, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false, flowType: "implicit" },
    global: {
      ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
      fetch: (input, init) => {
        const headers = new Headers(typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
        if (init?.headers) new Headers(init.headers).forEach((value, name) => headers.set(name, value));
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
}

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.split(".").length === 3 ? token : null;
}

function parseCookies(request: Request): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of request.headers.get("cookie")?.split(";") ?? []) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    try {
      result[part.slice(0, separator).trim()] = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      // Ignore malformed cookies.
    }
  }
  return result;
}

function guestCredentials(request: Request): { id: string; token: string } | null {
  const value = parseCookies(request)[GUEST_COOKIE];
  const [id, token] = value?.split(".") ?? [];
  if (!id || !token || !/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{64}$/i.test(token)) return null;
  return { id, token };
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomInt(max: number): number {
  const values = crypto.getRandomValues(new Uint32Array(1));
  return (values[0] ?? 0) % max;
}

function candidateName(attempt: number): string {
  const adjective = ADJECTIVES[randomInt(ADJECTIVES.length)] ?? "Swift";
  const noun = NOUNS[randomInt(NOUNS.length)] ?? "Fox";
  const digits = attempt < 6 ? 3 : 4;
  const minimum = 10 ** (digits - 1);
  const number = String(minimum + randomInt(9 * minimum));
  const name = `${adjective}${noun}${number}`;
  return name.length <= 14 ? name : `${adjective.slice(0, 5)}${noun.slice(0, 4)}${number}`.slice(0, 14);
}

function cookieString(request: Request, value: string, maxAge: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${GUEST_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearGuestCookie(request: Request): string {
  return cookieString(request, "", 0);
}

function toProfile(user: ProfileRow): PlayerSession["user"] {
  return { id: user.id, username: user.username, guest: false, kills: user.kills, deaths: user.deaths };
}

function toGuest(user: GuestRow): PlayerSession["user"] {
  return { id: user.id, username: user.username, guest: true, kills: user.kills, deaths: user.deaths };
}

async function findGuest(request: Request): Promise<GuestRow | null> {
  const credentials = guestCredentials(request);
  if (!credentials) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const tokenHash = await hashToken(credentials.token);
  const { data, error } = await supabaseAdmin.from("guests").select("*").eq("id", credentials.id).eq("token_hash", tokenHash).maybeSingle();
  if (error) throw error;
  return data;
}

async function findRegistered(request: Request): Promise<ProfileRow | null> {
  const token = bearer(request);
  if (!token) return null;
  const { data: authData, error: authError } = await createAuthClient(token).auth.getUser(token);
  if (authError || !authData.user) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("profiles").select("*").eq("id", authData.user.id).maybeSingle();
  if (error) throw error;
  return data;
}

async function createGuest(request: Request): Promise<PlayerSession> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("guests").delete().lt("last_seen_at", new Date(Date.now() - 14 * 86400000).toISOString());
  for (let attempt = 0; attempt < 40; attempt++) {
    const username = candidateName(attempt);
    const key = username.toLowerCase();
    const { data: profile } = await supabaseAdmin.from("profiles").select("id").eq("username_key", key).maybeSingle();
    if (profile) continue;
    const id = crypto.randomUUID();
    const token = randomHex(32);
    const { data, error } = await supabaseAdmin.from("guests").insert({ id, username, username_key: key, token_hash: await hashToken(token) }).select("*").maybeSingle();
    if (!error && data) return { user: toGuest(data), cookie: cookieString(request, `${id}.${token}`, 90 * 86400) };
    if (error && error.code !== "23505") throw error;
  }
  throw new Error("Could not allocate a guest username");
}

async function claimGuest(request: Request, profile: ProfileRow): Promise<boolean> {
  const guest = await findGuest(request);
  if (!guest) return false;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.rpc("record_mp_stat", { p_player_id: profile.id, p_is_guest: false, p_kills: guest.kills, p_deaths: guest.deaths });
  if (error) throw error;
  const { error: deleteError } = await supabaseAdmin.from("guests").delete().eq("id", guest.id);
  if (deleteError) throw deleteError;
  profile.kills += guest.kills;
  profile.deaths += guest.deaths;
  return true;
}

export async function getOrCreatePlayer(request: Request): Promise<PlayerSession> {
  const registered = await findRegistered(request);
  if (registered) {
    const claimed = await claimGuest(request, registered);
    return claimed ? { user: toProfile(registered), cookie: clearGuestCookie(request) } : { user: toProfile(registered) };
  }
  const guest = await findGuest(request);
  if (guest) {
    if (Date.now() - new Date(guest.last_seen_at).getTime() > 3600000) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin.from("guests").update({ last_seen_at: new Date().toISOString() }).eq("id", guest.id);
    }
    return { user: toGuest(guest) };
  }
  return createGuest(request);
}

export async function getRegisteredProfileById(id: string): Promise<PlayerSession["user"] | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("profiles").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? toProfile(data) : null;
}

export async function usernameTaken(username: string, ignoreGuestId?: string): Promise<boolean> {
  const key = username.toLowerCase();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let guestQuery = supabaseAdmin.from("guests").select("id").eq("username_key", key);
  if (ignoreGuestId) guestQuery = guestQuery.neq("id", ignoreGuestId);
  const [{ data: profile, error: profileError }, { data: guest, error: guestError }] = await Promise.all([
    supabaseAdmin.from("profiles").select("id").eq("username_key", key).maybeSingle(),
    guestQuery.maybeSingle(),
  ]);
  if (profileError) throw profileError;
  if (guestError) throw guestError;
  return !!(profile || guest);
}

export async function signOut(request: Request): Promise<void> {
  const token = bearer(request);
  if (token) await createAuthClient(token).auth.signOut();
  const guest = await findGuest(request);
  if (guest) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("guests").delete().eq("id", guest.id);
  }
}
