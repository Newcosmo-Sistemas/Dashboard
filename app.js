// =====================================================
//  PEGA AQUÍ LA URL DE TU APLICACIÓN WEB (termina en /exec)
const URL_DEL_APPS_SCRIPT = 'https://script.google.com/macros/s/AKfycbxRpEzfX46sfkfjA8qqLKKG56xzZen1MCMLydOB3dztj6maDiB3keOLkvlTINeSzdA8/exec';
//  Valores por defecto. La marca real de cada cliente (nombre, logo, color, moneda y
//  código de país) se configura dentro del CRM: Administración > Configuración.
let MONEDA = 'S/';
let PAIS_TELEFONO = '51';
//  Probabilidad de cierre por etapa (para el pipeline ponderado)
const PROBABILIDAD = { 'Nuevo Lead': 0.1, 'Contactado': 0.25, 'Propuesta': 0.5, 'Negociación': 0.75 };
//  Al crear una reunión, ¿marcar por defecto "crear evento en Google Calendar"?
const CALENDAR_POR_DEFECTO = true;
//  Cada cuánto se comprueba si otra persona cambió datos (milisegundos)
const INTERVALO_SYNC_MS = 45000;
//  Filas por página en clientes y reuniones
const POR_PAGINA = 20;
// =====================================================

const ETAPAS = ['Nuevo Lead', 'Contactado', 'Propuesta', 'Negociación', 'Ganado', 'Perdido'];

const COLUMNAS = {
  Clientes: ['ID', 'Nombre', 'Empresa', 'Email', 'Telefono', 'Estado', 'FechaRegistro', 'Notas'],
  Ventas: ['ID', 'ClienteID', 'TituloOportunidad', 'Monto', 'Etapa', 'FechaCierreEstimada'],
  Reuniones: ['ID', 'ClienteID', 'FechaHora', 'Tema', 'EnlaceMeet', 'Estado', 'Acuerdos'],
  Tareas: ['ID', 'Descripcion', 'Prioridad', 'FechaLimite', 'Completada']
};
const TIPO_FECHA = { FechaRegistro: 'd', FechaCierreEstimada: 'd', FechaLimite: 'd', FechaHora: 'dt' };

// Definición de los formularios de cada pestaña
const FORMULARIOS = {
  Clientes: { singular: 'cliente', prefijo: 'CLI', campos: [
    { n: 'Nombre', t: 'text', req: true },
    { n: 'Empresa', t: 'text' },
    { n: 'Email', t: 'email' },
    { n: 'Telefono', t: 'tel', l: 'Teléfono' },
    { n: 'Estado', t: 'select', op: ['Prospecto', 'Activo', 'Inactivo'] },
    { n: 'FechaRegistro', t: 'date', l: 'Fecha de registro' },
    { n: 'Notas', t: 'textarea' }
  ]},
  Ventas: { singular: 'venta', prefijo: 'VEN', campos: [
    { n: 'TituloOportunidad', t: 'text', l: 'Título', req: true },
    { n: 'ClienteID', t: 'cliente', l: 'Cliente', req: true },
    { n: 'Monto', t: 'number' },
    { n: 'Etapa', t: 'select', op: ETAPAS },
    { n: 'FechaCierreEstimada', t: 'date', l: 'Cierre estimado' }
  ]},
  Reuniones: { singular: 'reunión', prefijo: 'REU', campos: [
    { n: 'Tema', t: 'text', req: true },
    { n: 'ClienteID', t: 'cliente', l: 'Cliente', req: true },
    { n: 'FechaHora', t: 'datetime-local', l: 'Fecha y hora', req: true },
    { n: 'Estado', t: 'select', op: ['Pendiente', 'Realizada', 'Cancelada'] },
    { n: 'EnlaceMeet', t: 'url', l: 'Enlace de la reunión (se llena solo si creas el evento)' },
    { n: 'Acuerdos', t: 'textarea' },
    { n: '_calendar', t: 'check', l: 'Crear/actualizar evento en Google Calendar con enlace de Meet' },
    { n: '_invitar', t: 'check', l: 'Invitar al cliente por correo (usa su email)' }
  ]},
  Tareas: { singular: 'tarea', prefijo: 'TAR', campos: [
    { n: 'Descripcion', t: 'textarea', l: 'Descripción', req: true },
    { n: 'Prioridad', t: 'select', op: ['Alta', 'Media', 'Baja'], def: 'Media' },
    { n: 'FechaLimite', t: 'date', l: 'Fecha límite' }
  ]}
};

const VISTAS = {
  resumen:   { titulo: 'Resumen general',      nuevo: 'Clientes' },
  clientes:  { titulo: 'Gestión de clientes',  nuevo: 'Clientes' },
  ventas:    { titulo: 'Embudo de ventas',     nuevo: 'Ventas' },
  reuniones: { titulo: 'Agenda de reuniones',  nuevo: 'Reuniones' },
  tareas:    { titulo: 'Tareas y notas',       nuevo: 'Tareas' },
  datos:     { titulo: 'Importar y exportar',  nuevo: null },
  admin:     { titulo: 'Administración',       nuevo: null }
};

const vacioDb = () => ({ Clientes: [], Ventas: [], Reuniones: [], Tareas: [] });
let db = vacioDb();
let yo = null;            // { usuario, nombre, rol }
let rev = 0;              // revisión de datos que tenemos
let vista = 'resumen';
let grafico = null, graficoMes = null;
let editando = null;      // { hoja, id, esNuevo, original, volver }
let orden = { col: 'Nombre', dir: 1 };
const pag = { clientes: 1, reuniones: 1 };
let adminSub = 'usuarios';
const adm = { usuarios: [], historial: [], papelera: [] };
let config = null;        // marca del cliente
let licencia = null;      // estado de la licencia

// ---------- Utilidades ----------
const $ = (id) => document.getElementById(id);
const token = () => { try { return sessionStorage.getItem('crm_token'); } catch (e) { return null; } };
const esSuper = () => !!yo && yo.rol === 'superadmin';
const esAdmin = () => !!yo && (yo.rol === 'admin' || yo.rol === 'superadmin');
// Solo si el instalador eligió MODO_VENCIDO='solo_lectura' se bloquea la edición (el superadmin puede editar siempre)
const puedeEditar = () => !!yo && yo.rol !== 'lector' && (esSuper() || !licencia || !licencia.bloquea);

// Todo texto que venga de la hoja pasa por aquí antes de insertarse en el HTML
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const dinero = (n) => `${MONEDA} ${Number(n || 0).toLocaleString('es-PE', { maximumFractionDigits: 2 })}`;
const suma = (lista) => lista.reduce((total, v) => total + Number(v.Monto || 0), 0);
const dos = (n) => String(n).padStart(2, '0');
const isoDia = (d) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
const hoy = () => isoDia(new Date());
const fecha = (s) => (/^\d{4}-\d{2}-\d{2}/.test(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : s || '—');
const fechaHora = (s) => (s && s.length >= 16 ? `${fecha(s)} ${s.slice(11, 16)}` : fecha(s));
const cliente = (id) => db.Clientes.find((c) => c.ID === id);
const nombreCliente = (id) => cliente(id)?.Nombre || 'Cliente eliminado';
const enlaceSeguro = (u) => (/^https?:\/\//i.test(u) ? u : '');
const emailSeguro = (e) => (/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e) ? e : '');
const vacio = (texto) => `<li class="text-sm text-slate-400">${texto}</li>`;
const iconos = () => window.lucide && lucide.createIcons();
const oscuro = () => document.documentElement.classList.contains('dark');
const sinAcentos = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '');

function nuevoId(prefijo) {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `${prefijo}-${Array.from(bytes, (b) => dos(b.toString(16))).join('').toUpperCase()}`;
}

/** Número de WhatsApp (solo dígitos, con país) o '' si no parece válido. */
function numeroWhatsApp(t) {
  let d = String(t || '').replace(/[^\d+]/g, '');
  if (!d) return '';
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (!d.startsWith(PAIS_TELEFONO) || d.length <= 9) d = PAIS_TELEFONO + d.replace(/^0+/, '');
  d = d.replace(/\D/g, '');
  return d.length >= 8 && d.length <= 15 ? d : '';
}

function rango(clave) {
  const caja = document.querySelector(`[data-rango="${clave}"]`);
  return [caja.querySelector('[data-desde]').value, caja.querySelector('[data-hasta]').value];
}
function enRango(valor, [desde, hasta]) {
  if (!desde && !hasta) return true;
  const d = String(valor || '').slice(0, 10);
  if (!d) return false;
  return (!desde || d >= desde) && (!hasta || d <= hasta);
}

function badge(texto) {
  const color = {
    Activo: 'verde', Ganado: 'verde', Realizada: 'verde', Baja: 'gris',
    Prospecto: 'ambar', Pendiente: 'ambar', Media: 'ambar',
    Alta: 'rojo', Perdido: 'rojo', Cancelada: 'rojo',
    admin: 'rojo', superadmin: 'rojo', editor: 'ambar', lector: 'gris',
    Activa: 'verde', Propia: 'verde', Vencida: 'rojo', Suspendida: 'rojo', Invalida: 'rojo', 'Sin verificar': 'ambar'
  }[texto] || 'gris';
  return `<span class="badge badge-${color}">${esc(texto)}</span>`;
}

