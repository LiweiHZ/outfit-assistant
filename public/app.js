import {
  CATEGORY_LABELS,
  CATEGORY_SHORT_LABELS,
  FORMALITY_LABELS,
  SEASON_LABELS,
  initCopyButtons,
  initDialogFallbacks,
  showToast,
} from './ui-helpers.js';
import { buildClientMarkdown, buildClientJson } from './export.js';

const STORAGE_KEY_API = 'atelier_armario_gemini_key';
const STORAGE_KEY_MODEL = 'atelier_armario_image_model';

const state = {
  config: {
    appMode: 'local',
    isProduction: false,
    hasServerKey: false,
    allowBrowserApiKey: true,
    allowAiImageProcessing: true,
    recommendModel: 'gemini-3.5-flash-lite',
    defaultImageModel: 'gemini-nano-banana-2.1',
    defaultTextModel: 'gemini-helium',
    availableImageModels: [],
  },
  garments: [],
  filters: {
    category: 'all',
    search: '',
    season: 'all',
    formality: 'all',
  },
  selectedIds: new Set(),
  cardViewMode: new Map(), // id -> 'ironed' | 'original'
  activeGarmentId: null,
  exportFormat: 'md',
  localApiKey: '',
  selectedImageModel: '',
};

const els = {};

function cacheElements() {
  const ids = [
    'api-status-dot',
    'api-status-label',
    'btn-open-settings',
    'btn-scroll-recommender',
    'btn-open-export',
    'export-btn-count',
    'upload-section',
    'drop-zone',
    'file-input',
    'btn-trigger-upload',
    'process-mode-select',
    'key-missing-banner',
    'btn-banner-settings',
    'btn-banner-simulate',
    'btn-banner-dismiss',
    'upload-queue',
    'queue-title',
    'queue-summary',
    'queue-list',
    'recommender-section',
    'recommender-model-hint',
    'recommender-form',
    'rec-occasion',
    'rec-season',
    'rec-style',
    'rec-count',
    'rec-focus-id',
    'rec-notes',
    'rec-only-selected-wrap',
    'rec-only-selected',
    'rec-only-selected-text',
    'recommender-loading',
    'btn-recommend-submit',
    'recommender-error',
    'recommender-results',
    'recommender-summary',
    'recommender-model-pill',
    'outfit-results-grid',
    'visible-count-label',
    'selection-toolbar',
    'selection-count-label',
    'btn-export-selected',
    'btn-clear-selection',
    'category-chips',
    'search-input',
    'filter-season',
    'filter-formality',
    'garment-grid',
    'empty-state',
    'btn-reset-filters',
    'btn-empty-restore-demo',
    'footer-note',
    'detail-dialog',
    'detail-category-badge',
    'detail-title',
    'compare-stage',
    'detail-img-ironed',
    'detail-img-orig',
    'compare-range',
    'btn-download-ironed',
    'regen-panel',
    'regen-presentation',
    'btn-regenerate',
    'regen-status',
    'detail-ai-summary',
    'detail-pairing-tip',
    'detail-swatches',
    'detail-temp',
    'detail-sat',
    'detail-source-mode',
    'detail-pattern',
    'detail-cut',
    'detail-fabric',
    'detail-formality',
    'detail-design-details',
    'edit-disclosure',
    'edit-garment-form',
    'edit-nombre',
    'edit-categoria',
    'edit-color-nombre',
    'edit-color-picker',
    'edit-color-hex',
    'edit-corte',
    'edit-tejido',
    'edit-estampado',
    'edit-formalidad',
    'edit-resumen',
    'edit-sugerencia',
    'edit-status',
    'btn-request-delete',
    'export-dialog',
    'export-scope',
    'export-preset',
    'export-focus-wrap',
    'export-focus-id',
    'tab-md',
    'tab-json',
    'export-meta-info',
    'export-code',
    'btn-download-export',
    'settings-dialog',
    'settings-server-status',
    'settings-form',
    'settings-api-key',
    'settings-image-model',
    'btn-test-api-key',
    'btn-clear-api-key',
    'btn-settings-restore-demo',
    'confirm-delete-dialog',
    'delete-garment-name',
  ];
  for (const id of ids) {
    els[id] = document.getElementById(id);
  }
}

function getLocalApiKey() {
  if (state.config.isProduction || !state.config.allowBrowserApiKey) return '';
  if (state.localApiKey) return state.localApiKey;
  try {
    return (localStorage.getItem(STORAGE_KEY_API) || '').trim();
  } catch {
    return '';
  }
}

function getSelectedImageModel() {
  if (state.selectedImageModel) return state.selectedImageModel;
  try {
    return localStorage.getItem(STORAGE_KEY_MODEL) || state.config.defaultImageModel;
  } catch {
    return state.config.defaultImageModel;
  }
}

function hasAnyApiKey() {
  return state.config.hasServerKey || Boolean(getLocalApiKey());
}

function buildAuthHeaders(extra = {}) {
  const headers = { ...extra };
  const localKey = getLocalApiKey();
  if (localKey) {
    headers['x-gemini-api-key'] = localKey;
  }
  return headers;
}

