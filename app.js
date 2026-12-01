'use strict';

const STORAGE_KEY = 'koty-demo-v1';
const labels = {
  pending: 'Por revisar',
  identify: 'Por identificar',
  returned: 'Por corregir',
  reviewed: 'Revisada',
  ready: 'Lista para cotizar',
  quote: 'Borrador de cotización',
  closed: 'Cotización cerrada',
  addition: 'Ampliación pendiente',
};
const measureTypes = { description: 'Descripción', measure: 'Medida', quantity: 'Cantidad', unit: 'Unidad de pedido', reference: 'Referencia (opcional)' };
const numberFormat = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 20 });
const moneyFormat = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('es-PE', { day: 'numeric', month: 'short', year: 'numeric' });
const tokenIgnore = new Set(['de', 'para', 'el', 'la', 'los', 'especial']);

const view = document.querySelector('#view');
const nav = document.querySelector('#navegacion');
const status = document.querySelector('#status');
const feedback = { supervisor: '', jean: '' };
const ui = { query: '', attempted: false, correctionAttempted: false, returning: '', reviewQuery: {}, expandedReviewGroups: new Set(), activeCorrection: '', filter: '', draftMessage: '' };

function emptyDraft() {
  return { projectId: '', lines: [], sourceText: '', extractedText: '' };
}

function initialState() {
  return {
    drafts: { supervisor: emptyDraft(), jean: emptyDraft() },
    requests: [],
    variants: [],
    suppliers: [],
    corrections: {},
    screen: { role: 'supervisor', page: 'new', requestId: '' },
  };
}

function loadState() {
  const defaults = initialState();
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? { ...defaults, ...JSON.parse(stored) } : defaults;
  } catch {
    return defaults;
  }
}

const state = loadState();

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    status.textContent = 'El navegador bloqueó el guardado local. Los cambios se conservan mientras esta página siga abierta.';
    document.body.classList.add('storage-blocked');
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function normalize(value) {
  return value.toLowerCase()
    .replaceAll('¾', '3/4').replaceAll('½', '1/2').replaceAll('¼', '1/4')
    .replace(/[″”]/g, '"').replaceAll('×', 'x')
    .normalize('NFD').replace(/\p{Diacritic}/gu, '').trim();
}

function parseNumber(value) {
  const text = String(value).trim();
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(text)) return NaN;
  const result = Number(text.replace(',', '.'));
  return Number.isFinite(result) ? result : NaN;
}

function money(cents) {
  return 'S/ ' + moneyFormat.format(cents / 100);
}

function quantityText(line) {
  return numberFormat.format(parseNumber(line.quantity)) + ' ' + line.unit;
}

function allMaterials() {
  return [...CATALOGO, ...state.variants];
}

function materialByCode(code) {
  return allMaterials().find(material => material.code === code);
}

function searchMaterials(query) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return allMaterials().filter(material => {
    const text = normalize([material.code, material.name, material.measure, material.spec].join(' '));
    return words.every(word => text.includes(word));
  });
}

function matchMaterials(line) {
  if (line.candidates.length) return line.candidates.map(materialByCode).filter(Boolean);
  const words = normalize(line.description).split(/[^a-z]+/).filter(word => word.length > 2 && !tokenIgnore.has(word));
  if (!words.length) return [];
  return allMaterials().map(material => ({
    material,
    score: words.filter(word => normalize(material.name).includes(word)).length,
  })).filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(match => match.material);
}

function measureKey(measure) {
  const withMixedFractions = measure.replace(/(\d)(?=[¼½¾])/g, '$1 ');
  return normalize(withMixedFractions)
    .replace(/\s+(?:pulg(?:adas?)?\.?|in)$/u, '"')
    .replace(/\s+/g, ' ')
    .replace(/(?<!\d) | (?!\d)/g, '');
}

function canLink(line, material) {
  return (!material.measure || measureKey(material.measure) === measureKey(line.measure))
    && material.unit === line.unit;
}

function materialKey(line) {
  const measure = measureKey(line.measure);
  const name = normalize(line.description).replace(/\s+/g, ' ');
  if (!measure || !line.unit || (!line.code && !name)) return '';
  return JSON.stringify([line.code ? 'code' : 'name', line.code || name, measure, line.unit]);
}

function codedMaterialGroups(lines) {
  const groups = new Map();
  for (const line of lines) {
    const key = (line.code && materialKey(line)) || line.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  }
  return groups;
}

function newLine(fields = {}) {
  return {
    id: crypto.randomUUID(),
    code: '',
    description: '',
    measure: '',
    quantity: '',
    unit: '',
    reference: '',
    candidates: [],
    review: 'pending',
    reason: '',
    ...fields,
  };
}

function withMaterial(line, material) {
  return {
    ...line,
    code: material.code,
    description: material.name,
    measure: material.measure || (line.code === material.code ? line.measure : ''),
    unit: material.unit,
    candidates: [],
  };
}

function lineErrors(line) {
  return {
    description: line.description.trim() ? '' : 'Ingresa la descripción del material.',
    measure: line.measure.trim() ? '' : 'Ingresa la medida o presentación.',
    quantity: parseNumber(line.quantity) > 0 ? '' : 'Ingresa una cantidad mayor que cero.',
    unit: UNIDADES.includes(line.unit) ? '' : 'Selecciona la unidad de pedido.',
  };
}

function cleanLine(line) {
  return {
    ...line,
    description: line.description.trim(),
    measure: line.measure.trim(),
    quantity: line.quantity.trim().replace(',', '.'),
    reference: line.reference.trim(),
    review: 'pending',
    reason: '',
  };
}

function requestStatus(request) {
  if (request.lines.some(line => line.review === 'returned')) return 'returned';
  if (hasQuoteAdditions(request)) return 'addition';
  if (request.quoteClosedAt) return 'closed';
  if (!allLinesReviewed(request)) return 'pending';
  return request.quote ? 'quote' : 'ready';
}

function hasQuoteAdditions(request) {
  return Boolean(request.quote && request.lines.some(line => !request.quote[line.id]));
}

function allLinesReviewed(request) {
  return request.lines.every(line => line.review === 'reviewed');
}

function canConfirmLine(line) {
  return line.review === 'pending' && Boolean(line.code);
}

function canReturnLine(request, line) {
  return (line.review === 'pending' || line.review === 'reviewed')
    && (!request.quoteClosedAt || !request.quote?.[line.id]);
}

function selectedRequest() {
  return state.requests.find(request => request.id === state.screen.requestId);
}

function currentDraft() {
  if (state.screen.page === 'addition') return selectedRequest()?.additionDraft;
  return state.drafts[state.screen.role];
}

function obra(id) {
  return OBRAS.find(project => project.id === id);
}

function itemCount(count) {
  return count + (count === 1 ? ' material' : ' materiales');
}

function badge(key) {
  return `<span class="badge badge--${key}">${labels[key]}</span>`;
}

function projectOptions(value, placeholder) {
  return `<option value="">${placeholder}</option>` + OBRAS.map(project => `
    <option value="${project.id}"${project.id === value ? ' selected' : ''}>${project.name}</option>`).join('');
}

function announce(message) {
  status.textContent = message;
}

function hero(title, description, side = '') {
  return `<header class="hero">
    <div><h1 tabindex="-1">${title}</h1><p>${description}</p></div>
    ${side}
  </header>`;
}

