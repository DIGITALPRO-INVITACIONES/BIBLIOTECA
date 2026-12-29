{
const $ = id => document.getElementById(id);
const el = (t, props = {}, ...hijos) => { const e = Object.assign(document.createElement(t), props); e.append(...hijos); return e };
const PDF = window.pdfjsLib;
PDF.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.js', document.baseURI).href;
const LIMITE = 50 * 1024 * 1024, BLOQUE = 8;
const ESTANTES = ['Alquimia', 'Magia', 'Masonería'];
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} } };
const sinTildes = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/* ---------- guardado en este aparato (IndexedDB) ---------- */
const idb = new Promise((ok, mal) => {
  const r = indexedDB.open('biblioteca', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('archivos'); r.result.createObjectStore('libros') };
  r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
});
idb.catch(() => {});
const disco = async (almacen, metodo, ...a) => {
  const base = await idb;
  return new Promise((ok, mal) => {
    const tx = base.transaction(almacen, metodo.startsWith('get') ? 'readonly' : 'readwrite'), r = tx.objectStore(almacen)[metodo](...a);
    tx.oncomplete = () => ok(r.result); tx.onabort = tx.onerror = () => mal(tx.error || r.error);
  });
};

/* ---------- estado ---------- */
let yo = null, cupo = 1e9;     // persona que entró
let token = ls.get('token', ''), locales = [], remotos = [], conectado = false, listo = false;
let progreso = {}, filtro = 'Todos', libro = null;
const todos = () => [...remotos, ...locales.filter(l => !remotos.some(r => r.id === l.id))];
const avance = l => { const p = progreso[l.id]; return p ? Math.min(100, Math.round(p.pag / l.paginas * 100)) : 0 };

let relojAviso;
function aviso(t, fijo) { $('aviso').textContent = t; $('aviso').hidden = !t; clearTimeout(relojAviso); if (t && !fijo) relojAviso = setTimeout(() => $('aviso').hidden = true, 9000) }

/* ---------- servidor ---------- */
async function pedir(que, d = {}, extra = {}) {
  let r; const mio = token;
  try { r = await fetch(window.SERVIDOR, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ que, ...d }), ...extra }) }
  catch { throw Object.assign(new Error('Sin conexión. Revisa tu internet.'), { red: true }) }
  const j = await r.json().catch(() => ({ error: 'El servidor no responde. Inténtalo en un momento.' }));
  if (r.ok) return j;
  if (j.sesion === false && mio && mio === token) cerrarSesion();
  throw Object.assign(new Error(j.error || 'El servidor no responde. Inténtalo en un momento.'), { estado: r.status });
}
const clave = n => n + ':' + yo.id;
function empezarSesion(p) { // muestra enseguida lo último que se vio, aunque no haya internet
  yo = p; ls.set('yo', p); progreso = ls.get(clave('progreso'), null) || {}; remotos = ls.get(clave('libros'), []); conectado = false; listo = remotos.length > 0;
  const viejo = ls.get('progreso', null); if (viejo) { progreso = { ...viejo, ...progreso }; try { localStorage.removeItem('progreso') } catch {} }
  $('entrada').hidden = true; $('casa').hidden = false; $('persona').textContent = p.nombre; pintar(); if (location.hash) abrirPorEnlace();
  return actualizar();
}
function cerrarSesion() {
  if (libro) cerrar(); token = ''; ls.set('token', ''); ls.set('yo', null); yo = null; remotos = []; progreso = {};
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  $('casa').hidden = true; mostrarEntrada();
}
let actualizando = null, cambios = 0; // cambios hechos aquí mientras llegaba una lista más vieja
const actualizar = () => actualizando ??= (async () => {
  const mio = token;
  try {
    let r, antesDe; do { antesDe = cambios; r = await pedir('todo'); if (mio !== token) return } while (antesDe !== cambios);
    const antes = new Map(remotos.map(l => [l.id, l.portada]));
    remotos = r.libros.map(l => ({ ...l, portada: conectado && antes.get(l.id) || l.portada, nube: true })); cupo = r.cupo; yo = r.persona; ls.set('yo', yo); $('persona').textContent = yo.nombre;
    for (const [id, p] of Object.entries(r.progreso)) if (!progreso[id] || p.visto > (progreso[id].visto || 0)) { if (libro?.id !== id) progreso[id] = p }
    for (const l of remotos) if (progreso[l.id]?.visto > (r.progreso[l.id]?.visto || 0)) enviarProgreso(l.id, 0);
    ls.set(clave('progreso'), progreso); ls.set(clave('libros'), remotos); if (!conectado) aviso(''); conectado = true; limpiar();
  } catch (e) { if (mio === token && token) aviso(e.red ? 'Sin conexión. Puedes leer los libros que ya abriste en este aparato.' : e.message, true); conectado = false }
  finally { actualizando = null; if (yo) { listo = true; if (!libro) pintar(); if (location.hash) abrirPorEnlace() } }
})();

