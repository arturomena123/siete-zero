// SIETE.ZERO — Worker "sietecero-mensajes"
// Recibe los mensajes del formulario de Contacto, los guarda y te manda una copia por correo.
// Bandeja de administrador: sietecero.com/panel/
//
// Conexiones que necesita (Cloudflare → este Worker → Settings → Bindings / Variables):
//   MENSAJES    → KV namespace (obligatorio): donde se guardan los mensajes
//   ADMIN_PASS  → Secret (obligatorio): contraseña de la bandeja de administrador
//   EMAIL       → Send email (opcional): si existe, te manda copia a AVISO_PARA
//   AVISO_PARA  → Variable de texto (opcional): correo verificado que recibe la copia (ej. tu Hotmail)
//   AVISO_DE    → Variable de texto (opcional): remitente del aviso (ej. avisos@sietecero.com)

const ORIGENES = ['https://sietecero.com', 'https://www.sietecero.com'];
const MAX = { nombre: 80, contacto: 120, motivo: 40, mensaje: 3000 };
const MOTIVOS = ['Cotización', 'Galería o fotos', 'Colaboración', 'Otro'];

function cors(req) {
  const o = req.headers.get('Origin') || '';
  const ok = ORIGENES.includes(o) || o.endsWith('.claudeusercontent.com') || o.startsWith('http://localhost');
  return {
    'Access-Control-Allow-Origin': ok ? o : ORIGENES[0],
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
const json = (req, data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(req) } });

const limpiar = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);

// Comparación de contraseña sin filtrar tiempo
async function igual(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a)), crypto.subtle.digest('SHA-256', enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
async function esAdmin(req, env) {
  const h = req.headers.get('Authorization') || '';
  const p = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!p || !env.ADMIN_PASS) return false;
  const ok = await igual(p, env.ADMIN_PASS);
  if (!ok) await new Promise(r => setTimeout(r, 800)); // frena intentos repetidos
  return ok;
}

async function guardar(env, m) {
  await env.MENSAJES.put('m:' + m.id, JSON.stringify(m), { metadata: { estado: m.estado, fecha: m.fecha } });
}
async function listar(env) {
  const out = []; let cursor;
  do {
    const r = await env.MENSAJES.list({ prefix: 'm:', cursor });
    for (const k of r.keys) {
      const v = await env.MENSAJES.get(k.name, 'json');
      if (v) out.push(v);
    }
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha));
}

async function avisar(env, m) {
  if (!env.EMAIL || !env.AVISO_PARA) return 'sin-correo';
  const de = env.AVISO_DE || 'avisos@sietecero.com';
  const correo = /\S+@\S+\.\S+/.test(m.contacto) ? m.contacto : undefined;
  const texto = [
    'Nuevo mensaje desde sietecero.com',
    '',
    'Nombre:   ' + m.nombre,
    'Contacto: ' + m.contacto,
    'Motivo:   ' + m.motivo,
    'Fecha:    ' + new Date(m.fecha).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' }),
    '',
    m.mensaje,
    '',
    '— Ver y responder en la bandeja: https://sietecero.com/panel/',
  ].join('\n');
  try {
    await env.EMAIL.send({
      to: env.AVISO_PARA,
      from: { email: de, name: 'Siete Zero' },
      subject: '[Siete Zero] ' + m.motivo + ' — ' + m.nombre,
      text: texto,
      ...(correo ? { replyTo: correo } : {}),
    });
    return 'enviado';
  } catch (e) {
    return 'error-correo: ' + (e.code || e.message);
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    if (!env.MENSAJES) return json(req, { ok: false, error: 'Falta conectar el KV MENSAJES' }, 500);

    // Público: enviar mensaje
    if (url.pathname === '/mensaje' && req.method === 'POST') {
      let b; try { b = await req.json(); } catch { return json(req, { ok: false, error: 'Datos inválidos' }, 400); }
      if (b.web) return json(req, { ok: true }); // trampa para robots: campo oculto lleno
      if (typeof b.t === 'number' && b.t < 3000) return json(req, { ok: true }); // enviado demasiado rápido = robot
      const m = {
        id: Date.now().toString(36) + '-' + crypto.randomUUID().slice(0, 8),
        fecha: new Date().toISOString(),
        estado: 'pendiente',
        nombre: limpiar(b.nombre, MAX.nombre),
        contacto: limpiar(b.contacto, MAX.contacto),
        motivo: MOTIVOS.includes(b.motivo) ? b.motivo : 'Otro',
        mensaje: limpiar(b.mensaje, MAX.mensaje),
        origen: limpiar(b.origen || 'contacto', 40),
      };
      if (m.nombre.length < 2 || m.contacto.length < 5 || m.mensaje.length < 5)
        return json(req, { ok: false, error: 'Faltan datos: nombre, cómo contactarte y tu mensaje.' }, 400);
      await guardar(env, m);
      ctx.waitUntil(avisar(env, m));
      return json(req, { ok: true });
    }

    // Administrador
    if (url.pathname.startsWith('/admin/')) {
      if (!(await esAdmin(req, env))) return json(req, { ok: false, error: 'Contraseña incorrecta' }, 401);

      if (url.pathname === '/admin/mensajes' && req.method === 'GET')
        return json(req, { ok: true, mensajes: await listar(env) });

      // Marcar pendiente/atendido: POST /admin/estado {ids:[], estado}
      if (url.pathname === '/admin/estado' && req.method === 'POST') {
        const { ids = [], estado } = await req.json().catch(() => ({}));
        if (!['pendiente', 'atendido'].includes(estado)) return json(req, { ok: false, error: 'Estado inválido' }, 400);
        for (const id of ids.slice(0, 200)) {
          const m = await env.MENSAJES.get('m:' + id, 'json');
          if (m) { m.estado = estado; if (estado === 'atendido') m.atendido = new Date().toISOString(); else delete m.atendido; await guardar(env, m); }
        }
        return json(req, { ok: true });
      }

      // Borrar: POST /admin/borrar {ids:[]}
      if (url.pathname === '/admin/borrar' && req.method === 'POST') {
        const { ids = [] } = await req.json().catch(() => ({}));
        for (const id of ids.slice(0, 200)) await env.MENSAJES.delete('m:' + id);
        return json(req, { ok: true, borrados: Math.min(ids.length, 200) });
      }

      // Limpieza: POST /admin/limpiar {dias:180} borra atendidos más viejos
      if (url.pathname === '/admin/limpiar' && req.method === 'POST') {
        const { dias = 180 } = await req.json().catch(() => ({}));
        const corte = Date.now() - Math.max(30, dias) * 864e5; let n = 0;
        for (const m of await listar(env))
          if (m.estado === 'atendido' && Date.parse(m.atendido || m.fecha) < corte) { await env.MENSAJES.delete('m:' + m.id); n++; }
        return json(req, { ok: true, borrados: n });
      }

      // Prueba del correo de aviso
      if (url.pathname === '/admin/probar-correo' && req.method === 'POST') {
        const r = await avisar(env, { nombre: 'Prueba', contacto: '-', motivo: 'Prueba', fecha: new Date().toISOString(), mensaje: 'Si lees esto, los avisos por correo funcionan.' });
        return json(req, { ok: r === 'enviado', resultado: r });
      }
    }
    return json(req, { ok: false, error: 'No encontrado' }, 404);
  },
};
