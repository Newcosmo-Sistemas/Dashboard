// =====================================================
//  PEGA AQUÍ LA URL DE TU APLICACIÓN WEB (termina en /exec)
const URL_DEL_APPS_SCRIPT = 'https://script.google.com/macros/s/AKfycby1WZokHWxJxel8FyKIWwfRlWBtaM10BSFkHnan0LBsAXqW_gS8YahcAYizSrMbnkn3/exec';
//  Símbolo de moneda que se muestra en los montos
const MONEDA = 'S/';
// =====================================================

const ETAPAS = ['Nuevo Lead', 'Contactado', 'Propuesta', 'Negociación', 'Ganado', 'Perdido'];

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
    { n: 'EnlaceMeet', t: 'url', l: 'Enlace de la reunión' },
    { n: 'Acuerdos', t: 'textarea' }
  ]},
  Tareas: { singular: 'tarea', prefijo: 'TAR', campos: [
    { n: 'Descripcion', t: 'textarea', l: 'Descripción', req: true },
    { n: 'Prioridad', t: 'select', op: ['Alta', 'Media', 'Baja'], def: 'Media' },
    { n: 'FechaLimite', t: 'date', l: 'Fecha límite' }
  ]}
};

const VISTAS = {
  resumen:   { titulo: 'Resumen general',     nuevo: 'Clientes' },
  clientes:  { titulo: 'Gestión de clientes', nuevo: 'Clientes' },
  ventas:    { titulo: 'Embudo de ventas',    nuevo: 'Ventas' },
  reuniones: { titulo: 'Agenda de reuniones', nuevo: 'Reuniones' },
  tareas:    { titulo: 'Tareas y notas',      nuevo: 'Tareas' }
};

let db = { Clientes: [], Ventas: [], Reuniones: [], Tareas: [] };
let vista = 'resumen';
let grafico = null;
let editando = null; // { hoja, id, esNuevo }

// ---------- Utilidades ----------
const $ = (id) => document.getElementById(id);
const token = () => sessionStorage.getItem('crm_token');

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
const vacio = (texto) => `<li class="text-sm text-slate-400">${texto}</li>`;
const iconos = () => window.lucide && lucide.createIcons();

function nuevoId(prefijo) {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `${prefijo}-${Array.from(bytes, (b) => dos(b.toString(16))).join('').toUpperCase()}`;
}

function badge(texto) {
  const color = {
    Activo: 'verde', Ganado: 'verde', Realizada: 'verde', Baja: 'gris',
    Prospecto: 'ambar', Pendiente: 'ambar', Media: 'ambar',
    Alta: 'rojo', Perdido: 'rojo', Cancelada: 'rojo'
  }[texto] || 'gris';
  return `<span class="badge badge-${color}">${esc(texto)}</span>`;
}

function botones(hoja, id) {
  return `<button class="btn-icon" data-accion="editar" data-hoja="${hoja}" data-id="${esc(id)}" title="Editar" aria-label="Editar"><i data-lucide="pencil"></i></button>
    <button class="btn-icon" data-accion="eliminar" data-hoja="${hoja}" data-id="${esc(id)}" title="Eliminar" aria-label="Eliminar"><i data-lucide="trash-2"></i></button>`;
}

let cargas = 0;
function cargando(activo) {
  cargas += activo ? 1 : -1;
  const s = $('spinner');
  if (cargas > 0 && !s.open) s.showModal();
  if (cargas === 0 && s.open) s.close();
}

let temporizador;
function avisar(mensaje, esError) {
  const t = $('toast');
  t.textContent = mensaje;
  t.className = esError ? 'error' : '';
  clearTimeout(temporizador);
  temporizador = setTimeout(() => t.classList.add('hidden'), esError ? 6000 : 2500);
}