function updateApiStatusUI() {
  const hasServer = state.config.hasServerKey;
  const hasLocal = Boolean(getLocalApiKey());
  const ready = hasServer || hasLocal;

  els['api-status-dot'].classList.toggle('is-ready', ready);
  els['api-status-label'].textContent = ready ? 'Gemini IA listo' : 'API Gemini';

  if (els['recommender-model-hint']) {
    const modelName = state.config.recommendModel || 'gemini-3.5-flash-lite';
    els['recommender-model-hint'].textContent = `Modelo texto: ${modelName}`;
  }

  if (state.config.isProduction) return;

  if (hasServer) {
    els['settings-server-status'].className = 'server-status-box is-ready';
    els['settings-server-status'].textContent =
      'Clave detectada en el entorno del servidor (GEMINI_API_KEY). Ya puedes planchar y analizar prendas con IA real.';
  } else if (hasLocal) {
    els['settings-server-status'].className = 'server-status-box is-ready';
    els['settings-server-status'].textContent =
      'Usando la clave guardada en este navegador para conectar con Gemini IA.';
  } else {
    els['settings-server-status'].className = 'server-status-box';
    els['settings-server-status'].textContent =
      'Sin clave configurada. Añade tu Gemini API Key aquí o usa el modo de simulación local para probar el flujo completo.';
  }
}