function render(focus) {
  const { role, page } = state.screen;
  document.querySelectorAll('[data-action="role"]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.role === role));
  });

  const tabs = role === 'supervisor'
    ? [['new', 'Nuevo pedido', '+'], ['history', 'Mis pedidos', '≡']]
    : [['inbox', 'Bandeja', '≡'], ['whatsapp', 'Pegar WhatsApp', '↳'], ['suppliers', 'Proveedores', '◫']];
  const active = ({ 'supervisor-detail': 'history', addition: 'history', 'jean-detail': 'inbox', quote: 'inbox' })[page] || page;
  nav.dataset.role = role;
  nav.innerHTML = tabs.map(([id, name, icon]) => `
    <button type="button" class="rail-link" data-action="page" data-page="${id}" ${id === active ? 'aria-current="page"' : ''}>
      <span class="rail-icon" aria-hidden="true">${icon}</span>${name}
    </button>`).join('');

  const request = selectedRequest();
  if (page === 'new' || page === 'whatsapp') view.innerHTML = renderDraft(page === 'whatsapp');
  else if (page === 'suppliers' && role === 'jean') view.innerHTML = renderSuppliers();
  else if (page === 'addition' && role === 'supervisor' && request?.additionDraft) view.innerHTML = renderDraft(false, request);
  else if (page === 'quote' && request?.quote && (request.quoteClosedAt || requestStatus(request) === 'quote')) view.innerHTML = renderQuote(request);
  else if ((page === 'supervisor-detail' || page === 'jean-detail') && request) view.innerHTML = renderRequest(request, role === 'jean');
  else view.innerHTML = renderInbox(role === 'jean');

  if (page === 'quote') updateQuote();
  if (focus) view.querySelector(focus)?.focus();
}

function callout(message, type = 'success') {
  if (!message) return '';
  return `<p class="callout callout--${type}">${escapeHtml(message)}</p>`;
}

function lookup(query, correction = false) {
  return `<div class="lookup">
    <label for="material-search">Buscar material</label>
    <div class="search-control">
      <span class="search-icon" aria-hidden="true"></span>
      <input type="search" id="material-search" data-field="search" value="${escapeHtml(query)}" placeholder="Ej. Conduit EMT o CAN-001" autocomplete="off" aria-controls="search-results">
    </div>
    <div id="search-results" class="search-results"${correction ? ' data-correction="true"' : ''}>${lookupResults(query, correction)}</div>
  </div>`;
}

function lookupResults(query, correction) {
  if (!query.trim()) return '';
  const results = searchMaterials(query);
  if (!results.length) return '<p class="muted search-empty">No hay coincidencias. Prueba otro nombre o código.</p>';
  return results.map(material => materialOption(material, correction ? 'correction-material' : 'add-material')).join('');
}

function materialOption(material, action, lineId = '', disabled = false) {
  return `<div class="material-option">
    <div>
      <span class="material-code">${escapeHtml(material.code)}</span>
      <strong>${escapeHtml(material.name)}</strong>
      <small>${escapeHtml(material.measure || 'Medida por completar')} · ${escapeHtml(material.unit)}${disabled ? ' · Medida o unidad distinta' : ''}</small>
    </div>
    <button type="button" class="button small secondary" data-action="${action}" data-code="${escapeHtml(material.code)}" data-id="${lineId}"
      aria-label="${action === 'link-material' ? 'Vincular' : 'Elegir'} ${escapeHtml(material.code)}"${disabled ? ' disabled' : ''}>${action === 'link-material' ? 'Vincular' : 'Elegir'}</button>
  </div>`;
}

function draftField(line, field, error, readOnly = false) {
  const id = line.id + '-' + field;
  const value = escapeHtml(line[field]);
  const label = measureTypes[field];
  const required = field !== 'reference';
  const attributes = `id="${id}" data-field="${field}"${required ? ' required' : ''}${readOnly ? ' readonly' : ''} aria-invalid="${Boolean(error)}" aria-describedby="${id}-error"`;
  const placeholders = { description: 'Nombre del material', measure: 'Ej. ¾″ o envase de 500 g', quantity: 'Ej. 10 o 20,5', reference: 'Enlace o nota' };
  const control = field === 'unit' && !readOnly
    ? `<select ${attributes}><option value="">Seleccionar</option>${UNIDADES.map(unit => `<option${unit === line.unit ? ' selected' : ''}>${unit}</option>`).join('')}</select>`
    : `<input ${attributes} value="${value}" placeholder="${placeholders[field] || ''}"${field === 'quantity' ? ' inputmode="decimal"' : ''} autocomplete="off">`;
  return `<div class="field field--${field}">
    <label for="${id}"${required ? ' class="required"' : ''}>${label}</label>
    ${control}
    <span class="field-error" id="${id}-error">${error || ''}</span>
  </div>`;
}

function renderDraftLine(line, index, { editable = false, attempted = false, correction = false, whatsapp = false } = {}) {
  const material = materialByCode(line.code);
  const locked = Boolean(material && !editable);
  const errors = attempted || whatsapp ? lineErrors(line) : {};
  const candidates = line.candidates.map(materialByCode).filter(Boolean);
  return `<article class="draft-line" data-line="${line.id}"${correction ? ' data-correction="true"' : ''}>
    <div class="line-head">
      <div><span class="material-code" data-line-code>${escapeHtml(line.code || 'Producto nuevo')}</span>
      <h3 data-line-title>${escapeHtml(line.description || 'Material sin identificar')}</h3>
      <p class="muted" data-line-spec${material?.spec ? '' : ' hidden'}>${escapeHtml(material?.spec)}</p></div>
      ${correction ? '' : `<button type="button" class="button quiet small" data-action="remove-line" data-id="${line.id}" aria-label="Quitar línea ${index + 1}">Quitar</button>`}
    </div>
    <div class="line-fields">
      ${locked ? '' : draftField(line, 'description', errors.description)}
      ${draftField(line, 'measure', errors.measure, locked && Boolean(material.measure))}
      ${draftField(line, 'quantity', errors.quantity)}
      ${draftField(line, 'unit', errors.unit, locked)}
      ${locked && !correction ? '' : draftField(line, 'reference', '')}
    </div>
    ${candidates.length ? `<div class="candidates"><h4>Variantes posibles</h4>
      ${candidates.map(item => materialOption(item, correction ? 'correction-material' : 'draft-match', line.id)).join('')}
    </div>` : ''}
  </article>`;
}

function duplicateNotice(draft, additionRequest) {
  const keys = new Set((additionRequest?.lines ?? []).map(materialKey));
  const repeated = new Map();
  for (const line of draft.lines) {
    const key = materialKey(line);
    if (!key) continue;
    if (keys.has(key)) repeated.set(key, line.code ? line.code + ' (' + line.measure + ')' : line.description);
    keys.add(key);
  }
  if (!repeated.size) return '';
  return callout('Posible duplicado. Revisa ' + [...repeated.values()].join(', ') + '. Puedes enviarlo de todos modos.', 'warning');
}