function botones(hoja, id) {
  if (!puedeEditar()) return '';
  return `<button class="btn-icon" data-accion="editar" data-hoja="${hoja}" data-id="${esc(id)}" title="Editar" aria-label="Editar"><i data-lucide="pencil"></i></button>
    <button class="btn-icon" data-accion="eliminar" data-hoja="${hoja}" data-id="${esc(id)}" title="Eliminar" aria-label="Eliminar"><i data-lucide="trash-2"></i></button>`;
}

// ---------- Avisos, carga y confirmación ----------
let cargas = 0, enFondo = 0;
function cargando(activo) {
  cargas += activo ? 1 : -1;
  const s = $('spinner');
  if (cargas > 0 && !s.open) s.showModal();
  if (cargas <= 0) { cargas = 0; if (s.open) s.close(); }
}
function fondo(delta) {
  enFondo = Math.max(0, enFondo + delta);
  $('sync').classList.toggle('hidden', enFondo === 0);
}

let temporizador;
function avisar(mensaje, tipo, accion) {
  const t = $('toast');
  t.textContent = '';
  const texto = document.createElement('span');
  texto.textContent = mensaje;
  t.append(texto);
  if (accion) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toast-btn';
    b.textContent = accion.texto;
    b.onclick = () => { t.classList.add('hidden'); accion.fn(); };
    t.append(b);
  }
  t.className = tipo || '';
  clearTimeout(temporizador);
  temporizador = setTimeout(() => t.classList.add('hidden'), accion ? 9000 : tipo ? 7000 : 3000);
}

function confirmar(mensaje, textoOk = 'Eliminar') {
  return new Promise((resolver) => {
    const d = $('confirmar');
    $('confirmarTexto').textContent = mensaje;
    $('confirmarOk').textContent = textoOk;
    d.returnValue = '';
    d.addEventListener('close', () => resolver(d.returnValue === 'ok'), { once: true });
    d.showModal();
  });
}

// ---------- API ----------
async function api(cuerpo) {
  let json;
  try {
    // GET para leer, POST para todo lo demás. text/plain evita el preflight CORS.
    const lectura = ['getAll', 'sync', 'publico'].includes(cuerpo.action);
    const respuesta = lectura
      ? await fetch(`${URL_DEL_APPS_SCRIPT}?${new URLSearchParams({ action: cuerpo.action, token: cuerpo.token || '', t: Date.now() })}`)
      : await fetch(URL_DEL_APPS_SCRIPT, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(cuerpo)
        });
    json = await respuesta.json();
  } catch (e) {
    throw new Error('No se pudo conectar con Apps Script. Revisa tu conexión, la URL y que el acceso sea "Cualquier usuario".');
  }
  if (!json.ok) {
    const error = new Error(json.error);
    error.code = json.code;
    throw error;
  }
  return json.data;
}

/** Ejecuta una operación con spinner (o indicador discreto si fondo=true) y gestiona errores. */
async function ejecutar(fn, { enSegundoPlano = false, onError } = {}) {
  if (enSegundoPlano) fondo(1); else cargando(true);
  try {
    await fn();
    return true;
  } catch (e) {
    if (e.code === 'AUTH') bloquear(e.message);
    else {
      avisar(e.message, 'error');
      if (onError) onError(e);
      if (e.code === 'CONFLICTO' || e.code === 'LICENCIA') recargarSilencioso();
    }
    return false;
  } finally {
    if (enSegundoPlano) fondo(-1); else cargando(false);
  }
}

function aplicarDatos(r) {
  db = r.datos;
  rev = r.rev;
  yo = r.yo;
  config = r.config;
  licencia = r.licencia;
  aplicarMarca(config);
  aplicarRol();
  pintarBanner();
  pintar();
}

