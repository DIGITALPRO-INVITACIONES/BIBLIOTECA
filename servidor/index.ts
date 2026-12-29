// Función «biblioteca»: única puerta a los libros y al avance de la familia.
// Se instala con verify_jwt = false porque comprueba ella misma el nombre, el PIN y la sesión.
import postgres from 'npm:postgres@3.4.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (n: string) => Deno.env.get(n) ?? '';
const secreta = env('SUPABASE_SERVICE_ROLE_KEY') || JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default;
const sql = postgres(env('SUPABASE_DB_URL'), { max: 2, prepare: false, idle_timeout: 20, onnotice: () => {} });
const deposito = createClient(env('SUPABASE_URL'), secreta, { auth: { persistSession: false } }).storage.from('libros');

const CUPO = 1_000_000_000, MAX = 50 * 1024 * 1024;
const FACILES = new Set(['1234', '4321', '1212', '2580', '1122', '1313', '6969', '1010', '2020', '2000', '2001', '1004', '0852', '2468', '1235', '0123']);
class Aviso extends Error { constructor(m: string, public estado = 400) { super(m) } }
const cabeceras = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization, apikey', 'access-control-allow-methods': 'POST', 'content-type': 'application/json', 'cache-control': 'no-store' };
const responder = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: cabeceras });

const huella = async (t: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const texto = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);
const idLibro = (v: unknown) => { if (typeof v !== 'string' || !/^[0-9a-f]{12}$/.test(v)) throw new Aviso('Libro no válido.'); return v };
const idPersona = (v: unknown) => { if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/.test(v)) throw new Aviso('Persona no válida.'); return v };
const pinNuevo = (v: unknown) => {
  if (typeof v !== 'string' || !/^\d{4}$/.test(v)) throw new Aviso('El PIN debe tener 4 números.');
  if (/^(\d)\1{3}$/.test(v) || FACILES.has(v)) throw new Aviso('Ese PIN es muy fácil de adivinar. Elige otro.');
  return v;
};
const nombreNuevo = (v: unknown) => { const n = texto(v, 40); if (!n) throw new Aviso('Falta el nombre.'); return n };

async function abrirSesion(persona: string) {
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  await sql`delete from biblioteca.sesiones where caduca < now()`;
  await sql`insert into biblioteca.sesiones (token, persona) values (${await huella(token)}, ${persona})`;
  const [p] = await sql`select id, nombre, admin from biblioteca.personas where id = ${persona}`;
  return { token, persona: p };
}
async function crearPersona(nombre: unknown, pin: unknown, admin: boolean) {
  const n = nombreNuevo(nombre), p = pinNuevo(pin);
  const [r] = await sql`insert into biblioteca.personas (nombre, clave, pin, admin)
    values (${n}, biblioteca.clave(${n}), extensions.crypt(${p}, extensions.gen_salt('bf', 10)), ${admin}) on conflict (clave) do nothing returning id`;
  if (!r) throw new Aviso('Ya hay alguien con ese nombre.');
  return r.id as string;
}
async function comprobar(nombre: string, pin: unknown, ip: string) {
  const [r] = await sql`select * from biblioteca.comprobar(${nombre}, ${texto(pin, 10)}, ${ip})`;
  if (r.espera) throw new Aviso(`Demasiados intentos. Vuelve a probar en ${r.espera >= 120 ? Math.ceil(r.espera / 60) + ' horas' : r.espera + ' minutos'}.`, 429);
  if (!r.id) throw new Aviso('El nombre o el PIN no coinciden.', 401);
  return r.id as string;
}

type Persona = { id: string; nombre: string; admin: boolean };
type Datos = Record<string, unknown>;
const libres: Record<string, (d: Datos, ip: string) => Promise<unknown>> = {
  async estado() { const [r] = await sql`select exists (select 1 from biblioteca.personas) as lista`; return { lista: r.lista } },
  async entrar(d, ip) { return abrirSesion(await comprobar(texto(d.nombre, 40), d.pin, ip)) },
  // la primera cuenta, la del administrador, pide un código que sirve una sola vez
  async empezar(d, ip) {
    pinNuevo(d.pin); nombreNuevo(d.nombre);
    const [f] = await sql`insert into biblioteca.fallos_ip as x (ip, n) values (${ip}, 0) on conflict (ip) do update
      set n = case when x.desde < now() - interval '1 hour' then 0 else x.n end, desde = case when x.desde < now() - interval '1 hour' then now() else x.desde end returning n`;
    if (f.n >= 30) throw new Aviso('Demasiados intentos. Vuelve a probar en una hora.', 429);
    const [c] = await sql`delete from biblioteca.ajustes where nombre = 'codigo' and valor = ${await huella(texto(d.codigo, 40).toUpperCase())}
      and not exists (select 1 from biblioteca.personas) returning nombre`;
    if (!c) { await sql`update biblioteca.fallos_ip set n = n + 1 where ip = ${ip}`; throw new Aviso('Ese código no es correcto o ya se usó.', 401) }
    return abrirSesion(await crearPersona(d.nombre, d.pin, true));
  },
};