// ---------- API ----------
async function api(cuerpo) {
  let json;
  try {
    // GET para leer, POST para todo lo demás. text/plain evita el preflight CORS.
    const respuesta = cuerpo.action === 'getAll'
      ? await fetch(`${URL_DEL_APPS_SCRIPT}?action=getAll&token=${encodeURIComponent(cuerpo.token)}&t=${Date.now()}`)
      : await fetch(URL_DEL_APPS_SCRIPT, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(cuerpo)
        });
    json = await respuesta.json();
  } catch (e) {
    throw new Error('No se pudo conectar con Apps Script. Revisa la URL y que el acceso sea "Cualquier usuario".');
  }
  if (!json.ok) {
    const error = new Error(json.error);
    error.code = json.code;
    throw error;
  }
  return json.data;
}

/** Ejecuta una operación mostrando el spinner y gestionando errores. */
async function ejecutar(fn) {
  cargando(true);
  try {
    await fn();
    return true;
  } catch (e) {
    if (e.code === 'AUTH') bloquear(e.message);
    else avisar(e.message, true);
    return false;
  } finally {
    cargando(false);
  }
}

const cargarDatos = () => ejecutar(async () => {
  db = await api({ action: 'getAll', token: token() });
  pintar();
});

function guardar(hoja, accion, id, data) {
  return ejecutar(async () => {
    const resultado = await api({ action: accion, sheet: hoja, id, data, token: token() });
    const i = db[hoja].findIndex((r) => r.ID === resultado.ID);
    if (accion === 'delete') { if (i > -1) db[hoja].splice(i, 1); }
    else if (i > -1) db[hoja][i] = resultado;
    else db[hoja].push(resultado);
    avisar(accion === 'delete' ? 'Registro eliminado' : 'Guardado en Google Sheets');
  }).then((ok) => { if (token()) pintar(); return ok; });
}