// ---------- Marca del cliente y licencia ----------
function aplicarMarca(c, guardar = true) {
  if (!c || !/^#[0-9a-f]{6}$/i.test(c.ColorPrimario)) return;
  MONEDA = c.Moneda || MONEDA;
  PAIS_TELEFONO = c.PaisTelefono || PAIS_TELEFONO;
  document.title = c.Empresa;
  document.documentElement.style.setProperty('--primario', c.ColorPrimario);
  const tema = document.querySelector('meta[name=theme-color]');
  if (tema) tema.content = c.ColorPrimario;
  $('marcaNombre').textContent = c.Empresa;
  $('loginTitulo').textContent = c.Empresa;
  const conLogo = /^https:\/\//i.test(c.LogoURL || '');
  [['marcaLogo', 'marcaIcono'], ['loginLogo', 'loginIcono']].forEach(([img, icono]) => {
    const el = $(img);
    if (conLogo) { el.src = c.LogoURL; el.alt = 'Logo de ' + c.Empresa; } else el.removeAttribute('src');
    el.classList.toggle('hidden', !conLogo);
    $(icono).classList.toggle('hidden', conLogo);
  });
  if (guardar) { try { localStorage.setItem('crm_marca', JSON.stringify(c)); } catch (e) { /* sin almacenamiento */ } }
}

// Si el logo no carga, se vuelve al icono
[['marcaLogo', 'marcaIcono'], ['loginLogo', 'loginIcono']].forEach(([img, icono]) => {
  $(img).addEventListener('error', () => { $(img).classList.add('hidden'); $(icono).classList.remove('hidden'); });
});

async function cargarMarcaInicial() {
  try { const g = localStorage.getItem('crm_marca'); if (g) aplicarMarca(JSON.parse(g), false); } catch (e) { /* sin marca guardada */ }
  if (!URL_DEL_APPS_SCRIPT.startsWith('https://')) return;
  try { aplicarMarca((await api({ action: 'publico' })).config); } catch (e) { /* se usa la marca guardada */ }
}

function luminancia(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function pintarBanner() {
  const b = $('bannerLicencia');
  let texto = '', tipo = '';
  if (yo && licencia) {
    if (!licencia.vigente) {
      tipo = esSuper() || !licencia.bloquea ? 'aviso' : 'error';
      texto = (esSuper() ? 'Licencia no vigente (tú sigues pudiendo editar). ' : '') + licencia.mensaje;
    } else if (licencia.dias !== null && licencia.dias <= (licencia.avisoDias ?? 7)) {
      tipo = 'aviso';
      texto = `Tu plan ${licencia.plan} vence ${licencia.dias === 0 ? 'hoy' : `en ${licencia.dias} día${licencia.dias === 1 ? '' : 's'}`} (${fecha(licencia.vence)}). ${licencia.contacto || ''}`;
    }
  }
  b.textContent = texto;
  b.className = texto ? `banner ${tipo}` : 'hidden banner';
}

const cargarDatos = () => ejecutar(async () => aplicarDatos(await api({ action: 'getAll', token: token() })));
const recargarSilencioso = () => ejecutar(async () => aplicarDatos(await api({ action: 'getAll', token: token() })), { enSegundoPlano: true });

/** Si la revisión saltó más de 1, otra persona cambió algo: recarga para ver sus cambios. */
function sincronizarRev(nueva) {
  const alguienMas = nueva > rev + 1;
  rev = nueva;
  if (alguienMas) recargarSilencioso();
}

function aplicarRespuesta(hoja, r) {
  const i = db[hoja].findIndex((x) => x.ID === r.registro.ID);
  if (i > -1) db[hoja][i] = r.registro; else db[hoja].push(r.registro);
  if (r.aviso) avisar(r.aviso, 'aviso');
  sincronizarRev(r.rev);
  return !!r.aviso;
}

// ---------- Mutaciones optimistas (acciones rápidas) ----------
async function mutar(hoja, id, cambios, opciones = {}) {
  const i = db[hoja].findIndex((r) => r.ID === id);
  if (i < 0) return;
  const antes = { ...db[hoja][i] };
  const previo = {};
  const efectivos = {};
  Object.keys(cambios).forEach((k) => {
    if (String(cambios[k]) !== String(antes[k])) { efectivos[k] = cambios[k]; previo[k] = antes[k]; }
  });
  if (!Object.keys(efectivos).length) return;
  db[hoja][i] = { ...antes, ...efectivos };
  pintar();
  await ejecutar(async () => {
    const r = await api({ action: 'update', sheet: hoja, id, data: efectivos, previo, opciones, token: token() });
    aplicarRespuesta(hoja, r);
    pintar();
  }, {
    enSegundoPlano: true,
    onError: () => {
      const j = db[hoja].findIndex((r) => r.ID === id);
      if (j > -1) db[hoja][j] = antes;
      pintar();
    }
  });
}

async function eliminarRegistro(hoja, id) {
  const extra = hoja === 'Clientes' ? ' Sus ventas y reuniones se conservarán como "Cliente eliminado".' : '';
  if (!await confirmar('¿Eliminar este registro?' + extra + ' Podrás deshacerlo unos segundos después.')) return;
  const i = db[hoja].findIndex((r) => r.ID === id);
  if (i < 0) return;
  const [quitado] = db[hoja].splice(i, 1);
  pintar();
  const ok = await ejecutar(async () => {
    const r = await api({ action: 'delete', sheet: hoja, id, token: token() });
    sincronizarRev(r.rev);
  }, {
    enSegundoPlano: true,
    onError: () => { db[hoja].splice(Math.min(i, db[hoja].length), 0, quitado); pintar(); }
  });
  if (ok) avisar('Registro eliminado', '', { texto: 'Deshacer', fn: () => restaurarRegistro(hoja, id) });
}

async function restaurarRegistro(hoja, id) {
  const ok = await ejecutar(async () => {
    const r = await api({ action: 'restore', sheet: hoja, id, token: token() });
    aplicarRespuesta(hoja, r);
    pintar();
  });
  if (ok) {
    avisar('Registro restaurado');
    if (vista === 'admin' && adminSub === 'papelera') cargarAdmin('papelera');
  }
}

// ---------- Sesión ----------
function bloquear(mensaje) {
  try { sessionStorage.removeItem('crm_token'); } catch (e) { /* sin almacenamiento */ }
  yo = null;
  licencia = null;
  editando = null;
  $('bannerLicencia').className = 'hidden banner';
  db = vacioDb();
  rev = 0;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  pintar(); // borra los datos que quedaban en pantalla
  $('app').classList.add('hidden');
  $('login').classList.remove('hidden');
  $('loginError').textContent = mensaje || '';
}

function abrirApp() {
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
  navegar(vista);
  cargarDatos();
}

function aplicarRol() {
  $('yo').textContent = yo ? `${yo.nombre} · ${yo.rol}` : '';
  $('btnClave').classList.toggle('hidden', esSuper());
  $('navAdmin').classList.toggle('hidden', !esAdmin());
  $('tabAcceso').classList.toggle('hidden', !(esSuper() && licencia && licencia.local));
  if (!(esSuper() && licencia && licencia.local) && adminSub === 'acceso') adminSub = 'usuarios';
  $('tareaRapida').classList.toggle('hidden', !puedeEditar());
  document.querySelectorAll('.solo-editar').forEach((el) => el.classList.toggle('hidden', !puedeEditar()));
  if (yo && vista === 'admin' && !esAdmin()) navegar('resumen');
  else $('btnNuevo').classList.toggle('hidden', !VISTAS[vista].nuevo || !puedeEditar());
}

// ---------- Render ----------
function pintar() {
  pintarResumen();
  pintarClientes();
  pintarVentas();
  pintarReuniones();
  pintarTareas();
  iconos();
}

function colorGrafico() {
  if (!window.Chart) return;
  Chart.defaults.color = oscuro() ? '#cbd5e1' : '#475569';
  Chart.defaults.borderColor = oscuro() ? '#334155' : '#e2e8f0';
}

function kpi(titulo, valor, icono, sub) {
  return `<div class="card flex items-center justify-between gap-3">
    <div><p class="text-sm text-slate-500">${titulo}</p><p class="text-2xl font-bold mt-1">${esc(valor)}</p>
    ${sub ? `<p class="text-xs text-slate-500 mt-1">${esc(sub)}</p>` : ''}</div>
    <div class="p-3 rounded-xl bg-indigo-50 text-indigo-600"><i data-lucide="${icono}"></i></div></div>`;
}

function pintarResumen() {
  const ahora = new Date();
  const lunes = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - ((ahora.getDay() + 6) % 7));
  const domingo = new Date(lunes.getFullYear(), lunes.getMonth(), lunes.getDate() + 6);
  const vigentes = db.Reuniones.filter((r) => r.Estado !== 'Cancelada');
  const deHoy = vigentes.filter((r) => r.FechaHora.slice(0, 10) === hoy()).length;
  const deSemana = vigentes.filter((r) => {
    const d = r.FechaHora.slice(0, 10);
    return d >= isoDia(lunes) && d <= isoDia(domingo);
  }).length;

  const ventas = db.Ventas.filter((v) => enRango(v.FechaCierreEstimada, rango('resumen')));
  const ganadas = ventas.filter((v) => v.Etapa === 'Ganado');
  const perdidas = ventas.filter((v) => v.Etapa === 'Perdido');
  const abiertas = ventas.filter((v) => PROBABILIDAD[v.Etapa] !== undefined);
  const ponderado = abiertas.reduce((t, v) => t + Number(v.Monto || 0) * PROBABILIDAD[v.Etapa], 0);
  const cerradas = ganadas.length + perdidas.length;

  $('kpis').innerHTML = [
    kpi('Clientes activos', db.Clientes.filter((c) => c.Estado === 'Activo').length, 'users'),
    kpi('Ingresos cerrados', dinero(suma(ganadas)), 'circle-dollar-sign', `${ganadas.length} ventas ganadas`),
    kpi('En negociación', dinero(suma(ventas.filter((v) => v.Etapa === 'Negociación'))), 'handshake'),
    kpi('Reuniones hoy / semana', `${deHoy} / ${deSemana}`, 'calendar-clock'),
    kpi('Pipeline ponderado', dinero(ponderado), 'scale', `${dinero(suma(abiertas))} abierto × probabilidad`),
    kpi('Tasa de conversión', cerradas ? `${Math.round((ganadas.length / cerradas) * 100)}%` : '—', 'target', `${ganadas.length} ganadas de ${cerradas} cerradas`)
  ].join('');

  const proximas = db.Reuniones
    .filter((r) => r.Estado === 'Pendiente' && r.FechaHora.slice(0, 10) >= hoy())
    .sort((a, b) => a.FechaHora.localeCompare(b.FechaHora)).slice(0, 5);
  $('proximas').innerHTML = proximas.map((r) => `
    <li class="text-sm border-l-4 border-indigo-500 pl-3">
      <p class="font-semibold">${esc(r.Tema)}</p>
      <p class="text-slate-500">${esc(fechaHora(r.FechaHora))} · ${esc(nombreCliente(r.ClienteID))}</p>
    </li>`).join('') || vacio('No hay reuniones próximas.');

  const urgentes = db.Tareas
    .filter((t) => !t.Completada && t.FechaLimite && t.FechaLimite <= hoy())
    .sort((a, b) => a.FechaLimite.localeCompare(b.FechaLimite));
  $('tareasHoy').innerHTML = urgentes.map((t) => `
    <li class="flex items-start gap-2 text-sm">
      <input type="checkbox" class="mt-1" data-tarea="${esc(t.ID)}" aria-label="Completar tarea" ${puedeEditar() ? '' : 'disabled'}>
      <span class="flex-1">${esc(t.Descripcion)}
        <span class="block ${t.FechaLimite < hoy() ? 'text-red-600' : 'text-slate-500'}">${t.FechaLimite < hoy() ? 'Vencida: ' + esc(fecha(t.FechaLimite)) : 'Vence hoy'}</span>
      </span>${badge(t.Prioridad)}
    </li>`).join('') || vacio('Nada pendiente para hoy.');

  pintarGraficos(ventas, ganadas);
}

function pintarGraficos(ventas, ganadas) {
  if (!window.Chart) return;
  colorGrafico();
  const montos = ETAPAS.map((e) => suma(ventas.filter((v) => v.Etapa === e)));
  const porMes = {};
  ganadas.forEach((v) => {
    const mes = String(v.FechaCierreEstimada || '').slice(0, 7);
    if (mes) porMes[mes] = (porMes[mes] || 0) + Number(v.Monto || 0);
  });
  const meses = Object.keys(porMes).sort().slice(-12);
  const etiquetas = meses.map((m) => `${m.slice(5)}/${m.slice(0, 4)}`);
  const valores = meses.map((m) => porMes[m]);

  if (grafico) {
    grafico.data.datasets[0].data = montos;
    grafico.update();
  } else {
    grafico = new Chart($('grafico'), {
      type: 'bar',
      data: { labels: ETAPAS, datasets: [{ data: montos, borderRadius: 6,
        backgroundColor: ['#94a3b8', '#60a5fa', '#818cf8', '#f59e0b', '#22c55e', '#ef4444'] }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => dinero(c.raw) } } },
        scales: { x: { beginAtZero: true } } }
    });
  }
  if (graficoMes) {
    graficoMes.data.labels = etiquetas;
    graficoMes.data.datasets[0].data = valores;
    graficoMes.update();
  } else {
    graficoMes = new Chart($('graficoMes'), {
      type: 'bar',
      data: { labels: etiquetas, datasets: [{ data: valores, borderRadius: 6, backgroundColor: '#22c55e' }] },
      options: { responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => dinero(c.raw) } } },
        scales: { y: { beginAtZero: true } } }
    });
  }
}

function recrearGraficos() {
  [grafico, graficoMes].forEach((g) => g && g.destroy());
  grafico = graficoMes = null;
  if (yo) pintarResumen();
}

function pintarPager(id, clave, total) {
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  if (pag[clave] > paginas) pag[clave] = paginas;
  $(id).innerHTML = total <= POR_PAGINA ? '' : `
    <button class="btn-secondary" data-pagina="${clave}:-1" ${pag[clave] <= 1 ? 'disabled' : ''}>Anterior</button>
    <span>Página ${pag[clave]} de ${paginas} · ${total} registros</span>
    <button class="btn-secondary" data-pagina="${clave}:1" ${pag[clave] >= paginas ? 'disabled' : ''}>Siguiente</button>`;
}

