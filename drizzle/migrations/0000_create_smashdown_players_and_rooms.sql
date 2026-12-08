CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  username_key text NOT NULL UNIQUE,
  kills integer NOT NULL DEFAULT 0,
  deaths integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_username_format CHECK (username ~ '^[A-Za-z0-9_-]{3,14}$'),
  CONSTRAINT profiles_stats_nonnegative CHECK (kills >= 0 AND deaths >= 0)
);
GRANT SELECT ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Players can read their own profile"
ON public.profiles FOR SELECT TO authenticated
USING (id = (select auth.uid()));

CREATE TABLE public.guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  username_key text NOT NULL UNIQUE,
  token_hash text NOT NULL,
  kills integer NOT NULL DEFAULT 0,
  deaths integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guests_username_format CHECK (username ~ '^[A-Za-z0-9_-]{3,14}$'),
  CONSTRAINT guests_stats_nonnegative CHECK (kills >= 0 AND deaths >= 0)
);
GRANT ALL ON public.guests TO service_role;
ALTER TABLE public.guests ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.mp_rooms (
  code text PRIMARY KEY,
  state jsonb NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.mp_rooms TO service_role;
ALTER TABLE public.mp_rooms ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.handle_new_smashdown_player()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requested_name text;
  final_name text;
BEGIN
  requested_name := trim(coalesce(NEW.raw_user_meta_data ->> 'username', ''));
  IF requested_name !~ '^[A-Za-z0-9_-]{3,14}$' THEN
    requested_name := 'Player' || upper(substr(replace(NEW.id::text, '-', ''), 1, 8));
  END IF;
  final_name := requested_name;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE username_key = lower(final_name)) THEN
    final_name := left(requested_name, 9) || upper(substr(replace(NEW.id::text, '-', ''), 1, 5));
  END IF;
  INSERT INTO public.profiles (id, username, username_key)
  VALUES (NEW.id, final_name, lower(final_name));
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created_smashdown
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_smashdown_player();

CREATE OR REPLACE FUNCTION public.record_mp_stat(
  p_player_id uuid,
  p_is_guest boolean,
  p_kills integer,
  p_deaths integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_kills < 0 OR p_deaths < 0 OR p_kills > 1000 OR p_deaths > 1000 THEN
    RAISE EXCEPTION 'Invalid stat delta';
  END IF;
  IF p_is_guest THEN
    UPDATE public.guests
    SET kills = kills + p_kills, deaths = deaths + p_deaths
    WHERE id = p_player_id;
  ELSE
    UPDATE public.profiles
    SET kills = kills + p_kills, deaths = deaths + p_deaths
    WHERE id = p_player_id;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_mp_stat(uuid, boolean, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mp_stat(uuid, boolean, integer, integer) TO service_role;