// ---------- Sesión ----------
function bloquear(mensaje) {
  sessionStorage.removeItem('crm_token');
  db = { Clientes: [], Ventas: [], Reuniones: [], Tareas: [] };
  pintar(); // borra los datos que quedaban en pantalla
  if ($('modal').open) $('modal').close();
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

// ---------- Render ----------
function pintar() {
  pintarResumen();
  pintarClientes();
  pintarVentas();
  pintarReuniones();
  pintarTareas();
  iconos();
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

  const kpis = [
    ['Clientes activos', db.Clientes.filter((c) => c.Estado === 'Activo').length, 'users'],
    ['Ingresos cerrados', dinero(suma(db.Ventas.filter((v) => v.Etapa === 'Ganado'))), 'circle-dollar-sign'],
    ['En negociación', dinero(suma(db.Ventas.filter((v) => v.Etapa === 'Negociación'))), 'handshake'],
    ['Reuniones hoy / semana', `${deHoy} / ${deSemana}`, 'calendar-clock']
  ];
  $('kpis').innerHTML = kpis.map(([titulo, valor, icono]) => `
    <div class="card flex items-center justify-between gap-3">
      <div><p class="text-sm text-slate-500">${titulo}</p><p class="text-2xl font-bold mt-1">${esc(valor)}</p></div>
      <div class="p-3 rounded-xl bg-indigo-50 text-indigo-600"><i data-lucide="${icono}"></i></div>
    </div>`).join('');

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
      <input type="checkbox" class="mt-1" data-tarea="${esc(t.ID)}" aria-label="Completar tarea">
      <span class="flex-1">${esc(t.Descripcion)}
        <span class="block ${t.FechaLimite < hoy() ? 'text-red-600' : 'text-slate-500'}">${t.FechaLimite < hoy() ? 'Vencida: ' + esc(fecha(t.FechaLimite)) : 'Vence hoy'}</span>
      </span>${badge(t.Prioridad)}
    </li>`).join('') || vacio('Nada pendiente para hoy.');

  pintarGrafico();
}

function pintarGrafico() {
  if (!window.Chart) return;
  const montos = ETAPAS.map((e) => suma(db.Ventas.filter((v) => v.Etapa === e)));
  if (grafico) {
    grafico.data.datasets[0].data = montos;
    grafico.update();
    return;
  }
  grafico = new Chart($('grafico'), {
    type: 'bar',
    data: { labels: ETAPAS, datasets: [{
      data: montos, borderRadius: 6,
      backgroundColor: ['#94a3b8', '#60a5fa', '#818cf8', '#f59e0b', '#22c55e', '#ef4444']
    }] },
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => dinero(c.raw) } } },
      scales: { x: { beginAtZero: true } }
    }
  });
}

function pintarClientes() {
  const q = $('buscar').value.trim().toLowerCase();
  const estado = $('filtroEstado').value;
  const lista = db.Clientes
    .filter((c) => !estado || c.Estado === estado)
    .filter((c) => !q || [c.Nombre, c.Empresa, c.Email, c.Telefono].join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.Nombre.localeCompare(b.Nombre));
  $('tablaClientes').innerHTML = lista.map((c) => `
    <tr class="border-t border-slate-100 hover:bg-slate-50">
      <td class="td"><p class="font-semibold">${esc(c.Nombre)}</p><p class="text-slate-500">${esc(c.Empresa)}</p></td>
      <td class="td"><p>${esc(c.Email)}</p><p class="text-slate-500">${esc(c.Telefono)}</p></td>
      <td class="td">${badge(c.Estado)}</td>
      <td class="td whitespace-nowrap">${esc(fecha(c.FechaRegistro))}</td>
      <td class="td max-w-xs truncate" title="${esc(c.Notas)}">${esc(c.Notas)}</td>
      <td class="td text-right whitespace-nowrap">${botones('Clientes', c.ID)}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="td text-center text-slate-400">No hay clientes que mostrar.</td></tr>';
  iconos();
}

function pintarVentas() {
  const abiertas = db.Ventas.filter((v) => v.Etapa !== 'Ganado' && v.Etapa !== 'Perdido');
  $('totalPipeline').textContent = `Pipeline abierto: ${dinero(suma(abiertas))}`;
  $('kanban').innerHTML = ETAPAS.map((etapa) => {
    const ventas = db.Ventas.filter((v) => v.Etapa === etapa);
    return `<div class="columna" data-etapa="${etapa}">
      <div class="flex justify-between text-sm font-semibold"><span>${etapa} (${ventas.length})</span><span>${esc(dinero(suma(ventas)))}</span></div>
      ${ventas.map((v) => `
        <article class="tarjeta" draggable="true" data-venta="${esc(v.ID)}">
          <p class="font-semibold text-sm">${esc(v.TituloOportunidad)}</p>
          <p class="text-xs text-slate-500">${esc(nombreCliente(v.ClienteID))}</p>
          <p class="font-bold text-indigo-600 mt-1">${esc(dinero(v.Monto))}</p>
          <p class="text-xs text-slate-500">Cierre: ${esc(fecha(v.FechaCierreEstimada))}</p>
          <select class="input mt-2 !py-1 !text-xs" data-etapa-de="${esc(v.ID)}" aria-label="Cambiar etapa">
            ${ETAPAS.map((e) => `<option ${e === v.Etapa ? 'selected' : ''}>${e}</option>`).join('')}
          </select>
          <div class="flex justify-end mt-1">${botones('Ventas', v.ID)}</div>
        </article>`).join('')}
    </div>`;
  }).join('');
}

function pintarReuniones() {
  const filtro = $('filtroReunion').value;
  const lista = db.Reuniones
    .filter((r) => !filtro || r.Estado === filtro)
    .sort((a, b) => a.FechaHora.localeCompare(b.FechaHora));
  $('listaReuniones').innerHTML = lista.map((r) => `
    <article class="card">
      <div class="flex flex-wrap items-start gap-3">
        <div class="flex-1 min-w-[14rem]">
          <p class="text-sm font-semibold text-indigo-600">${esc(fechaHora(r.FechaHora))}</p>
          <p class="font-semibold">${esc(r.Tema)} ${badge(r.Estado)}</p>
          <p class="text-sm text-slate-500">${esc(nombreCliente(r.ClienteID))}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${enlaceSeguro(r.EnlaceMeet) ? `<a class="btn-primary" href="${esc(r.EnlaceMeet)}" target="_blank" rel="noopener noreferrer"><i data-lucide="video"></i> Unirse</a>` : ''}
          ${r.Estado === 'Pendiente' ? `<button class="btn-secondary" data-accion="realizada" data-id="${esc(r.ID)}"><i data-lucide="check"></i> Realizada</button>` : ''}
          ${botones('Reuniones', r.ID)}
        </div>
      </div>
      <label class="label mt-3">Notas y acuerdos</label>
      <textarea class="input" rows="2" maxlength="5000" data-acuerdos="${esc(r.ID)}">${esc(r.Acuerdos)}</textarea>
      <button class="btn-secondary mt-2" data-accion="acuerdos" data-id="${esc(r.ID)}">Guardar notas</button>
    </article>`).join('') || '<p class="text-sm text-slate-400">No hay reuniones en este filtro.</p>';
}

function pintarTareas() {
  const orden = { Alta: 0, Media: 1, Baja: 2 };
  const lista = [...db.Tareas].sort((a, b) =>
    a.Completada - b.Completada ||
    orden[a.Prioridad] - orden[b.Prioridad] ||
    (a.FechaLimite || '9999').localeCompare(b.FechaLimite || '9999'));
  $('listaTareas').innerHTML = lista.map((t) => `
    <li class="card !p-3 flex items-center gap-3">
      <input type="checkbox" class="w-5 h-5" data-tarea="${esc(t.ID)}" ${t.Completada ? 'checked' : ''} aria-label="Completada">
      <div class="flex-1">
        <p class="${t.Completada ? 'line-through text-slate-400' : ''}">${esc(t.Descripcion)}</p>
        <p class="text-xs text-slate-500">Límite: ${esc(fecha(t.FechaLimite))}</p>
      </div>
      ${badge(t.Prioridad)}
      ${botones('Tareas', t.ID)}
    </li>`).join('') || vacio('Aún no hay tareas.');
}

// ---------- Navegación y modal ----------
function navegar(destino) {
  vista = destino;
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('hidden', s.id !== `view-${destino}`));
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('activo', b.dataset.view === destino));
  $('titulo').textContent = VISTAS[destino].titulo;
  $('btnNuevoTexto').textContent = `Nuevo ${FORMULARIOS[VISTAS[destino].nuevo].singular}`.replace(/Nuevo (venta|reunión|tarea)/, 'Nueva $1');
  menu(false);
  if (destino === 'resumen' && grafico) grafico.resize();
}