function pintarClientes() {
  const q = $('buscar').value.trim().toLowerCase();
  const estado = $('filtroEstado').value;
  const r = rango('clientes');
  const lista = db.Clientes
    .filter((c) => !estado || c.Estado === estado)
    .filter((c) => enRango(c.FechaRegistro, r))
    .filter((c) => !q || [c.Nombre, c.Empresa, c.Email, c.Telefono].join(' ').toLowerCase().includes(q))
    .sort((a, b) => String(a[orden.col]).localeCompare(String(b[orden.col]), 'es') * orden.dir);

  document.querySelectorAll('[data-orden]').forEach((b) => {
    const activo = b.dataset.orden === orden.col;
    b.textContent = b.textContent.replace(/ [▲▼]$/, '') + (activo ? (orden.dir === 1 ? ' ▲' : ' ▼') : '');
    b.closest('th').setAttribute('aria-sort', activo ? (orden.dir === 1 ? 'ascending' : 'descending') : 'none');
  });

  pintarPager('pagClientes', 'clientes', lista.length);
  const pagina = lista.slice((pag.clientes - 1) * POR_PAGINA, pag.clientes * POR_PAGINA);
  $('tablaClientes').innerHTML = pagina.map((c) => {
    const wa = numeroWhatsApp(c.Telefono);
    const mail = emailSeguro(c.Email);
    return `<tr class="border-t border-slate-100 hover:bg-slate-50">
      <td class="td"><button class="enlace" data-accion="ficha" data-id="${esc(c.ID)}">${esc(c.Nombre)}</button><p class="text-slate-500">${esc(c.Empresa)}</p></td>
      <td class="td"><p>${mail ? `<a class="enlace" href="mailto:${esc(mail)}">${esc(c.Email)}</a>` : esc(c.Email)}</p>
        <p class="text-slate-500">${esc(c.Telefono)} ${wa ? `<a class="enlace" href="https://wa.me/${wa}" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp a ${esc(c.Nombre)}">WhatsApp</a>` : ''}</p></td>
      <td class="td">${badge(c.Estado)}</td>
      <td class="td whitespace-nowrap">${esc(fecha(c.FechaRegistro))}</td>
      <td class="td max-w-xs truncate" title="${esc(c.Notas)}">${esc(c.Notas)}</td>
      <td class="td text-right whitespace-nowrap">${botones('Clientes', c.ID)}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" class="td text-center text-slate-400">No hay clientes que mostrar.</td></tr>';
  iconos();
}

function pintarVentas() {
  const ventasVista = db.Ventas.filter((v) => enRango(v.FechaCierreEstimada, rango('ventas')));
  const abiertas = ventasVista.filter((v) => v.Etapa !== 'Ganado' && v.Etapa !== 'Perdido');
  $('totalPipeline').textContent = `Pipeline abierto: ${dinero(suma(abiertas))}`;
  const editable = puedeEditar();
  $('kanban').innerHTML = ETAPAS.map((etapa) => {
    const ventas = ventasVista.filter((v) => v.Etapa === etapa);
    return `<div class="columna" data-etapa="${etapa}">
      <div class="flex justify-between text-sm font-semibold"><span>${etapa} (${ventas.length})</span><span>${esc(dinero(suma(ventas)))}</span></div>
      ${ventas.map((v) => `
        <article class="tarjeta" draggable="${editable}" data-venta="${esc(v.ID)}">
          <p class="font-semibold text-sm">${esc(v.TituloOportunidad)}</p>
          <p class="text-xs text-slate-500"><button class="enlace" data-accion="ficha" data-id="${esc(v.ClienteID)}">${esc(nombreCliente(v.ClienteID))}</button></p>
          <p class="font-bold text-indigo-600 mt-1">${esc(dinero(v.Monto))}</p>
          <p class="text-xs text-slate-500">Cierre: ${esc(fecha(v.FechaCierreEstimada))}</p>
          <select class="input mt-2 !py-1 !text-xs" data-etapa-de="${esc(v.ID)}" aria-label="Cambiar etapa" ${editable ? '' : 'disabled'}>
            ${ETAPAS.map((e) => `<option ${e === v.Etapa ? 'selected' : ''}>${e}</option>`).join('')}
          </select>
          <div class="flex justify-end mt-1">${botones('Ventas', v.ID)}</div>
        </article>`).join('')}
    </div>`;
  }).join('');
}

function tarjetaReunion(r) {
  return `<article class="card">
    <div class="flex flex-wrap items-start gap-3">
      <div class="flex-1 min-w-[14rem]">
        <p class="text-sm font-semibold text-indigo-600">${esc(fechaHora(r.FechaHora))}</p>
        <p class="font-semibold">${esc(r.Tema)} ${badge(r.Estado)}</p>
        <p class="text-sm text-slate-500"><button class="enlace" data-accion="ficha" data-id="${esc(r.ClienteID)}">${esc(nombreCliente(r.ClienteID))}</button></p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        ${enlaceSeguro(r.EnlaceMeet) ? `<a class="btn-primary" href="${esc(r.EnlaceMeet)}" target="_blank" rel="noopener noreferrer"><i data-lucide="video"></i> Unirse</a>` : ''}
        ${puedeEditar() && r.Estado === 'Pendiente' ? `<button class="btn-secondary" data-accion="realizada" data-id="${esc(r.ID)}"><i data-lucide="check"></i> Realizada</button>` : ''}
        ${botones('Reuniones', r.ID)}
      </div>
    </div>
    <label class="label mt-3" for="ac_${esc(r.ID)}">Notas y acuerdos</label>
    <textarea id="ac_${esc(r.ID)}" class="input" rows="2" maxlength="5000" data-acuerdos="${esc(r.ID)}" ${puedeEditar() ? '' : 'readonly'}>${esc(r.Acuerdos)}</textarea>
    ${puedeEditar() ? `<button class="btn-secondary mt-2" data-accion="acuerdos" data-id="${esc(r.ID)}">Guardar notas</button>` : ''}
  </article>`;
}

function pintarReuniones() {
  const filtro = $('filtroReunion').value;
  const r = rango('reuniones');
  const lista = db.Reuniones
    .filter((x) => !filtro || x.Estado === filtro)
    .filter((x) => enRango(x.FechaHora, r))
    .sort((a, b) => a.FechaHora.localeCompare(b.FechaHora));
  pintarPager('pagReuniones', 'reuniones', lista.length);
  $('listaReuniones').innerHTML = lista.slice((pag.reuniones - 1) * POR_PAGINA, pag.reuniones * POR_PAGINA)
    .map(tarjetaReunion).join('') || '<p class="text-sm text-slate-400">No hay reuniones en este filtro.</p>';
}

function pintarTareas() {
  const orden = { Alta: 0, Media: 1, Baja: 2 };
  const r = rango('tareas');
  const ver = $('verCompletadas').checked;
  const lista = db.Tareas
    .filter((t) => ver || !t.Completada)
    .filter((t) => enRango(t.FechaLimite, r))
    .sort((a, b) =>
      a.Completada - b.Completada ||
      orden[a.Prioridad] - orden[b.Prioridad] ||
      (a.FechaLimite || '9999').localeCompare(b.FechaLimite || '9999'));
  $('listaTareas').innerHTML = lista.map((t) => `
    <li class="card !p-3 flex items-center gap-3">
      <input type="checkbox" class="w-5 h-5" data-tarea="${esc(t.ID)}" ${t.Completada ? 'checked' : ''} aria-label="Completada" ${puedeEditar() ? '' : 'disabled'}>
      <div class="flex-1">
        <p class="${t.Completada ? 'line-through text-slate-400' : ''}">${esc(t.Descripcion)}</p>
        <p class="text-xs text-slate-500">Límite: ${esc(fecha(t.FechaLimite))}</p>
      </div>
      ${badge(t.Prioridad)}
      ${botones('Tareas', t.ID)}
    </li>`).join('') || vacio('No hay tareas en este filtro.');
}

// ---------- Ficha de cliente ----------
async function abrirFicha(id) {
  const c = cliente(id);
  if (!c) { avisar('Ese cliente ya no existe.', 'error'); return; }
  const ventas = db.Ventas.filter((v) => v.ClienteID === id);
  const reuniones = db.Reuniones.filter((r) => r.ClienteID === id).sort((a, b) => b.FechaHora.localeCompare(a.FechaHora));
  const wa = numeroWhatsApp(c.Telefono);
  const mail = emailSeguro(c.Email);
  const editable = puedeEditar();
  $('fichaContenido').innerHTML = `
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div><h3 id="fichaTitulo" class="text-xl font-bold">${esc(c.Nombre)} ${badge(c.Estado)}</h3>
        <p class="text-slate-500">${esc(c.Empresa) || 'Sin empresa'} · Registrado el ${esc(fecha(c.FechaRegistro))}</p></div>
      <button class="btn-icon" data-cerrar="ficha" aria-label="Cerrar"><i data-lucide="x"></i></button>
    </div>
    <div class="flex flex-wrap gap-2 mt-3">
      ${wa ? `<a class="btn-secondary" href="https://wa.me/${wa}" target="_blank" rel="noopener noreferrer"><i data-lucide="message-circle"></i> WhatsApp</a>` : ''}
      ${mail ? `<a class="btn-secondary" href="mailto:${esc(mail)}"><i data-lucide="mail"></i> Correo</a>` : ''}
      ${editable ? `<button class="btn-secondary" data-accion="ficha-editar" data-id="${esc(id)}"><i data-lucide="pencil"></i> Editar</button>
        <button class="btn-secondary" data-accion="ficha-nueva" data-hoja="Ventas" data-id="${esc(id)}"><i data-lucide="plus"></i> Venta</button>
        <button class="btn-secondary" data-accion="ficha-nueva" data-hoja="Reuniones" data-id="${esc(id)}"><i data-lucide="plus"></i> Reunión</button>` : ''}
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4 text-sm">
      <div class="card !p-3"><p class="text-slate-500">Ingresos ganados</p><p class="font-bold text-lg">${esc(dinero(suma(ventas.filter((v) => v.Etapa === 'Ganado'))))}</p></div>
      <div class="card !p-3"><p class="text-slate-500">En curso</p><p class="font-bold text-lg">${esc(dinero(suma(ventas.filter((v) => PROBABILIDAD[v.Etapa] !== undefined))))}</p></div>
      <div class="card !p-3"><p class="text-slate-500">Reuniones</p><p class="font-bold text-lg">${reuniones.length}</p></div>
    </div>
    <p class="mt-4 text-sm"><strong>Email:</strong> ${esc(c.Email) || '—'} · <strong>Teléfono:</strong> ${esc(c.Telefono) || '—'}</p>
    ${c.Notas ? `<p class="mt-2 text-sm whitespace-pre-wrap"><strong>Notas:</strong> ${esc(c.Notas)}</p>` : ''}
    <h4 class="font-semibold mt-5 mb-2">Ventas (${ventas.length})</h4>
    <ul class="space-y-1 text-sm">${ventas.map((v) => `<li class="flex justify-between gap-2"><span>${esc(v.TituloOportunidad)} ${badge(v.Etapa)}</span><span class="font-semibold">${esc(dinero(v.Monto))}</span></li>`).join('') || vacio('Sin ventas.')}</ul>
    <h4 class="font-semibold mt-5 mb-2">Reuniones (${reuniones.length})</h4>
    <ul class="space-y-1 text-sm">${reuniones.map((r) => `<li>${esc(fechaHora(r.FechaHora))} · ${esc(r.Tema)} ${badge(r.Estado)}${r.Acuerdos ? `<span class="block text-slate-500">${esc(r.Acuerdos)}</span>` : ''}</li>`).join('') || vacio('Sin reuniones.')}</ul>
    <h4 class="font-semibold mt-5 mb-2">Historial de cambios</h4>
    <ul id="fichaHist" class="linea-tiempo text-sm"><li class="text-slate-400">Cargando…</li></ul>`;
  iconos();
  if (!$('ficha').open) $('ficha').showModal();

  try {
    const hist = await api({ action: 'historial', clienteId: id, limite: 100, token: token() });
    const ul = $('fichaHist');
    if (ul && $('ficha').open) {
      ul.innerHTML = hist.map((h) => `<li><span class="text-slate-500">${esc(h.Fecha)} · ${esc(h.Usuario)}</span><br>${esc(h.Accion)} ${esc(h.Hoja.toLowerCase())}${h.Detalle ? ' — ' + esc(h.Detalle) : ''}</li>`).join('') || vacio('Sin movimientos registrados.');
    }
  } catch (e) {
    if (e.code === 'AUTH') bloquear(e.message);
    else if ($('fichaHist')) $('fichaHist').innerHTML = `<li class="text-red-600">${esc(e.message)}</li>`;
  }
}

// ---------- Navegación y modal ----------
function navegar(destino) {
  if (destino === 'admin' && !esAdmin()) destino = 'resumen';
  vista = destino;
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('hidden', s.id !== `view-${destino}`));
  document.querySelectorAll('[data-view]').forEach((b) => {
    b.classList.toggle('activo', b.dataset.view === destino);
    if (b.dataset.view === destino) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  $('titulo').textContent = VISTAS[destino].titulo;
  const nuevo = VISTAS[destino].nuevo;
  $('btnNuevo').classList.toggle('hidden', !nuevo || !puedeEditar());
  if (nuevo) {
    const s = FORMULARIOS[nuevo].singular;
    $('btnNuevoTexto').textContent = (/^(venta|reunión|tarea)$/.test(s) ? 'Nueva ' : 'Nuevo ') + s;
  }
  menu(false);
  if (destino === 'resumen' && grafico) { grafico.resize(); graficoMes.resize(); }
  if (destino === 'admin') cargarAdmin();
}

function menu(abierto) {
  $('sidebar').classList.toggle('-translate-x-full', !abierto);
  $('overlay').classList.toggle('hidden', !abierto);
}

function campoHTML(campo, valor) {
  const etiqueta = campo.l || campo.n;
  if (campo.t === 'check') {
    return `<label class="sm:col-span-2 text-sm flex items-center gap-2"><input type="checkbox" name="${campo.n}" ${valor ? 'checked' : ''}> ${esc(etiqueta)}</label>`;
  }
  const req = campo.req ? 'required' : '';
  const comun = `id="f_${campo.n}" name="${campo.n}" class="input" ${req}`;
  let control;
  if (campo.t === 'textarea') {
    control = `<textarea ${comun} rows="3" maxlength="5000">${esc(valor)}</textarea>`;
  } else if (campo.t === 'select') {
    control = `<select ${comun}>${campo.op.map((o) => `<option ${o === valor ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  } else if (campo.t === 'cliente') {
    control = `<select ${comun}><option value="">Selecciona un cliente</option>${db.Clientes.map((c) =>
      `<option value="${esc(c.ID)}" ${c.ID === valor ? 'selected' : ''}>${esc(c.Nombre)}${c.Empresa ? ' · ' + esc(c.Empresa) : ''}</option>`).join('')}</select>`;
  } else {
    const extra = campo.t === 'number' ? 'min="0" step="0.01"' : '';
    control = `<input ${comun} ${extra} type="${campo.t}" value="${esc(valor)}">`;
  }
  const ancho = campo.t === 'textarea' || campo.n === 'EnlaceMeet' ? 'sm:col-span-2' : '';
  return `<div class="${ancho}"><label class="label" for="f_${campo.n}">${esc(etiqueta)}${campo.req ? ' *' : ''}</label>${control}</div>`;
}

function abrirModal(hoja, id, inicial = {}, volver = '') {
  const def = FORMULARIOS[hoja];
  const registro = id ? db[hoja].find((r) => r.ID === id) : null;
  if (id && !registro) return;
  if (!registro && def.campos.some((c) => c.t === 'cliente') && !db.Clientes.length) {
    avisar('Primero registra un cliente.', 'error');
    return;
  }
  editando = { hoja, id: id || nuevoId(def.prefijo), esNuevo: !id, original: registro, volver };
  $('modalTitulo').textContent = `${id ? 'Editar' : 'Agregar'} ${def.singular}`;
  $('modalError').textContent = '';
  $('modalCampos').innerHTML = def.campos.map((c) => {
    let v;
    if (registro && c.t !== 'check') v = registro[c.n];
    else if (c.n === '_calendar') v = !id && CALENDAR_POR_DEFECTO;
    else if (c.n === 'FechaRegistro') v = hoy();
    else v = inicial[c.n] ?? c.def ?? '';
    return campoHTML(c, v);
  }).join('');
  $('modal').showModal();
}

async function guardarModal() {
  const { hoja, id, esNuevo, original } = editando;
  const fd = Object.fromEntries(new FormData($('modalForm')));
  const data = {};
  FORMULARIOS[hoja].campos.forEach((c) => {
    if (c.t === 'check') return;
    data[c.n] = c.t === 'number' ? Number(fd[c.n] || 0) : (fd[c.n] ?? '');
  });
  const opciones = hoja === 'Reuniones' ? { calendar: !!fd._calendar, invitar: !!fd._invitar } : {};

  let cuerpo;
  if (esNuevo) {
    data.ID = id;
    cuerpo = { action: 'create', sheet: hoja, data, opciones };
  } else {
    const cambios = {}, previo = {};
    Object.keys(data).forEach((k) => {
      if (String(data[k]) !== String(original[k])) { cambios[k] = data[k]; previo[k] = original[k]; }
    });
    if (!Object.keys(cambios).length && !opciones.calendar) { $('modal').close(); return; }
    cuerpo = { action: 'update', sheet: hoja, id, data: cambios, previo, opciones };
  }
  const ok = await ejecutar(async () => {
    const r = await api({ ...cuerpo, token: token() });
    const hayAviso = aplicarRespuesta(hoja, r);
    if (!hayAviso) avisar('Guardado en Google Sheets');
    pintar();
  }, { onError: (e) => { $('modalError').textContent = e.message; } });
  if (ok) $('modal').close();
}

// ---------- CSV ----------
function celdaCSV(v) {
  let s = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita que Excel lo interprete como fórmula
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function descargar(nombre, texto) {
  const url = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportarCSV(hoja) {
  const filas = [COLUMNAS[hoja].join(',')].concat(db[hoja].map((r) => COLUMNAS[hoja].map((c) => celdaCSV(r[c])).join(',')));
  descargar(`${hoja.toLowerCase()}-${hoy()}.csv`, filas.join('\r\n'));
}

function parseCSV(texto) {
  texto = texto.replace(/^﻿/, '');
  const primera = texto.split(/\r?\n/, 1)[0] || '';
  const delim = (primera.match(/;/g) || []).length > (primera.match(/,/g) || []).length ? ';' : ',';
  const filas = [];
  let fila = [], campo = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false; }
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === delim) { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some((x) => x !== '')) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  fila.push(campo);
  if (fila.some((x) => x !== '')) filas.push(fila);
  return filas;
}

const normClave = (s) => sinAcentos(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIAS = {
  fechaderegistro: 'FechaRegistro', titulo: 'TituloOportunidad', cierreestimado: 'FechaCierreEstimada',
  fechadecierre: 'FechaCierreEstimada', fechadecierreestimada: 'FechaCierreEstimada',
  fechayhora: 'FechaHora', enlace: 'EnlaceMeet', fechalimite: 'FechaLimite', descripcion: 'Descripcion'
};

function normFecha(v, tipo) {
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (!m) {
    const n = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:[T ](\d{1,2}):(\d{2}))?/);
    if (n) m = [n[0], n[3], n[2], n[1], n[4], n[5]];
  }
  if (!m) return v;
  const dia = `${m[1]}-${dos(m[2])}-${dos(m[3])}`;
  return tipo === 'dt' ? `${dia}T${dos(m[4] || 0)}:${m[5] || '00'}` : dia;
}

function normalizarValor(hoja, col, crudo) {
  let v = String(crudo ?? '').trim();
  if (/^'[=+\-@]/.test(v)) v = v.slice(1);
  if (col === 'Completada') return /^(true|1|si|sí|x|yes)$/i.test(v);
  if (!v) return '';
  if (col === 'Monto') {
    v = v.replace(/[^\d.,-]/g, '');
    return Number(v.includes(',') && !v.includes('.') ? v.replace(',', '.') : v.replace(/,/g, ''));
  }
  if (TIPO_FECHA[col]) return normFecha(v, TIPO_FECHA[col]);
  const campo = FORMULARIOS[hoja].campos.find((c) => c.n === col);
  if (campo && campo.t === 'select') return campo.op.find((o) => sinAcentos(o).toLowerCase() === sinAcentos(v).toLowerCase()) ?? v;
  return v;
}

async function importarCSV() {
  const hoja = $('impHoja').value;
  const archivo = $('impArchivo').files[0];
  const salida = $('impResultado');
  if (!archivo) { avisar('Elige un archivo CSV.', 'error'); return; }
  const filas = parseCSV(await archivo.text());
  if (filas.length < 2) { salida.textContent = 'El archivo no tiene datos.'; return; }

  const mapa = {};
  COLUMNAS[hoja].forEach((c) => { mapa[normClave(c)] = c; });
  Object.keys(ALIAS).forEach((a) => { if (COLUMNAS[hoja].includes(ALIAS[a])) mapa[a] = ALIAS[a]; });
  const columnas = filas[0].map((h) => mapa[normClave(h)] || null);
  if (!columnas.some(Boolean)) { salida.textContent = 'No se reconoció ninguna columna. Descarga la plantilla para ver el formato.'; return; }
  const registros = filas.slice(1).map((f, i) => {
    const o = { _fila: i + 2 };
    columnas.forEach((c, j) => { if (c) o[c] = normalizarValor(hoja, c, f[j]); });
    return o;
  });
  if (!await confirmar(`¿Importar ${registros.length} filas en ${hoja}?`, 'Importar')) return;

  let insertados = 0;
  const errores = [];
  const ok = await ejecutar(async () => {
    for (let i = 0; i < registros.length; i += 200) {
      const r = await api({ action: 'import', sheet: hoja, filas: registros.slice(i, i + 200), token: token() });
      insertados += r.insertados;
      errores.push(...r.errores);
      sincronizarRev(r.rev);
    }
  });
  if (insertados) await recargarSilencioso();
  salida.innerHTML = `<p class="font-semibold">${ok ? '✔' : '⚠'} ${insertados} filas importadas, ${errores.length} con error.</p>` +
    (errores.length ? `<ul class="list-disc pl-5 mt-1">${errores.slice(0, 50).map((e) => `<li>Fila ${esc(e.fila)}: ${esc(e.error)}</li>`).join('')}</ul>${errores.length > 50 ? '<p>…y más.</p>' : ''}` : '');
}

// ---------- Administración ----------
async function cargarAdmin(sub) {
  if (sub) adminSub = sub;
  document.querySelectorAll('[data-admin]').forEach((b) => b.classList.toggle('activo', b.dataset.admin === adminSub));
  if (adminSub === 'config' || adminSub === 'licencia' || adminSub === 'acceso') { pintarAdmin(); return; }
  const cuerpo = { action: adminSub, token: token() };
  if (adminSub === 'historial') cuerpo.limite = 300;
  await ejecutar(async () => { adm[adminSub] = await api(cuerpo); });
  pintarAdmin();
}

function pintarAdmin() {
  const tabla = (cabeceras, filas) => `<table class="w-full text-sm"><thead class="bg-slate-100 text-left text-slate-600"><tr>${cabeceras.map((h) => `<th class="td">${h}</th>`).join('')}</tr></thead><tbody>${filas || `<tr><td class="td text-slate-400" colspan="${cabeceras.length}">Sin registros.</td></tr>`}</tbody></table>`;
  let html = '';
  if (adminSub === 'usuarios') {
    html = `<div class="p-3"><button class="btn-primary" data-accion="usuario-nuevo"><i data-lucide="user-plus"></i> Nuevo usuario</button></div>` +
      tabla(['Usuario', 'Nombre', 'Rol', 'Estado', ''], adm.usuarios.map((u) => `<tr class="border-t border-slate-100">
        <td class="td font-semibold">${esc(u.Usuario)}</td><td class="td">${esc(u.Nombre)}</td><td class="td">${badge(u.Rol)}</td>
        <td class="td">${u.Activo ? badge('Activo') : badge('Inactivo')}</td>
        <td class="td text-right whitespace-nowrap">
          <button class="btn-icon" data-accion="usuario-editar" data-id="${esc(u.Usuario)}" aria-label="Editar usuario"><i data-lucide="pencil"></i></button>
          <button class="btn-icon" data-accion="usuario-eliminar" data-id="${esc(u.Usuario)}" aria-label="Eliminar usuario"><i data-lucide="trash-2"></i></button></td></tr>`).join(''));
  } else if (adminSub === 'historial') {
    html = tabla(['Fecha', 'Usuario', 'Acción', 'Pestaña', 'Detalle'], adm.historial.map((h) => `<tr class="border-t border-slate-100">
      <td class="td whitespace-nowrap">${esc(h.Fecha)}</td><td class="td">${esc(h.Usuario)}</td><td class="td">${esc(h.Accion)}</td>
      <td class="td">${esc(h.Hoja)}</td><td class="td">${esc(h.Detalle)}</td></tr>`).join(''));
  } else if (adminSub === 'config' && config) {
    html = `<form id="configForm" class="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl">
      <div class="sm:col-span-2"><label class="label" for="cfg_Empresa">Nombre de la empresa</label><input id="cfg_Empresa" class="input" maxlength="60" required value="${esc(config.Empresa)}"></div>
      <div class="sm:col-span-2"><label class="label" for="cfg_LogoURL">Logo (dirección https:// de una imagen; opcional)</label><input id="cfg_LogoURL" type="url" class="input" maxlength="500" placeholder="https://..." value="${esc(config.LogoURL)}"></div>
      <div><label class="label" for="cfg_ColorPrimario">Color principal</label><input id="cfg_ColorPrimario" type="color" class="input !p-1 h-10" value="${esc(config.ColorPrimario)}"></div>
      <div><label class="label" for="cfg_Moneda">Símbolo de moneda</label><input id="cfg_Moneda" class="input" maxlength="6" required value="${esc(config.Moneda)}"></div>
      <div><label class="label" for="cfg_PaisTelefono">Código de país (WhatsApp)</label><input id="cfg_PaisTelefono" class="input" inputmode="numeric" pattern="[0-9]{1,4}" required value="${esc(config.PaisTelefono)}"></div>
      <p id="configError" class="sm:col-span-2 text-sm text-red-600" role="alert"></p>
      <div class="sm:col-span-2"><button class="btn-primary">Guardar configuración</button></div></form>`;
  } else if (adminSub === 'acceso' && esSuper() && licencia && licencia.local) {
    html = `<form id="accesoForm" class="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl" autocomplete="off">
      <div class="sm:col-span-2"><p class="text-sm">Tu usuario actual: <strong>${esc(licencia.usuarioSuper || '')}</strong>. Este acceso es solo tuyo: no aparece en la lista de usuarios del cliente.</p></div>
      <div class="sm:col-span-2"><label class="label" for="ac_actual">Clave actual</label><input id="ac_actual" type="password" class="input" required autocomplete="current-password"></div>
      <div><label class="label" for="ac_usuario">Usuario nuevo (opcional)</label><input id="ac_usuario" class="input" maxlength="30" autocomplete="off" placeholder="4 a 30: letras, números . _ -"></div>
      <div><label class="label" for="ac_nueva">Clave nueva (opcional, mínimo 12)</label><input id="ac_nueva" type="password" class="input" minlength="12" autocomplete="new-password"></div>
      <p id="accesoError" class="sm:col-span-2 text-sm text-red-600" role="alert"></p>
      <div class="sm:col-span-2"><button class="btn-primary">Guardar mi acceso</button></div></form>`;
  } else if (adminSub === 'licencia') {
    const l = licencia || {};
    const fila = (k, v) => `<tr class="border-t border-slate-100"><td class="td text-slate-500 w-48">${k}</td><td class="td">${v}</td></tr>`;
    const dias = l.dias === null || l.dias === undefined ? '' : ` (${l.dias >= 0 ? 'faltan ' + l.dias : 'venció hace ' + (-l.dias)} días)`;
    html = '<table class="w-full text-sm"><tbody>' +
      fila('Plan', esc(l.plan || '—')) + fila('Estado', badge(l.estado || 'Sin verificar')) +
      fila('Vence', l.vence ? esc(fecha(l.vence)) + esc(dias) : 'Sin vencimiento') +
      fila('Titular', esc(l.cliente || '—')) + fila('Última verificación', esc(l.verificada || '—')) +
      (esSuper() ? fila('Clave de licencia', esc(l.clave || '—')) + fila('ID de instalación', esc(l.instancia || '—')) : '') +
      `</tbody></table><div class="p-4 space-y-2">${l.mensaje ? `<p class="text-sm">${esc(l.mensaje)}</p>` : ''}${l.contacto ? `<p class="text-sm text-slate-500">${esc(l.contacto)}</p>` : ''}
      ${l.local ? '' : '<button class="btn-secondary" data-accion="licencia-verificar"><i data-lucide="refresh-cw"></i> Verificar ahora</button>'}</div>` +
      (esSuper() && l.local ? `<form id="licForm" class="p-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl">
        <div class="sm:col-span-2"><p class="text-sm font-medium">Gestión de la licencia (solo superadmin)</p></div>
        <div><label class="label" for="lic_cliente">Titular</label><input id="lic_cliente" class="input" maxlength="80" value="${esc(l.cliente || '')}"></div>
        <div><label class="label" for="lic_plan">Plan</label><select id="lic_plan" class="input">${(l.planes || []).map((x) => `<option value="${esc(x.plan)}" ${x.plan === l.plan ? 'selected' : ''}>${esc(x.plan)} (${x.dias} días)</option>`).join('')}</select></div>
        <div><label class="label" for="lic_dias">Días de validez desde hoy (opcional)</label><input id="lic_dias" class="input" inputmode="numeric" pattern="[0-9]{1,4}" placeholder="Vacío = lo que dura el plan"></div>
        <div><label class="label" for="lic_vence">o fecha exacta de vencimiento (opcional)</label><input id="lic_vence" type="date" class="input"></div>
        <p id="licError" class="sm:col-span-2 text-sm text-red-600" role="alert"></p>
        <div class="sm:col-span-2 flex flex-wrap gap-2">
          <button class="btn-primary" data-accion="lic-aplicar" type="button">Aplicar y activar</button>
          <button class="btn-secondary" data-accion="lic-renovar" type="button">Renovar (suma el plan)</button>
          <button class="btn-secondary" data-accion="lic-activar" type="button">Activar</button>
          <button class="btn-secondary" data-accion="lic-suspender" type="button">Desactivar</button></div></form>` : '');
  } else {
    html = tabla(['Eliminado', 'Por', 'Pestaña', 'Elemento', ''], adm.papelera.map((p) => `<tr class="border-t border-slate-100">
      <td class="td whitespace-nowrap">${esc(p.Fecha)}</td><td class="td">${esc(p.Usuario)}</td><td class="td">${esc(p.Hoja)}</td><td class="td">${esc(p.Etiqueta)}</td>
      <td class="td text-right"><button class="btn-secondary" data-accion="restaurar" data-hoja="${esc(p.Hoja)}" data-id="${esc(p.RegistroID)}">Restaurar</button></td></tr>`).join(''));
  }
  $('adminContenido').innerHTML = html;
  iconos();
}

function abrirUsuario(nombre) {
  const u = adm.usuarios.find((x) => x.Usuario === nombre);
  $('usuarioTitulo').textContent = u ? 'Editar usuario' : 'Nuevo usuario';
  $('u_Usuario').value = u ? u.Usuario : '';
  $('u_Usuario').readOnly = !!u;
  $('u_Nombre').value = u ? u.Nombre : '';
  $('u_Rol').value = u ? u.Rol : 'editor';
  $('u_Activo').checked = u ? u.Activo : true;
  $('u_Clave').value = '';
  $('u_Clave').required = !u;
  $('u_ayuda').textContent = u ? '(déjala vacía para no cambiarla)' : '(mínimo 8 caracteres)';
  $('usuarioError').textContent = '';
  $('modalUsuario').showModal();
}

// ---------- Tema ----------
function aplicarTema(esOscuro) {
  document.documentElement.classList.toggle('dark', esOscuro);
  try { localStorage.setItem('crm_tema', esOscuro ? 'dark' : 'light'); } catch (e) { /* sin almacenamiento */ }
  $('btnTema').innerHTML = `<i data-lucide="${esOscuro ? 'sun' : 'moon'}"></i>`;
  iconos();
  recrearGraficos();
}

// ---------- Eventos ----------
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').textContent = '';
  cargando(true);
  try {
    const sesion = await api({ action: 'login', usuario: $('usuario').value, clave: $('clave').value });
    try { sessionStorage.setItem('crm_token', sesion.token); } catch (err) { /* sin almacenamiento */ }
    yo = sesion.yo;
    $('clave').value = '';
    abrirApp();
  } catch (error) {
    $('loginError').textContent = error.message;
  } finally {
    cargando(false);
  }
});

$('btnSalir').addEventListener('click', async () => {
  const actual = token();
  bloquear();
  try { await api({ action: 'logout', token: actual }); } catch (e) { /* la sesión caduca sola */ }
});

$('btnClave').addEventListener('click', () => { $('claveForm').reset(); $('claveError').textContent = ''; $('modalClave').showModal(); });
$('claveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('c_Nueva').value !== $('c_Repetir').value) { $('claveError').textContent = 'Las claves nuevas no coinciden'; return; }
  const ok = await ejecutar(async () => {
    await api({ action: 'cambiarClave', actual: $('c_Actual').value, nueva: $('c_Nueva').value, token: token() });
  }, { onError: (err) => { $('claveError').textContent = err.message; } });
  if (ok) { $('claveForm').reset(); bloquear('Clave cambiada. Ingresa con la nueva.'); }
});

$('usuarioForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = {
    Usuario: $('u_Usuario').value.trim().toLowerCase(), Nombre: $('u_Nombre').value, Rol: $('u_Rol').value,
    Activo: $('u_Activo').checked, Clave: $('u_Clave').value
  };
  const ok = await ejecutar(async () => {
    adm.usuarios = (await api({ action: 'usuarioGuardar', data, token: token() })).usuarios;
  }, { onError: (err) => { $('usuarioError').textContent = err.message; } });
  if (ok) { $('modalUsuario').close(); avisar('Usuario guardado'); pintarAdmin(); }
});