const acciones: Record<string, (d: Datos, yo: Persona, ip: string, token: string) => Promise<unknown>> = {
  async todo(_d, yo) {
    const libros = await sql`select l.id, l.titulo, l.autor, l.estante, l.paginas, l.bytes::float8 as bytes, l.texto, l.portada, coalesce(p.nombre, '') as de, (l.persona = ${yo.id} or ${yo.admin}) is true as mio
      from biblioteca.libros l left join biblioteca.personas p on p.id = l.persona where l.listo order by l.creado`;
    const con = libros.filter((l) => l.portada), urls = new Map<string, string>();
    if (con.length) { const { data } = await deposito.createSignedUrls(con.map((l) => l.id + '.jpg'), 604800); data?.forEach((u, i) => u.signedUrl && urls.set(con[i].id, u.signedUrl)) }
    const progreso = await sql`select libro, datos from biblioteca.progreso where persona = ${yo.id}`;
    return { persona: yo, cupo: CUPO, libros: libros.map((l) => ({ ...l, portada: urls.get(l.id) ?? '' })), progreso: Object.fromEntries(progreso.map((p) => [p.libro, p.datos])) };
  },
  async progreso(d, yo) {
    const p = d.datos as Datos; if (!p || typeof p !== 'object' || !Number.isFinite(p.visto)) throw new Aviso('Avance no válido.');
    if (JSON.stringify(p).length > 100000) throw new Aviso('Hay demasiados marcadores en este libro.');
    await sql`insert into biblioteca.progreso as x (persona, libro, visto, datos) select ${yo.id}, l.id, ${Math.floor(p.visto as number)}, ${sql.json(p as never)} from biblioteca.libros l where l.id = ${idLibro(d.libro)}
      on conflict (persona, libro) do update set visto = excluded.visto, datos = excluded.datos where x.visto <= excluded.visto`;
    return {};
  },
  async subir(d, yo) {
    const id = idLibro(d.id), bytes = Number(d.bytes), paginas = Number(d.paginas), titulo = texto(d.titulo, 300);
    if (!titulo || !Number.isInteger(bytes) || bytes < 1 || !Number.isInteger(paginas) || paginas < 1 || paginas > 20000) throw new Aviso('Faltan datos del libro.');
    if (bytes > MAX) throw new Aviso('El libro pesa más de 50 MB.', 413);
    // olvida subidas que quedaron a medias hace más de un día
    const viejos = await sql`delete from biblioteca.libros where not listo and creado < now() - interval '1 day' returning id`;
    if (viejos.length) await deposito.remove(viejos.flatMap((v) => [v.id + '.pdf', v.id + '.jpg']));
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(7351)`;
      const [s] = await tx`select coalesce(sum(bytes), 0)::float8 as n from biblioteca.libros`;
      if (s.n + bytes > CUPO) throw new Aviso('La biblioteca está llena. Elimina algún libro para hacer espacio.', 413);
      const [r] = await tx`insert into biblioteca.libros (id, titulo, autor, estante, paginas, bytes, texto, portada, persona)
        values (${id}, ${titulo}, ${texto(d.autor, 200)}, ${texto(d.estante, 60) || 'Otros'}, ${paginas}, ${bytes}, ${d.texto === true}, ${d.portada === true}, ${yo.id}) on conflict (id) do nothing returning id`;
      if (!r) throw new Aviso('Ese libro ya está en la biblioteca.');
    });
    const firma = async (n: string) => { const { data, error } = await deposito.createSignedUploadUrl(n); if (error) throw error; return data.signedUrl };
    return { pdf: await firma(id + '.pdf'), jpg: d.portada === true ? await firma(id + '.jpg') : '' };
  },
  async confirmar(d, yo) {
    const id = idLibro(d.id), { data, error } = await deposito.list('', { search: id }); if (error) throw error;
    const peso = (n: string) => Number(data.find((x) => x.name === n)?.metadata?.size ?? 0), pdf = peso(id + '.pdf');
    if (!pdf) throw new Aviso('El libro no terminó de subir.');
    const [r] = await sql`update biblioteca.libros set listo = true, bytes = ${pdf}, portada = ${peso(id + '.jpg') > 0} where id = ${id} and persona = ${yo.id} and not listo returning id`;
    if (!r) throw new Aviso('Libro no válido.'); return {};
  },
  async abrir(d) {
    const id = idLibro(d.id), [l] = await sql`select 1 from biblioteca.libros where id = ${id} and listo`; if (!l) throw new Aviso('Ese libro ya no está.', 404);
    const { data, error } = await deposito.createSignedUrl(id + '.pdf', 900); if (error) throw error; return { url: data.signedUrl };
  },
  async editar(d, yo) {
    const t = texto(d.titulo, 300); if (!t) throw new Aviso('Falta el título.');
    const [r] = await sql`update biblioteca.libros set titulo = ${t}, autor = ${texto(d.autor, 200)}, estante = ${texto(d.estante, 60) || 'Otros'}
      where id = ${idLibro(d.id)} and (persona = ${yo.id} or ${yo.admin}) returning id`;
    if (!r) throw new Aviso('Solo quien agregó el libro o el administrador puede cambiarlo.', 403); return {};
  },
  async borrar(d, yo) {
    const id = idLibro(d.id), [l] = await sql`select 1 from biblioteca.libros where id = ${id} and (persona = ${yo.id} or ${yo.admin})`;
    if (!l) throw new Aviso('Solo quien agregó el libro o el administrador puede eliminarlo.', 403);
    const { error } = await deposito.remove([id + '.pdf', id + '.jpg']); if (error) throw error;
    await sql`delete from biblioteca.libros where id = ${id}`; return {};
  },
  async salir(_d, _yo, _ip, token) { await sql`delete from biblioteca.sesiones where token = ${token}`; return {} },
  async cambiarPin(d, yo, ip, token) {
    const n = pinNuevo(d.nuevo); await comprobar(yo.nombre, d.actual, ip);
    await sql`update biblioteca.personas set pin = extensions.crypt(${n}, extensions.gen_salt('bf', 10)) where id = ${yo.id}`;
    await sql`delete from biblioteca.sesiones where persona = ${yo.id} and token <> ${token}`; return {};
  },
};
const soloAdmin: typeof acciones = {
  async familia() { return { personas: await sql`select p.id, p.nombre, p.admin, (select count(*)::int from biblioteca.libros l where l.persona = p.id and l.listo) as libros from biblioteca.personas p order by p.creado` } },
  async crear(d) { await crearPersona(d.nombre, d.pin, false); return {} },
  async ponerPin(d) {
    const id = idPersona(d.id), n = pinNuevo(d.pin);
    await sql`update biblioteca.personas set pin = extensions.crypt(${n}, extensions.gen_salt('bf', 10)), fallos = 0, bloqueos = 0, bloqueado_hasta = null where id = ${id}`;
    await sql`delete from biblioteca.sesiones where persona = ${id}`; return {};
  },
  async quitar(d, yo) { const id = idPersona(d.id); if (id === yo.id) throw new Aviso('No puedes quitar tu propia cuenta.'); await sql`delete from biblioteca.personas where id = ${id} and not admin`; return {} },
};

export async function atender(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cabeceras });
  if (req.method !== 'POST') return responder({ error: 'Método no permitido.' }, 405);
  try {
    const crudo = await req.text(); if (crudo.length > 200000) throw new Aviso('Petición demasiado grande.', 413);
    let d: Datos; try { d = JSON.parse(crudo) } catch { throw new Aviso('Petición no válida.') }
    if (!d || typeof d !== 'object') throw new Aviso('Petición no válida.');
    const que = String(d.que ?? ''), ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim().slice(0, 60) || 'sin-ip';
    if (Object.hasOwn(libres, que)) return responder(await libres[que](d, ip));
    const token = await huella((req.headers.get('authorization') ?? '').replace(/^Bearer /, ''));
    const [yo] = await sql<Persona[]>`select p.id, p.nombre, p.admin from biblioteca.sesiones s join biblioteca.personas p on p.id = s.persona where s.token = ${token} and s.caduca > now()`;
    if (!yo) return responder({ error: 'Vuelve a entrar con tu nombre y tu PIN.', sesion: false }, 401);
    if (Object.hasOwn(acciones, que)) return responder(await acciones[que](d, yo, ip, token));
    if (Object.hasOwn(soloAdmin, que)) { if (!yo.admin) throw new Aviso('Solo el administrador puede hacer eso.', 403); return responder(await soloAdmin[que](d, yo, ip, token)) }
    throw new Aviso('No conozco esa acción.', 404);
  } catch (e) {
    if (e instanceof Aviso) return responder({ error: e.message }, e.estado);
    console.error(e); return responder({ error: 'Algo falló en el servidor. Inténtalo otra vez.' }, 500);
  }
}
Deno.serve(atender);