function renderDraft(whatsapp, additionRequest = null) {
  const draft = currentDraft();
  const role = state.screen.role;
  const title = whatsapp ? 'Pegar WhatsApp' : 'Nuevo pedido';
  const description = whatsapp ? 'Revisa las líneas propuestas antes de registrar el requerimiento.' : 'Prepara la lista de materiales para que Jean pueda cotizarla.';
  const side = whatsapp ? '<span class="source-badge">Extracción simulada</span>'
    : `<div class="identity"><span class="avatar" aria-hidden="true">MR</span><div><strong>${SUPERVISOR}</strong><small>Supervisor de obra</small></div></div>`;
  const header = additionRequest
    ? `<div class="detail-top"><button type="button" class="button text-button" data-action="open-request" data-id="${additionRequest.id}">Volver al pedido</button></div>`
      + hero('Agregar materiales', 'Pedido ' + additionRequest.id + ' · ' + obra(additionRequest.projectId).name)
    : hero(title, description, side);
  const submitLabel = additionRequest ? 'Enviar ampliación' : (whatsapp ? 'Registrar requerimiento' : 'Enviar pedido');
  const invalidProject = ui.attempted && !draft.projectId;
  const sourceChanged = draft.lines.length && draft.extractedText && draft.extractedText !== draft.sourceText.trim();
  return header
    + callout(feedback[role])
    + `<form id="order-form" novalidate>
      ${additionRequest ? '' : `<section class="panel project-panel" aria-labelledby="project-title">
        <div><h2 id="project-title">Obra</h2><p>Selecciona el destino del pedido.</p></div>
        <div class="field project-field">
          <label for="project" class="required">Obra del pedido</label>
          <select id="project" data-field="project" aria-invalid="${Boolean(invalidProject)}" aria-describedby="project-error" required>${projectOptions(draft.projectId, 'Seleccionar obra')}</select>
          <span id="project-error" class="field-error">${invalidProject ? 'Selecciona la obra del pedido.' : ''}</span>
        </div>
      </section>`}
      ${whatsapp ? `<section class="panel source-panel" aria-labelledby="source-title">
        <div class="panel-header"><div><h2 id="source-title">Mensaje de origen</h2><p>La simulación reconoce los dos ejemplos. También puedes capturar otro mensaje manualmente.</p></div></div>
        <div class="source-actions">
          <button type="button" class="button secondary small" data-action="example" data-example="completo">Ejemplo completo</button>
          <button type="button" class="button secondary small" data-action="example" data-example="ambiguo">Ejemplo ambiguo</button>
        </div>
        <label for="source-message">Mensaje de WhatsApp</label>
        <textarea id="source-message" data-field="message" placeholder="Pega el mensaje aquí" rows="3" required>${escapeHtml(draft.sourceText)}</textarea>
        <div class="source-actions">
          <button type="button" class="button secondary" data-action="extract">Extraer líneas</button>
          <button type="button" class="button quiet" data-action="manual">Agregar línea manual</button>
        </div>
        <div id="source-feedback">${callout(ui.draftMessage || (sourceChanged ? 'El mensaje cambió. Revisa que las líneas correspondan al texto actualizado.' : ''), 'info')}</div>
      </section>` : ''}
      <section class="panel materials-panel" aria-labelledby="materials-title">
        <div class="panel-header">
          <div><h2 id="materials-title">Materiales <span class="count-pill" aria-label="${itemCount(draft.lines.length)}">${draft.lines.length}</span></h2>
          <p>Completa la medida y la cantidad de cada línea.</p></div>
          ${whatsapp ? '' : '<button type="button" class="button secondary" data-action="add-new"><span aria-hidden="true">+</span> Agregar producto nuevo</button>'}
        </div>
        ${whatsapp ? '' : lookup(ui.query)}
        ${whatsapp ? '' : `<div id="duplicate-notice" role="status">${duplicateNotice(draft, additionRequest)}</div>`}
        <div class="draft-lines">
          ${draft.lines.length ? draft.lines.map((line, index) => renderDraftLine(line, index, { editable: whatsapp, attempted: ui.attempted, whatsapp })).join('')
            : `<div class="empty empty--draft"><span class="empty-icon" aria-hidden="true">≡</span><strong>Aún no hay materiales</strong>
              <p>${whatsapp ? 'Extrae el mensaje o agrega una línea manual.' : 'Busca en el catálogo o agrega un producto nuevo.'}</p></div>`}
        </div>
        ${whatsapp && draft.lines.length ? `<div class="source-actions">
          <button type="button" class="button secondary small" data-action="clarify">Preparar aclaración</button>
        </div>
        <div id="clarification-box" hidden>
          <label for="clarification">Consulta para el solicitante</label>
          <textarea id="clarification" rows="4" readonly></textarea>
        </div>` : ''}
      </section>
      <div class="submit-bar">
        <div>${ui.attempted ? `<p class="submit-error">${draft.lines.length ? 'Completa los datos señalados para continuar.' : 'Agrega al menos un material.'}</p>` : ''}
          <p><strong>${itemCount(draft.lines.length)}</strong><span class="submit-separator">·</span>Borrador guardado en este navegador</p>
        </div>
        <button type="submit" class="button primary">${submitLabel}</button>
      </div>
    </form>`;
}

function renderInbox(isJean) {
  const title = isJean ? 'Bandeja de requerimientos' : 'Mis pedidos';
  const description = isJean ? 'Revisa los materiales recibidos y prepara las cotizaciones por obra.' : 'Consulta tus envíos y atiende las líneas que Jean devuelve.';
  const action = isJean ? 'Pegar WhatsApp' : 'Nuevo pedido';
  const target = isJean ? 'whatsapp' : 'new';
  const visible = isJean ? state.requests : state.requests.filter(request => request.requester === SUPERVISOR);
  const filtered = visible.filter(request => !ui.filter || request.projectId === ui.filter);
  return hero(title, description, `<button type="button" class="button secondary" data-action="page" data-page="${target}">${action}</button>`)
    + callout(feedback[state.screen.role])
    + `<section class="panel inbox" aria-labelledby="inbox-title">
      <div class="panel-header">
        <div><h2 id="inbox-title">Requerimientos</h2><p>${filtered.length} ${filtered.length === 1 ? 'requerimiento' : 'requerimientos'}</p></div>
        <div class="field filter-field"><label for="project-filter">Filtrar por obra</label>
          <select id="project-filter" data-field="filter">${projectOptions(ui.filter, 'Todas las obras')}</select></div>
      </div>
      ${filtered.length ? `<div class="request-list">${filtered.map(requestCard).join('')}</div>` : `
        <div class="empty"><span class="empty-icon" aria-hidden="true">≡</span><strong>Sin requerimientos ${ui.filter ? 'para esta obra' : 'todavía'}</strong>
        <p>${ui.filter ? 'Cambia el filtro para ver más solicitudes.' : 'Los pedidos aparecerán aquí después de enviarlos.'}</p></div>`}
    </section>`;
}

function requestCard(request) {
  return `<button type="button" class="request-card" data-action="open-request" data-id="${request.id}">
    <span class="request-main"><span class="material-code">${request.id}</span><strong>${obra(request.projectId).name}</strong></span>
    <span class="request-meta">${itemCount(request.lines.length)} · ${dateFormat.format(new Date(request.createdAt))}</span>
    ${badge(requestStatus(request))}
  </button>`;
}

function requestHeader(request, title, isJean, statusKey = requestStatus(request), lineCount = request.lines.length) {
  const project = obra(request.projectId);
  return `<div class="detail-top">
      <button type="button" class="button text-button" data-action="page" data-page="${isJean ? 'inbox' : 'history'}">${isJean ? 'Volver a la bandeja' : 'Volver a mis pedidos'}</button>
    </div>`
    + hero(title, project.name + ' · ' + project.location, badge(statusKey))
    + `<div class="request-context">
      <span><small>Solicitante</small><strong>${escapeHtml(request.requester)}</strong></span>
      <span><small>Origen</small><strong>${request.origin === 'supervisor' ? 'Portal del supervisor' : 'WhatsApp · pegado manual'}</strong></span>
      <span><small>Recibido</small><strong>${dateFormat.format(new Date(request.createdAt))}</strong></span>
      <span><small>Materiales</small><strong>${lineCount}</strong></span>
    </div>`;
}