/* ---------- entrada ---------- */
let empezando = false;
async function mostrarEntrada() {
  $('entrada').hidden = false; $('entrar').disabled = false; $('pin').value = ''; $('errorentrada').textContent = ''; $('usuario').value ||= ls.get('ultimo', '');
  ($('usuario').value ? $('pin') : $('usuario')).focus();
  if (!window.SERVIDOR) return $('errorentrada').textContent = 'La biblioteca todavía se está instalando. Vuelve en un rato.';
  try { empezando = !(await pedir('estado')).lista } catch { empezando = false }
  $('lcodigo').hidden = !empezando; $('entrar').textContent = empezando ? 'Crear mi cuenta' : 'Entrar'; $('ayuda').textContent = empezando ? 'Crea la cuenta del administrador. Elige un PIN de 4 números que nadie adivine.' : 'Escribe tu nombre y tu PIN.';
}
$('fentrada').onsubmit = async e => {
  e.preventDefault(); const nombre = $('usuario').value.trim(), pin = $('pin').value; $('errorentrada').textContent = '';
  if (!nombre || !/^\d{4}$/.test(pin)) return $('errorentrada').textContent = 'Escribe tu nombre y tus 4 números.';
  $('entrar').disabled = true;
  try {
    const r = await pedir(empezando ? 'empezar' : 'entrar', { nombre, pin, codigo: $('codigo').value });
    token = r.token; ls.set('token', token); ls.set('ultimo', r.persona.nombre); $('pin').value = $('codigo').value = ''; empezando = false; empezarSesion(r.persona);
  } catch (e) { $('errorentrada').textContent = e.message; $('pin').value = ''; $('pin').focus() }
  $('entrar').disabled = false;
};
$('pin').oninput = () => { $('pin').value = $('pin').value.replace(/\D/g, '').slice(0, 4); if ($('pin').value.length === 4 && $('usuario').value.trim() && !empezando) $('fentrada').requestSubmit() };

/* ---------- mi cuenta y familia ---------- */
$('persona').onclick = () => {
  $('cnombre').textContent = yo.nombre; $('cmsg').textContent = ''; $('factual').value = $('fnuevo').value = ''; $('familia').hidden = !yo.admin; $('cuenta').showModal(); if (yo.admin) pintarFamilia();
};
$('ccerrar').onclick = () => $('cuenta').close();
$('csalir').onclick = async () => { const t = pedir('salir').catch(() => {}); await Promise.race([t, new Promise(r => setTimeout(r, 1500))]); cerrarSesion() };
$('fpin').onsubmit = async e => {
  e.preventDefault(); const a = $('factual').value, n = $('fnuevo').value;
  try { await pedir('cambiarPin', { actual: a, nuevo: n }); $('cmsg').textContent = 'Listo, tu PIN cambió.'; e.target.reset() } catch (x) { $('cmsg').textContent = x.message }
};
async function pintarFamilia() {
  try {
    const { personas } = await pedir('familia');
    $('gente').replaceChildren(...personas.map(p => {
      const f = el('div', { className: 'pariente' }, el('b', { textContent: p.nombre }), el('small', { textContent: p.admin ? 'Administrador' : p.libros === 1 ? '1 libro' : p.libros + ' libros' }));
      if (p.id === yo.id) return f;
      const pin = el('input', { type: 'text', inputMode: 'numeric', maxLength: 4, placeholder: 'PIN nuevo', autocomplete: 'off' }); pin.setAttribute('aria-label', 'PIN nuevo de ' + p.nombre);
      const poner = el('button', { type: 'button', textContent: 'Cambiar PIN', onclick: async () => { try { await pedir('ponerPin', { id: p.id, pin: pin.value }); $('cmsg').textContent = `${p.nombre} ya puede entrar con su PIN nuevo.`; pin.value = '' } catch (x) { $('cmsg').textContent = x.message } } });
      const quitar = el('button', { type: 'button', textContent: 'Quitar', onclick: async () => {
        if (!quitar.dataset.seguro) { quitar.dataset.seguro = 1; quitar.textContent = 'Sí, quitar'; $('cmsg').textContent = `Se borrará la cuenta de ${p.nombre} con su avance y sus marcadores. Los libros que agregó se quedan.`; return }
        try { await pedir('quitar', { id: p.id }); $('cmsg').textContent = `La cuenta de ${p.nombre} se quitó.`; pintarFamilia() } catch (x) { $('cmsg').textContent = x.message }
      } });
      f.append(pin, poner, quitar); return f;
    }));
  } catch (x) { $('cmsg').textContent = x.message }
}
$('fcrear').onsubmit = async e => {
  e.preventDefault(); const n = $('nnombre').value.trim();
  try { await pedir('crear', { nombre: n, pin: $('npin').value }); e.target.reset(); $('cmsg').textContent = `Listo. ${n} ya puede entrar con ese PIN.`; pintarFamilia() } catch (x) { $('cmsg').textContent = x.message }
};

async function limpiar() { // borra copias de libros eliminados desde otro aparato
  if (!conectado) return;
  try { for (const k of await disco('archivos', 'getAllKeys')) if (!todos().some(l => l.id === k) && !subiendo.has(k)) await disco('archivos', 'delete', k) } catch {}
}
const subiendo = new Set();