document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => navegar(b.dataset.view)));
document.querySelectorAll('[data-admin]').forEach((b) => b.addEventListener('click', () => cargarAdmin(b.dataset.admin)));
$('btnMenu').addEventListener('click', () => menu(true));
$('overlay').addEventListener('click', () => menu(false));
$('btnRefrescar').addEventListener('click', cargarDatos);
$('btnTema').addEventListener('click', () => aplicarTema(!oscuro()));
$('btnNuevo').addEventListener('click', () => abrirModal(VISTAS[vista].nuevo));
$('btnCancelar').addEventListener('click', () => $('modal').close());
$('spinner').addEventListener('cancel', (e) => e.preventDefault());
$('modal').addEventListener('close', () => {
  const volver = editando && editando.volver;
  editando = null;
  if (volver && token()) abrirFicha(volver);
});

$('buscar').addEventListener('input', () => { pag.clientes = 1; pintarClientes(); });
$('filtroEstado').addEventListener('change', () => { pag.clientes = 1; pintarClientes(); });
$('filtroReunion').addEventListener('change', () => { pag.reuniones = 1; pintarReuniones(); iconos(); });
$('verCompletadas').addEventListener('change', pintarTareas);

document.querySelectorAll('[data-rango]').forEach((caja) => {
  caja.addEventListener('change', () => { pag.clientes = 1; pag.reuniones = 1; pintar(); });
  caja.querySelector('[data-limpiar-rango]').addEventListener('click', () => {
    caja.querySelectorAll('input[type=date]').forEach((i) => { i.value = ''; });
    pag.clientes = 1; pag.reuniones = 1;
    pintar();
  });
});

