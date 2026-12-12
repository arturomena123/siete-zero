// SIETE.ZERO — Worker del panel (se instala en "sietecero-mensajes")
// Versión 4.1 · Galerías privadas (10 dic 2026) + precios por paquetes de foto digital (11 dic) + contraseñas reforzadas (12 dic 2026).
// Versión 3 · Etapa 2: publicar galerías en el sitio, retirar/reponer, ocultar fotos sueltas, precios y WhatsApp.
// (Etapa 1: cuentas de fotógrafos, subida de fotos a R2, espacio, y los mensajes de Contacto.)
//
// Conexiones (Cloudflare → Worker → Settings):
//   MENSAJES    KV namespace     mensajes del formulario de Contacto (ya conectado)
//   DB          D1 database      fotógrafos, sesiones, galerías y fotos
//   FOTOS       R2 bucket        las fotos (versión web firmada y miniatura)
//   EMAIL       Email Service    copia de los mensajes a tu correo (ya conectado)
//   ADMIN_PASS  Secret           contraseña del administrador (ya creada)
//   AVISO_PARA / AVISO_DE        Text (ya creadas)
// Opcionales: ADMIN_USUARIO (por defecto arturo-mena), ADMIN_NOMBRE (por defecto Arturo Mena)
//
// BLINDAJE CONTRA COBROS (solo el administrador puede subir estos topes, cambiándolos en Cloudflare):
//   LIMITE_GB              espacio máximo de fotos (por defecto 9.5; R2 regala 10)
//   TOPE_LECTURAS_MES      fotos leídas de R2 al mes (por defecto 9,000,000; R2 regala 10,000,000)
//   TOPE_ESCRITURAS_MES    fotos subidas a R2 al mes (por defecto 900,000; R2 regala 1,000,000)
//   Caché: cada foto se lee de R2 una vez y luego sale del caché de Cloudflare (requiere dominio propio, ej. api.sietecero.com)
//   Freno por visitante: si una misma IP pide demasiadas fotos nuevas por minuto, se le frena (429)
//   Opcional: binding de tipo Rate limiter llamado FRENO para un freno global más estricto

const ORIGENES = ['https://sietecero.com', 'https://www.sietecero.com'];
const MOTIVOS = ['Cotización', 'Galería o fotos', 'Colaboración', 'Otro'];
const CATEGORIAS = ['Deportes', 'Social', 'Cultural', 'Comercial', 'Portafolio', 'Otro'];
const MAX_FOTOS = 400, MAX_BYTES_FOTO = 6e6, DIAS_SESION = 30;
const ITER = 10000, ITER_V2 = 100000; // contraseñas: las nuevas usan 100,000 vueltas (plan Workers Paid); las viejas se mejoran solas al entrar
const FRENO_PUBLICO_MIN = 150, CACHE_PUBLICO_S = 60; // páginas públicas: por IP y por minuto; segundos de caché
// Impresiones (productos) + foto digital HD por paquetes. todas = todas las fotos de ESA galería (0 = no se ofrece);
// extra = digital agregada a una impresión (0 = no se ofrece). El cálculo del mejor precio lo hace galeria/precios.js.
const DIGITAL_INICIAL = { paquetes: [{ n: 1, p: 120 }, { n: 3, p: 300 }, { n: 5, p: 400 }], todas: 600, extra: 100 };
const TIENDA_INICIAL = { whatsapp: '', aviso: '', digital: DIGITAL_INICIAL, productos: [
  { id: 'p10', n: 'Impresión 10×15 cm', p: 50, print: true }, { id: 'p20', n: 'Impresión 20×25 cm', p: 100, print: true },
  { id: 'p30', n: 'Impresión 30×40 cm', p: 300, print: true }] };
const DIAS_PASE = 30, FRENO_CLAVE_MIN = 10; // galerías privadas: días que dura el pase en cada dispositivo; intentos de contraseña por IP y minuto
const FRENO_FOTOS_MIN = 400, FRENO_ACCESO_MIN = 8, FRENO_MENSAJES_MIN = 3; // por IP y por minuto // cifrado de contraseñas (ajustado al límite de tiempo del plan gratuito)

// ---------- utilidades ----------
function cors(req) {
  const o = req.headers.get('Origin') || '';
  const ok = ORIGENES.includes(o) || o.endsWith('.claudeusercontent.com') || o.startsWith('http://localhost');
  return {
    'Access-Control-Allow-Origin': ok ? o : ORIGENES[0],
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400', 'Vary': 'Origin',
  };
}
const json = (req, data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(req) } });
const err = (req, status, error) => json(req, { ok: false, error }, status);
const limpiar = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const ahora = () => new Date().toISOString();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const aleatorio = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const limiteBytes = env => Math.round((parseFloat(env.LIMITE_GB) || 9.5) * 1e9);
const adminUsuario = env => slug(env.ADMIN_USUARIO || 'arturo-mena');
const adminNombre = env => env.ADMIN_NOMBRE || 'Arturo Mena';
const pausa = ms => new Promise(r => setTimeout(r, ms));

async function igual(a, b) {
  const e = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', e.encode(a)), crypto.subtle.digest('SHA-256', e.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y); let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}
// La sal guarda la versión: 'v2:<sal>' = 100,000 vueltas; sin prefijo = 10,000 (cuentas creadas antes del 12 dic 2026)
const salNueva = () => 'v2:' + aleatorio(16);
async function hashClave(clave, sal) {
  const v2 = String(sal).startsWith('v2:');
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(v2 ? sal.slice(3) : sal), iterations: v2 ? ITER_V2 : ITER }, k, 256);
  return hex(bits);
}

// ---------- blindaje: frenos por visitante y contadores de uso de R2 ----------
const ventanas = new Map(); // freno en memoria (por instancia), respaldo si no hay binding FRENO
function frenoLocal(clave, maxPorMin) {
  const ahoraMs = Date.now(), v = ventanas.get(clave);
  if (!v || ahoraMs - v.t > 60000) { ventanas.set(clave, { t: ahoraMs, n: 1 }); if (ventanas.size > 5000) ventanas.clear(); return true; }
  v.n++; return v.n <= maxPorMin;
}
async function permitido(env, req, tipo, maxPorMin) {
  const ip = req.headers.get('CF-Connecting-IP') || 'sin-ip';
  if (!frenoLocal(tipo + ':' + ip, maxPorMin)) return false;
  if (env.FRENO) { try { const { success } = await env.FRENO.limit({ key: tipo + ':' + ip }); if (!success) return false; } catch (e) {} }
  return true;
}
const mesActual = () => new Date().toISOString().slice(0, 7);
const topeLecturas = env => parseInt(env.TOPE_LECTURAS_MES, 10) || 9000000;
const topeEscrituras = env => parseInt(env.TOPE_ESCRITURAS_MES, 10) || 900000;
let lect = { pend: 0, total: 0, mes: '', ult: 0 };
async function sumarUso(env, tipo, n) {
  const r = await env.DB.prepare(`INSERT INTO uso (mes, tipo, n) VALUES (?, ?, ?) ON CONFLICT(mes, tipo) DO UPDATE SET n = n + excluded.n RETURNING n`).bind(mesActual(), tipo, n).first();
  return r ? r.n : n;
}
async function usoMes(env, tipo) {
  const r = await env.DB.prepare('SELECT n FROM uso WHERE mes = ? AND tipo = ?').bind(mesActual(), tipo).first();
  return r ? r.n : 0;
}
// Las lecturas se cuentan en lotes para no gastar la base de datos en cada foto
function contarLectura(env, ctx) {
  if (lect.mes !== mesActual()) lect = { pend: 0, total: 0, mes: mesActual(), ult: 0 };
  lect.pend++;
  if (lect.pend >= 20 || Date.now() - lect.ult > 60000) {
    const n = lect.pend; lect.pend = 0; lect.ult = Date.now();
    ctx.waitUntil(init(env).then(() => sumarUso(env, 'lecturas', n)).then(t => { lect.total = t; }).catch(() => {}));
  }
}
async function lecturasAgotadas(env) {
  if (lect.mes !== mesActual() || !lect.ult) { await init(env); lect = { pend: lect.mes === mesActual() ? lect.pend : 0, total: await usoMes(env, 'lecturas'), mes: mesActual(), ult: Date.now() }; }
  return lect.total + lect.pend >= topeLecturas(env);
}