const cola = {};
function guardarProgreso(id, ya) { progreso[id].visto = Date.now(); ls.set(clave('progreso'), progreso); enviarProgreso(id, ya ? 0 : 1500) }
function enviarProgreso(id, espera) {
  if (!remotos.some(l => l.id === id)) return;
  const c = cola[id] ??= { ocupado: false, t: 0 }, mio = token;
  clearTimeout(c.t);
  c.t = setTimeout(async function va() {
    if (mio !== token) return; if (c.ocupado) { c.otra = true; return }
    c.ocupado = true;
    try { if (progreso[id]) await pedir('progreso', { libro: id, datos: progreso[id] }, { keepalive: true }) } catch {}
    c.ocupado = false; if (c.otra) { c.otra = false; va() }
  }, espera);
}

/* ---------- agregar libros ---------- */
const abrirPdf = bytes => PDF.getDocument({ data: bytes, isEvalSupported: false });
let quedaron = [];
async function agregar(archivos) {
  const lista = [...archivos]; let bien = 0, malos = []; quedaron = [];
  for (const [i, f] of lista.entries()) {
    aviso(`Agregando ${f.name}${lista.length > 1 ? ` (${i + 1} de ${lista.length})` : ''}…`, true);
    try { await agregarUno(f); bien++ } catch (e) {
      malos.push(f.name + ': ' + (e?.name === 'PasswordException' ? 'tiene contraseña; quítasela y vuelve a cargarlo' : e?.name === 'InvalidPDFException' ? 'no es un PDF válido' : e?.name === 'QuotaExceededError' ? 'no hay espacio en este aparato' : 'no se pudo abrir'));
    }
  }
  malos = [...malos, ...quedaron].map(m => m.replace(/\.$/, ''));
  if (malos.length) aviso(malos.join('. ') + '.', true);
  else if (bien) aviso(bien === 1 ? 'Libro agregado.' : bien + ' libros agregados.');
}
async function agregarUno(f) {
  const bytes = await f.arrayBuffer(), doc = await abrirPdf(bytes.slice(0)).promise;
  const id = [...crypto.getRandomValues(new Uint8Array(6))].map(b => b.toString(16).padStart(2, '0')).join('');
  let l;
  try {
    const info = (await doc.getMetadata().catch(() => null))?.info || {};
    const limpio = f.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
    const t = (info.Title || '').trim(), sirve = t.length > 3 && !/\.(docx?|pdf|indd|qxd|rtf|txt)\b|^microsoft|^untitled|^sin t[ií]tulo/i.test(t);
    let letras = 0; const n = doc.numPages, muestra = [...new Set([.15, .35, .5, .65, .85].map(q => Math.max(1, Math.round(n * q))))];
    for (const p of muestra) letras += textoPlano((await (await doc.getPage(p)).getTextContent()).items).length;
    l = { id, titulo: sirve ? t : limpio, autor: (info.Author || '').replace(/^\W*(anonymous|an[oó]nimo|unknown|user|usuario|admin)\W*$/i, '').trim(), estante: filtro === 'Todos' ? adivinar(sirve ? t : limpio) : filtro, paginas: n, bytes: bytes.byteLength, texto: letras / muestra.length > 80, creado: Date.now(), tapa: await tapa(doc) };
  } finally { doc.destroy() }
  subiendo.add(id);
  try {
    await disco('archivos', 'put', bytes, id); await disco('libros', 'put', l, id);
    locales.push(l); pintar();
    await subir(l, bytes).catch(e => { quedaron.push(`${l.titulo} quedó solo en este aparato: ${e.message}`) });
  } finally { subiendo.delete(id) }
}
const adivinar = t => { t = sinTildes(t); return /alquim|alchem|esmeralda|hermet|kybalion/.test(t) ? 'Alquimia' : /mason|logia|gran oriente/.test(t) ? 'Masonería' : /magi|grimor|conjuro|ritual/.test(t) ? 'Magia' : 'Otros' };
async function tapa(doc) {
  try {
    const p = await doc.getPage(1), v = p.getViewport({ scale: 1 }), c = el('canvas'), vp = p.getViewport({ scale: 360 / v.width });
    c.width = 360; c.height = Math.min(720, Math.round(vp.height));
    await p.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return c.toDataURL('image/jpeg', .8);
  } catch { return '' }
}
function poner(url, cuerpo, tipo, avanza) { // subida directa al depósito privado, con porcentaje
  return new Promise((ok, mal) => {
    const x = new XMLHttpRequest(); x.open('PUT', url); x.setRequestHeader('content-type', tipo); x.setRequestHeader('cache-control', 'max-age=3600');
    if (avanza) x.upload.onprogress = e => e.lengthComputable && avanza(Math.round(e.loaded / e.total * 100));
    x.onload = () => x.status < 300 ? ok() : mal(new Error('no se pudo subir')); x.onerror = () => mal(new Error('se cortó la conexión al subir')); x.send(cuerpo);
  });
}
async function subir(l, bytes) {
  if (l.bytes > LIMITE) throw new Error('pesa más de 50 MB');
  const { id, tapa, nube: _, ...datos } = l, jpg = tapa ? new Blob([Uint8Array.from(atob(tapa.split(',')[1]), c => c.charCodeAt(0))], { type: 'image/jpeg' }) : null;
  const u = await pedir('subir', { id, ...datos, portada: !!jpg }).catch(e => { throw new Error(e.message.replace(/\.$/, '')) });
  await poner(u.pdf, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', n => aviso(`Guardando ${l.titulo}… ${n} %`, true));
  if (jpg) await poner(u.jpg, jpg, 'image/jpeg').catch(() => {});
  await pedir('confirmar', { id }); cambios++;
  await disco('libros', 'delete', id).catch(() => {});
  if (!remotos.some(r => r.id === id)) remotos.push({ ...datos, id, tapa, portada: '', de: yo.nombre, mio: true, nube: true });
  locales = locales.filter(x => x.id !== id); if (progreso[id]) enviarProgreso(id, 0); pintar();
}

/* ---------- biblioteca ---------- */
function verTapa(l) {
  const src = l.portada || l.tapa;
  const sin = () => el('span', { className: 'tapa sin', textContent: l.titulo });
  if (!src) return sin();
  const i = el('img', { className: 'tapa', src, alt: '' }); i.onerror = () => i.replaceWith(sin()); return i;
}
function pintar() {
  const libros = todos(), q = sinTildes($('buscar').value.trim());
  const ult = libros.filter(l => progreso[l.id]?.visto).sort((a, b) => progreso[b.id].visto - progreso[a.id].visto)[0];
  $('seguir').hidden = !ult || !!q;
  if (ult) {
    const p = progreso[ult.id], t = verTapa(ult), b = el('button', { textContent: 'Seguir leyendo' }), i = el('i');
    t.onclick = b.onclick = () => abrir(ult); i.style.width = avance(ult) + '%';
    $('seguir').replaceChildren(t, el('div', {}, el('h2', { textContent: ult.titulo }), el('p', { textContent: (ult.autor ? ult.autor + '. ' : '') + `Vas en la página ${p.pag} de ${ult.paginas}` }), el('div', { className: 'avance' }, i), b));
  }
  const nombres = [...new Set([...ESTANTES, ...libros.map(l => l.estante || 'Otros')])].sort((a, b) => (a === 'Otros') - (b === 'Otros'));
  if (filtro !== 'Todos' && !nombres.includes(filtro)) filtro = 'Todos';
  $('chips').replaceChildren(...['Todos', ...nombres].map(n => {
    const b = el('button', { textContent: n, onclick: () => { filtro = n; pintar() } }); b.setAttribute('aria-pressed', n === filtro); return b;
  }));
  $('lestantes').replaceChildren(...nombres.map(n => el('option', { value: n })));
  $('filtros').hidden = !libros.length;
  const ver = libros.filter(l => (filtro === 'Todos' || (l.estante || 'Otros') === filtro) && sinTildes(l.titulo + ' ' + l.autor).includes(q));
  const grupos = nombres.map(n => [n, ver.filter(l => (l.estante || 'Otros') === n).sort((a, b) => a.titulo.localeCompare(b.titulo, 'es', { numeric: true }))]).filter(g => g[1].length);
  $('estantes').replaceChildren(...grupos.flatMap(([n, g]) => [el('h2', { textContent: n }), el('div', { className: 'repisa' }, ...g.map(ficha))]));
  if (!grupos.length) $('estantes').append(el('p', { className: 'nada' }, ...(!libros.length ? (listo ? [el('b', { textContent: 'Tu estante está vacío' }), 'Toca «Agregar PDF» y elige uno o varios libros. También puedes arrastrarlos hasta aquí.'] : ['Abriendo tu biblioteca…']) : [q ? 'Ningún libro coincide con esa búsqueda.' : `Aún no hay libros en ${filtro}. Los PDF que agregues ahora quedarán en este estante.`])));
  const mb = libros.reduce((s, l) => s + (l.bytes || 0), 0) / 1048576;
  $('espacio').textContent = libros.length ? `${libros.length} ${libros.length === 1 ? 'libro' : 'libros'}, ${mb < 10 ? mb.toFixed(1).replace('.', ',') : Math.round(mb)} MB de ${Math.round(cupo / 1e6)}` : '';
}
function ficha(l) {
  const a = el('button', { className: 'abrir', onclick: () => abrir(l) }, verTapa(l)); a.setAttribute('aria-label', 'Leer ' + l.titulo);
  const m = el('button', { textContent: '⋯', onclick: () => editar(l) }); m.setAttribute('aria-label', 'Datos de ' + l.titulo);
  const v = avance(l), nota = !l.nube && listo ? 'Solo en este aparato' : v ? v + ' % leído' : l.paginas + ' páginas';
  return el('div', { className: 'libro' }, a, el('div', { className: 'letrero' }, el('div', {}, el('b', { textContent: l.titulo }), el('small', { textContent: nota })), m));
}
let editando;
function editar(l) {
  editando = l; $('ftitulo').value = l.titulo; $('fautor').value = l.autor || ''; $('festante').value = l.estante || '';
  $('fborrar').textContent = 'Eliminar'; $('fborrar').dataset.seguro = '';
  $('fsubir').hidden = l.nube || l.bytes > LIMITE;
  const mio = !l.nube || l.mio; for (const x of ['ftitulo', 'fautor', 'festante']) $(x).disabled = !mio; $('fborrar').hidden = $('fguardar').hidden = !mio;
  $('fnota').textContent = l.nube ? (l.de ? `Lo agregó ${l.de}.` : '') + (mio ? '' : ' Solo esa persona o el administrador puede cambiarlo.') : l.bytes > LIMITE ? 'Pesa más de 50 MB, así que se queda solo en este aparato. Si lo comprimes y lo cargas de nuevo, lo verá toda la familia.' : 'Guardado solo en este aparato.';
  $('ficha').showModal();
}
$('fcancelar').onclick = () => $('ficha').close();
$('fficha').onsubmit = async () => {
  const l = editando, d = { titulo: $('ftitulo').value.trim() || l.titulo, autor: $('fautor').value.trim(), estante: $('festante').value.trim() || 'Otros' };
  try {
    if (l.nube) { await pedir('editar', { id: l.id, ...d }); cambios++ }
    else await disco('libros', 'put', { ...l, ...d }, l.id);
    Object.assign(l, d); pintar();
  } catch (e) { aviso(e.message || 'No se pudieron guardar los cambios.') }
};
$('fsubir').onclick = async () => {
  const l = editando; $('ficha').close(); aviso('Guardando en la nube…', true);
  try { await subir(l, await disco('archivos', 'get', l.id)); aviso('Listo. Ya lo puede leer toda la familia.') }
  catch (e) { aviso(`No se pudo subir: ${e.message}. El libro sigue en este aparato.`) }
};
$('fborrar').onclick = async () => {
  const b = $('fborrar'), l = editando;
  if (!b.dataset.seguro) { b.dataset.seguro = 1; b.textContent = 'Sí, eliminar para siempre'; return }
  $('ficha').close();
  try {
    if (l.nube) { await pedir('borrar', { id: l.id }); cambios++ }
    await disco('libros', 'delete', l.id).catch(() => {}); await disco('archivos', 'delete', l.id).catch(() => {});
    clearTimeout(cola[l.id]?.t); delete progreso[l.id]; ls.set(clave('progreso'), progreso);
    remotos = remotos.filter(x => x.id !== l.id); locales = locales.filter(x => x.id !== l.id); pintar(); aviso('Libro eliminado.');
  } catch (e) { aviso(e.message || 'No se pudo eliminar.') }
};
$('agregar').onclick = () => $('archivo').click();
$('archivo').onchange = async e => { const f = [...e.target.files]; e.target.value = ''; $('agregar').disabled = true; await agregar(f); $('agregar').disabled = false };
$('buscar').oninput = pintar;
let dentro = 0;
addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files') && yo && !libro) { dentro++; $('soltar').hidden = false } });
addEventListener('dragleave', () => { if (--dentro <= 0) { dentro = 0; $('soltar').hidden = true } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dentro = 0; $('soltar').hidden = true; if (yo && !libro && e.dataTransfer.files.length) agregar(e.dataTransfer.files) });

/* ---------- lector ---------- */
const aj = Object.assign({ tam: 21, tema: 'blanco', letra: 'serif', linea: '1.6', zoom: 1 }, ls.get('ajustes', {}));
let doc = null, turno = 0, modo = 'texto', pag = 1, bloque = -1, col = 0, cols = 1, segs = [], hallado = '', tarea = null, girando = false;
const cachePag = new Map();
const items = async n => { if (!cachePag.has(n)) cachePag.set(n, (await (await doc.getPage(n)).getTextContent()).items); return cachePag.get(n) };
const P = () => progreso[libro.id] ??= { pag: 1, modo: '', marcas: [] };

async function traer(l, mio) {
  const c = await disco('archivos', 'get', l.id).catch(() => null); if (c) return c;
  const r = await fetch((await pedir('abrir', { id: l.id })).url); if (!r.ok) throw new Error('blob');
  const partes = []; let n = 0; const lee = r.body.getReader();
  for (;;) { const { done, value } = await lee.read(); if (done) break; partes.push(value); n += value.length; if (mio === turno) $('carga').textContent = `Descargando… ${Math.min(99, Math.round(n / l.bytes * 100))} %` }
  const b = await new Blob(partes).arrayBuffer(); disco('archivos', 'put', b, l.id).catch(() => {}); return b;
}
async function abrir(l) {
  const mio = ++turno; libro = l; $('lector').hidden = false; $('lector').classList.remove('quieto');
  $('nombre').textContent = l.titulo; $('carga').textContent = 'Abriendo…'; $('texto').replaceChildren(); $('pagina').width = 0;
  cachePag.clear(); bloque = -1; hallado = ''; $('q').value = ''; $('hallazgos').replaceChildren(); $('indice').replaceChildren(); cerrarPaneles();
  if (location.hash !== '#libro-' + l.id) location.hash = 'libro-' + l.id;
  try {
    const bytes = await traer(l, mio); if (mio !== turno) return;
    const d = await abrirPdf(bytes.slice(0)).promise; if (mio !== turno) return d.destroy();
    doc = d;
  } catch { if (mio === turno) $('carga').textContent = 'No se pudo abrir este libro. Revisa tu conexión y vuelve a intentarlo.'; return }
  $('ir').max = doc.numPages; modo = l.texto ? P().modo || 'texto' : 'pagina';
  $('sintexto').hidden = l.texto; ajustar(); $('vista').focus();
  await irA(P().pag, P().seg, P().r); if (mio === turno) indice(mio);
}
function cerrar() {
  if (!libro) return; turno++; tarea?.cancel(); doc?.destroy(); doc = null;
  if (progreso[libro.id]) guardarProgreso(libro.id, true);
  libro = null; $('lector').hidden = true; if (location.hash) history.replaceState(null, '', location.pathname); pintar();
}
function abrirPorEnlace() {
  if (!yo) return;
  const id = location.hash.match(/^#libro-(\w+)$/)?.[1];
  if (!id) return cerrar(); if (libro?.id === id) return;
  const l = todos().find(x => x.id === id); if (l) abrir(l);
}
addEventListener('hashchange', abrirPorEnlace);

function ajustar() {
  const L = $('lector'), t = modo === 'texto'; L.dataset.tema = aj.tema; L.dataset.letra = aj.letra;
  $('hoja').hidden = !t; $('lienzo').hidden = t;
  $('texto').style.fontSize = aj.tam + 'px'; $('texto').style.lineHeight = aj.linea;
  $('tamt').textContent = t ? 'Tamaño de letra' : 'Acercar'; $('tamv').textContent = t ? aj.tam : Math.round(aj.zoom * 100) + ' %';
  for (const e of document.querySelectorAll('.solotexto')) e.hidden = !t;
  for (const [g, v] of [['modos', modo], ['temas', aj.tema], ['letras', aj.letra], ['lineas', aj.linea]]) for (const b of $(g).children) b.setAttribute('aria-pressed', b.dataset.v === v);
  $('modos').children[0].disabled = !libro?.texto; ls.set('ajustes', aj);
}
// va a una página del PDF; seg y r afinan el lugar dentro del texto
async function irA(n, seg, r) {
  const mio = turno; n = Math.max(1, Math.min(doc.numPages, n || 1));
  if (modo === 'pagina') { pag = n; await dibujar(); return mio === turno && marcarLugar() }
  await cargarBloque(Math.floor((n - 1) / BLOQUE)); if (mio !== turno) return;
  let i = seg != null && segs[seg]?.p <= n && n - segs[seg].p < BLOQUE ? seg : segs.findIndex(s => s.p >= n);
  if (i < 0) i = segs.length - 1;
  const [a, b] = i < 0 ? [0, 0] : columnas(segs[i].e); mover(a + Math.round((b - a) * (r || 0)));
}
async function cargarBloque(b, fuerza) {
  if (b === bloque && !fuerza) return;
  const mio = turno, d = doc, ini = b * BLOQUE + 1, fin = Math.min(d.numPages, ini + BLOQUE - 1), pags = [];
  const espera = setTimeout(() => $('carga').textContent = 'Preparando el texto…', 300);
  for (let n = ini; n <= fin; n++) { const p = await d.getPage(n), v = p.getViewport({ scale: 1 }); pags.push({ n, w: v.width, h: v.height, items: await items(n) }); if (mio !== turno) return clearTimeout(espera) }
  clearTimeout(espera); $('carga').textContent = '';
  bloque = b; segs = [];
  $('texto').replaceChildren(...parrafos(pags).map(x => {
    if (x.t === 'fig') {
      const c = el('canvas'), f = el('figure', {}, c), alto = $('hoja').clientHeight, ancho = $('hoja').clientWidth, e = Math.min(ancho / x.w, alto / x.h);
      c.style.cssText = `width:${x.w * e}px;height:${x.h * e}px`; segs.push({ p: x.segs[0].p, e: f });
      d.getPage(x.segs[0].p).then(p => { const k = e * Math.min(2, devicePixelRatio || 1), v = p.getViewport({ scale: k }); c.width = v.width; c.height = v.height; return p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise }).catch(() => {});
      return f;
    }
    return el(x.t === 'h' ? 'h3' : 'p', {}, ...x.segs.map(s => { const e = el('span'); resaltar(e, s.s); segs.push({ p: s.p, e, s: s.s }); return e }));
  }));
  medir();
}
function resaltar(e, s) {
  const i = hallado ? sinTildes(s).indexOf(hallado) : -1;
  if (i < 0 || sinTildes(s).length !== s.length) return e.textContent = s;
  e.append(s.slice(0, i), el('mark', { textContent: s.slice(i, i + hallado.length) }), s.slice(i + hallado.length));
}
function medir() {
  const w = $('hoja').clientWidth, t = $('texto'); t.style.transform = ''; t.style.columnWidth = w + 'px';
  cols = Math.max(1, Math.round((t.scrollWidth + 40) / (w + 40)));
}
function columnas(e) {
  const x0 = $('texto').getBoundingClientRect().left, w = $('hoja').clientWidth + 40, r = e.getClientRects(); if (!r.length) return [0, 0];
  const c = q => Math.max(0, Math.min(cols - 1, Math.floor((q.left - x0 + 1) / w))); return [c(r[0]), c(r[r.length - 1])];
}
function mover(c) {
  col = Math.max(0, Math.min(cols - 1, c));
  $('texto').style.transform = `translateX(${-col * ($('hoja').clientWidth + 40)}px)`;
  let i = segs.findIndex(s => columnas(s.e)[1] >= col); if (i < 0) i = segs.length - 1;
  const s = segs[i]; let r = 0;
  if (s) { const [a, b] = columnas(s.e); r = b > a ? (col - a) / (b - a) : 0; pag = s.p; for (let j = i + 1; j < segs.length && columnas(segs[j].e)[0] <= col; j++) pag = segs[j].p } else pag = bloque * BLOQUE + 1;
  marcarLugar(Math.max(0, i), Math.max(0, r));
}
async function dibujar() {
  const mio = turno, n = pag, p = await doc.getPage(n); if (mio !== turno || n !== pag) return;
  const z = $('lienzo'), v = p.getViewport({ scale: 1 }), e = Math.min(z.clientWidth / v.width, z.clientHeight / v.height) * aj.zoom;
  let k = e * Math.min(2.5, devicePixelRatio || 1); k = Math.min(k, Math.sqrt(12e6 / (v.width * v.height)));
  const vp = p.getViewport({ scale: k }), c = el('canvas', { width: vp.width, height: vp.height });
  tarea?.cancel(); const t = tarea = p.render({ canvasContext: c.getContext('2d'), viewport: vp });
  try { await t.promise } catch { return } if (mio !== turno || n !== pag) return;
  c.id = 'pagina'; c.style.cssText = `width:${v.width * e}px;height:${v.height * e}px`; $('pagina').replaceWith(c); z.scrollTop = 0; $('carga').textContent = '';
}
function marcarLugar(seg, r) {
  const p = P(), cambia = p.pag !== pag || p.seg !== (seg ?? null) || p.r !== (r ?? 0) || p.modo !== modo || !p.visto;
  Object.assign(p, { pag, seg: seg ?? null, r: r ?? 0, modo }); if (cambia) guardarProgreso(libro.id);
  $('ir').value = pag; $('donde').textContent = `Página ${pag} de ${doc.numPages}, ${Math.round(pag / doc.numPages * 100)} %`;
  const m = (p.marcas || []).some(x => x.pag === pag); $('marcar').setAttribute('aria-pressed', m); $('marcar').textContent = m ? 'Marcada' : 'Marcar';
  $('antes').disabled = modo === 'texto' ? bloque === 0 && col === 0 : pag <= 1;
  $('despues').disabled = modo === 'texto' ? (bloque + 1) * BLOQUE >= doc.numPages && col >= cols - 1 : pag >= doc.numPages;
}
async function girar(d) {
  if (!doc || girando) return; girando = true; cerrarPaneles();
  try {
    if (modo === 'pagina') { const n = pag + d; if (n >= 1 && n <= doc.numPages) await irA(n) }
    else if (col + d >= 0 && col + d < cols) mover(col + d);
    else { const mio = turno, b = bloque + d; if (b >= 0 && b * BLOQUE < doc.numPages) { await cargarBloque(b); if (mio === turno) mover(d > 0 ? 0 : cols - 1) } }
  } finally { girando = false }
}
$('antes').onclick = () => girar(-1); $('despues').onclick = () => girar(1); $('volver').onclick = cerrar;
$('ir').oninput = () => $('donde').textContent = `Página ${$('ir').value} de ${$('ir').max}`;
$('ir').onchange = () => doc && irA(+$('ir').value);
addEventListener('keydown', e => {
  if (!libro || e.target.matches('input')) return;
  const d = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key] || (e.key === ' ' && !e.target.matches('button') ? 1 : 0);
  if (d) { e.preventDefault(); girar(d) } else if (e.key === 'Escape') $('panelaa').hidden && $('panelin').hidden ? cerrar() : cerrarPaneles();
});
let toque = null;
$('vista').addEventListener('pointerdown', e => toque = { x: e.clientX, y: e.clientY, t: Date.now() });
$('vista').addEventListener('touchstart', e => { if (e.touches.length > 1) toque = null }, { passive: true });
const deslizar = e => {
  const f = e.changedTouches[0]; if (!toque) return; const dx = f.clientX - toque.x, dy = f.clientY - toque.y, z = $('lienzo');
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - toque.t < 700 && !(modo === 'pagina' && z.scrollWidth > z.clientWidth + 4) && getSelection().isCollapsed) { toque = null; girar(dx < 0 ? 1 : -1) }
};
$('vista').addEventListener('touchend', deslizar, { passive: true });
$('hoja').style.touchAction = 'pan-y';
$('vista').addEventListener('click', e => {
  if (!toque || Math.hypot(e.clientX - toque.x, e.clientY - toque.y) > 10 || !getSelection().isCollapsed) return;
  if (!$('panelaa').hidden || !$('panelin').hidden) return cerrarPaneles();
  const q = e.clientX / innerWidth; q < .3 ? girar(-1) : q > .7 ? girar(1) : $('lector').classList.toggle('quieto');
});