$('modalForm').addEventListener('submit', (e) => { e.preventDefault(); guardarModal(); });

$('tareaRapida').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const f = Object.fromEntries(new FormData(form));
  const nueva = { ID: nuevoId('TAR'), Descripcion: f.Descripcion.trim(), Prioridad: f.Prioridad, FechaLimite: f.FechaLimite || '', Completada: false };
  if (!nueva.Descripcion) return;
  db.Tareas.push(nueva);
  form.reset();
  pintar();
  await ejecutar(async () => {
    aplicarRespuesta('Tareas', await api({ action: 'create', sheet: 'Tareas', data: nueva, token: token() }));
    pintar();
  }, {
    enSegundoPlano: true,
    onError: () => {
      db.Tareas = db.Tareas.filter((t) => t.ID !== nueva.ID);
      form.Descripcion.value = nueva.Descripcion;
      pintar();
    }
  });
});

document.addEventListener('click', async (e) => {
  const cerrar = e.target.closest('[data-cerrar]');
  if (cerrar) { $(cerrar.dataset.cerrar).close(); return; }

  const exportar = e.target.closest('[data-exportar]');
  if (exportar) { exportarCSV(exportar.dataset.exportar); return; }

  const ord = e.target.closest('[data-orden]');
  if (ord) {
    orden = { col: ord.dataset.orden, dir: orden.col === ord.dataset.orden ? -orden.dir : 1 };
    pintarClientes();
    return;
  }

  const paginador = e.target.closest('[data-pagina]');
  if (paginador) {
    const [clave, delta] = paginador.dataset.pagina.split(':');
    pag[clave] += Number(delta);
    clave === 'clientes' ? pintarClientes() : (pintarReuniones(), iconos());
    return;
  }

  const boton = e.target.closest('[data-accion]');
  if (!boton) return;
  const { accion, hoja, id } = boton.dataset;
  switch (accion) {
    case 'ficha': abrirFicha(id); break;
    case 'ficha-editar': $('ficha').close(); abrirModal('Clientes', id, {}, id); break;
    case 'ficha-nueva': $('ficha').close(); abrirModal(hoja, null, { ClienteID: id }, id); break;
    case 'editar': abrirModal(hoja, id); break;
    case 'eliminar': eliminarRegistro(hoja, id); break;
    case 'realizada': mutar('Reuniones', id, { Estado: 'Realizada', Acuerdos: document.querySelector(`[data-acuerdos="${CSS.escape(id)}"]`).value }); break;
    case 'acuerdos': mutar('Reuniones', id, { Acuerdos: document.querySelector(`[data-acuerdos="${CSS.escape(id)}"]`).value }); break;
    case 'usuario-nuevo': abrirUsuario(null); break;
    case 'usuario-editar': abrirUsuario(id); break;
    case 'usuario-eliminar':
      if (await confirmar(`¿Eliminar al usuario "${id}"?`)) {
        const ok = await ejecutar(async () => { adm.usuarios = (await api({ action: 'usuarioEliminar', usuario: id, token: token() })).usuarios; });
        if (ok) { avisar('Usuario eliminado'); pintarAdmin(); }
      }
      break;
    case 'restaurar': restaurarRegistro(hoja, id); break;
    case 'lic-aplicar': case 'lic-renovar': case 'lic-activar': case 'lic-suspender': {
      const acc = { 'lic-aplicar': 'aplicar', 'lic-renovar': 'renovar', 'lic-activar': 'activar', 'lic-suspender': 'suspender' }[accion];
      const data = { accion: acc };
      if (acc === 'aplicar') {
        data.plan = $('lic_plan').value; data.cliente = $('lic_cliente').value;
        data.dias = $('lic_dias').value.trim(); data.vence = $('lic_vence').value;
      }
      $('licError').textContent = '';
      const ok = await ejecutar(async () => { licencia = await api({ action: 'licenciaGuardar', token: token(), data }); }, { onError: (e) => { $('licError').textContent = e.message; } });
      if (ok) {
        aplicarRol(); pintarBanner(); pintar(); pintarAdmin();
        avisar({ aplicar: 'Licencia aplicada y activa', renovar: 'Licencia renovada', activar: 'Licencia activada', suspender: 'Licencia desactivada' }[acc]);
      }
      break;
    }
    case 'licencia-verificar': {
      const ok = await ejecutar(async () => { licencia = await api({ action: 'licencia', token: token() }); });
      if (ok) {
        aplicarRol(); pintarBanner(); pintar(); pintarAdmin();
        avisar(licencia.vigente ? 'Licencia verificada' : 'La licencia no está vigente', licencia.vigente ? '' : 'aviso');
      }
      break;
    }
  }
});