function menu(abierto) {
  $('sidebar').classList.toggle('-translate-x-full', !abierto);
  $('overlay').classList.toggle('hidden', !abierto);
}

function campoHTML(campo, valor) {
  const etiqueta = campo.l || campo.n;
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
  const ancho = campo.t === 'textarea' ? 'sm:col-span-2' : '';
  return `<div class="${ancho}"><label class="label" for="f_${campo.n}">${etiqueta}${campo.req ? ' *' : ''}</label>${control}</div>`;
}

function abrirModal(hoja, id) {
  const def = FORMULARIOS[hoja];
  const registro = id ? db[hoja].find((r) => r.ID === id) : null;
  if (!registro && def.campos.some((c) => c.t === 'cliente') && !db.Clientes.length) {
    avisar('Primero registra un cliente.', true);
    return;
  }
  editando = { hoja, id: id || nuevoId(def.prefijo), esNuevo: !id };
  $('modalTitulo').textContent = `${id ? 'Editar' : 'Agregar'} ${def.singular}`;
  $('modalError').textContent = '';
  $('modalCampos').innerHTML = def.campos.map((c) => {
    const inicial = registro ? registro[c.n] : c.n === 'FechaRegistro' ? hoy() : c.def || '';
    return campoHTML(c, inicial);
  }).join('');
  $('modal').showModal();
}