function cerrarPaneles() { $('panelaa').hidden = $('panelin').hidden = true }
const alternar = id => { const v = $(id).hidden; cerrarPaneles(); $(id).hidden = !v };
$('veraa').onclick = () => alternar('panelaa');
$('verindice').onclick = () => { if (!doc) return; alternar('panelin'); pintarMarcas() };
async function reacomodar() { if (!doc) return; const p = { ...P() }; ajustar(); if (modo === 'texto' && bloque >= 0) await cargarBloque(bloque, true); await irA(p.pag, p.seg, p.r) }
$('modos').onclick = e => { const v = e.target.dataset.v; if (v && v !== modo && doc) { modo = v; reacomodar() } };
$('tam').onclick = e => { const d = +e.target.dataset.v; if (!d) return; if (modo === 'texto') aj.tam = Math.max(15, Math.min(44, aj.tam + d * 2)); else aj.zoom = Math.max(1, Math.min(4, +(aj.zoom + d * .25).toFixed(2))); reacomodar() };
$('temas').onclick = e => { if (e.target.dataset.v) { aj.tema = e.target.dataset.v; ajustar() } };
$('letras').onclick = e => { if (e.target.dataset.v) { aj.letra = e.target.dataset.v; reacomodar() } };
$('lineas').onclick = e => { if (e.target.dataset.v) { aj.linea = e.target.dataset.v; reacomodar() } };
let rr, medida = ''; new ResizeObserver(() => { const m = $('vista').clientWidth + 'x' + $('vista').clientHeight; if (m === medida || !libro) return; medida = m; clearTimeout(rr); rr = setTimeout(() => bloque >= 0 || modo === 'pagina' ? reacomodar() : 0, 150) }).observe($('vista'));
document.fonts?.ready.then(() => { if (doc && modo === 'texto' && bloque >= 0) reacomodar() });