document.addEventListener('change', (e) => {
  const { tarea, etapaDe } = e.target.dataset;
  if (tarea) mutar('Tareas', tarea, { Completada: e.target.checked });
  if (etapaDe) mutar('Ventas', etapaDe, { Etapa: e.target.value });
});

document.addEventListener('submit', async (e) => {
  if (e.target.id === 'accesoForm') {
    e.preventDefault();
    const data = { actual: $('ac_actual').value, usuario: $('ac_usuario').value, nueva: $('ac_nueva').value };
    $('accesoError').textContent = '';
    const ok = await ejecutar(async () => {
      const r = await api({ action: 'superadminAcceso', data, token: token() });
      licencia.usuarioSuper = r.usuario;
    }, { onError: (err) => { $('accesoError').textContent = err.message; } });
    if (ok) { avisar('Tu acceso se actualizó'); pintarAdmin(); }
    return;
  }
  if (e.target.id !== 'configForm') return;
  e.preventDefault();
  const data = {
    Empresa: $('cfg_Empresa').value, LogoURL: $('cfg_LogoURL').value, ColorPrimario: $('cfg_ColorPrimario').value,
    Moneda: $('cfg_Moneda').value, PaisTelefono: $('cfg_PaisTelefono').value
  };
  if (luminancia(data.ColorPrimario) > 0.25) {
    $('configError').textContent = 'Ese color es demasiado claro: el texto blanco de los botones no se leería. Elige uno más oscuro.';
    return;
  }
  const ok = await ejecutar(async () => {
    const r = await api({ action: 'configGuardar', data, token: token() });
    config = r.config;
    aplicarMarca(config);
    sincronizarRev(r.rev);
    recrearGraficos();
    pintar();
  }, { onError: (err) => { $('configError').textContent = err.message; } });
  if (ok) avisar('Configuración guardada');
});

