-- Biblioteca familiar: todo vive en un esquema que la API pública de Supabase no expone.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists biblioteca;
revoke all on schema biblioteca from public;

create table biblioteca.personas (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (char_length(nombre) between 1 and 40),
  clave text not null unique,               -- nombre sin tildes ni mayúsculas
  pin text not null,                        -- bcrypt
  admin boolean not null default false,
  fallos int not null default 0,
  bloqueos int not null default 0,
  bloqueado_hasta timestamptz,
  creado timestamptz not null default now()
);
create table biblioteca.sesiones (
  token text primary key,                   -- sha256 del token
  persona uuid not null references biblioteca.personas on delete cascade,
  caduca timestamptz not null default now() + interval '180 days'
);
create index on biblioteca.sesiones (persona);
create table biblioteca.libros (
  id text primary key check (id ~ '^[0-9a-f]{12}$'),
  titulo text not null check (char_length(titulo) between 1 and 300),
  autor text not null default '' check (char_length(autor) <= 200),
  estante text not null default 'Otros' check (char_length(estante) between 1 and 60),
  paginas int not null check (paginas between 1 and 20000),
  bytes bigint not null check (bytes between 1 and 52428800),
  texto boolean not null default true,
  portada boolean not null default false,
  listo boolean not null default false,
  persona uuid references biblioteca.personas on delete set null,
  creado timestamptz not null default now()
);
create table biblioteca.progreso (
  persona uuid not null references biblioteca.personas on delete cascade,
  libro text not null references biblioteca.libros on delete cascade,
  visto bigint not null,
  datos jsonb not null check (pg_column_size(datos) < 200000),
  primary key (persona, libro)
);
create table biblioteca.ajustes (nombre text primary key, valor text not null);
create table biblioteca.fallos_ip (ip text primary key, n int not null, desde timestamptz not null default now());

alter table biblioteca.personas enable row level security;
alter table biblioteca.sesiones enable row level security;
alter table biblioteca.libros enable row level security;
alter table biblioteca.progreso enable row level security;
alter table biblioteca.ajustes enable row level security;
alter table biblioteca.fallos_ip enable row level security;

create function biblioteca.clave(t text) returns text language sql immutable set search_path = '' as
$$ select translate(lower(regexp_replace(btrim(t), '\s+', ' ', 'g')), 'áéíóúüñàèìòù', 'aeiouunaeiou') $$;

-- Comprueba el PIN. Cinco fallos seguidos bloquean 15 minutos, y cada bloqueo dura el doble, hasta un día.
create function biblioteca.comprobar(p_nombre text, p_pin text, p_ip text)
returns table (id uuid, espera int) language plpgsql security invoker set search_path = '' as $$
declare p biblioteca.personas; f biblioteca.fallos_ip; ok boolean; minutos int;
begin
  insert into biblioteca.fallos_ip as x (ip, n) values (p_ip, 0) on conflict (ip) do update
    set n = case when x.desde < now() - interval '1 hour' then 0 else x.n end,
        desde = case when x.desde < now() - interval '1 hour' then now() else x.desde end
    returning * into f;
  if f.n >= 30 then return query select null::uuid, 60; return; end if;
  select * into p from biblioteca.personas q where q.clave = biblioteca.clave(p_nombre) for update;
  if p.id is not null and p.bloqueado_hasta > now() then
    return query select null::uuid, ceil(extract(epoch from p.bloqueado_hasta - now()) / 60)::int; return;
  end if;
  -- con un nombre que no existe se hace el mismo trabajo, para no revelar quién tiene cuenta
  ok := extensions.crypt(p_pin, coalesce(p.pin, extensions.gen_salt('bf', 8))) = p.pin;
  if p.id is not null and ok then
    update biblioteca.personas q set fallos = 0, bloqueos = 0, bloqueado_hasta = null where q.id = p.id;
    return query select p.id, 0; return;
  end if;
  update biblioteca.fallos_ip q set n = q.n + 1 where q.ip = p_ip;
  if p.id is not null then
    if p.fallos + 1 >= 5 then
      minutos := least(1440, 15 * (2 ^ least(p.bloqueos, 7))::int);
      update biblioteca.personas q set fallos = 0, bloqueos = q.bloqueos + 1, bloqueado_hasta = now() + make_interval(mins => minutos) where q.id = p.id;
      return query select null::uuid, minutos; return;
    end if;
    update biblioteca.personas q set fallos = q.fallos + 1 where q.id = p.id;
  end if;
  return query select null::uuid, 0;
end $$;
revoke all on all functions in schema biblioteca from public;
revoke all on all tables in schema biblioteca from public;