function getFilteredGarments() {
  const q = state.filters.search.trim().toLowerCase();
  return state.garments.filter((g) => {
    if (state.filters.category !== 'all' && g.categoria !== state.filters.category) {
      return false;
    }
    if (state.filters.season !== 'all' && !(g.temporadas || []).includes(state.filters.season)) {
      return false;
    }
    if (state.filters.formality !== 'all' && g.formalidad !== state.filters.formality) {
      return false;
    }
    if (q) {
      const hay = [
        g.nombre,
        g.subtipo,
        g.colores?.principal,
        g.colores?.principal_hex,
        ...(g.colores?.secundarios || []),
        g.diseno?.estampado,
        g.diseno?.corte,
        g.diseno?.tejido_aparente,
        ...(g.diseno?.detalles || []),
        ...(g.estilo || []),
        g.resumen_para_ia,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderCategoryChips() {
  const counts = { all: state.garments.length };
  for (const g of state.garments) {
    counts[g.categoria] = (counts[g.categoria] || 0) + 1;
  }

  const orderedKeys = [
    'all',
    'parte_superior',
    'parte_inferior',
    'vestido_enterizo',
    'abrigo_chaqueta',
    'calzado',
    'accesorio',
  ];

  els['category-chips'].replaceChildren();
  for (const key of orderedKeys) {
    const count = counts[key] || 0;
    if (key !== 'all' && count === 0 && state.filters.category !== key) continue;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn${state.filters.category === key ? ' is-active' : ''}`;
    btn.setAttribute('aria-pressed', String(state.filters.category === key));

    const labelSpan = document.createElement('span');
    labelSpan.textContent = CATEGORY_LABELS[key] || key;

    const countSpan = document.createElement('span');
    countSpan.className = 'chip-count';
    countSpan.textContent = String(count);

    btn.append(labelSpan, countSpan);
    btn.addEventListener('click', () => {
      state.filters.category = key;
      renderAll();
    });
    els['category-chips'].append(btn);
  }
}

function applyAppModeUI() {
  const isProd = Boolean(state.config.isProduction);
  if (els['btn-open-settings']) els['btn-open-settings'].hidden = isProd;
  if (els['upload-section']) els['upload-section'].hidden = isProd;
  if (els['regen-panel']) els['regen-panel'].hidden = isProd;
  if (isProd && els['key-missing-banner']) els['key-missing-banner'].hidden = true;
  if (isProd && els['footer-note']) {
    els['footer-note'].textContent =
      'Catálogo sincronizado en modo producción. El procesado de imágenes con IA está desactivado; las recomendaciones de outfits usan la clave secreta del servidor.';
  }
}

function renderRecommenderFocusOptions() {
  const select = els['rec-focus-id'];
  if (!select) return;
  const prev = select.value;
  select.replaceChildren();
  const emptyOpt = document.createElement('option');
  emptyOpt.value = '';
  emptyOpt.textContent = 'Cualquiera (libre)';
  select.append(emptyOpt);

  for (const g of state.garments) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = `${g.nombre} (${g.colores?.principal || '—'})`;
    select.append(opt);
  }
  if (prev && state.garments.some((g) => g.id === prev)) {
    select.value = prev;
  }
}

function renderSelectionToolbar() {
  const count = state.selectedIds.size;
  els['selection-toolbar'].hidden = count === 0;
  els['selection-count-label'].textContent =
    count === 1 ? '1 seleccionada' : `${count} seleccionadas`;
  els['export-btn-count'].textContent = String(count > 0 ? count : state.garments.length);

  if (els['rec-only-selected-wrap']) {
    els['rec-only-selected-wrap'].hidden = count === 0;
    if (count === 0) {
      els['rec-only-selected'].checked = false;
    } else if (els['rec-only-selected-text']) {
      els['rec-only-selected-text'].textContent =
        count === 1 ? 'Usar solo 1 prenda seleccionada' : `Usar solo las ${count} seleccionadas`;
    }
  }
}

function createGarmentCard(garment) {
  const article = document.createElement('article');
  const isSelected = state.selectedIds.has(garment.id);
  article.className = `garment-card${isSelected ? ' is-selected' : ''}`;
  article.dataset.id = garment.id;

  const viewMode = state.cardViewMode.get(garment.id) || 'ironed';

  // Media region
  const media = document.createElement('div');
  media.className = 'card-media';

  const img = document.createElement('img');
  img.src = viewMode === 'original' ? garment.originalUrl : garment.ironedUrl;
  img.alt = `${garment.nombre} (${viewMode === 'original' ? 'foto original' : 'planchada de estudio'})`;
  img.width = 900;
  img.height = 1200;
  img.loading = 'lazy';
  img.addEventListener('click', () => openDetailModal(garment.id));

  const selectLabel = document.createElement('label');
  selectLabel.className = 'card-select-label';
  selectLabel.title = `Seleccionar ${garment.nombre}`;
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = isSelected;
  checkbox.setAttribute('aria-label', `Seleccionar ${garment.nombre}`);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) {
      state.selectedIds.add(garment.id);
    } else {
      state.selectedIds.delete(garment.id);
    }
    article.classList.toggle('is-selected', checkbox.checked);
    renderSelectionToolbar();
  });
  selectLabel.append(checkbox);

  const sourceTag = document.createElement('span');
  const isSim = garment.sourceMode === 'simulated';
  sourceTag.className = `card-source-tag${isSim ? ' is-simulated' : ''}`;
  sourceTag.textContent =
    garment.sourceMode === 'demo'
      ? 'Ejemplo'
      : garment.sourceMode === 'gemini'
        ? 'Gemini IA'
        : garment.sourceMode === 'local-skill'
          ? 'Skill local'
          : 'Simulación';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'card-toggle-btn';
  toggleBtn.textContent = viewMode === 'original' ? 'Ver planchada' : 'Ver original';
  toggleBtn.setAttribute('aria-pressed', String(viewMode === 'original'));
  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = state.cardViewMode.get(garment.id) === 'original' ? 'ironed' : 'original';
    state.cardViewMode.set(garment.id, next);
    img.src = next === 'original' ? garment.originalUrl : garment.ironedUrl;
    img.alt = `${garment.nombre} (${next === 'original' ? 'foto original' : 'planchada de estudio'})`;
    toggleBtn.textContent = next === 'original' ? 'Ver planchada' : 'Ver original';
    toggleBtn.setAttribute('aria-pressed', String(next === 'original'));
  });

  media.append(img, selectLabel, sourceTag, toggleBtn);

  // Body region
  const body = document.createElement('div');
  body.className = 'card-body';

  const header = document.createElement('div');
  header.className = 'card-header';

  const titleBtn = document.createElement('button');
  titleBtn.type = 'button';
  titleBtn.className = 'card-title-btn';
  titleBtn.textContent = garment.nombre;
  titleBtn.addEventListener('click', () => openDetailModal(garment.id));

  const catSpan = document.createElement('span');
  catSpan.className = 'card-cat';
  catSpan.textContent = CATEGORY_SHORT_LABELS[garment.categoria] || garment.categoria;

  header.append(titleBtn, catSpan);

  const colorRow = document.createElement('div');
  colorRow.className = 'card-color-row';
  const dot = document.createElement('span');
  dot.className = 'swatch-dot';
  dot.style.setProperty('--swatch', garment.colores?.principal_hex || '#8C857B');
  const colorName = document.createElement('span');
  colorName.textContent = garment.colores?.principal || 'Neutro';
  const hexSpan = document.createElement('span');
  hexSpan.className = 'swatch-hex';
  hexSpan.textContent = garment.colores?.principal_hex || '';
  colorRow.append(dot, colorName, hexSpan);

  const summary = document.createElement('p');
  summary.className = 'card-summary';
  summary.textContent = garment.resumen_para_ia || garment.diseno?.tejido_aparente || '';

  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const tags = document.createElement('div');
  tags.className = 'card-meta-tags';
  const formTag = document.createElement('span');
  formTag.className = 'mini-pill';
  formTag.textContent = FORMALITY_LABELS[garment.formalidad] || garment.formalidad;
  tags.append(formTag);
  if (garment.temporadas?.[0]) {
    const tempTag = document.createElement('span');
    tempTag.className = 'mini-pill';
    tempTag.textContent = SEASON_LABELS[garment.temporadas[0]] || garment.temporadas[0];
    tags.append(tempTag);
  }

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'btn btn-ghost btn-sm';
  openBtn.textContent = 'Ficha';
  openBtn.setAttribute('aria-label', `Abrir ficha de ${garment.nombre}`);
  openBtn.addEventListener('click', () => openDetailModal(garment.id));

  footer.append(tags, openBtn);
  body.append(header, colorRow, summary, footer);
  article.append(media, body);
  return article;
}

function renderGallery() {
  const filtered = getFilteredGarments();
  els['visible-count-label'].textContent =
    filtered.length === 1 ? '1 prenda' : `${filtered.length} prendas`;

  els['garment-grid'].replaceChildren();
  for (const g of filtered) {
    els['garment-grid'].append(createGarmentCard(g));
  }

  els['empty-state'].hidden = filtered.length > 0;
  els['garment-grid'].hidden = filtered.length === 0;
}

function renderAll() {
  renderCategoryChips();
  renderSelectionToolbar();
  renderRecommenderFocusOptions();
  renderGallery();
}

function renderOutfitRecommendations(data) {
  els['recommender-summary'].textContent = data.resumen_general || '';
  els['recommender-model-pill'].textContent = data.modelUsed || state.config.recommendModel || '';
  els['outfit-results-grid'].replaceChildren();

  (data.outfits || []).forEach((outfit, idx) => {
    const card = document.createElement('article');
    card.className = 'outfit-card';

    const header = document.createElement('div');
    header.className = 'outfit-header';

    const titleWrap = document.createElement('div');
    const eyebrow = document.createElement('span');
    eyebrow.className = 'outfit-eyebrow';
    eyebrow.textContent = `Look ${idx + 1}`;
    const title = document.createElement('h3');
    title.className = 'outfit-title';
    title.textContent = outfit.titulo || `Combinación ${idx + 1}`;
    titleWrap.append(eyebrow, title);

    const palette = document.createElement('div');
    palette.className = 'outfit-palette';
    palette.setAttribute('aria-label', 'Paleta de colores del look');
    for (const hex of outfit.paleta_hex || []) {
      const dot = document.createElement('span');
      dot.className = 'outfit-palette-dot';
      dot.style.setProperty('--swatch', hex);
      dot.title = hex;
      palette.append(dot);
    }
    header.append(titleWrap, palette);

    const strip = document.createElement('div');
    strip.className = 'outfit-garments-strip';
    for (const g of outfit.prendas || []) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'outfit-garment-tile';
      tile.addEventListener('click', () => openDetailModal(g.id));

      const img = document.createElement('img');
      img.className = 'outfit-garment-thumb';
      img.src = g.ironedUrl || g.originalUrl;
      img.alt = g.nombre;
      img.width = 900;
      img.height = 1200;
      img.loading = 'lazy';

      const meta = document.createElement('div');
      meta.className = 'outfit-garment-meta';
      const name = document.createElement('span');
      name.className = 'outfit-garment-name';
      name.textContent = g.nombre;
      const cat = document.createElement('span');
      cat.className = 'outfit-garment-cat';
      cat.textContent = CATEGORY_SHORT_LABELS[g.categoria] || g.categoria;
      meta.append(name, cat);

      tile.append(img, meta);
      strip.append(tile);
    }

    const exp = document.createElement('div');
    exp.className = 'outfit-explanations';

    if (outfit.explicacion_cromatica) {
      const p = document.createElement('p');
      const strong = document.createElement('strong');
      strong.textContent = 'Color: ';
      p.append(strong, document.createTextNode(outfit.explicacion_cromatica));
      exp.append(p);
    }
    if (outfit.explicacion_estilistica) {
      const p = document.createElement('p');
      const strong = document.createElement('strong');
      strong.textContent = 'Estilo: ';
      p.append(strong, document.createTextNode(outfit.explicacion_estilistica));
      exp.append(p);
    }
    if (outfit.consejo_estilismo) {
      const p = document.createElement('p');
      p.className = 'outfit-tip';
      const strong = document.createElement('strong');
      strong.textContent = 'Consejo: ';
      p.append(strong, document.createTextNode(outfit.consejo_estilismo));
      exp.append(p);
    }

    card.append(header, strip, exp);
    els['outfit-results-grid'].append(card);
  });

  els['recommender-results'].hidden = false;
}

/* ---------- Detail Modal ---------- */
function setCompareViewMode(mode) {
  els['compare-stage'].classList.remove('mode-compare', 'mode-ironed', 'mode-original');
  els['compare-stage'].classList.add(`mode-${mode}`);
  for (const btn of document.querySelectorAll('.view-mode-btn')) {
    btn.classList.toggle('is-active', btn.dataset.view === mode);
  }
}

function populateDetailModal(garment) {
  state.activeGarmentId = garment.id;
  els['detail-category-badge'].textContent =
    CATEGORY_LABELS[garment.categoria] || garment.categoria;
  els['detail-title'].textContent = garment.nombre;

  els['detail-img-ironed'].src = garment.ironedUrl;
  els['detail-img-ironed'].alt = `${garment.nombre} planchada y ordenada`;
  els['detail-img-orig'].src = garment.originalUrl;
  els['detail-img-orig'].alt = `${garment.nombre} foto original`;
  els['btn-download-ironed'].href = garment.ironedUrl;
  els['btn-download-ironed'].download = `${garment.id}-planchada.jpg`;

  els['compare-range'].value = '50';
  els['compare-stage'].style.setProperty('--split', '50%');
  setCompareViewMode('compare');

  els['regen-presentation'].value = garment.presentation || 'flatlay';
  els['regen-status'].textContent = '';

  els['detail-ai-summary'].textContent = garment.resumen_para_ia || 'Sin resumen todavía.';
  els['detail-pairing-tip'].textContent = garment.sugerencia_combinacion
    ? `Consejo de combinación: ${garment.sugerencia_combinacion}`
    : '';
  els['detail-pairing-tip'].hidden = !garment.sugerencia_combinacion;

  // Color swatches
  els['detail-swatches'].replaceChildren();
  const c = garment.colores || {};
  const appendSwatch = (name, hex, primary = false) => {
    const card = document.createElement('span');
    card.className = 'swatch-card';
    const dot = document.createElement('span');
    dot.className = 'swatch-dot';
    dot.style.setProperty('--swatch', hex || '#8C857B');
    const label = document.createElement('span');
    label.textContent = primary ? `${name} (principal)` : name;
    card.append(dot, label);
    if (hex) {
      const code = document.createElement('code');
      code.textContent = hex;
      card.append(code);
    }
    els['detail-swatches'].append(card);
  };
  if (c.principal) appendSwatch(c.principal, c.principal_hex, true);
  (c.secundarios || []).forEach((s, i) => appendSwatch(s, c.secundarios_hex?.[i] || '', false));

  els['detail-temp'].textContent = c.temperatura || '—';
  els['detail-sat'].textContent = c.saturacion || '—';
  els['detail-source-mode'].textContent =
    garment.sourceMode === 'gemini'
      ? `Gemini IA (${garment.imageModel || 'estudio'})`
      : garment.sourceMode === 'local-skill'
        ? `Skill local (${garment.imageModel || 'Antigravity'})`
        : garment.sourceMode === 'demo'
          ? 'Ejemplo de estudio'
          : 'Simulación local';

  const d = garment.diseno || {};
  els['detail-pattern'].textContent = d.estampado || '—';
  els['detail-cut'].textContent = d.corte || '—';
  els['detail-fabric'].textContent = d.tejido_aparente || '—';
  els['detail-formality'].textContent = FORMALITY_LABELS[garment.formalidad] || garment.formalidad;

  els['detail-design-details'].replaceChildren();
  const listItems = [
    ...(Array.isArray(d.detalles) ? d.detalles : []),
    ...(Array.isArray(garment.estilo) ? garment.estilo.map((s) => `Estilo: ${s}`) : []),
    ...(Array.isArray(garment.temporadas)
      ? [`Estación: ${garment.temporadas.map((t) => SEASON_LABELS[t] || t).join(', ')}`]
      : []),
  ];
  for (const item of listItems) {
    const li = document.createElement('li');
    li.textContent = item;
    els['detail-design-details'].append(li);
  }

  // Edit form values
  els['edit-disclosure'].open = false;
  els['edit-nombre'].value = garment.nombre || '';
  els['edit-categoria'].value = garment.categoria || 'parte_superior';
  els['edit-color-nombre'].value = c.principal || '';
  const hexVal = /^#[0-9a-fA-F]{6}$/.test(c.principal_hex || '') ? c.principal_hex : '#8C857B';
  els['edit-color-hex'].value = hexVal;
  els['edit-color-picker'].value = hexVal;
  els['edit-corte'].value = d.corte || '';
  els['edit-tejido'].value = d.tejido_aparente || '';
  els['edit-estampado'].value = d.estampado || '';
  els['edit-formalidad'].value = garment.formalidad || 'casual_elegante';
  els['edit-resumen'].value = garment.resumen_para_ia || '';
  els['edit-sugerencia'].value = garment.sugerencia_combinacion || '';
  els['edit-status'].textContent = '';
}

function openDetailModal(id) {
  const garment = state.garments.find((g) => g.id === id);
  if (!garment) return;
  populateDetailModal(garment);
  els['detail-dialog'].showModal();
}

/* ---------- Export Modal ---------- */
function getExportGarments() {
  const scope = els['export-scope'].value;
  if (scope === 'selected') {
    return state.garments.filter((g) => state.selectedIds.has(g.id));
  }
  if (scope === 'filtered') {
    return getFilteredGarments();
  }
  return state.garments;
}

function renderExportPreview() {
  const items = getExportGarments();
  const preset = els['export-preset'].value;
  els['export-focus-wrap'].hidden = preset !== 'focus';

  const currentFocus = els['export-focus-id'].value;
  els['export-focus-id'].replaceChildren();
  for (const g of items) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = `${g.nombre} (${g.colores?.principal || ''})`;
    els['export-focus-id'].append(opt);
  }
  if (currentFocus && items.some((g) => g.id === currentFocus)) {
    els['export-focus-id'].value = currentFocus;
  }

  const focusGarmentId = els['export-focus-id'].value;
  els['export-meta-info'].textContent =
    items.length === 1 ? '1 prenda incluida' : `${items.length} prendas incluidas`;

  const output =
    state.exportFormat === 'json'
      ? buildClientJson(items)
      : buildClientMarkdown(items, { preset, focusGarmentId });

  els['export-code'].textContent = output;
}

function openExportModal(preferredScope = null) {
  if (preferredScope) {
    els['export-scope'].value = preferredScope;
  } else if (state.selectedIds.size > 0) {
    els['export-scope'].value = 'selected';
  } else {
    els['export-scope'].value = 'all';
  }
  renderExportPreview();
  els['export-dialog'].showModal();
}

/* ---------- Settings Modal ---------- */
function openSettingsModal() {
  els['settings-api-key'].value = getLocalApiKey();
  els['settings-image-model'].replaceChildren();
  const models =
    state.config.availableImageModels.length > 0
      ? state.config.availableImageModels
      : [{ id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1 (Recomendado)' }];

  for (const m of models) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    els['settings-image-model'].append(opt);
  }
  els['settings-image-model'].value = getSelectedImageModel();
  updateApiStatusUI();
  els['settings-dialog'].showModal();
}

/* ---------- Upload Processing ---------- */
async function handleFilesUpload(fileList, forcedMode = null) {
  const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
  if (files.length === 0) {
    showToast('Selecciona archivos de imagen válidos (JPG, PNG o WebP).', 'error');
    return;
  }

  const mode = forcedMode || els['process-mode-select'].value;
  if (mode === 'ai' && !hasAnyApiKey()) {
    const strongEl = els['key-missing-banner'].querySelector('strong');
    if (strongEl) strongEl.textContent = 'Aún no has configurado tu clave de Gemini API.';
    els['key-missing-banner'].hidden = false;
    pendingFiles = files;
    els['key-missing-banner'].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }

  els['key-missing-banner'].hidden = true;
  const presentation =
    document.querySelector('input[name="presentation"]:checked')?.value || 'flatlay';
  const imageModel = getSelectedImageModel();

  els['upload-queue'].hidden = false;
  els['queue-title'].textContent =
    mode === 'simulate'
      ? 'Procesando en modo simulación local…'
      : 'Planchando y analizando con Gemini IA…';
  els['queue-list'].replaceChildren();

  let doneCount = 0;
  let errorCount = 0;

  const updateSummary = () => {
    els['queue-summary'].textContent = `${doneCount}/${files.length} completadas${errorCount ? ` · ${errorCount} error(es)` : ''}`;
  };
  updateSummary();

  for (const file of files) {
    const li = document.createElement('li');
    li.className = 'queue-item';
    const nameSpan = document.createElement('span');
    nameSpan.textContent = file.name;
    const statusSpan = document.createElement('span');
    statusSpan.className = 'queue-status-work';
    statusSpan.textContent = mode === 'simulate' ? 'Encuadrando y extrayendo color…' : 'Enviando a Gemini…';
    const progress = document.createElement('progress');
    progress.max = 100;
    progress.value = 35;

    li.append(nameSpan, statusSpan, progress);
    els['queue-list'].append(li);

    const formData = new FormData();
    formData.append('photos', file);
    formData.append('mode', mode);
    formData.append('presentation', presentation);
    formData.append('imageModel', imageModel);

    try {
      const res = await fetch('/api/garments/upload', {
        method: 'POST',
        headers: buildAuthHeaders(),
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.error === 'NO_API_KEY' || data.error === 'INVALID_API_KEY') {
          const strongEl = els['key-missing-banner'].querySelector('strong');
          if (strongEl) {
            strongEl.textContent =
              data.error === 'INVALID_API_KEY'
                ? 'La clave de Gemini API no es válida.'
                : 'Aún no has configurado tu clave de Gemini API.';
          }
          els['key-missing-banner'].hidden = false;
          pendingFiles = files;
        }
        throw new Error(data.message || 'No se pudo procesar la imagen.');
      }

      const added = data.garment || data.garments?.[0];
      if (added) {
        state.garments.unshift(added);
        renderAll();
      }
      doneCount += 1;
      progress.value = 100;
      statusSpan.className = 'queue-status-ok';
      statusSpan.textContent = added?.nombre ? `Listo · ${added.nombre}` : 'Listo';
      updateSummary();
    } catch (err) {
      errorCount += 1;
      progress.value = 100;
      statusSpan.className = 'queue-status-err';
      statusSpan.textContent = err.message;
      updateSummary();
    }
  }

  els['queue-title'].textContent =
    errorCount === 0
      ? 'Prendas añadidas a tu armario'
      : 'Procesado finalizado con algunos avisos';

  if (doneCount > 0) {
    showToast(
      doneCount === 1
        ? 'Prenda planchada y añadida al armario.'
        : `${doneCount} prendas añadidas al armario.`,
      'success'
    );
    setTimeout(() => {
      if (errorCount === 0) els['upload-queue'].hidden = true;
    }, 3800);
  }
}

let pendingFiles = [];

/* ---------- Wire Events ---------- */
function bindEvents() {
  els['btn-open-settings'].addEventListener('click', openSettingsModal);
  els['btn-scroll-recommender'].addEventListener('click', () => {
    els['recommender-section'].scrollIntoView({ behavior: 'smooth', block: 'start' });
    els['rec-occasion'].focus({ preventScroll: true });
  });
  els['btn-open-export'].addEventListener('click', () => openExportModal());
  els['btn-export-selected'].addEventListener('click', () => openExportModal('selected'));
  els['btn-clear-selection'].addEventListener('click', () => {
    state.selectedIds.clear();
    renderAll();
  });

  // Recommender form (text-only Gemini API)
  els['recommender-form'].addEventListener('submit', async (e) => {
    e.preventDefault();
    els['recommender-error'].hidden = true;
    els['recommender-error'].textContent = '';

    const onlySelected = Boolean(els['rec-only-selected']?.checked && state.selectedIds.size > 0);
    const payload = {
      ocasion: els['rec-occasion'].value.trim(),
      clima: els['rec-season'].value,
      estilo: els['rec-style'].value.trim(),
      cantidad: Number.parseInt(els['rec-count'].value, 10) || 3,
      prendaProtagonistaId: els['rec-focus-id'].value,
      notas: els['rec-notes'].value.trim(),
    };
    if (onlySelected) {
      payload.garmentIds = Array.from(state.selectedIds);
    }

    els['btn-recommend-submit'].disabled = true;
    els['recommender-loading'].hidden = false;

    try {
      const res = await fetch('/api/outfits/recommend', {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'No se pudieron generar recomendaciones de outfits.');
      }
      renderOutfitRecommendations(data);
      showToast(`${(data.outfits || []).length} outfits recomendados.`, 'success');
    } catch (err) {
      els['recommender-error'].textContent = err.message;
      els['recommender-error'].hidden = false;
    } finally {
      els['btn-recommend-submit'].disabled = false;
      els['recommender-loading'].hidden = true;
    }
  });

  // Upload trigger & drag/drop
  els['btn-trigger-upload'].addEventListener('click', () => els['file-input'].click());
  els['file-input'].addEventListener('change', () => {
    if (els['file-input'].files?.length) {
      handleFilesUpload(els['file-input'].files);
      els['file-input'].value = '';
    }
  });

  const dz = els['drop-zone'];
  for (const ev of ['dragenter', 'dragover']) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add('is-dragover');
    });
  }
  for (const ev of ['dragleave', 'drop']) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      if (ev === 'dragleave' && dz.contains(e.relatedTarget)) return;
      dz.classList.remove('is-dragover');
    });
  }
  dz.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    if (dt?.files?.length) handleFilesUpload(dt.files);
  });

  // Missing API key banner
  els['btn-banner-settings'].addEventListener('click', openSettingsModal);
  els['btn-banner-simulate'].addEventListener('click', () => {
    els['process-mode-select'].value = 'simulate';
    els['key-missing-banner'].hidden = true;
    if (pendingFiles.length > 0) {
      const filesToRun = pendingFiles;
      pendingFiles = [];
      handleFilesUpload(filesToRun, 'simulate');
    } else {
      showToast('Modo simulación local activado. Ya puedes subir tus fotos.', 'info');
    }
  });
  els['btn-banner-dismiss'].addEventListener('click', () => {
    els['key-missing-banner'].hidden = true;
  });

  // Filters
  els['search-input'].addEventListener('input', () => {
    state.filters.search = els['search-input'].value;
    renderGallery();
  });
  els['filter-season'].addEventListener('change', () => {
    state.filters.season = els['filter-season'].value;
    renderGallery();
  });
  els['filter-formality'].addEventListener('change', () => {
    state.filters.formality = els['filter-formality'].value;
    renderGallery();
  });
  els['btn-reset-filters'].addEventListener('click', () => {
    state.filters = { category: 'all', search: '', season: 'all', formality: 'all' };
    els['search-input'].value = '';
    els['filter-season'].value = 'all';
    els['filter-formality'].value = 'all';
    renderAll();
  });

  const restoreDemo = async () => {
    try {
      const res = await fetch('/api/demo/reset', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'No se pudieron restaurar las prendas.');
      state.garments = data.garments || state.garments;
      renderAll();
      if (data.restored > 0) {
        showToast(`Se restauraron ${data.restored} prendas de ejemplo.`, 'success');
      } else {
        showToast('Todas las prendas de ejemplo ya estaban presentes.', 'info');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
  els['btn-empty-restore-demo'].addEventListener('click', restoreDemo);
  els['btn-settings-restore-demo'].addEventListener('click', restoreDemo);

  // Detail modal: Before/After slider + view switch
  els['compare-range'].addEventListener('input', () => {
    els['compare-stage'].style.setProperty('--split', `${els['compare-range'].value}%`);
  });
  for (const btn of document.querySelectorAll('.view-mode-btn')) {
    btn.addEventListener('click', () => setCompareViewMode(btn.dataset.view));
  }

  // Detail modal: Regenerate with Gemini IA
  els['btn-regenerate'].addEventListener('click', async () => {
    if (!state.activeGarmentId) return;
    if (!hasAnyApiKey()) {
      els['regen-status'].textContent =
        'Configura tu clave de Gemini API primero en "API Gemini".';
      return;
    }

    const btn = els['btn-regenerate'];
    btn.disabled = true;
    els['regen-status'].textContent = 'Planchando y analizando con Gemini IA… puede tardar unos segundos.';

    try {
      const res = await fetch(`/api/garments/${encodeURIComponent(state.activeGarmentId)}/regenerate`, {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          presentation: els['regen-presentation'].value,
          imageModel: getSelectedImageModel(),
          reanalyze: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'No se pudo regenerar la prenda.');

      const idx = state.garments.findIndex((g) => g.id === data.garment.id);
      if (idx !== -1) state.garments[idx] = data.garment;
      populateDetailModal(data.garment);
      renderAll();
      els['regen-status'].textContent = 'Imagen y ficha actualizadas con Gemini IA.';
    } catch (err) {
      els['regen-status'].textContent = `Error: ${err.message}`;
    } finally {
      btn.disabled = false;
    }
  });

  // Detail modal: color picker sync
  els['edit-color-picker'].addEventListener('input', () => {
    els['edit-color-hex'].value = els['edit-color-picker'].value.toUpperCase();
  });
  els['edit-color-hex'].addEventListener('input', () => {
    if (/^#[0-9a-fA-F]{6}$/.test(els['edit-color-hex'].value)) {
      els['edit-color-picker'].value = els['edit-color-hex'].value;
    }
  });

  // Detail modal: save manual edits
  els['edit-garment-form'].addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeGarmentId) return;
    els['edit-status'].textContent = 'Guardando…';

    const payload = {
      nombre: els['edit-nombre'].value.trim(),
      categoria: els['edit-categoria'].value,
      formalidad: els['edit-formalidad'].value,
      resumen_para_ia: els['edit-resumen'].value.trim(),
      sugerencia_combinacion: els['edit-sugerencia'].value.trim(),
      colores: {
        principal: els['edit-color-nombre'].value.trim(),
        principal_hex: els['edit-color-hex'].value.trim().toUpperCase(),
      },
      diseno: {
        corte: els['edit-corte'].value.trim(),
        tejido_aparente: els['edit-tejido'].value.trim(),
        estampado: els['edit-estampado'].value.trim(),
      },
    };

    try {
      const res = await fetch(`/api/garments/${encodeURIComponent(state.activeGarmentId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'No se pudieron guardar los cambios.');

      const idx = state.garments.findIndex((g) => g.id === data.garment.id);
      if (idx !== -1) state.garments[idx] = data.garment;
      populateDetailModal(data.garment);
      renderAll();
      els['edit-status'].textContent = 'Cambios guardados.';
    } catch (err) {
      els['edit-status'].textContent = err.message;
    }
  });

  // Delete flow
  els['btn-request-delete'].addEventListener('click', () => {
    const garment = state.garments.find((g) => g.id === state.activeGarmentId);
    if (!garment) return;
    els['delete-garment-name'].textContent = garment.nombre;
    els['confirm-delete-dialog'].showModal();
  });

  els['confirm-delete-dialog'].addEventListener('close', async () => {
    if (els['confirm-delete-dialog'].returnValue !== 'delete') return;
    const idToDelete = state.activeGarmentId;
    if (!idToDelete) return;

    try {
      const res = await fetch(`/api/garments/${encodeURIComponent(idToDelete)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('No se pudo eliminar la prenda.');
      state.garments = state.garments.filter((g) => g.id !== idToDelete);
      state.selectedIds.delete(idToDelete);
      els['detail-dialog'].close();
      renderAll();
      showToast('Prenda eliminada del armario.', 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Export modal events
  els['export-scope'].addEventListener('change', renderExportPreview);
  els['export-preset'].addEventListener('change', renderExportPreview);
  els['export-focus-id'].addEventListener('change', renderExportPreview);

  for (const tab of [els['tab-md'], els['tab-json']]) {
    tab.addEventListener('click', () => {
      state.exportFormat = tab.dataset.format;
      for (const t of [els['tab-md'], els['tab-json']]) {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      }
      renderExportPreview();
    });
  }

  els['btn-download-export'].addEventListener('click', () => {
    const items = getExportGarments();
    const params = new URLSearchParams({
      format: state.exportFormat,
      preset: els['export-preset'].value,
      focus: els['export-focus-id'].value || '',
    });
    if (els['export-scope'].value !== 'all' || items.length !== state.garments.length) {
      params.set('ids', items.map((g) => g.id).join(','));
    }
    const link = document.createElement('a');
    link.href = `/api/export?${params.toString()}`;
    link.download =
      state.exportFormat === 'json' ? 'mi-armario-outfits.json' : 'prompt-armario-outfits.md';
    document.body.append(link);
    link.click();
    link.remove();
  });

  const verifyKeyInSettings = async (overrideKey = null) => {
    const keyToTest = overrideKey !== null ? overrideKey.trim() : getLocalApiKey();
    const headers = {};
    if (keyToTest) headers['x-gemini-api-key'] = keyToTest;

    els['settings-server-status'].className = 'server-status-box';
    els['settings-server-status'].textContent = 'Comprobando conexión con la API de Gemini…';

    try {
      const res = await fetch('/api/verify-key', {
        method: 'POST',
        headers,
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        els['settings-server-status'].className = 'server-status-box is-ready';
        els['settings-server-status'].textContent =
          data.message || 'Conexión verificada correctamente con la API de Gemini.';
        return { ok: true, data };
      }
      els['settings-server-status'].className = 'server-status-box is-error';
      els['settings-server-status'].textContent =
        data.message || 'Google rechazó la clave API de Gemini.';
      return { ok: false, data };
    } catch {
      els['settings-server-status'].className = 'server-status-box is-error';
      els['settings-server-status'].textContent =
        'No se pudo contactar con el servidor local para verificar la clave.';
      return { ok: false, data: null };
    }
  };

  // Settings form
  els['settings-form'].addEventListener('submit', async (e) => {
    e.preventDefault();
    const keyVal = els['settings-api-key'].value.trim();
    const modelVal = els['settings-image-model'].value;

    state.selectedImageModel = modelVal;
    if (keyVal) {
      state.localApiKey = keyVal;
    }

    try {
      if (keyVal) {
        localStorage.setItem(STORAGE_KEY_API, keyVal);
      }
      localStorage.setItem(STORAGE_KEY_MODEL, modelVal);
    } catch {
      // In-memory state already keeps values for this session inside restricted iframes
    }

    updateApiStatusUI();
    if (!hasAnyApiKey()) {
      els['process-mode-select'].value = 'simulate';
      els['settings-dialog'].close();
      showToast('Ajustes guardados.', 'success');
      return;
    }

    const result = await verifyKeyInSettings(keyVal || null);
    if (result.ok) {
      els['process-mode-select'].value = 'ai';
      els['settings-dialog'].close();
      showToast('Clave de Gemini verificada y ajustes guardados.', 'success');
    }
  });

  els['btn-test-api-key'].addEventListener('click', async () => {
    const typed = els['settings-api-key'].value.trim();
    if (typed) {
      state.localApiKey = typed;
      try {
        localStorage.setItem(STORAGE_KEY_API, typed);
      } catch {
        // ignore
      }
    }
    updateApiStatusUI();
    await verifyKeyInSettings(typed || null);
  });

  els['btn-clear-api-key'].addEventListener('click', () => {
    state.localApiKey = '';
    try {
      localStorage.removeItem(STORAGE_KEY_API);
    } catch {
      // ignore
    }
    els['settings-api-key'].value = '';
    updateApiStatusUI();
    if (!hasAnyApiKey()) {
      els['process-mode-select'].value = 'simulate';
    }
  });
}

async function init() {
  cacheElements();
  initCopyButtons();
  initDialogFallbacks();
  bindEvents();

  try {
    const [cfgRes, listRes] = await Promise.all([
      fetch('/api/config'),
      fetch('/api/garments'),
    ]);
    if (cfgRes.ok) {
      state.config = await cfgRes.json();
    }
    if (listRes.ok) {
      const data = await listRes.json();
      state.garments = data.garments || [];
    } else {
      const errData = await listRes.json().catch(() => ({}));
      showToast(errData.message || 'Error al cargar el armario.', 'error', 9000);
    }
  } catch {
    showToast('Error al cargar el armario local.', 'error');
  }

  applyAppModeUI();
  updateApiStatusUI();
  if (!hasAnyApiKey()) {
    els['process-mode-select'].value = 'simulate';
  }
  renderAll();
}

init();