function renderRequest(request, isJean) {
  const reviewed = request.lines.filter(line => line.review === 'reviewed').length;
  const ready = reviewed === request.lines.length;
  const additions = hasQuoteAdditions(request);
  const additionNotice = ready
    ? 'Los materiales agregados están revisados y listos para incorporarse a la cotización.'
    : 'El supervisor agregó materiales. Revísalos para incorporarlos a la cotización.';
  const title = 'Pedido ' + request.id;
  const materials = isJean
    ? [...codedMaterialGroups(request.lines).values()].map(group => group.length > 1
      ? renderReviewGroup(request, group)
      : renderReviewLine(request, group[0], true))
    : request.lines.map(line => renderReviewLine(request, line, false));
  return requestHeader(request, title, isJean)
    + callout(feedback[state.screen.role])
    + (isJean && additions ? callout(additionNotice, 'info') : '')
    + (request.source ? `<section class="panel source-context"><h2>Mensaje de origen</h2><blockquote>${escapeHtml(request.source)}</blockquote></section>` : '')
    + `<section class="panel review-panel" aria-labelledby="review-title">
      <div class="panel-header"><div><h2 id="review-title" tabindex="-1">Materiales del pedido</h2>
        <p>${reviewed} de ${request.lines.length} revisados</p></div>
        ${isJean ? requestReviewActions(request, ready, additions) : (request.quote
          ? '<button type="button" class="button primary" data-action="start-addition">Agregar materiales</button>'
          : '')}
      </div>
      <div class="review-list">${materials.join('')}</div>
    </section>`;
}

function requestReviewActions(request, ready, additions) {
  const needsIdentification = request.lines.some(line => line.review === 'pending' && !line.code);
  const confirmLabel = needsIdentification ? 'Confirmar pendientes con código' : 'Confirmar todas las pendientes';
  const quoteActions = request.quoteClosedAt
    ? `<button type="button" class="button secondary" data-action="view-closed-quote">Ver cotización cerrada</button>
      ${additions ? reopenQuoteButton(ready) : ''}`
    : `<button type="button" class="button primary" data-action="open-quote" ${ready ? '' : 'disabled'}>Abrir cotización</button>`;
  return `<div class="header-actions">
    ${request.lines.some(canConfirmLine) ? `<button type="button" class="button secondary" data-action="confirm-all">${confirmLabel}</button>` : ''}
    ${quoteActions}
  </div>`;
}

function reopenQuoteButton(ready) {
  return `<button type="button" class="button primary" data-action="reopen-quote" ${ready ? '' : 'disabled'}>Reabrir cotización</button>`;
}

function renderReviewGroup(request, group) {
  const first = group[0];
  const key = materialKey(first);
  const pending = group.filter(canConfirmLine).length;
  const reviewed = group.filter(line => line.review === 'reviewed').length;
  const groupStatus = group.some(line => line.review === 'returned') ? 'returned' : (pending ? 'pending' : 'reviewed');
  const open = ui.expandedReviewGroups.has(key) || group.some(line => line.id === ui.returning);
  const total = quantityText({ ...first, quantity: combinedQuantity(group) });
  return `<article class="review-group" data-group-anchor="${first.id}">
    <div class="line-head">
      <div><span class="material-code">${escapeHtml(first.code)}</span><h3>${escapeHtml(first.description)}</h3></div>
      ${badge(groupStatus)}
    </div>
    <dl class="line-data">
      <div><dt>Medida</dt><dd>${escapeHtml(first.measure)}</dd></div>
      <div><dt>Cantidad total pedida</dt><dd>${escapeHtml(total)}</dd></div>
      <div><dt>Líneas revisadas</dt><dd>${reviewed} de ${group.length}</dd></div>
    </dl>
    ${pending ? `<div class="line-actions"><button type="button" class="button secondary" data-action="confirm-group" data-id="${first.id}">
      Confirmar ${pending} ${pending === 1 ? 'línea' : 'líneas'}</button></div>` : ''}
    <details class="review-details" data-review-group="${escapeHtml(key)}"${open ? ' open' : ''}>
      <summary>Detalle de ${group.length} líneas</summary>
      <div class="review-list">${group.map(line => renderReviewLine(request, line, true, true)).join('')}</div>
    </details>
  </article>`;
}

function renderReviewLine(request, line, isJean, grouped = false) {
  const stateKey = line.review === 'pending' && !line.code ? 'identify' : line.review;
  const canReview = isJean && line.review === 'pending';
  const canReturn = isJean && canReturnLine(request, line);
  const matches = canReview && !line.code ? matchMaterials(line) : [];
  const correction = state.corrections[line.id];
  const correctionOpen = !isJean && line.review === 'returned' && ui.activeCorrection === line.id;
  return `<article class="review-line">
    <div class="line-head"><div>
      ${grouped ? `<p class="review-position">Línea ${request.lines.indexOf(line) + 1}</p>` : ''}
      <span class="material-code">${escapeHtml(line.code || 'Sin código')}</span><h3>${escapeHtml(line.description)}</h3>
    </div>${badge(stateKey)}</div>
    <dl class="line-data">
      <div><dt>Medida</dt><dd>${escapeHtml(line.measure)}</dd></div>
      <div><dt>Cantidad pedida</dt><dd>${escapeHtml(quantityText(line))}</dd></div>
      ${line.reference ? `<div class="line-reference"><dt>Referencia</dt><dd>${escapeHtml(line.reference)}</dd></div>` : ''}
    </dl>
    ${line.reason ? callout('Motivo de devolución: ' + line.reason, 'warning') : ''}
    ${canReview && !line.code ? `<div class="candidates">
      <h4>Coincidencias del catálogo</h4>
      ${matches.length ? matches.map(material => materialOption(material, 'link-material', line.id, !canLink(line, material))).join('')
        : '<p class="muted">Sin coincidencias sugeridas. Puedes buscar un código o crear una variante.</p>'}
      <label class="review-search-label">Buscar otro código o nombre
        <input type="search" data-field="review-search" data-id="${line.id}" placeholder="Nombre o código" autocomplete="off" value="${ui.reviewQuery.id === line.id ? escapeHtml(ui.reviewQuery.text) : ''}">
      </label>
      <div data-review-results="${line.id}">${ui.reviewQuery.id === line.id ? reviewSearchResults(line, ui.reviewQuery.text) : ''}</div>
    </div>` : ''}
    ${canReview || canReturn ? `<div class="line-actions">
      ${canReview ? `<button type="button" class="button secondary" data-action="${line.code ? 'confirm-line' : 'create-variant'}" data-id="${line.id}">${line.code ? 'Confirmar línea' : 'Crear variante'}</button>` : ''}
      ${canReturn ? `<button type="button" class="button quiet" data-action="return-line" data-id="${line.id}">Devolver línea</button>` : ''}
    </div>` : ''}
    ${canReturn && ui.returning === line.id ? `<form data-form="return" data-id="${line.id}" class="correction-form">
      <label for="return-reason">Motivo de devolución</label>
      <textarea id="return-reason" name="reason" rows="2" required></textarea>
      <p class="field-error" id="return-error"></p>
      <div class="line-actions"><button type="submit" class="button primary">Confirmar devolución</button>
      <button type="button" class="button quiet" data-action="cancel-return">Cancelar</button></div>
    </form>` : ''}
    ${!isJean && line.review === 'returned' ? (correctionOpen && correction ? `
      <form data-form="correction" data-id="${line.id}" class="correction-form" novalidate>
        <h4>Corrección del material</h4>
        ${lookup(ui.query, true)}
        ${renderDraftLine(correction, 0, { correction: true, attempted: ui.correctionAttempted })}
        <div class="line-actions"><button type="submit" class="button primary">Reenviar línea</button>
        <button type="button" class="button quiet" data-action="close-correction">Seguir después</button></div>
      </form>` : `<button type="button" class="button secondary" data-action="open-correction" data-id="${line.id}">Corregir línea</button>`) : ''}
  </article>`;
}