// ---------- base de datos ----------
let listo = false;
async function init(env) {
  if (listo || !env.DB) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fotografos (slug TEXT PRIMARY KEY, nombre TEXT NOT NULL, rol TEXT NOT NULL DEFAULT 'fotografo', hash TEXT, sal TEXT, activo INTEGER NOT NULL DEFAULT 1, acepto TEXT, creado TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS sesiones (token TEXT PRIMARY KEY, slug TEXT NOT NULL, expira TEXT NOT NULL)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS galerias (id TEXT PRIMARY KEY, fotografo TEXT NOT NULL, titulo TEXT NOT NULL, fecha TEXT, lugar TEXT, participantes TEXT, categoria TEXT, descripcion TEXT, estado TEXT NOT NULL DEFAULT 'borrador', fotos INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, portada INTEGER, permanente INTEGER NOT NULL DEFAULT 0, creada TEXT, publicada TEXT, vence TEXT, subida_por TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS fotos (galeria TEXT NOT NULL, n INTEGER NOT NULL, bytes_f INTEGER NOT NULL DEFAULT 0, bytes_t INTEGER NOT NULL DEFAULT 0, ancho INTEGER, alto INTEGER, nombre TEXT, v TEXT, PRIMARY KEY (galeria, n))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS uso (mes TEXT NOT NULL, tipo TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (mes, tipo))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS registro (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT, quien TEXT, accion TEXT, detalle TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS config (clave TEXT PRIMARY KEY, valor TEXT)`),
    env.DB.prepare(`INSERT OR IGNORE INTO fotografos (slug, nombre, rol, activo, creado) VALUES (?, ?, 'admin', 1, ?)`).bind(adminUsuario(env), adminNombre(env), ahora()),
  ]);
  // Etapa 2: columna para ocultar fotos sueltas (se agrega una sola vez)
  try { await env.DB.prepare('SELECT oculta FROM fotos LIMIT 1').first(); }
  catch (e) { try { await env.DB.prepare('ALTER TABLE fotos ADD COLUMN oculta INTEGER NOT NULL DEFAULT 0').run(); } catch (e2) {} }
  // Galerías privadas: columnas privada, clave (contraseña para clientes) y sin_listar (se agregan una sola vez)
  try { await env.DB.prepare('SELECT privada, clave, sin_listar FROM galerias LIMIT 1').first(); }
  catch (e) {
    for (const q of ['ALTER TABLE galerias ADD COLUMN privada INTEGER NOT NULL DEFAULT 0', 'ALTER TABLE galerias ADD COLUMN clave TEXT', 'ALTER TABLE galerias ADD COLUMN sin_listar INTEGER NOT NULL DEFAULT 0'])
      try { await env.DB.prepare(q).run(); } catch (e2) {}
  }
  listo = true;
}
const anotar = (env, quien, accion, detalle = '') =>
  env.DB.prepare('INSERT INTO registro (fecha, quien, accion, detalle) VALUES (?,?,?,?)').bind(ahora(), quien, accion, String(detalle).slice(0, 300)).run();
async function espacioUsado(env) {
  const r = await env.DB.prepare('SELECT COALESCE(SUM(bytes),0) AS b FROM galerias').first();
  return r ? r.b : 0;
}
async function recalcular(env, id) {
  await env.DB.prepare(`UPDATE galerias SET fotos=(SELECT COUNT(*) FROM fotos WHERE galeria=?1), bytes=(SELECT COALESCE(SUM(bytes_f+bytes_t),0) FROM fotos WHERE galeria=?1) WHERE id=?1`).bind(id).run();
}

// ---------- sesiones ----------
async function quienEs(req, env) {
  const h = req.headers.get('Authorization') || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!t) return null;
  if (env.ADMIN_PASS && t.length < 100 && await igual(t, env.ADMIN_PASS)) // compatibilidad con la bandeja anterior
    return { slug: adminUsuario(env), nombre: adminNombre(env), rol: 'admin' };
  if (!env.DB) return null;
  await init(env);
  const r = await env.DB.prepare(`SELECT f.slug, f.nombre, f.rol, f.acepto FROM sesiones s JOIN fotografos f ON f.slug = s.slug WHERE s.token = ? AND s.expira > ? AND f.activo = 1`).bind(t, ahora()).first();
  return r || null;
}
async function login(req, env) {
  const b = await req.json().catch(() => ({}));
  const u = slug(b.usuario), clave = String(b.clave || '');
  if (!u || !clave) return err(req, 400, 'Escribe tu usuario y tu contraseña.');
  await init(env);
  // Acepta el usuario completo (alessandro-basoni) o el primer nombre si no se repite (alessandro)
  let f = await env.DB.prepare('SELECT * FROM fotografos WHERE slug = ?').bind(u).first();
  if (!f) {
    const r = await env.DB.prepare("SELECT * FROM fotografos WHERE slug LIKE ? || '-%'").bind(u).all();
    if (r.results.length === 1) f = r.results[0];
  }
  if (!f && (u === 'admin' || u === 'administrador')) f = await env.DB.prepare('SELECT * FROM fotografos WHERE slug = ?').bind(adminUsuario(env)).first();
  let ok = false;
  if (f && f.activo) {
    if (f.rol === 'admin') ok = !!env.ADMIN_PASS && await igual(clave, env.ADMIN_PASS);
    else if (f.hash && f.sal) ok = await igual(await hashClave(clave, f.sal), f.hash);
  }
  // Contraseña guardada con el cifrado viejo: se vuelve a guardar con el reforzado (el fotógrafo no nota nada)
  if (ok && f.rol !== 'admin' && !String(f.sal).startsWith('v2:')) {
    const sal = salNueva();
    await env.DB.prepare('UPDATE fotografos SET hash = ?, sal = ? WHERE slug = ?').bind(await hashClave(clave, sal), sal, f.slug).run();
  }
  if (!ok) { await pausa(900); return err(req, 401, 'Usuario o contraseña incorrectos.'); }
  const token = aleatorio(32), expira = new Date(Date.now() + DIAS_SESION * 864e5).toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sesiones (token, slug, expira) VALUES (?,?,?)').bind(token, f.slug, expira),
    env.DB.prepare('DELETE FROM sesiones WHERE expira < ?').bind(ahora()),
  ]);
  await anotar(env, f.slug, 'entró');
  return json(req, { ok: true, token, yo: { slug: f.slug, nombre: f.nombre, rol: f.rol, acepto: f.acepto } });
}

// ---------- galerías ----------
async function galeriaPermitida(env, yo, id) {
  const g = await env.DB.prepare('SELECT * FROM galerias WHERE id = ?').bind(id).first();
  if (!g) return [null, 'No existe esa galería.'];
  if (yo.rol !== 'admin' && g.fotografo !== yo.slug) return [null, 'Esa galería no es tuya.'];
  return [g, null];
}
function datosGaleria(b, parcial) {
  const d = {};
  if (!parcial || 'titulo' in b) d.titulo = limpiar(b.titulo, 120);
  if (!parcial || 'fecha' in b) d.fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || '') ? b.fecha : null;
  if (!parcial || 'lugar' in b) d.lugar = limpiar(b.lugar, 120);
  if (!parcial || 'participantes' in b) d.participantes = limpiar(b.participantes, 400);
  if (!parcial || 'categoria' in b) d.categoria = CATEGORIAS.includes(b.categoria) ? b.categoria : 'Otro';
  if (!parcial || 'descripcion' in b) d.descripcion = limpiar(b.descripcion, 600);
  if ('portada' in b) d.portada = Number.isInteger(b.portada) ? b.portada : null;
  if ('privada' in b) d.privada = b.privada ? 1 : 0;
  if ('clave' in b) d.clave = limpiar(b.clave, 40).replace(/\s+/g, ' ') || null;
  if ('sin_listar' in b) d.sin_listar = b.sin_listar ? 1 : 0;
  return d;
}

// ---------- galerías privadas ----------
// El cliente escribe la contraseña una vez y recibe un "pase" firmado que dura DIAS_PASE días en ese dispositivo.
// Sin pase válido no se abren ni la galería ni sus fotos. Si se cambia la contraseña, los pases anteriores dejan de servir.
const normClave = c => String(c || '').trim().toLowerCase().replace(/\s+/g, ' ');
async function huella(clave) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cv:' + normClave(clave)))).slice(0, 12); }
let llaveHmac = null;
async function firmar(env, txt) {
  if (!llaveHmac) llaveHmac = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.PASE_SECRETO || 'sz-pase:' + (env.ADMIN_PASS || '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', llaveHmac, new TextEncoder().encode(txt))).slice(0, 32);
}
async function crearPase(env, id, cv) {
  const e = (Math.floor(Date.now() / 1000) + DIAS_PASE * 86400).toString(36);
  return e + '.' + await firmar(env, id + '|' + e + '|' + cv);
}
async function paseValido(env, id, cv, k) {
  const m = /^([a-z0-9]{4,10})\.([0-9a-f]{32})$/.exec(k || '');
  if (!m || parseInt(m[1], 36) * 1000 < Date.now()) return false;
  return igual(m[2], await firmar(env, id + '|' + m[1] + '|' + cv));
}
// Se recuerda 60 s en memoria qué galerías son privadas, para no consultar la base en cada foto
const privCache = new Map();
async function privacidad(env, id) {
  const x = privCache.get(id);
  if (x && Date.now() - x.t < 60000) return x;
  await init(env);
  const g = await env.DB.prepare('SELECT g.privada, g.clave, g.estado, g.titulo, g.fecha, g.categoria, g.lugar, g.fotografo, f.nombre AS fotografo_nombre FROM galerias g LEFT JOIN fotografos f ON f.slug = g.fotografo WHERE g.id = ?').bind(id).first();
  const r = { t: Date.now(), privada: !!(g && g.privada), publicada: !!(g && g.estado === 'publicada'), cv: g && g.privada ? await huella(g.clave) : '',
    info: g ? { id, titulo: g.titulo, fecha: g.fecha, categoria: g.categoria, lugar: g.lugar, fotografo: g.fotografo, fotografo_nombre: g.fotografo_nombre, privada: 1 } : null };
  if (privCache.size > 3000) privCache.clear();
  privCache.set(id, r);
  return r;
}
async function conPase(env, g) { if (g && g.privada) g.pase = await crearPase(env, g.id, await huella(g.clave)); return g; }

// ---------- precios y contacto (los edita el administrador; se aplican a todas las galerías) ----------
async function leerTienda(env) {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'tienda'").first();
  let t = TIENDA_INICIAL;
  try { if (r) t = { ...TIENDA_INICIAL, ...JSON.parse(r.valor) }; } catch (e) {}
  // Precios guardados antes del 11 dic: la "Descarga HD" suelta se reemplaza por los paquetes de foto digital
  if (!t.digital) t = { ...t, digital: DIGITAL_INICIAL };
  return { ...t, productos: (t.productos || []).filter(x => x.print !== false).map(x => ({ ...x, print: true })) };
}
const entero = v => Math.max(0, Math.min(100000, Math.round(Number(v) || 0)));
function limpiarDigital(d) {
  d = d && typeof d === 'object' ? d : {};
  const vistos = new Set();
  const paquetes = (Array.isArray(d.paquetes) ? d.paquetes : []).slice(0, 8)
    .map(x => ({ n: Math.min(MAX_FOTOS, entero(x && x.n)), p: entero(x && x.p) }))
    .filter(x => x.n > 0 && !vistos.has(x.n) && vistos.add(x.n)).sort((a, b) => a.n - b.n);
  return { paquetes, todas: entero(d.todas), extra: entero(d.extra) };
}
function limpiarTienda(b) {
  const wa = String(b.whatsapp || '').replace(/\D/g, '');
  const whatsapp = wa.length === 10 ? '52' + wa : wa.length >= 11 && wa.length <= 15 ? wa : '';
  const productos = (Array.isArray(b.productos) ? b.productos : []).slice(0, 12).map((x, i) => ({
    id: slug(x.id || x.n).slice(0, 20) || 'p' + i, n: limpiar(x.n, 60), p: entero(x.p), print: true,
  })).filter(x => x.n);
  const ids = new Set(['hd']); productos.forEach(x => { while (ids.has(x.id)) x.id += '-2'; ids.add(x.id); }); // 'hd' = foto digital
  return { whatsapp, aviso: limpiar(b.aviso, 300), productos, digital: limpiarDigital(b.digital) };
}

// ---------- publicar ----------
function sumarMeses(fechaISO, m) { const d = new Date(fechaISO); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString(); }
// Borra del caché las respuestas públicas para que el cambio se vea pronto (el caché además dura solo 60 s)
function purgar(ctx, url, id) {
  if (typeof caches === 'undefined') return;
  const c = caches.default, o = url.origin;
  ctx.waitUntil(Promise.all([c.delete(new Request(o + '/publico/galerias')), id ? c.delete(new Request(o + '/publico/galeria/' + id)) : null]).catch(() => {}));
}
async function respuestaPublica(req, ctx, url, hacer) {
  const H = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' };
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const llave = new Request(url.origin + url.pathname, { method: 'GET' });
  if (cache) { const c = await cache.match(llave); if (c) return c; }
  const [status, data] = await hacer();
  const res = new Response(JSON.stringify(data), { status, headers: { ...H, 'Cache-Control': 'public, max-age=' + CACHE_PUBLICO_S } });
  if (cache && (status === 200 || status === 404)) ctx.waitUntil(cache.put(llave, res.clone()));
  return res;
}
const SQL_PUBLICAS = `SELECT g.id, g.titulo, g.fecha, g.lugar, g.participantes, g.categoria, g.descripcion, g.fotografo, f.nombre AS fotografo_nombre, g.permanente, g.publicada,
  COALESCE(g.privada, 0) AS privada,
  (SELECT COUNT(*) FROM fotos x WHERE x.galeria = g.id AND x.oculta = 0) AS fotos,
  CASE WHEN g.privada = 1 THEN NULL ELSE (SELECT x.n || '-' || COALESCE(x.v, '') FROM fotos x WHERE x.galeria = g.id AND x.oculta = 0 ORDER BY (x.n = g.portada) DESC, x.n LIMIT 1) END AS portada
  FROM galerias g LEFT JOIN fotografos f ON f.slug = g.fotografo WHERE g.estado = 'publicada'`;

// ---------- mensajes de Contacto (sin cambios de comportamiento) ----------
async function guardarMensaje(env, m) {
  await env.MENSAJES.put('m:' + m.id, JSON.stringify(m), { metadata: { estado: m.estado, fecha: m.fecha } });
}
async function listarMensajes(env) {
  const out = []; let cursor;
  do {
    const r = await env.MENSAJES.list({ prefix: 'm:', cursor });
    for (const k of r.keys) { const v = await env.MENSAJES.get(k.name, 'json'); if (v) out.push(v); }
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha));
}
async function avisar(env, m) {
  if (!env.EMAIL || !env.AVISO_PARA) return 'sin-correo';
  const correo = /\S+@\S+\.\S+/.test(m.contacto) ? m.contacto : undefined;
  const texto = ['Nuevo mensaje desde sietecero.com', '', 'Nombre:   ' + m.nombre, 'Contacto: ' + m.contacto, 'Motivo:   ' + m.motivo,
    'Fecha:    ' + new Date(m.fecha).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' }), '', m.mensaje, '',
    '— Ver y responder en el panel: https://sietecero.com/panel/'].join('\n');
  try {
    await env.EMAIL.send({ to: env.AVISO_PARA, from: { email: env.AVISO_DE || 'avisos@sietecero.com', name: 'Siete Zero' },
      subject: '[Siete Zero] ' + m.motivo + ' — ' + m.nombre, text: texto, ...(correo ? { replyTo: correo } : {}) });
    return 'enviado';
  } catch (e) { return 'error-correo: ' + (e.code || e.message); }
}

// ---------- rutas ----------
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname, M = req.method;
    if (M === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

    // Fotos públicas: /foto/<galeria>/<f|t>/<n>[-<version>].jpg  — con caché, freno por IP y tope mensual
    let m = p.match(/^\/foto\/([a-z0-9-]{3,90})\/(f|t)\/(\d{1,4})(?:-([a-z0-9]{1,12}))?\.jpg$/);
    if (m && (M === 'GET' || M === 'HEAD')) {
      const H = { 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' };
      const cache = typeof caches !== 'undefined' ? caches.default : null;
      const llave = new Request(url.origin + p, { method: 'GET' }); // sin parámetros: nadie puede saltarse el caché
      // Galería privada: sin pase válido la foto no se entrega (se revisa ANTES del caché)
      const pv = env.DB ? await privacidad(env, m[1]) : null;
      if (pv && pv.privada && !(await paseValido(env, m[1], pv.cv, url.searchParams.get('k'))))
        return new Response('Galería privada', { status: 403, headers: { ...H, 'Cache-Control': 'no-store' } });
      const salida = r => pv && pv.privada ? new Response(r.body, { status: r.status, headers: { ...Object.fromEntries(r.headers), 'Cache-Control': 'private, max-age=86400' } }) : r;
      if (cache) { const c = await cache.match(llave); if (c) return salida(c); }
      if (!env.FOTOS) return new Response('Falta conectar R2', { status: 500, headers: H });
      if (!(await permitido(env, req, 'foto', FRENO_FOTOS_MIN))) return new Response('Demasiadas solicitudes. Intenta en un minuto.', { status: 429, headers: { ...H, 'Retry-After': '60' } });
      if (env.DB && await lecturasAgotadas(env)) return new Response('Fotos temporalmente no disponibles.', { status: 503, headers: { ...H, 'Retry-After': '3600' } });
      const o = await env.FOTOS.get(`galerias/${m[1]}/${m[2]}/${m[3].padStart(3, '0')}.jpg`);
      if (env.DB) contarLectura(env, ctx);
      if (!o) { const r404 = new Response('No encontrada', { status: 404, headers: { ...H, 'Cache-Control': 'public, max-age=300' } }); if (cache) ctx.waitUntil(cache.put(llave, r404.clone())); return r404; }
      const res = new Response(o.body, { headers: { ...H, 'Content-Type': 'image/jpeg', 'Cache-Control': m[4] ? 'public, max-age=31536000, immutable' : 'public, max-age=86400' } });
      if (cache) ctx.waitUntil(cache.put(llave, res.clone()));
      return salida(res);
    }

    // Galería privada: el cliente escribe la contraseña y recibe su pase
    m = p.match(/^\/publico\/desbloquear\/([a-z0-9-]{3,90})$/);
    if (m && M === 'POST') {
      if (!env.DB) return err(req, 500, 'Falta conectar la base de datos DB');
      if (!(await permitido(env, req, 'clave', FRENO_CLAVE_MIN))) { await pausa(1500); return err(req, 429, 'Demasiados intentos. Espera un minuto y vuelve a intentar.'); }
      const b = await req.json().catch(() => ({}));
      await init(env);
      const g = await env.DB.prepare('SELECT id, privada, clave, estado FROM galerias WHERE id = ?').bind(m[1]).first();
      if (!g || g.estado !== 'publicada') return err(req, 404, 'Esta galería no está disponible.');
      if (!g.privada) return json(req, { ok: true, pase: '' });
      if (!normClave(b.clave) || !(await igual(normClave(b.clave), normClave(g.clave)))) { await pausa(700); return err(req, 401, 'Contraseña incorrecta. Revísala con quien te la compartió.'); }
      return json(req, { ok: true, pase: await crearPase(env, g.id, await huella(g.clave)), dias: DIAS_PASE });
    }

    // Formulario de Contacto (público)
    if (p === '/mensaje' && M === 'POST') {
      if (!env.MENSAJES) return err(req, 500, 'Falta conectar el KV MENSAJES');
      if (!(await permitido(env, req, 'mensaje', FRENO_MENSAJES_MIN))) return err(req, 429, 'Enviaste varios mensajes seguidos. Intenta de nuevo en un minuto.');
      const b = await req.json().catch(() => null);
      if (!b) return err(req, 400, 'Datos inválidos');
      if (b.web) return json(req, { ok: true });
      if (typeof b.t === 'number' && b.t < 3000) return json(req, { ok: true });
      const msg = { id: Date.now().toString(36) + '-' + aleatorio(4), fecha: ahora(), estado: 'pendiente',
        nombre: limpiar(b.nombre, 80), contacto: limpiar(b.contacto, 120), motivo: MOTIVOS.includes(b.motivo) ? b.motivo : 'Otro',
        mensaje: limpiar(b.mensaje, 3000), origen: limpiar(b.origen || 'contacto', 40) };
      if (msg.nombre.length < 2 || msg.contacto.length < 5 || msg.mensaje.length < 5) return err(req, 400, 'Faltan datos: nombre, cómo contactarte y tu mensaje.');
      await guardarMensaje(env, msg); ctx.waitUntil(avisar(env, msg));
      return json(req, { ok: true });
    }

    // Galerías publicadas (público, solo lectura, con caché de 60 s y freno por IP)
    if ((p === '/publico/galerias' || p.startsWith('/publico/galeria/')) && (M === 'GET' || M === 'HEAD')) {
      if (!env.DB) return err(req, 500, 'Falta conectar la base de datos DB');
      const gid = p === '/publico/galerias' ? null : p.slice('/publico/galeria/'.length);
      if (gid !== null && !/^[a-z0-9-]{3,90}$/.test(gid)) return new Response('{"ok":false}', { status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
      const cache = typeof caches !== 'undefined' ? caches.default : null;
      // Galería privada: sin pase válido solo se manda lo necesario para mostrar el candado (se revisa ANTES del caché)
      if (gid !== null) {
        const pv = await privacidad(env, gid);
        if (pv.privada && pv.publicada && !(await paseValido(env, gid, pv.cv, url.searchParams.get('k'))))
          return new Response(JSON.stringify({ ok: false, privada: true, error: 'Esta galería es privada.', galeria: pv.info }),
            { status: 401, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
      }
      if (cache) { const c = await cache.match(new Request(url.origin + p, { method: 'GET' })); if (c) return c; }
      if (!(await permitido(env, req, 'publico', FRENO_PUBLICO_MIN))) return new Response('{"ok":false,"error":"Demasiadas solicitudes. Intenta en un minuto."}', { status: 429, headers: { 'Access-Control-Allow-Origin': '*', 'Retry-After': '60' } });
      return respuestaPublica(req, ctx, url, async () => {
        await init(env);
        if (gid === null) {
          const r = await env.DB.prepare(SQL_PUBLICAS + ' AND COALESCE(g.sin_listar, 0) = 0 ORDER BY g.fecha DESC, g.publicada DESC LIMIT 1000').all();
          return [200, { ok: true, galerias: r.results.filter(g => g.fotos > 0) }];
        }
        const g = await env.DB.prepare(SQL_PUBLICAS + ' AND g.id = ?').bind(gid).first();
        if (!g || !g.fotos) return [404, { ok: false, error: 'Esta galería no está disponible.' }];
        const f = await env.DB.prepare('SELECT n, v, ancho, alto FROM fotos WHERE galeria = ? AND oculta = 0 ORDER BY n').bind(gid).all();
        return [200, { ok: true, galeria: g, fotos: f.results.map(x => [x.n, x.v || '', x.ancho || 0, x.alto || 0]), tienda: await leerTienda(env) }];
      });
    }

    if (p === '/auth/login' && M === 'POST') {
      if (!env.DB) return err(req, 500, 'Falta conectar la base de datos DB');
      if (!(await permitido(env, req, 'acceso', FRENO_ACCESO_MIN))) { await pausa(1500); return err(req, 429, 'Demasiados intentos. Espera un minuto.'); }
      return login(req, env);
    }

    // A partir de aquí se necesita sesión
    const yo = await quienEs(req, env);
    if (!yo) { await pausa(400); return err(req, 401, 'Sesión no válida. Vuelve a entrar.'); }
    const esAdmin = yo.rol === 'admin';

    if (p === '/auth/salir' && M === 'POST') {
      const t = (req.headers.get('Authorization') || '').slice(7);
      if (env.DB) await env.DB.prepare('DELETE FROM sesiones WHERE token = ?').bind(t).run();
      return json(req, { ok: true });
    }

    // ---- Bandeja de mensajes (solo administrador) ----
    if (p.startsWith('/admin/')) {
      if (!esAdmin) return err(req, 403, 'Solo el administrador puede hacer esto.');
      if (p === '/admin/mensajes' && M === 'GET') return json(req, { ok: true, mensajes: await listarMensajes(env) });
      if (p === '/admin/estado' && M === 'POST') {
        const { ids = [], estado } = await req.json().catch(() => ({}));
        if (!['pendiente', 'atendido'].includes(estado)) return err(req, 400, 'Estado inválido');
        for (const id of ids.slice(0, 200)) {
          const x = await env.MENSAJES.get('m:' + id, 'json');
          if (x) { x.estado = estado; if (estado === 'atendido') x.atendido = ahora(); else delete x.atendido; await guardarMensaje(env, x); }
        }
        return json(req, { ok: true });
      }
      if (p === '/admin/borrar' && M === 'POST') {
        const { ids = [] } = await req.json().catch(() => ({}));
        for (const id of ids.slice(0, 200)) await env.MENSAJES.delete('m:' + id);
        return json(req, { ok: true });
      }
      if (p === '/admin/limpiar' && M === 'POST') {
        const { dias = 180 } = await req.json().catch(() => ({}));
        const corte = Date.now() - Math.max(30, dias) * 864e5; let n = 0;
        for (const x of await listarMensajes(env))
          if (x.estado === 'atendido' && Date.parse(x.atendido || x.fecha) < corte) { await env.MENSAJES.delete('m:' + x.id); n++; }
        return json(req, { ok: true, borrados: n });
      }
      if (p === '/admin/probar-correo' && M === 'POST') {
        const r = await avisar(env, { nombre: 'Prueba', contacto: '-', motivo: 'Prueba', fecha: ahora(), mensaje: 'Si lees esto, los avisos por correo funcionan.' });
        return json(req, { ok: r === 'enviado', resultado: r });
      }
    }

    if (!env.DB) return err(req, 500, 'Falta conectar la base de datos DB');
    await init(env);

    // ---- Yo ----
    if (p === '/yo' && M === 'GET') {
      const out = { ok: true, yo };
      if (esAdmin) out.espacio = { usado: await espacioUsado(env), limite: limiteBytes(env) };
      return json(req, out);
    }
    if (p === '/yo/acepto' && M === 'POST') {
      await env.DB.prepare('UPDATE fotografos SET acepto = ? WHERE slug = ?').bind(ahora(), yo.slug).run();
      await anotar(env, yo.slug, 'aceptó las reglas');
      return json(req, { ok: true });
    }

    // ---- Fotógrafos (administrador) ----
    if (p === '/fotografos' && M === 'GET') {
      const r = await env.DB.prepare(`SELECT f.slug, f.nombre, f.rol, f.activo, f.acepto, f.creado, (f.hash IS NOT NULL OR f.rol='admin') AS con_clave,
        COUNT(g.id) AS galerias, COALESCE(SUM(g.bytes),0) AS bytes FROM fotografos f LEFT JOIN galerias g ON g.fotografo = f.slug GROUP BY f.slug ORDER BY f.rol='admin' DESC, f.nombre`).all();
      // Los fotógrafos solo ven nombres (para nada más); el administrador ve todo
      return json(req, { ok: true, fotografos: esAdmin ? r.results : r.results.map(x => ({ slug: x.slug, nombre: x.nombre })) });
    }
    if (p === '/fotografos' && M === 'POST') {
      if (!esAdmin) return err(req, 403, 'Solo el administrador puede hacer esto.');
      const b = await req.json().catch(() => ({}));
      const nombre = limpiar(b.nombre, 80), s = slug(b.slug || nombre), clave = String(b.clave || '');
      if (!nombre || !s) return err(req, 400, 'Escribe el nombre del fotógrafo.');
      if (s === adminUsuario(env)) return err(req, 400, 'Ese es el usuario del administrador; su contraseña se cambia en Cloudflare (ADMIN_PASS).');
      if (clave && clave.length < 8) return err(req, 400, 'La contraseña debe tener al menos 8 caracteres.');
      const existe = await env.DB.prepare('SELECT slug FROM fotografos WHERE slug = ?').bind(s).first();
      if (!existe && !clave) return err(req, 400, 'Escribe una contraseña para la cuenta nueva.');
      if (existe) {
        await env.DB.prepare('UPDATE fotografos SET nombre = ? WHERE slug = ?').bind(nombre, s).run();
      } else {
        await env.DB.prepare("INSERT INTO fotografos (slug, nombre, rol, activo, creado) VALUES (?, ?, 'fotografo', 1, ?)").bind(s, nombre, ahora()).run();
      }
      if (clave) {
        const sal = salNueva();
        await env.DB.batch([
          env.DB.prepare('UPDATE fotografos SET hash = ?, sal = ? WHERE slug = ?').bind(await hashClave(clave, sal), sal, s),
          env.DB.prepare('DELETE FROM sesiones WHERE slug = ?').bind(s),
        ]);
      }
      await anotar(env, yo.slug, existe ? 'editó fotógrafo' : 'creó fotógrafo', s);
      return json(req, { ok: true, slug: s });
    }
    if (p === '/fotografos/activo' && M === 'POST') {
      if (!esAdmin) return err(req, 403, 'Solo el administrador puede hacer esto.');
      const b = await req.json().catch(() => ({}));
      const s = slug(b.slug);
      if (s === adminUsuario(env)) return err(req, 400, 'No puedes desactivar al administrador.');
      await env.DB.batch([
        env.DB.prepare('UPDATE fotografos SET activo = ? WHERE slug = ?').bind(b.activo ? 1 : 0, s),
        ...(b.activo ? [] : [env.DB.prepare('DELETE FROM sesiones WHERE slug = ?').bind(s)]),
      ]);
      await anotar(env, yo.slug, b.activo ? 'activó fotógrafo' : 'desactivó fotógrafo', s);
      return json(req, { ok: true });
    }

    if (p === '/fotografos/borrar' && M === 'POST') {
      if (!esAdmin) return err(req, 403, 'Solo el administrador puede hacer esto.');
      const b = await req.json().catch(() => ({}));
      const s = slug(b.slug);
      if (!s) return err(req, 400, 'Falta el usuario.');
      if (s === adminUsuario(env)) return err(req, 400, 'No puedes eliminar al administrador.');
      const f = await env.DB.prepare('SELECT slug, rol FROM fotografos WHERE slug = ?').bind(s).first();
      if (!f) return err(req, 404, 'Ese fotógrafo ya no existe.');
      if (f.rol === 'admin') return err(req, 400, 'No puedes eliminar al administrador.');
      const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM galerias WHERE fotografo = ?').bind(s).first();
      if (n && n.n > 0) return err(req, 400, 'Esta cuenta tiene ' + n.n + ' galería(s). Bórralas primero o usa "Desactivar".');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sesiones WHERE slug = ?').bind(s),
        env.DB.prepare('DELETE FROM fotografos WHERE slug = ?').bind(s),
      ]);
      await anotar(env, yo.slug, 'eliminó fotógrafo', s);
      return json(req, { ok: true });
    }

    // ---- Precios y contacto ----
    if (p === '/config' && M === 'GET') return json(req, { ok: true, tienda: await leerTienda(env) });
    if (p === '/config' && M === 'PUT') {
      if (!esAdmin) return err(req, 403, 'Solo el administrador puede hacer esto.');
      const t = limpiarTienda(await req.json().catch(() => ({})));
      if (!t.productos.length && !t.digital.paquetes.length && !t.digital.todas) return err(req, 400, 'Deja al menos una impresión o un paquete de foto digital.');
      await env.DB.prepare("INSERT INTO config (clave, valor) VALUES ('tienda', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").bind(JSON.stringify(t)).run();
      await anotar(env, yo.slug, 'cambió precios y contacto');
      if (typeof caches !== 'undefined') { // los precios van dentro de cada galería: se renuevan solas en 60 s
        const r = await env.DB.prepare("SELECT id FROM galerias WHERE estado = 'publicada'").all();
        ctx.waitUntil(Promise.all(r.results.map(x => caches.default.delete(new Request(url.origin + '/publico/galeria/' + x.id)))).catch(() => {}));
      }
      return json(req, { ok: true, tienda: t });
    }

    // ---- Publicar / quitar / retirar ----
    m = p.match(/^\/galerias\/([a-z0-9-]{3,90})\/(publicar|quitar|retirar)$/);
    if (m && M === 'POST') {
      const [g, e] = await galeriaPermitida(env, yo, m[1]);
      if (!g) return err(req, 404, e);
      const accion = m[2];
      if (accion === 'publicar') {
        if (g.estado === 'retirada' && !esAdmin) return err(req, 403, 'El administrador retiró esta galería. Pídele que la reponga.');
        if (!g.titulo || !g.fecha) return err(req, 400, 'Faltan el nombre o la fecha del evento.');
        if (g.privada && normClave(g.clave).length < 4) return err(req, 400, 'La galería es privada: escribe una contraseña de al menos 4 letras o números.');
        const vis = await env.DB.prepare('SELECT COUNT(*) AS n FROM fotos WHERE galeria = ? AND oculta = 0').bind(g.id).first();
        if (!vis || !vis.n) return err(req, 400, 'Sube al menos una foto antes de publicar.');
        const pub = g.publicada || ahora();
        await env.DB.prepare("UPDATE galerias SET estado = 'publicada', publicada = ?, vence = ? WHERE id = ?").bind(pub, g.permanente ? null : sumarMeses(pub, 12), g.id).run();
        await anotar(env, yo.slug, g.estado === 'retirada' ? 'repuso galería' : 'publicó galería', g.id);
      } else if (accion === 'quitar') {
        if (g.estado !== 'publicada') return err(req, 400, 'La galería no está publicada.');
        await env.DB.prepare("UPDATE galerias SET estado = 'borrador' WHERE id = ?").bind(g.id).run();
        await anotar(env, yo.slug, 'quitó del sitio', g.id);
      } else {
        if (!esAdmin) return err(req, 403, 'Solo el administrador puede retirar galerías.');
        await env.DB.prepare("UPDATE galerias SET estado = 'retirada' WHERE id = ?").bind(g.id).run();
        await anotar(env, yo.slug, 'retiró galería', g.id);
      }
      purgar(ctx, url, g.id);
      return json(req, { ok: true, galeria: await conPase(env, await env.DB.prepare('SELECT * FROM galerias WHERE id = ?').bind(g.id).first()) });
    }

    // Ocultar o mostrar una foto suelta (reversible; la foto no se borra)
    m = p.match(/^\/galerias\/([a-z0-9-]{3,90})\/foto\/(\d{1,4})\/oculta$/);
    if (m && M === 'POST') {
      const [g, e] = await galeriaPermitida(env, yo, m[1]);
      if (!g) return err(req, 404, e);
      const { oculta } = await req.json().catch(() => ({}));
      const n = parseInt(m[2], 10);
      if (oculta && g.estado === 'publicada') {
        const vis = await env.DB.prepare('SELECT COUNT(*) AS n FROM fotos WHERE galeria = ? AND oculta = 0 AND n <> ?').bind(g.id, n).first();
        if (!vis || !vis.n) return err(req, 400, 'Es la única foto visible. Para quitar la galería del sitio usa el botón de abajo.');
      }
      await env.DB.prepare('UPDATE fotos SET oculta = ? WHERE galeria = ? AND n = ?').bind(oculta ? 1 : 0, g.id, n).run();
      await anotar(env, yo.slug, oculta ? 'ocultó foto' : 'mostró foto', g.id + ' #' + n);
      purgar(ctx, url, g.id);
      return json(req, { ok: true });
    }

    // ---- Galerías ----
    if (p === '/galerias' && M === 'GET') {
      const todas = esAdmin && url.searchParams.get('todas') === '1';
      const r = todas
        ? await env.DB.prepare('SELECT g.*, f.nombre AS fotografo_nombre, (SELECT v FROM fotos x WHERE x.galeria = g.id AND x.n = COALESCE(g.portada, 1)) AS portada_v FROM galerias g LEFT JOIN fotografos f ON f.slug = g.fotografo ORDER BY g.creada DESC').all()
        : await env.DB.prepare('SELECT g.*, f.nombre AS fotografo_nombre, (SELECT v FROM fotos x WHERE x.galeria = g.id AND x.n = COALESCE(g.portada, 1)) AS portada_v FROM galerias g LEFT JOIN fotografos f ON f.slug = g.fotografo WHERE g.fotografo = ? ORDER BY g.creada DESC').bind(yo.slug).all();
      for (const g of r.results) await conPase(env, g);
      return json(req, { ok: true, galerias: r.results });
    }
    if (p === '/galerias' && M === 'POST') {
      const b = await req.json().catch(() => ({}));
      const d = datosGaleria(b, false);
      if (d.titulo.length < 3) return err(req, 400, 'Escribe el nombre del evento.');
      if (!d.fecha) return err(req, 400, 'Elige la fecha del evento.');
      if (d.privada && normClave(d.clave).length < 4) return err(req, 400, 'Para una galería privada escribe una contraseña de al menos 4 letras o números.');
      let dueno = yo.slug;
      if (esAdmin && b.fotografo) {
        const f = await env.DB.prepare('SELECT slug FROM fotografos WHERE slug = ? AND activo = 1').bind(slug(b.fotografo)).first();
        if (!f) return err(req, 400, 'Ese fotógrafo no existe o está desactivado.');
        dueno = f.slug;
      }
      const id = `${d.fecha}-${slug(d.titulo).slice(0, 50)}-${aleatorio(2)}`;
      await env.DB.prepare(`INSERT INTO galerias (id, fotografo, titulo, fecha, lugar, participantes, categoria, descripcion, estado, permanente, creada, subida_por, privada, clave, sin_listar)
        VALUES (?,?,?,?,?,?,?,?,'borrador',?,?,?,?,?,?)`).bind(id, dueno, d.titulo, d.fecha, d.lugar, d.participantes, d.categoria, d.descripcion, d.categoria === 'Portafolio' ? 1 : 0, ahora(), yo.slug,
        d.privada || 0, d.clave || null, d.privada ? d.sin_listar || 0 : 0).run();
      await anotar(env, yo.slug, 'creó galería', id);
      return json(req, { ok: true, id });
    }

    m = p.match(/^\/galerias\/([a-z0-9-]{3,90})$/);
    if (m) {
      const [g, e] = await galeriaPermitida(env, yo, m[1]);
      if (!g) return err(req, 404, e);
      if (M === 'GET') {
        const f = await env.DB.prepare('SELECT n, ancho, alto, nombre, bytes_f, bytes_t, v, oculta FROM fotos WHERE galeria = ? ORDER BY n').bind(g.id).all();
        return json(req, { ok: true, galeria: await conPase(env, g), fotos: f.results });
      }
      if (M === 'PATCH') {
        const d = datosGaleria(await req.json().catch(() => ({})), true);
        if ('titulo' in d && d.titulo.length < 3) return err(req, 400, 'Escribe el nombre del evento.');
        const privada = 'privada' in d ? d.privada : g.privada, clave = 'clave' in d ? d.clave : g.clave;
        if (privada && normClave(clave).length < 4) return err(req, 400, 'Para una galería privada escribe una contraseña de al menos 4 letras o números.');
        if ('privada' in d && !d.privada) d.sin_listar = 0;
        const k = Object.keys(d);
        if (!k.length) return json(req, { ok: true });
        if ('categoria' in d) { k.push('permanente'); d.permanente = d.categoria === 'Portafolio' ? 1 : 0; }
        if ('permanente' in d && g.publicada) { k.push('vence'); d.vence = d.permanente ? null : sumarMeses(g.publicada, 12); }
        await env.DB.prepare(`UPDATE galerias SET ${k.map(x => x + ' = ?').join(', ')} WHERE id = ?`).bind(...k.map(x => d[x]), g.id).run();
        privCache.delete(g.id);
        if (!!privada !== !!g.privada) await anotar(env, yo.slug, privada ? 'hizo privada' : 'hizo pública', g.id);
        else if (privada && normClave(clave) !== normClave(g.clave)) await anotar(env, yo.slug, 'cambió contraseña de galería', g.id);
        if (g.estado === 'publicada') purgar(ctx, url, g.id);
        const nueva = await env.DB.prepare('SELECT * FROM galerias WHERE id = ?').bind(g.id).first();
        return json(req, { ok: true, galeria: await conPase(env, nueva) });
      }
      if (M === 'DELETE') {
        if (!esAdmin && g.estado !== 'borrador') return err(req, 403, 'Solo puedes borrar galerías que aún no publicas. Para retirarla, pide ayuda al administrador.');
        let cursor;
        do {
          const l = await env.FOTOS.list({ prefix: `galerias/${g.id}/`, cursor });
          await sumarUso(env, 'escrituras', 1);
          if (l.objects.length) await env.FOTOS.delete(l.objects.map(o => o.key));
          cursor = l.truncated ? l.cursor : undefined;
        } while (cursor);
        await env.DB.batch([
          env.DB.prepare('DELETE FROM fotos WHERE galeria = ?').bind(g.id),
          env.DB.prepare('DELETE FROM galerias WHERE id = ?').bind(g.id),
        ]);
        await anotar(env, yo.slug, 'borró galería', g.id);
        purgar(ctx, url, g.id);
        return json(req, { ok: true });
      }
    }

    // Subir una foto: PUT /galerias/<id>/foto/<n>/<f|t>?w=&h=&nombre=   (cuerpo: image/jpeg ya reducida y firmada)
    m = p.match(/^\/galerias\/([a-z0-9-]{3,90})\/foto\/(\d{1,4})(?:\/(f|t))?$/);
    if (m) {
      if (!env.FOTOS) return err(req, 500, 'Falta conectar el almacenamiento FOTOS (R2)');
      const [g, e] = await galeriaPermitida(env, yo, m[1]);
      if (!g) return err(req, 404, e);
      const n = parseInt(m[2], 10), tipo = m[3];
      if (n < 1 || n > MAX_FOTOS) return err(req, 400, `Máximo ${MAX_FOTOS} fotos por galería.`);
      const clave = t => `galerias/${g.id}/${t}/${String(n).padStart(3, '0')}.jpg`;
      if (M === 'PUT' && tipo) {
        const buf = await req.arrayBuffer();
        const u = new Uint8Array(buf);
        if (u.length < 100 || u[0] !== 0xFF || u[1] !== 0xD8) return err(req, 400, 'El archivo no es una foto JPEG válida.');
        if (u.length > MAX_BYTES_FOTO) return err(req, 413, 'La foto es demasiado pesada.');
        const antes = await env.DB.prepare('SELECT bytes_f, bytes_t FROM fotos WHERE galeria = ? AND n = ?').bind(g.id, n).first();
        const reemplaza = antes ? (tipo === 'f' ? antes.bytes_f : antes.bytes_t) : 0;
        if (await usoMes(env, 'escrituras') >= topeEscrituras(env))
          return err(req, 507, esAdmin ? 'Se alcanzó el tope mensual de subidas (TOPE_ESCRITURAS_MES). Revisa la pestaña Espacio.' : 'No se pueden subir más fotos este mes. Contacta al administrador.');
        if (await espacioUsado(env) - reemplaza + u.length > limiteBytes(env))
          return err(req, 507, esAdmin ? 'Se llegó al límite de espacio configurado. Revisa la pestaña Espacio.' : 'No hay espacio disponible por ahora. Contacta al administrador.');
        await env.FOTOS.put(clave(tipo), buf, { httpMetadata: { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000' } });
        await sumarUso(env, 'escrituras', 1);
        const w = parseInt(url.searchParams.get('w') || '0', 10) || null, h = parseInt(url.searchParams.get('h') || '0', 10) || null;
        const nombre = limpiar(url.searchParams.get('nombre'), 120) || null;
        const ver = Date.now().toString(36);
        await env.DB.prepare(`INSERT INTO fotos (galeria, n, bytes_f, bytes_t, ancho, alto, nombre, v) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
          ON CONFLICT(galeria, n) DO UPDATE SET ${tipo === 'f' ? 'bytes_f = ?3, ancho = COALESCE(?5, ancho), alto = COALESCE(?6, alto), nombre = COALESCE(?7, nombre)' : 'bytes_t = ?4'}, v = ?8`)
          .bind(g.id, n, tipo === 'f' ? u.length : 0, tipo === 't' ? u.length : 0, tipo === 'f' ? w : null, tipo === 'f' ? h : null, nombre, ver).run();
        await recalcular(env, g.id);
        if (g.estado === 'publicada') purgar(ctx, url, g.id);
        return json(req, { ok: true });
      }
      if (M === 'DELETE' && !tipo) {
        if (g.estado === 'publicada') {
          const vis = await env.DB.prepare('SELECT COUNT(*) AS n FROM fotos WHERE galeria = ? AND oculta = 0 AND n <> ?').bind(g.id, n).first();
          if (!vis || !vis.n) return err(req, 400, 'Es la única foto visible de una galería publicada. Primero quítala del sitio.');
        }
        await env.FOTOS.delete([clave('f'), clave('t')]);
        await env.DB.prepare('DELETE FROM fotos WHERE galeria = ? AND n = ?').bind(g.id, n).run();
        if (g.portada === n) await env.DB.prepare('UPDATE galerias SET portada = NULL WHERE id = ?').bind(g.id).run();
        await recalcular(env, g.id);
        if (g.estado === 'publicada') purgar(ctx, url, g.id);
        return json(req, { ok: true });
      }
    }

    // Espacio y registro (administrador)
    if (p === '/espacio' && M === 'GET') {
      if (!esAdmin) return err(req, 403, 'Solo el administrador puede ver esto.');
      const r = await env.DB.prepare(`SELECT f.nombre, COUNT(g.id) AS galerias, COALESCE(SUM(g.bytes),0) AS bytes FROM fotografos f LEFT JOIN galerias g ON g.fotografo = f.slug GROUP BY f.slug ORDER BY bytes DESC`).all();
      if (lect.pend) { const n = lect.pend; lect.pend = 0; lect.total = await sumarUso(env, 'lecturas', n); }
      return json(req, { ok: true, usado: await espacioUsado(env), limite: limiteBytes(env), por_fotografo: r.results,
        lecturas: { mes: await usoMes(env, 'lecturas'), tope: topeLecturas(env), gratis: 10000000 },
        escrituras: { mes: await usoMes(env, 'escrituras'), tope: topeEscrituras(env), gratis: 1000000 } });
    }
    if (p === '/registro' && M === 'GET') {
      if (!esAdmin) return err(req, 403, 'Solo el administrador puede ver esto.');
      const r = await env.DB.prepare('SELECT * FROM registro ORDER BY id DESC LIMIT 200').all();
      return json(req, { ok: true, registro: r.results });
    }

    return err(req, 404, 'No encontrado');
  },
};
