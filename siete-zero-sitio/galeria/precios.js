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

  // sel: { numeroDeFoto: { prod:'hd'|idImpresion, qty, dig } }   N: fotos de la galería   modoTodas: el cliente eligió "todas"
  // Devuelve líneas sencillas (sin "3 + 1"): una línea de fotos digitales HD, una por impresión (con su digital al precio completo)
  // y, si juntar digitales sale más barato, una línea "Descuento por paquete".
  function calcular(T, sel, N, modoTodas) {
    const imp = {}; ((T && T.productos) || []).forEach(x => { imp[x.id] = x; });
    const A = extraP(T), TP = todasP(T), u = unidad(T);
    const fotos = Object.keys(sel || {}).map(Number).sort((a, b) => a - b);
    const todas = !!(modoTodas && TP && fotos.length);
    let s = 0, q = 0, impresiones = 0;
    const lineas = [];
    fotos.forEach(n => {
      const x = sel[n];
      if (x.prod === 'hd') { s++; return; }
      const P = imp[x.prod]; if (!P) return;
      const cant = Math.max(1, ent(x.qty)), conDig = !!x.dig && (todas || !!A);
      if (conDig) q++;
      impresiones += P.p * cant;
      lineas.push({ tipo: 'imp', foto: n, txt: P.n + (cant > 1 ? ' ×' + cant : '') + (conDig ? ' + foto digital HD' + (todas ? ' (incluida)' : '') : ''), monto: P.p * cant + (conDig && !todas ? A : 0) });
    });
    const mejor = digitales(T, s, q);
    let digital;
    if (todas) {
      digital = TP;
      lineas.unshift({ tipo: 'todas', txt: 'Todas las fotos digitales HD de la galería (' + N + ')', monto: TP });
    } else {
      digital = s + q ? mejor.cost : 0;
      const soloDig = s ? porPaquetes(T, s).cost : 0;
      if (s) lineas.unshift({ tipo: 'dig', txt: s === 1 ? 'Foto digital HD (1)' : 'Fotos digitales HD (' + s + ')', monto: soloDig });
      const desc = soloDig + q * A - mejor.cost;
      if (desc > 0 && desc < Infinity) lineas.push({ tipo: 'desc', txt: 'Descuento por paquete', monto: -desc });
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
      if (c < mejor.cost && (!mas || c < mas.precio)) mas = { tipo: 'mas', faltan: j, fotos: d + j, ahora: d, precio: c, ahorro: mejor.cost - c };
    }
    if (TP && d > 0 && TP <= mejor.cost && N > 0 && (!mas || TP <= mas.precio)) r.sugerencia = { tipo: 'todas', precio: TP, ahorro: mejor.cost - TP, fotos: N };
    else if (mas && d > 0) r.sugerencia = mas;
    return r;
  }

  w.SZPrecio = { calcular, porPaquetes, digitales, paquetes, unidad, todas: todasP, extra: extraP };
})(typeof window !== 'undefined' ? window : globalThis);