function reviewSearchResults(line, query) {
  if (!query.trim()) return '';
  const results = searchMaterials(query);
  return results.length
    ? results.map(material => materialOption(material, 'link-material', line.id, !canLink(line, material))).join('')
    : '<p class="muted search-empty">Sin coincidencias.</p>';
}

function priceInCents(value) {
  const amount = parseNumber(value);
  return amount >= 0 ? Math.round((amount + Number.EPSILON) * 100) : NaN;
}

function subtotal(quantity, unitPrice) {
  const result = parseNumber(quantity) * priceInCents(unitPrice);
  return Number.isFinite(result) ? Math.round(result + Number.EPSILON) : NaN;
}

function combinedQuantity(lines) {
  if (lines.length === 1) return lines[0].quantity;

  const parts = lines.map(line => line.quantity.replace(',', '.').split('.'));
  const places = Math.max(...parts.map(([, fraction = '']) => fraction.length));
  const scale = 10n ** BigInt(places);
  const scaled = parts.reduce((sum, [whole, fraction = '']) => {
    return sum + BigInt((whole || '0') + fraction.padEnd(places, '0'));
  }, 0n);
  const fraction = String(scaled % scale).padStart(places, '0').replace(/0+$/, '');
  return String(scaled / scale) + (fraction ? '.' + fraction : '');
}

function priceKey(price) {
  const cents = priceInCents(price);
  return Number.isFinite(cents) ? 'cents:' + cents : price.trim();
}

function quoteGrouping(request) {
  const lines = request.lines.filter(line => request.quote[line.id]);
  if (request.quoteClosedAt) {
    const byId = new Map(lines.map(line => [line.id, line]));
    const groups = request.closedQuoteGroups?.map(ids => ids.map(id => byId.get(id))) ?? lines.map(line => [line]);
    return { groups, conflicts: false };
  }

  const groupedById = new Map();
  let conflicts = false;
  for (const group of codedMaterialGroups(lines).values()) {
    if (group.length < 2) continue;
    const entries = group.map(line => request.quote[line.id]);
    const suppliers = new Set(entries.map(entry => supplierKey(entry.supplier)).filter(Boolean));
    const prices = new Set(entries.map(entry => priceKey(entry.price)).filter(Boolean));
    if (suppliers.size > 1 || prices.size > 1) {
      conflicts = true;
      continue;
    }
    for (const line of group) groupedById.set(line.id, group);
  }
  const groups = lines.flatMap(line => {
    const group = groupedById.get(line.id);
    if (!group) return [[line]];
    return group[0] === line ? [group] : [];
  });
  return { groups, conflicts };
}

function quoteGroupEntry(entries) {
  const supplierEntry = entries.find(entry => entry.supplier.trim()) ?? entries[0];
  const pricedEntry = entries.find(entry => entry.price.trim());
  return { ...supplierEntry, price: pricedEntry?.price ?? '' };
}

function refreshQuoteForCorrection(request, line, correction) {
  if (!request.quote?.[line.id] || materialKey(line) === materialKey(correction)) return;

  const group = quoteGrouping(request).groups.find(items => items.includes(line));
  const shared = quoteGroupEntry(group.map(item => request.quote[item.id]));
  for (const item of group) {
    if (item === line) continue;
    const entry = request.quote[item.id];
    entry.supplier ||= shared.supplier;
    entry.price ||= shared.price;
  }
  request.quote[line.id] = { supplier: '', price: '' };
}

function quoteMemberIds(row) {
  return row.dataset.quoteMembers.split(' ');
}

function renderQuote(request) {
  const closed = Boolean(request.quoteClosedAt);
  const additions = hasQuoteAdditions(request);
  const { groups, conflicts } = quoteGrouping(request);
  const ready = allLinesReviewed(request);
  const heading = closed ? 'Cotización cerrada' : 'Borrador de cotización';
  const description = closed
    ? 'Cerrada el ' + dateFormat.format(new Date(request.quoteClosedAt)) + ' · Solo lectura'
    : 'Elige un proveedor guardado o escribe otro. Ingresa el precio unitario de prueba por material.';
  return requestHeader(request, 'Cotización ' + request.id, true, closed ? 'closed' : 'quote', groups.length)
    + callout(feedback.jean)
    + `<section class="panel quote-panel" aria-labelledby="quote-title">
      <div class="panel-header">
        <div><h2 id="quote-title">${heading}</h2><p>${description}</p></div>
        <div class="header-actions">
          <button type="button" class="button secondary" data-action="open-request" data-id="${request.id}">Ver requerimiento</button>
          ${closed ? (additions ? reopenQuoteButton(ready) : '')
            : '<button type="button" class="button primary" data-action="close-quote">Cerrar cotización</button>'}
        </div>
      </div>
      ${closed && additions ? callout(ready
        ? 'La ampliación está lista para incorporarse al reabrir.'
        : 'Hay materiales agregados. Revísalos en el requerimiento antes de reabrir.', 'info') : ''}
      ${conflicts ? callout('Se muestran por separado los materiales repetidos con precios o proveedores distintos.', 'info') : ''}
      <div class="quote-table">
        <div class="quote-table-head" aria-hidden="true"><span>Material</span><span>Proveedor</span><span>Precio unitario (S/)</span><span>Subtotal</span></div>
        ${groups.map(group => quoteLine(group, request.quote, closed)).join('')}
      </div>
      <div class="quote-total">
        <p><strong>Total de líneas con precio</strong><small id="quote-count"></small></p>
        <strong id="quote-total"></strong>
      </div>
      <p class="save-note">${closed ? 'Guardada en este navegador' : 'Cambios guardados en este navegador'} · Importes de prueba</p>
    </section>`;
}

function quoteLine(lines, quote, closed) {
  const ids = lines.map(line => line.id);
  const line = { ...lines[0], quantity: combinedQuantity(lines) };
  const id = line.id;
  const entry = quoteGroupEntry(ids.map(memberId => quote[memberId]));
  const price = priceInCents(entry.price);
  const supplierField = closed
    ? `<div class="quote-supplier quote-value"><span class="quote-label">Proveedor</span><strong>${escapeHtml(entry.supplier.trim() || '—')}</strong></div>`
    : quoteSupplier(id, entry);
  const priceField = closed
    ? `<div class="quote-value"><span class="quote-label">Precio unitario</span><strong>${Number.isFinite(price) ? money(price) : '—'}</strong></div>`
    : `<div class="field"><label class="quote-label" for="${id}-price">Precio unitario</label>
      <input id="${id}-price" data-field="price" inputmode="decimal" value="${escapeHtml(entry.price)}" placeholder="0,00" aria-describedby="${id}-price-error">
      <span class="field-error" id="${id}-price-error"></span></div>`;
  return `<div class="quote-line" data-quote-line="${id}" data-quote-members="${ids.join(' ')}" data-quantity="${escapeHtml(line.quantity)}">
    <div class="quote-material"><span class="material-code">${escapeHtml(line.code)}</span><strong>${escapeHtml(line.description)}</strong>
      <small>${escapeHtml(line.measure)} · ${escapeHtml(quantityText(line))}</small>
      ${lines.length > 1 ? `<small>Agrupa ${lines.length} líneas del pedido</small>` : ''}</div>
    ${supplierField}
    ${priceField}
    <div class="quote-subtotal"><span class="quote-label">Subtotal</span><strong data-subtotal></strong></div>
  </div>`;
}