// ---------- Eventos ----------
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').textContent = '';
  cargando(true);
  try {
    const sesion = await api({ action: 'login', clave: $('clave').value });
    sessionStorage.setItem('crm_token', sesion.token);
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

document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => navegar(b.dataset.view)));
$('btnMenu').addEventListener('click', () => menu(true));
$('overlay').addEventListener('click', () => menu(false));
$('btnRefrescar').addEventListener('click', cargarDatos);
$('btnNuevo').addEventListener('click', () => abrirModal(VISTAS[vista].nuevo));
$('btnCancelar').addEventListener('click', () => $('modal').close());
$('spinner').addEventListener('cancel', (e) => e.preventDefault());
$('buscar').addEventListener('input', pintarClientes);
$('filtroEstado').addEventListener('change', pintarClientes);
$('filtroReunion').addEventListener('change', () => { pintarReuniones(); iconos(); });

$('modalForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { hoja, id, esNuevo } = editando;
  const data = Object.fromEntries(new FormData(e.target));
  if (esNuevo) data.ID = id;
  if ('Monto' in data) data.Monto = Number(data.Monto || 0);
  const ok = await guardar(hoja, esNuevo ? 'create' : 'update', id, data);
  if (ok) $('modal').close();
  else $('modalError').textContent = 'No se pudo guardar. Tus datos siguen aquí para reintentar.';
});

let pendienteRapida = null; // conserva el ID si hay que reintentar
$('tareaRapida').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  pendienteRapida = pendienteRapida || nuevoId('TAR');
  data.ID = pendienteRapida;
  if (await guardar('Tareas', 'create', data.ID, data)) {
    pendienteRapida = null;
    form.reset();
  }
});

document.addEventListener('click', (e) => {
  const boton = e.target.closest('[data-accion]');
  if (!boton) return;
  const { accion, hoja, id } = boton.dataset;
  if (accion === 'editar') abrirModal(hoja, id);
  if (accion === 'eliminar') {
    const extra = hoja === 'Clientes' ? '\nSus ventas y reuniones se conservarán como "Cliente eliminado".' : '';
    if (confirm('¿Eliminar este registro de forma permanente?' + extra)) guardar(hoja, 'delete', id);
  }
  if (accion === 'realizada' || accion === 'acuerdos') {
    const data = { Acuerdos: document.querySelector(`[data-acuerdos="${CSS.escape(id)}"]`).value };
    if (accion === 'realizada') data.Estado = 'Realizada';
    guardar('Reuniones', 'update', id, data);
  }
});

document.addEventListener('change', (e) => {
  const { tarea, etapaDe } = e.target.dataset;
  if (tarea) guardar('Tareas', 'update', tarea, { Completada: e.target.checked });
  if (etapaDe) guardar('Ventas', 'update', etapaDe, { Etapa: e.target.value });
});

// Arrastrar y soltar en el Kanban
const kanban = $('kanban');
kanban.addEventListener('dragstart', (e) => {
  const tarjeta = e.target.closest('[data-venta]');
  if (tarjeta) e.dataTransfer.setData('text/plain', tarjeta.dataset.venta);
});
kanban.addEventListener('dragover', (e) => {
  const columna = e.target.closest('[data-etapa]');
  if (!columna) return;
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
  if (!columna) return;
  columna.classList.remove('sobre');
  const venta = db.Ventas.find((v) => v.ID === e.dataTransfer.getData('text/plain'));
  if (venta && venta.Etapa !== columna.dataset.etapa) {
    guardar('Ventas', 'update', venta.ID, { Etapa: columna.dataset.etapa });
  }
});

// ---------- Inicio ----------
iconos();
if (!URL_DEL_APPS_SCRIPT.startsWith('https://')) {
  bloquear('Falta configurar URL_DEL_APPS_SCRIPT en app.js');
} else if (token()) {
  abrirApp();
} else {
  bloquear();
}