$('btnImportar').addEventListener('click', importarCSV);
$('btnPlantilla').addEventListener('click', () => {
  const hoja = $('impHoja').value;
  descargar(`plantilla-${hoja.toLowerCase()}.csv`, COLUMNAS[hoja].filter((c) => c !== 'ID').join(','));
});

// Arrastrar y soltar en el Kanban
const kanban = $('kanban');
kanban.addEventListener('dragstart', (e) => {
  const tarjeta = e.target.closest('[data-venta]');
  if (tarjeta) e.dataTransfer.setData('text/plain', tarjeta.dataset.venta);
});
kanban.addEventListener('dragover', (e) => {
  const columna = e.target.closest('[data-etapa]');
  if (!columna || !puedeEditar()) return;
  e.preventDefault();
  columna.classList.add('sobre');
});
kanban.addEventListener('dragleave', (e) => {
  const columna = e.target.closest('[data-etapa]');
  if (columna && !columna.contains(e.relatedTarget)) columna.classList.remove('sobre');
});
kanban.addEventListener('drop', (e) => {
  e.preventDefault();
  const columna = e.target.closest('[data-etapa]');
  if (!columna || !puedeEditar()) return;
  columna.classList.remove('sobre');
  const venta = db.Ventas.find((v) => v.ID === e.dataTransfer.getData('text/plain'));
  if (venta && venta.Etapa !== columna.dataset.etapa) mutar('Ventas', venta.ID, { Etapa: columna.dataset.etapa });
});

// ---------- Sincronización entre usuarios ----------
async function sincronizar() {
  if (!token() || document.hidden || cargas > 0 || enFondo > 0 || document.querySelector('dialog[open]')) return;
  try {
    const r = await api({ action: 'sync', token: token() });
    if (r.rev !== rev) await recargarSilencioso();
  } catch (e) {
    if (e.code === 'AUTH') bloquear(e.message);
  }
}
setInterval(sincronizar, INTERVALO_SYNC_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizar(); });

// ---------- Inicio ----------
$('btnTema').innerHTML = `<i data-lucide="${oscuro() ? 'sun' : 'moon'}"></i>`;
iconos();
cargarMarcaInicial();
if (!URL_DEL_APPS_SCRIPT.startsWith('https://')) {
  bloquear('Falta configurar URL_DEL_APPS_SCRIPT en app.js');
} else if (token()) {
  abrirApp();
} else {
  bloquear();
}

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* la app funciona igual sin instalación */ });
}