/* marcadores, índice y búsqueda */
$('marcar').onclick = async () => {
  if (!doc) return; const p = P(), n = pag; p.marcas ||= [];
  if (p.marcas.some(x => x.pag === n)) p.marcas = p.marcas.filter(x => x.pag !== n);
  else p.marcas = [...p.marcas, { pag: n, texto: textoPlano(await items(n)).trim().slice(0, 90) }].sort((a, b) => a.pag - b.pag);
  guardarProgreso(libro.id); if (modo === 'texto') mover(col); else marcarLugar(); pintarMarcas();
};
const item = (n, t, borrar, ir) => {
  const f = el('div', { className: 'item' }, el('button', { onclick: ir || (() => { cerrarPaneles(); irA(n) }) }, el('small', { textContent: 'Página ' + n }), t));
  if (borrar) { const b = el('button', { textContent: '×', onclick: borrar }); b.setAttribute('aria-label', 'Quitar marcador'); f.append(b) } return f;
};
function pintarMarcas() {
  const m = P().marcas || [];
  $('marcas').replaceChildren(...(m.length ? m.map(x => item(x.pag, x.texto || 'Lámina', () => { P().marcas = P().marcas.filter(y => y.pag !== x.pag); guardarProgreso(libro.id); pintarMarcas(); modo === 'texto' ? mover(col) : marcarLugar() })) : ['Toca «Marcar» en una página para guardarla aquí.']));
}
async function indice(mio) {
  const o = await doc.getOutline().catch(() => null), out = [];
  const paso = async (lista, nivel) => {
    for (const x of lista || []) {
      if (out.length > 300 || mio !== turno) return;
      try { const d = typeof x.dest === 'string' ? await doc.getDestination(x.dest) : x.dest; if (d) { const n = 1 + (typeof d[0] === 'number' ? d[0] : await doc.getPageIndex(d[0])), f = item(n, x.title); f.style.paddingLeft = nivel * 14 + 'px'; out.push(f) } } catch {}
      if (nivel < 2) await paso(x.items, nivel + 1);
    }
  };
  await paso(o, 0); if (mio === turno) $('indice').replaceChildren(...(out.length ? out : ['Este PDF no trae índice. Usa la barra de abajo para moverte.']));
}
let busq = 0;
$('fbusca').onsubmit = async e => {
  e.preventDefault(); const q = sinTildes($('q').value.trim()), yo = ++busq, mio = turno, H = $('hallazgos'); if (!q || !doc) { hallado = ''; return H.replaceChildren() }
  const est = el('p'); H.replaceChildren(est); let n = 0;
  if (!libro.texto) return est.textContent = 'No se puede buscar en un PDF escaneado.';
  for (let p = 1; p <= doc.numPages && n < 100; p++) {
    const t = textoPlano(await items(p)); if (yo !== busq || mio !== turno) return;
    const i = sinTildes(t).indexOf(q);
    if (i >= 0) { n++; H.append(item(p, '…' + t.slice(Math.max(0, i - 40), i + q.length + 50) + '…', null, async () => {
      cerrarPaneles(); hallado = q; if (modo !== 'texto') return irA(p);
      await cargarBloque(Math.floor((p - 1) / BLOQUE), true); const s = segs.findIndex(x => x.p === p && x.e.querySelector?.('mark'));
      s < 0 ? irA(p) : mover(columnas(segs[s].e.querySelector('mark'))[0]);
    })) }
    if (p % 10 === 0) est.textContent = `Buscando… página ${p} de ${doc.numPages}`;
  }
  est.textContent = n ? `Aparece en ${n >= 100 ? 'más de 100' : n} ${n === 1 ? 'página' : 'páginas'}` : 'No aparece en este libro.';
};
addEventListener('visibilitychange', () => { if (!document.hidden && yo && !libro) actualizar(); if (document.hidden && libro && progreso[libro.id]?.visto && doc) guardarProgreso(libro.id, true) });

navigator.serviceWorker?.register('sw.js').catch(() => {});
addEventListener('online', () => yo && actualizar());
disco('libros', 'getAll').then(l => { locales = l }).catch(() => {}).finally(() => { const p = ls.get('yo', null); token && p ? empezarSesion(p) : mostrarEntrada() });
}
