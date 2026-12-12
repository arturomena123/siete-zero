// SIETE.ZERO — cálculo de precios del pedido (11 dic 2026)
// Lo usan la página de galería (galeria/index.html) y el panel (Precios y contacto, para la vista previa).
// La tienda viene del panel: { productos:[impresiones {id,n,p}], digital:{ paquetes:[{n,p}], todas, extra } }
//   paquetes: foto digital HD por cantidad (1 foto $120, 3 fotos $300, 5 fotos $400…)
//   todas:    precio de todas las fotos de ESA galería (0 = no se ofrece)
//   extra:    precio de la foto digital agregada a una impresión (0 = no se ofrece)
// El pedido siempre cobra la combinación más barata y nunca cobra dos veces la digital de una misma foto.
(function (w) {
  const ent = x => Math.max(0, Math.round(Number(x) || 0));

  function paquetes(T) {
    const d = (T && T.digital) || {};
    return (Array.isArray(d.paquetes) ? d.paquetes : []).map(x => ({ n: ent(x.n), p: ent(x.p) })).filter(x => x.n > 0).sort((a, b) => a.n - b.n);
  }
  const todasP = T => ent(T && T.digital && T.digital.todas);
  const extraP = T => ent(T && T.digital && T.digital.extra);
  // Precio de una foto suelta (para calcular cuánto ahorra el cliente)
  function unidad(T) {
    const pk = paquetes(T), u = pk.find(x => x.n === 1);
    return u ? u.p : pk.length ? Math.max(...pk.map(x => Math.ceil(x.p / x.n))) : 0;
  }

  // Lo más barato para exactamente k fotos digitales usando los paquetes (se pueden repetir).
  // Si no hay forma exacta (p. ej. no existe el paquete de 1), se usa el paquete que las cubra con lugar de sobra.
  const memo = new Map();
  function porPaquetes(T, k) {
    const pk = paquetes(T);
    if (k <= 0) return { cost: 0, combo: {} };
    if (!pk.length) return { cost: Infinity, combo: {} };
    const llave = JSON.stringify(pk) + '|' + k;
    if (memo.has(llave)) return memo.get(llave);
    const max = k + pk[pk.length - 1].n, c = new Array(max + 1).fill(Infinity), de = new Array(max + 1).fill(-1);
    c[0] = 0;
    for (let i = 1; i <= max; i++) for (let j = 0; j < pk.length; j++) {
      const x = pk[j];
      if (x.n <= i && c[i - x.n] + x.p < c[i]) { c[i] = c[i - x.n] + x.p; de[i] = j; }
    }
    let m = k;
    if (c[k] === Infinity) { m = -1; for (let i = k; i <= max; i++) if (c[i] < Infinity && (m < 0 || c[i] < c[m])) m = i; }
    const combo = {};
    if (m >= 0) for (let i = m; i > 0; i -= pk[de[i]].n) combo[pk[de[i]].n] = (combo[pk[de[i]].n] || 0) + 1;
    const r = { cost: m < 0 ? Infinity : c[m], combo };
    if (memo.size > 500) memo.clear();
    memo.set(llave, r);
    return r;
  }

  // s = fotos solo digitales; q = impresiones con su digital (+extra c/u, o dentro de un paquete si sale más barato)
  function digitales(T, s, q) {
    const A = extraP(T);
    if (!A) { const r = porPaquetes(T, s + q); return { cost: r.cost, combo: r.combo, sueltasExtra: 0 }; }
    let mejor = null;
    for (let t = 0; t <= q; t++) {
      const r = porPaquetes(T, s + t), cost = r.cost + A * (q - t);
      if (!mejor || cost < mejor.cost) mejor = { cost, combo: r.combo, sueltasExtra: q - t };
    }
    return mejor;
  }

  function lineasDigital(combo, sueltasExtra, A) {
    const L = [];
    Object.keys(combo).map(Number).sort((a, b) => b - a).forEach(n => {
      const c = combo[n];
      L.push({ txt: n === 1 ? (c === 1 ? '1 foto digital HD' : c + ' fotos digitales HD sueltas') : 'Paquete de ' + n + ' fotos digitales' + (c > 1 ? ' ×' + c : ''), cant: c, n, monto: null });
    });
    if (sueltasExtra) L.push({ txt: 'Digital de tu impresión' + (sueltasExtra > 1 ? ' ×' + sueltasExtra : ''), cant: sueltasExtra, n: 0, monto: A * sueltasExtra });
    return L;
  }

  // sel: { numeroDeFoto: { prod:'hd'|idImpresion, qty, dig } }   N: fotos de la galería   modoTodas: el cliente eligió "todas"
  function calcular(T, sel, N, modoTodas) {
    const imp = {}; ((T && T.productos) || []).forEach(x => { imp[x.id] = x; });
    const A = extraP(T), TP = todasP(T), u = unidad(T);
    let s = 0, q = 0, impresiones = 0;
    const fotos = Object.keys(sel || {}).map(Number).sort((a, b) => a - b);
    fotos.forEach(n => {
      const x = sel[n];
      if (x.prod === 'hd') s++;
      else if (imp[x.prod]) { impresiones += imp[x.prod].p * Math.max(1, ent(x.qty)); if (x.dig && (A || (modoTodas && TP))) q++; }
    });
    const todas = !!(modoTodas && TP && fotos.length);
    const mejor = digitales(T, s, q);
    let lineas = [], digital;
    if (todas) { digital = TP; lineas.push({ txt: 'Todas las fotos digitales de la galería (' + N + ')', monto: TP, todas: true }); }
    else {
      digital = s + q ? mejor.cost : 0;
      const L = lineasDigital(mejor.combo, mejor.sueltasExtra, A), pk = paquetes(T);
      L.forEach(l => { if (l.monto === null) { const x = pk.find(y => y.n === l.n); l.monto = x.p * l.cant; } });
      lineas = L;
    }
    const base = s * u + q * (A || u) + impresiones;
    const total = digital + impresiones;
    const r = { s, q, impresiones, digital, total, ahorro: Math.max(0, base - total), lineas, todas, sugerencia: null, valido: digital < Infinity };
    if (!fotos.length) return r;

    // Sugerencias (solo una, la que más conviene)
    if (todas) {
      if (mejor.cost < TP) r.sugerencia = { tipo: 'quitar-todas', precio: mejor.cost, ahorro: TP - mejor.cost };
      return r;
    }
    const d = s + q;
    let mas = null;
    const libres = N - fotos.filter(n => sel[n].prod === 'hd' || sel[n].dig).length;
    const pk = paquetes(T), maxN = pk.length ? pk[pk.length - 1].n : 0;
    for (let j = 1; j <= Math.min(maxN, libres); j++) {
      const c = digitales(T, s + j, q).cost;
      if (c < mejor.cost && (!mas || c < mas.precio)) mas = { tipo: 'mas', faltan: j, precio: c, ahorro: mejor.cost - c };
    }
    if (TP && d > 0 && TP <= mejor.cost && N > 0 && (!mas || TP <= mas.precio)) r.sugerencia = { tipo: 'todas', precio: TP, ahorro: mejor.cost - TP, fotos: N };
    else if (mas && d > 0) r.sugerencia = mas;
    return r;
  }

  w.SZPrecio = { calcular, porPaquetes, digitales, paquetes, unidad, todas: todasP, extra: extraP };
})(typeof window !== 'undefined' ? window : globalThis);