function quoteSupplier(id, entry) {
  const savedIndex = state.suppliers.findIndex(name => supplierKey(name) === supplierKey(entry.supplier));
  const hasSaved = state.suppliers.length > 0;
  const manual = savedIndex < 0 && (entry.supplierMode === 'manual' || entry.supplier.trim());
  return `<div class="field quote-supplier">
    ${hasSaved ? `<label class="quote-label" for="${id}-saved-supplier">Proveedor guardado</label>
      <select id="${id}-saved-supplier" data-field="saved-supplier">
        <option value=""${savedIndex < 0 && !manual ? ' selected' : ''}>Seleccionar proveedor</option>
        ${state.suppliers.map((name, index) => `<option value="${index}"${index === savedIndex ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}
        <option value="manual"${manual ? ' selected' : ''}>Escribir otro proveedor</option>
      </select>` : ''}
    ${!hasSaved || manual ? `<label class="${hasSaved ? 'other-supplier-label' : 'quote-label'}" for="${id}-supplier">${hasSaved ? 'Otro proveedor' : 'Proveedor'}</label>
      <input id="${id}-supplier" data-field="supplier" value="${escapeHtml(entry.supplier)}" placeholder="Ej. Proveedor Norte">` : ''}
  </div>`;
}

function cleanSupplierName(name) {
  return name.trim().replace(/\s+/g, ' ');
}

function supplierKey(name) {
  return normalize(cleanSupplierName(name));
}

function suggestedSuppliers() {
  const saved = new Set(state.suppliers.map(supplierKey));
  const used = new Map();
  for (const request of state.requests) {
    const counted = new Set();
    for (const entry of Object.values(request.quote ?? {})) {
      const name = cleanSupplierName(entry.supplier);
      const key = supplierKey(name);
      if (!key || saved.has(key) || counted.has(key)) continue;
      counted.add(key);
      if (!used.has(key)) used.set(key, { name, count: 0 });
      used.get(key).count += 1;
    }
  }
  return [...used.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function renderSuppliers() {
  const suggested = suggestedSuppliers();
  return hero('Proveedores', 'Guarda los proveedores que quieres volver a usar al cotizar.')
    + callout(feedback.jean)
    + `<div class="supplier-panels">
      <section class="panel" aria-labelledby="saved-suppliers-title">
        <div class="panel-header"><div><h2 id="saved-suppliers-title">Proveedores guardados</h2><p>Disponibles para elegir en cada línea de la cotización.</p></div></div>
        <form id="supplier-form" class="supplier-form" novalidate>
          <div class="field">
            <label for="supplier-name">Nombre del proveedor</label>
            <input id="supplier-name" name="name" placeholder="Ej. Ferretería Norte" autocomplete="off" required aria-describedby="supplier-error">
            <p id="supplier-error" class="field-error"></p>
          </div>
          <button type="submit" class="button primary">Guardar proveedor</button>
        </form>
        ${state.suppliers.length ? `<ul class="supplier-list">${state.suppliers.map(name => `<li><strong>${escapeHtml(name)}</strong></li>`).join('')}</ul>`
          : '<p class="supplier-empty">Aún no hay proveedores guardados.</p>'}
      </section>
      <section class="panel" aria-labelledby="used-suppliers-title">
        <div class="panel-header"><div><h2 id="used-suppliers-title">Usados en cotizaciones</h2><p>Guarda un nombre de esta lista para tenerlo disponible en futuros pedidos.</p></div></div>
        ${suggested.length ? `<ul class="supplier-list">${suggested.map(({ name, count }) => `
          <li>
            <div><strong>${escapeHtml(name)}</strong><small>${count} ${count === 1 ? 'cotización' : 'cotizaciones'}</small></div>
            <button type="button" class="button secondary small" data-action="save-suggested-supplier" data-name="${escapeHtml(name)}" aria-label="Guardar ${escapeHtml(name)}">Guardar</button>
          </li>`).join('')}</ul>` : '<p class="supplier-empty">Aquí aparecerán los proveedores que escribas en una cotización y puedas guardar.</p>'}
      </section>
    </div>`;
}

function saveSupplier(rawName) {
  const name = cleanSupplierName(rawName);
  const key = supplierKey(name);
  if (!key) return 'Ingresa el nombre del proveedor.';
  if (state.suppliers.some(saved => supplierKey(saved) === key)) return 'Ya hay un proveedor guardado con ese nombre.';

  state.suppliers.push(name);
  state.suppliers.sort((a, b) => a.localeCompare(b, 'es'));
  feedback.jean = name + ' quedó guardado.';
  save();
  render('#supplier-name');
  announce(feedback.jean);
  return '';
}

function updateQuote() {
  const request = selectedRequest();
  const totalField = view.querySelector('#quote-total');
  if (!request?.quote || !totalField) return;
  let priced = 0;
  let total = 0;
  const rows = view.querySelectorAll('[data-quote-line]');
  rows.forEach(row => {
    const { price } = quoteGroupEntry(quoteMemberIds(row).map(id => request.quote[id]));
    const amount = subtotal(row.dataset.quantity, price);
    const priceInput = row.querySelector('[data-field="price"]');
    if (priceInput) {
      const invalid = Boolean(price.trim()) && !Number.isFinite(amount);
      priceInput.setAttribute('aria-invalid', String(invalid));
      row.querySelector('.field-error').textContent = invalid ? 'Ingresa un precio de cero o más.' : '';
    }
    row.querySelector('[data-subtotal]').textContent = Number.isFinite(amount) ? money(amount) : '—';
    if (Number.isFinite(amount)) {
      priced += 1;
      total += amount;
    }
  });
  totalField.textContent = priced ? money(total) : '—';
  const totalLines = rows.length;
  view.querySelector('#quote-count').textContent = priced + ' de ' + totalLines + (totalLines === 1 ? ' línea' : ' líneas');
}

function navigate(page, requestId = '') {
  state.screen.page = page;
  state.screen.requestId = requestId;
  Object.assign(ui, { query: '', attempted: false, correctionAttempted: false, returning: '', reviewQuery: {}, activeCorrection: '', draftMessage: '' });
  ui.expandedReviewGroups.clear();
  save();
  render('h1');
}

function changeRole(role) {
  if (role === state.screen.role) return;
  state.screen.role = role;
  ui.filter = '';
  navigate(role === 'jean' ? 'inbox' : 'new');
}

function addLine(line) {
  currentDraft().lines.push(line);
  ui.query = '';
  save();
  render('.draft-line:last-child [data-field="' + (line.code ? (line.measure ? 'quantity' : 'measure') : 'description') + '"]');
  announce('Material agregado al borrador.');
}

function sendDraft() {
  const draft = currentDraft();
  const role = state.screen.role;
  const additionRequest = state.screen.page === 'addition' ? selectedRequest() : null;
  const isWhatsapp = role === 'jean';
  feedback[role] = '';
  const missingSource = isWhatsapp && !draft.sourceText.trim();
  const invalid = !draft.projectId || !draft.lines.length || missingSource
    || draft.lines.some(line => Object.values(lineErrors(line)).some(Boolean));
  if (invalid) {
    ui.attempted = true;
    ui.draftMessage = missingSource ? 'Pega el mensaje de origen antes de registrar el requerimiento.' : ui.draftMessage;
    render();
    if (missingSource) view.querySelector('#source-message').focus();
    else (view.querySelector('[aria-invalid="true"]') ?? view.querySelector('#material-search') ?? view.querySelector('[data-action="manual"]'))?.focus();
    announce('El requerimiento sigue en borrador. Completa los datos señalados.');
    return;
  }

  if (additionRequest) {
    additionRequest.lines.push(...draft.lines.map(cleanLine));
    delete additionRequest.additionDraft;
    feedback.supervisor = 'Ampliación enviada a Jean para revisar los materiales agregados.';
    navigate('supervisor-detail', additionRequest.id);
    announce(feedback.supervisor);
    return;
  }

  const id = 'REQ-' + String(state.requests.length + 1).padStart(3, '0');
  state.requests.unshift({
    id,
    projectId: draft.projectId,
    requester: SUPERVISOR,
    createdAt: new Date().toISOString(),
    origin: role,
    lines: draft.lines.map(cleanLine),
    source: isWhatsapp ? draft.sourceText : '',
    quote: null,
  });
  state.drafts[role] = emptyDraft();
  feedback[role] = isWhatsapp ? 'Requerimiento ' + id + ' registrado en la bandeja.' : 'Pedido ' + id + ' enviado a Jean.';
  navigate(isWhatsapp ? 'whatsapp' : 'new');
  announce(feedback[role]);
}

function extractMessage() {
  const draft = currentDraft();
  const text = draft.sourceText.trim();
  if (!text) {
    ui.draftMessage = 'Pega un mensaje o elige un ejemplo.';
    render('#source-message');
    return;
  }
  const example = Object.values(WHATSAPP).find(item => normalize(item.text) === normalize(text));
  if (!example) {
    ui.draftMessage = 'Este texto requiere captura manual. Agrega las líneas y completa sus datos.';
    render('[data-action="manual"]');
    return;
  }
  if (draft.lines.length && !window.confirm('¿Reemplazar las líneas actuales por las del mensaje de ejemplo?')) return;

  draft.lines = example.lines.map(item => {
    const line = newLine({ ...item, description: item.name || '' });
    return item.code ? withMaterial(line, materialByCode(item.code)) : line;
  });
  draft.extractedText = text;
  ui.draftMessage = '';
  ui.attempted = false;
  save();
  render();
  view.querySelector('.draft-line [aria-invalid="true"]')?.focus();
  announce('Líneas extraídas del mensaje de ejemplo.');
}

function prepareClarification(draft) {
  const missing = draft.lines.flatMap((line, index) => {
    const fields = Object.entries(lineErrors(line)).filter(([, error]) => error).map(([key]) => measureTypes[key].toLowerCase());
    if (!fields.length) return [];
    const options = line.candidates.map(code => materialByCode(code)?.measure).filter(Boolean);
    const variants = options.length ? ' (' + options.join(' o ') + ')' : '';
    return [(index + 1) + '. ' + (line.description || 'Material sin identificar') + ': confirma ' + fields.join(' y ') + variants + '.'];
  });
  const box = view.querySelector('#clarification-box');
  const text = box.querySelector('textarea');
  box.hidden = false;
  text.value = missing.length
    ? 'Hola. Para preparar la cotización, ¿puedes confirmar estos datos?\n\n' + missing.join('\n')
    : 'Las líneas del mensaje tienen todos los datos obligatorios.';
  text.focus();
  text.select();
}

function setChecked(lines, material, groupId) {
  for (const line of lines) {
    if (material) {
      line.code = material.code;
      line.description = material.name;
      line.candidates = [];
    }
    line.review = 'reviewed';
    line.reason = '';
  }
  ui.returning = '';
  ui.reviewQuery = {};
  save();
  const quoteActions = '[data-action="open-quote"]:enabled, [data-action="reopen-quote"]:enabled';
  render(groupId ? quoteActions + ', [data-group-anchor="' + groupId + '"] summary' : quoteActions);
  announce(lines.length === 1 ? 'Línea revisada.' : lines.length + ' líneas revisadas.');
}

function createVariant(line) {
  const code = 'DEMO-' + String(state.variants.length + 1).padStart(3, '0');
  const material = { code, name: line.description, measure: line.measure, unit: line.unit, spec: '' };
  state.variants.push(material);
  setChecked([line], material);
  announce('Variante ' + code + ' creada y confirmada.');
}

function openQuote(request, reopen) {
  if (state.screen.role !== 'jean' || !request || !allLinesReviewed(request)) return;
  if (Boolean(request.quoteClosedAt) !== reopen || (reopen && !hasQuoteAdditions(request))) return;
  request.quote ??= {};
  for (const line of request.lines) {
    request.quote[line.id] ??= { supplier: '', price: '' };
  }
  if (reopen) {
    delete request.quoteClosedAt;
    delete request.closedQuoteGroups;
    feedback.jean = 'Cotización reabierta con los materiales agregados.';
    announce(feedback.jean);
  }
  navigate('quote', request.id);
}

function handleClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const { action, role, page, id, code, example } = button.dataset;
  const request = selectedRequest();
  const line = request?.lines.find(item => item.id === id);
  const draft = currentDraft();
  const material = code ? materialByCode(code) : null;
  if (action !== 'role') feedback[state.screen.role] = '';
  switch (action) {
    case 'role':
      changeRole(role);
      break;
    case 'page':
      navigate(page);
      break;
    case 'save-suggested-supplier':
      saveSupplier(button.dataset.name);
      break;
    case 'open-request':
      navigate(state.screen.role === 'jean' ? 'jean-detail' : 'supervisor-detail', id);
      break;
    case 'start-addition':
      if (state.screen.role === 'supervisor' && request?.quote && request.requester === SUPERVISOR) {
        request.additionDraft ??= { ...emptyDraft(), projectId: request.projectId };
        navigate('addition', request.id);
      }
      break;
    case 'add-material':
      addLine(withMaterial(newLine(), material));
      break;
    case 'add-new':
      addLine(newLine());
      break;
    case 'remove-line':
      draft.lines = draft.lines.filter(item => item.id !== id);
      save();
      render(state.screen.page === 'whatsapp' ? '[data-action="manual"]' : '#material-search');
      break;
    case 'example':
      draft.sourceText = WHATSAPP[example].text;
      ui.draftMessage = '';
      save();
      render('#source-message');
      break;
    case 'extract':
      extractMessage();
      break;
    case 'clarify':
      prepareClarification(draft);
      break;
    case 'manual':
      draft.extractedText = draft.sourceText.trim();
      ui.draftMessage = '';
      addLine(newLine());
      break;
    case 'draft-match': {
      const index = draft.lines.findIndex(item => item.id === id);
      draft.lines[index] = withMaterial(draft.lines[index], material);
      save();
      render('[data-line="' + id + '"] [data-field="measure"]');
      break;
    }
    case 'confirm-line':
      if (line && canConfirmLine(line)) setChecked([line]);
      break;
    case 'confirm-all': {
      if (state.screen.role !== 'jean' || !request) break;
      const pending = request.lines.filter(canConfirmLine);
      if (!pending.length) break;
      setChecked(pending);
      if (document.activeElement === document.body) view.querySelector('#review-title').focus();
      break;
    }
    case 'confirm-group': {
      if (state.screen.role !== 'jean' || !line?.code) break;
      const group = codedMaterialGroups(request.lines).get(materialKey(line));
      const pending = group?.filter(canConfirmLine);
      if (group?.length > 1 && pending.length) setChecked(pending, null, line.id);
      break;
    }
    case 'link-material':
      if (line?.review === 'pending' && !line.code && material && canLink(line, material)) setChecked([line], material);
      break;
    case 'create-variant':
      if (line?.review === 'pending' && !line.code) createVariant(line);
      break;
    case 'return-line':
      if (state.screen.role !== 'jean' || !line || !canReturnLine(request, line)) break;
      ui.returning = id;
      render('#return-reason');
      break;
    case 'cancel-return': {
      const returning = ui.returning;
      ui.returning = '';
      render('[data-action="return-line"][data-id="' + returning + '"]');
      break;
    }
    case 'open-correction':
      if (line?.review !== 'returned') break;
      state.corrections[id] ??= { ...line };
      ui.activeCorrection = id;
      ui.query = '';
      ui.correctionAttempted = false;
      save();
      render('.correction-form [data-field="quantity"]');
      break;
    case 'correction-material':
      if (!ui.activeCorrection || !material) break;
      state.corrections[ui.activeCorrection] = withMaterial(state.corrections[ui.activeCorrection], material);
      ui.query = '';
      save();
      render('.correction-form [data-field="quantity"]');
      break;
    case 'close-correction':
      ui.activeCorrection = '';
      render('[data-action="open-correction"]');
      break;
    case 'open-quote':
    case 'reopen-quote':
      openQuote(request, action === 'reopen-quote');
      break;
    case 'view-closed-quote':
      if (state.screen.role === 'jean' && request?.quoteClosedAt) navigate('quote', request.id);
      break;
    case 'close-quote':
      if (state.screen.role === 'jean' && request?.quote && requestStatus(request) === 'quote') {
        request.closedQuoteGroups = Array.from(view.querySelectorAll('[data-quote-line]'), quoteMemberIds);
        request.quoteClosedAt = new Date().toISOString();
        save();
        render('h1');
        announce('Cotización cerrada.');
      }
      break;
  }
}

function updateDraftLine(field) {
  const card = field.closest('[data-line]');
  if (!card) return;
  const id = card.dataset.line;
  const correction = Boolean(card.dataset.correction);
  const line = correction ? state.corrections[id] : currentDraft().lines.find(item => item.id === id);
  const key = field.dataset.field;
  line[key] = field.value;
  if (state.screen.page === 'whatsapp' && ['description', 'measure', 'unit'].includes(key)) {
    const material = materialByCode(line.code);
    if (material && (!canLink(line, material) || normalize(line.description) !== normalize(material.name))) {
      line.code = '';
      card.querySelector('[data-line-code]').textContent = 'Producto nuevo';
      card.querySelector('[data-line-spec]').hidden = true;
    }
    if (key === 'description') card.querySelector('[data-line-title]').textContent = line.description || 'Material sin identificar';
  }
  const errors = correction ? ui.correctionAttempted : ui.attempted || state.screen.page === 'whatsapp';
  const note = document.getElementById(field.id + '-error');
  if (errors && note) {
    note.textContent = lineErrors(line)[key] || '';
    field.setAttribute('aria-invalid', String(Boolean(note.textContent)));
  }
  const duplicateStatus = view.querySelector('#duplicate-notice');
  if (duplicateStatus && ['description', 'measure', 'unit'].includes(key)) {
    const additionRequest = state.screen.page === 'addition' ? selectedRequest() : null;
    const message = duplicateNotice(currentDraft(), additionRequest);
    if (duplicateStatus.innerHTML !== message) duplicateStatus.innerHTML = message;
  }
  save();
}

function handleInput(event) {
  const field = event.target;
  const key = field.dataset.field;
  if (!key) return;
  const draft = currentDraft();
  switch (key) {
    case 'search': {
      ui.query = field.value;
      const results = view.querySelector('#search-results');
      results.innerHTML = lookupResults(ui.query, Boolean(results.dataset.correction));
      break;
    }
    case 'project':
      draft.projectId = field.value;
      if (field.value) {
        field.setAttribute('aria-invalid', 'false');
        view.querySelector('#project-error').textContent = '';
      }
      save();
      break;
    case 'filter':
      ui.filter = field.value;
      render('#project-filter');
      break;
    case 'message':
      draft.sourceText = field.value;
      ui.draftMessage = '';
      view.querySelector('#source-feedback').innerHTML = draft.lines.length && draft.extractedText && draft.extractedText !== field.value.trim()
        ? callout('El mensaje cambió. Revisa que las líneas correspondan al texto actualizado.', 'info')
        : '';
      save();
      break;
    case 'review-search': {
      const id = field.dataset.id;
      ui.reviewQuery = { id, text: field.value };
      const line = selectedRequest().lines.find(item => item.id === id);
      view.querySelector('[data-review-results="' + id + '"]').innerHTML = reviewSearchResults(line, field.value);
      break;
    }
    case 'saved-supplier': {
      const row = field.closest('[data-quote-line]');
      const ids = quoteMemberIds(row);
      const quote = selectedRequest().quote;
      const manual = field.value === 'manual';
      for (const id of ids) {
        const entry = quote[id];
        entry.supplier = field.value && !manual ? state.suppliers[Number(field.value)] : '';
        if (manual) entry.supplierMode = 'manual';
        else delete entry.supplierMode;
      }
      save();
      render('[data-quote-members~="' + ids[0] + '"] [data-field="' + (manual ? 'supplier' : 'saved-supplier') + '"]');
      break;
    }
    case 'supplier':
    case 'price': {
      const ids = quoteMemberIds(field.closest('[data-quote-line]'));
      const quote = selectedRequest().quote;
      for (const id of ids) quote[id][key] = field.value;
      save();
      updateQuote();
      break;
    }
    default:
      updateDraftLine(field);
  }
}

function handleSubmit(event) {
  event.preventDefault();
  const form = event.target;
  if (form.id === 'order-form') {
    sendDraft();
    return;
  }
  if (form.id === 'supplier-form') {
    const input = form.querySelector('#supplier-name');
    const error = saveSupplier(input.value);
    if (error) {
      form.querySelector('#supplier-error').textContent = error;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      announce(error);
    }
    return;
  }
  const request = selectedRequest();
  const line = request?.lines.find(item => item.id === form.dataset.id);
  if (!line) return;

  if (form.dataset.form === 'return' && state.screen.role === 'jean' && canReturnLine(request, line)) {
    const reason = new FormData(form).get('reason').trim();
    if (!reason) {
      form.querySelector('#return-error').textContent = 'Ingresa un motivo para el supervisor.';
      form.querySelector('textarea').focus();
      return;
    }
    line.review = 'returned';
    line.reason = reason;
    ui.returning = '';
    save();
    render();
    announce('Línea devuelta para corrección.');
  }

  if (form.dataset.form === 'correction' && line.review === 'returned') {
    const correction = state.corrections[line.id];
    if (Object.values(lineErrors(correction)).some(Boolean)) {
      ui.correctionAttempted = true;
      render('.correction-form [aria-invalid="true"]');
      announce('Completa los datos señalados para reenviar la línea.');
      return;
    }
    refreshQuoteForCorrection(request, line, correction);
    Object.assign(line, cleanLine(correction));
    delete state.corrections[line.id];
    ui.activeCorrection = '';
    feedback.supervisor = 'Línea corregida y reenviada a Jean.';
    save();
    render();
    announce(feedback.supervisor);
  }
}

document.addEventListener('click', handleClick);
view.addEventListener('input', handleInput);
view.addEventListener('submit', handleSubmit);
view.addEventListener('toggle', event => {
  const key = event.target.dataset.reviewGroup;
  if (!key) return;
  if (event.target.open) ui.expandedReviewGroups.add(key);
  else ui.expandedReviewGroups.delete(key);
}, true);
view.addEventListener('keydown', event => {
  if (event.key === 'Enter' && event.target.type === 'search') event.preventDefault();
});
render();

