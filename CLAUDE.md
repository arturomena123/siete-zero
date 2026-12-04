# SIETE.ZERO — instrucciones para Claude

Este repositorio es la fuente de verdad del sitio **sietecero.com** de la productora SIETE.ZERO (dueño y administrador: Arturo Mena).
Antes de trabajar, lee en el Proyecto de claude.ai "SIETE ZERO": `claude/resumen-del-proyecto.md` (objetivo, decisiones, estilo, pendientes)
y `claude/guia-del-sitio.md` (detalle técnico). Continúa desde los pendientes sin que el usuario tenga que recordártelos.

## Estructura
- `siete-zero-sitio/` — el sitio completo tal como se publica (páginas, galerías, fotos web firmadas, photobooks, calendarios, reels, panel).
- `herramientas/` — scripts para generar productos de una galería (correr desde `siete-zero-sitio/`):
  `firmar_fotos.py`, `crear_photobook.py`, `crear_calendario.py` (Playwright: `NODE_PATH=$(npm root -g)`), `crear_reel.py`, `crear_hoja.py`,
  y el código de los Workers: `worker-panel.js` (Worker `sietecero-mensajes` en api.sietecero.com) y `worker-mensajes.js` (versión anterior).
- Los **originales** de las fotos NO están aquí: los guarda el usuario en su disco.

## Cómo publicar
Hoy el usuario sube el sitio a Cloudflare a mano: genera el zip con la carpeta raíz `siete-zero-sitio/`
(`python3 -c "import shutil;shutil.make_archive('siete-zero-sitio','zip','.','siete-zero-sitio')"` desde la raíz del repo),
envíaselo y guíalo: Workers & Pages → **sietezero** → New deployment → arrastrar zip → Deploy.
Cada zip debe traer el sitio COMPLETO. (Pendiente: conectar Cloudflare a este repositorio para publicar automáticamente.)

## Al terminar cualquier cambio
1. Haz commit con un mensaje claro en español y **push a `main`** para que el próximo chat tenga la última versión.
2. Entrega el zip si hay que publicar.
3. Si cambió algo importante (decisión, pendiente, configuración), actualiza los documentos del Proyecto.

## Forma de trabajar con el usuario
- Español sencillo, nada técnico. Mac + Chrome, iPhone, Lightroom Classic.
- Propuestas definidas con una recomendación clara.
- Para configurar servicios (Cloudflare, GitHub, etc.): un paso a la vez, esperando su "listo" o captura.
- Nunca pedir ni escribir contraseñas en el chat.
- Cero cobros sorpresa: respetar el blindaje (LIMITE_GB, TOPE_LECTURAS_MES, TOPE_ESCRITURAS_MES); solo el usuario sube topes.
