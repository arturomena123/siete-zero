/* SIETE.ZERO — galerías privadas (10 dic 2026)
   Carga una galería del panel. Si es privada y este dispositivo no tiene pase, muestra el candado y pide la contraseña.
   El pase dura 30 días en este dispositivo (lo decide el servidor) y se guarda como "szk-<id>".
   Uso:  SZP.cargar(id).then(j => ...)    y en las fotos:  url + SZP.q(id)                                   */
(() => {
  const API = 'https://api.sietecero.com', K = {};
  const leer = id => { try { const x = JSON.parse(localStorage.getItem('szk-' + id) || 'null'); if (x && x.v > Date.now()) return x.k; } catch (e) {} return ''; };
  const guardar = (id, k, dias) => { try { localStorage.setItem('szk-' + id, JSON.stringify({ k, v: Date.now() + (dias || 30) * 864e5 })); } catch (e) {} };
  const borrar = id => { try { localStorage.removeItem('szk-' + id); } catch (e) {} };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fecha = s => s ? new Date(s + 'T12:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const raiz = location.pathname.replace(/\/galeria\/.*$/, '/');

  function candado(id, g, listo) {
    document.title = 'Galería privada — SIETE.ZERO';
    if (!document.querySelector('meta[name=robots]')) { const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex'; document.head.appendChild(m); }
    if (!document.getElementById('szp-css')) {
      const st = document.createElement('style'); st.id = 'szp-css';
      st.textContent = `#szp{position:fixed;inset:0;z-index:200;background:#0a0a0a;color:#f2efe8;font-family:Archivo,Helvetica,Arial,sans-serif;overflow:auto;display:flex;flex-direction:column;padding:calc(18px + env(safe-area-inset-top,0px)) 5vw calc(28px + env(safe-area-inset-bottom,0px))}
#szp *{box-sizing:border-box;margin:0}#szp .t{display:flex;justify-content:space-between;align-items:center;gap:12px}
#szp .t a{color:#f2efe8;text-decoration:none;border:1px solid #f2efe8;padding:10px 16px;font-weight:900}#szp .t a:hover{background:#f2efe8;color:#0a0a0a}
#szp .mono{font-family:'Space Mono',ui-monospace,monospace;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#8a8780}
#szp .c{margin:auto 0;padding:7vh 0 4vh;max-width:760px}#szp svg{display:block;margin-bottom:22px}
#szp h1{padding:0;font-weight:900;font-size:clamp(34px,7.5vw,84px);letter-spacing:-.04em;line-height:.9;text-transform:uppercase;overflow-wrap:anywhere}
#szp .m{margin-top:14px;display:flex;gap:6px 18px;flex-wrap:wrap}#szp p.x{margin-top:26px;color:#dcd8cf;line-height:1.55;max-width:520px}
#szp form{display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;max-width:560px}
#szp input{flex:1 1 220px;background:#161513;border:1px solid #3a3730;color:#f2efe8;padding:15px 14px;font:16px Archivo,Helvetica,Arial,sans-serif;border-radius:0}
#szp input:focus{outline:none;border-color:#ff3b1f}
#szp button{background:#ff3b1f;color:#0a0a0a;border:0;padding:15px 24px;font:800 15px Archivo,Helvetica,Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;cursor:pointer}
#szp button[disabled]{opacity:.5;cursor:progress}#szp .e{color:#ff6b55;margin-top:12px;min-height:1.4em}
#szp .ver{background:none;color:#8a8780;padding:0;font:12px 'Space Mono',monospace;letter-spacing:.08em;text-transform:uppercase;margin-top:12px;text-decoration:underline}`;
      document.head.appendChild(st);
    }
    let d = document.getElementById('szp'); if (d) d.remove();
    d = document.createElement('div'); d.id = 'szp'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Galería privada');
    const meta = [g && g.fotografo_nombre ? '📷 ' + g.fotografo_nombre : '', g ? fecha(g.fecha) : '', g ? g.lugar : ''].filter(Boolean);
    d.innerHTML = '<div class="t"><b style="font-weight:900;font-size:20px;letter-spacing:-.02em">SIETE.ZERO</b><a href="' + raiz + 'galerias/">← Galerías</a></div>'
      + '<div class="c"><svg width="46" height="56" viewBox="0 0 46 56" fill="none" aria-hidden="true"><path d="M11 24V15a12 12 0 0 1 24 0v9" stroke="#ff3b1f" stroke-width="5"/><rect x="2.5" y="24.5" width="41" height="29" fill="#ff3b1f"/><rect x="20.5" y="33" width="5" height="11" fill="#0a0a0a"/></svg>'
      + '<p class="mono" style="color:#ff3b1f">Galería privada</p><h1 style="margin-top:10px">' + esc(g && g.titulo || 'Galería') + '</h1>'
      + '<div class="m mono">' + meta.map(x => '<span>' + esc(x) + '</span>').join('') + '</div>'
      + '<p class="x">Esta galería solo la pueden ver las personas que tienen la contraseña. Escribe la que te compartió el fotógrafo.</p>'
      + '<form autocomplete="off"><input id="szpk" type="password" placeholder="Contraseña" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Contraseña de la galería"><button id="szpb">Entrar →</button></form>'
      + '<button class="ver" id="szpv" type="button">Mostrar lo que escribo</button><p class="e" id="szpe" role="alert"></p>'
      + '<p class="mono" style="margin-top:6px;text-transform:none;letter-spacing:.02em">¿No la tienes? Pídesela a quien te mandó el enlace o escríbenos a contacto@sietecero.com</p></div>';
    document.body.appendChild(d); document.documentElement.style.overflow = 'hidden';
    const inp = d.querySelector('#szpk'), btn = d.querySelector('#szpb'), e = d.querySelector('#szpe');
    setTimeout(() => inp.focus(), 50);
    d.querySelector('#szpv').onclick = ev => { const v = inp.type === 'password'; inp.type = v ? 'text' : 'password'; ev.target.textContent = v ? 'Ocultar lo que escribo' : 'Mostrar lo que escribo'; inp.focus(); };
    inp.oninput = () => { e.textContent = ''; };
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const clave = inp.value.trim();
      if (!clave) { e.textContent = 'Escribe la contraseña.'; inp.focus(); return; }
      btn.disabled = true; btn.textContent = 'Revisando…';
      try {
        const r = await fetch(API + '/publico/desbloquear/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clave }) });
        const j = await r.json().catch(() => ({ ok: false, error: 'No se pudo revisar. Intenta de nuevo.' }));
        if (!j.ok) throw new Error(j.error || 'No se pudo revisar.');
        guardar(id, j.pase, j.dias); K[id] = j.pase;
        d.remove(); document.documentElement.style.overflow = ''; listo();
      } catch (err) {
        e.textContent = err.message === 'Failed to fetch' ? 'No hay conexión. Revisa tu internet e intenta de nuevo.' : err.message;
        btn.disabled = false; btn.textContent = 'Entrar →'; inp.select();
      }
    };
  }

  window.SZP = {
    q: id => K[id] ? '?k=' + encodeURIComponent(K[id]) : '',
    cargar: id => new Promise((res, rej) => {
      const pedir = () => {
        const k = K[id] || leer(id);
        fetch(API + '/publico/galeria/' + id + (k ? '?k=' + encodeURIComponent(k) : ''))
          .then(r => r.json().catch(() => ({ ok: false })))
          .then(j => {
            if (j.ok) { K[id] = j.galeria && j.galeria.privada ? k : ''; return res(j); }
            if (j.privada) { if (k) { borrar(id); delete K[id]; } return candado(id, j.galeria, pedir); }
            res(j);
          }).catch(rej);
      };
      pedir();
    }),
  };
})();
