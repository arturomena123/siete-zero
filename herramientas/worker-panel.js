// SIETE.ZERO — Worker del panel (se instala en "sietecero-mensajes")
// Versión 2 · Etapa 1: cuentas de fotógrafos, subida de fotos a R2, espacio, y los mensajes de Contacto.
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
const ITER = 10000;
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
async function hashClave(clave, sal) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(sal), iterations: ITER }, k, 256);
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
    env.DB.prepare(`INSERT OR IGNORE INTO fotografos (slug, nombre, rol, activo, creado) VALUES (?, ?, 'admin', 1, ?)`).bind(adminUsuario(env), adminNombre(env), ahora()),
  ]);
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
  return d;
}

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
      if (cache) { const c = await cache.match(llave); if (c) return c; }
      if (!env.FOTOS) return new Response('Falta conectar R2', { status: 500, headers: H });
      if (!(await permitido(env, req, 'foto', FRENO_FOTOS_MIN))) return new Response('Demasiadas solicitudes. Intenta en un minuto.', { status: 429, headers: { ...H, 'Retry-After': '60' } });
      if (env.DB && await lecturasAgotadas(env)) return new Response('Fotos temporalmente no disponibles.', { status: 503, headers: { ...H, 'Retry-After': '3600' } });
      const o = await env.FOTOS.get(`galerias/${m[1]}/${m[2]}/${m[3].padStart(3, '0')}.jpg`);
      if (env.DB) contarLectura(env, ctx);
      if (!o) { const r404 = new Response('No encontrada', { status: 404, headers: { ...H, 'Cache-Control': 'public, max-age=300' } }); if (cache) ctx.waitUntil(cache.put(llave, r404.clone())); return r404; }
      const res = new Response(o.body, { headers: { ...H, 'Content-Type': 'image/jpeg', 'Cache-Control': m[4] ? 'public, max-age=31536000, immutable' : 'public, max-age=86400' } });
      if (cache) ctx.waitUntil(cache.put(llave, res.clone()));
      return res;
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
        const sal = aleatorio(16);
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

    // ---- Galerías ----
    if (p === '/galerias' && M === 'GET') {
      const todas = esAdmin && url.searchParams.get('todas') === '1';
      const r = todas
        ? await env.DB.prepare('SELECT g.*, f.nombre AS fotografo_nombre, (SELECT v FROM fotos x WHERE x.galeria = g.id AND x.n = COALESCE(g.portada, 1)) AS portada_v FROM galerias g LEFT JOIN fotografos f ON f.slug = g.fotografo ORDER BY g.creada DESC').all()
        : await env.DB.prepare('SELECT g.*, f.nombre AS fotografo_nombre, (SELECT v FROM fotos x WHERE x.galeria = g.id AND x.n = COALESCE(g.portada, 1)) AS portada_v FROM galerias g LEFT JOIN fotografos f ON f.slug = g.fotografo WHERE g.fotografo = ? ORDER BY g.creada DESC').bind(yo.slug).all();
      return json(req, { ok: true, galerias: r.results });
    }
    if (p === '/galerias' && M === 'POST') {
      const b = await req.json().catch(() => ({}));
      const d = datosGaleria(b, false);
      if (d.titulo.length < 3) return err(req, 400, 'Escribe el nombre del evento.');
      if (!d.fecha) return err(req, 400, 'Elige la fecha del evento.');
      let dueno = yo.slug;
      if (esAdmin && b.fotografo) {
        const f = await env.DB.prepare('SELECT slug FROM fotografos WHERE slug = ? AND activo = 1').bind(slug(b.fotografo)).first();
        if (!f) return err(req, 400, 'Ese fotógrafo no existe o está desactivado.');
        dueno = f.slug;
      }
      const id = `${d.fecha}-${slug(d.titulo).slice(0, 50)}-${aleatorio(2)}`;
      await env.DB.prepare(`INSERT INTO galerias (id, fotografo, titulo, fecha, lugar, participantes, categoria, descripcion, estado, permanente, creada, subida_por)
        VALUES (?,?,?,?,?,?,?,?,'borrador',?,?,?)`).bind(id, dueno, d.titulo, d.fecha, d.lugar, d.participantes, d.categoria, d.descripcion, d.categoria === 'Portafolio' ? 1 : 0, ahora(), yo.slug).run();
      await anotar(env, yo.slug, 'creó galería', id);
      return json(req, { ok: true, id });
    }

    m = p.match(/^\/galerias\/([a-z0-9-]{3,90})$/);
    if (m) {
      const [g, e] = await galeriaPermitida(env, yo, m[1]);
      if (!g) return err(req, 404, e);
      if (M === 'GET') {
        const f = await env.DB.prepare('SELECT n, ancho, alto, nombre, bytes_f, bytes_t, v FROM fotos WHERE galeria = ? ORDER BY n').bind(g.id).all();
        return json(req, { ok: true, galeria: g, fotos: f.results });
      }
      if (M === 'PATCH') {
        const d = datosGaleria(await req.json().catch(() => ({})), true);
        if ('titulo' in d && d.titulo.length < 3) return err(req, 400, 'Escribe el nombre del evento.');
        const k = Object.keys(d);
        if (!k.length) return json(req, { ok: true });
        if ('categoria' in d) { k.push('permanente'); d.permanente = d.categoria === 'Portafolio' ? 1 : 0; }
        await env.DB.prepare(`UPDATE galerias SET ${k.map(x => x + ' = ?').join(', ')} WHERE id = ?`).bind(...k.map(x => d[x]), g.id).run();
        return json(req, { ok: true });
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
        return json(req, { ok: true });
      }
      if (M === 'DELETE' && !tipo) {
        await env.FOTOS.delete([clave('f'), clave('t')]);
        await env.DB.prepare('DELETE FROM fotos WHERE galeria = ? AND n = ?').bind(g.id, n).run();
        if (g.portada === n) await env.DB.prepare('UPDATE galerias SET portada = NULL WHERE id = ?').bind(g.id).run();
        await recalcular(env, g.id);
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
