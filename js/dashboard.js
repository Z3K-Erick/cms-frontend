/**
 * DevBlog CMS — Lógica del Panel de Administración
 * ---------------------------------------------------------------
 * Vistas sincronizadas por hash (#dashboard, #editor?doc=<id>, #templates, #settings, #metrics)
 * Cumple con los criterios de UX (Tidwell & Neil) y contratos de cms-core-api.
 */
(function () {
  'use strict';

  const { Store, Auth, Utils } = window.DevBlog;
  const UI = window.UI;
  const esc = Utils.escapeHtml;

  if (!Auth.isAdmin()) {
    UI.openLogin();
    return;
  }

  const TABS = {
    dashboard: {
      title: 'Dashboard',
      subtitle: 'Administra tus documentos, revisa su estado y controla el flujo de publicación.',
      headerAction: { label: '+ Nuevo documento', cls: 'btn btn-primary btn-sm' },
    },
    editor: {
      title: 'Editor',
      subtitle: 'Redacta borradores con auto-guardado, aplica plantillas y gestiona su publicación.',
      headerAction: { label: '← Volver al listado', cls: 'btn btn-secondary btn-sm' },
    },
    templates: {
      title: 'Plantillas',
      subtitle: 'Crea y reutiliza estructuras base para tus documentos.',
      headerAction: { label: '+ Nueva plantilla', cls: 'btn btn-primary btn-sm' },
    },
    settings: {
      title: 'Configuración',
      subtitle: 'Reglas de edición de publicados, conexión API y perfil de administrador.',
      headerAction: { label: '↻ Probar conexión API', cls: 'btn btn-secondary btn-sm' },
    },
    metrics: {
      title: 'Métricas',
      subtitle: 'Telemetría de visitas, likes y rendimiento de documentos.',
      headerAction: { label: '↻ Actualizar métricas', cls: 'btn btn-primary btn-sm' },
    },
  };

  const TAB_ALIASES = {
    'mi-feed': 'editor',
    gestor: 'dashboard',
    perfil: 'settings',
    metricas: 'metrics',
  };

  const FONT_CATALOG = [
    {
      id: 'inter',
      label: 'Inter',
      category: 'Sans',
      keywords: 'sans moderna',
      stack: "'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    },
    {
      id: 'plus-jakarta-sans',
      label: 'Plus Jakarta Sans',
      category: 'Sans',
      keywords: 'sans moderna',
      stack: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    },
    {
      id: 'dm-sans',
      label: 'DM Sans',
      category: 'Sans',
      keywords: 'sans geometrica',
      stack: "'DM Sans', system-ui, -apple-system, sans-serif",
    },
    {
      id: 'open-sans',
      label: 'Open Sans',
      category: 'Sans',
      keywords: 'sans humanista',
      stack: "'Open Sans', system-ui, -apple-system, sans-serif",
    },
    {
      id: 'merriweather',
      label: 'Merriweather',
      category: 'Editorial Serif',
      keywords: 'serif editorial lectura',
      stack: "'Merriweather', Georgia, 'Times New Roman', serif",
    },
    {
      id: 'lora',
      label: 'Lora',
      category: 'Editorial Serif',
      keywords: 'serif editorial',
      stack: "'Lora', Georgia, 'Times New Roman', serif",
    },
    {
      id: 'playfair-display',
      label: 'Playfair Display',
      category: 'Editorial Serif',
      keywords: 'serif editorial titulos',
      stack: "'Playfair Display', Georgia, 'Times New Roman', serif",
    },
    {
      id: 'ibm-plex-mono',
      label: 'IBM Plex Mono (Render)',
      category: 'Monoespaciadas / Técnicas',
      keywords: 'mono tecnica render code',
      stack: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    },
    {
      id: 'jetbrains-mono',
      label: 'JetBrains Mono',
      category: 'Monoespaciadas / Técnicas',
      keywords: 'mono tecnica code',
      stack: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    },
    {
      id: 'space-mono',
      label: 'Space Mono',
      category: 'Monoespaciadas / Técnicas',
      keywords: 'mono tecnica retro',
      stack: "'Space Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    },
    {
      id: 'space-grotesk',
      label: 'Space Grotesk',
      category: 'Display modernas',
      keywords: 'display moderna tech',
      stack: "'Space Grotesk', system-ui, -apple-system, sans-serif",
    },
    {
      id: 'outfit',
      label: 'Outfit',
      category: 'Display modernas',
      keywords: 'display moderna geometrica',
      stack: "'Outfit', system-ui, -apple-system, sans-serif",
    },
  ];

  const FONT_FAMILIES = Object.fromEntries(FONT_CATALOG.map((f) => [f.id, f.stack]));
  const FONT_ALIASES = {
    sans: 'inter',
    serif: 'merriweather',
    humanist: 'open-sans',
    mono: 'jetbrains-mono',
  };

  function normalizeFontKey(val) {
    const raw = String(val || '').trim().toLowerCase();
    if (FONT_FAMILIES[raw]) return raw;
    if (FONT_ALIASES[raw]) return FONT_ALIASES[raw];
    const byLabel = FONT_CATALOG.find((f) => f.label.toLowerCase() === raw);
    return byLabel ? byLabel.id : 'inter';
  }

  function normalizeTextAlign(val) {
    const raw = String(val || '').trim().toLowerCase();
    return raw === 'center' || raw === 'right' ? raw : 'left';
  }

  const SIDEBAR_STORAGE_KEY = 'devblog_sidebar_collapsed';
  const THEME_STORAGE_KEY = 'devblog_theme';
  const VALID_THEMES = new Set(['blue', 'light', 'dark']);

  const state = {
    tab: 'dashboard',
    editingDocId: null,
    editingTemplateId: null,
    composerImage: '',
    modalPendingImage: '',
    autosaveTimer: null,
    lastRetryFn: null,
    apiErrorDismissed: false,
    livePreviewOpen: false,
    styleConfig: {
      fontFamily: 'inter',
      fontSize: 16,
      textAlign: 'left',
    },
    pendingDeleteIds: new Set(),
    pendingDeleteTimers: new Map(),
  };

  const $ = (sel) => document.querySelector(sel);

  /* ---------------------------------------------------------------
   * Selector de 3 temas (Azul predeterminado, Claro, Oscuro puro)
   * ------------------------------------------------------------- */
  function applyTheme(theme, persist = true) {
    const next = VALID_THEMES.has(theme) ? theme : 'blue';
    document.documentElement.setAttribute('data-theme', next);
    document.querySelectorAll('[data-theme-option]').forEach((btn) => {
      const active = btn.dataset.themeOption === next;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // noop
      }
    }
  }

  try {
    applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'blue', false);
  } catch {
    applyTheme('blue', false);
  }

  document.querySelectorAll('[data-theme-option]').forEach((btn) => {
    btn.addEventListener('click', () => applyTheme(btn.dataset.themeOption));
  });

  /* ---------------------------------------------------------------
   * Sidebar plegable con persistencia en localStorage
   * ------------------------------------------------------------- */
  const dashShell = $('.dash-shell');
  const sidebarCollapseBtn = $('#sidebar-collapse-btn');
  const sidebarExpandBtn = $('#sidebar-expand-btn');
  const topbarLogo = $('#topbar-logo');

  function setSidebarCollapsed(collapsed, persist = true) {
    if (!dashShell) return;
    dashShell.classList.toggle('is-sidebar-collapsed', collapsed);
    if (sidebarCollapseBtn) sidebarCollapseBtn.setAttribute('aria-expanded', String(!collapsed));
    if (sidebarExpandBtn) sidebarExpandBtn.hidden = !collapsed;
    if (topbarLogo) topbarLogo.hidden = !collapsed;
    if (persist) {
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed));
      } catch {
        // noop
      }
    }
  }

  try {
    if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true') {
      setSidebarCollapsed(true, false);
    }
  } catch {
    // noop
  }

  sidebarCollapseBtn?.addEventListener('click', () => setSidebarCollapsed(true));
  sidebarExpandBtn?.addEventListener('click', () => setSidebarCollapsed(false));

  /* ---------------------------------------------------------------
   * Deep-linking y sincronización de URL (#vista?param=valor)
   * Usa history.replaceState para no contaminar el historial Atrás/Adelante
   * ------------------------------------------------------------- */
  function parseHashRoute() {
    const raw = (location.hash || '#dashboard').slice(1);
    const [rawPath, queryStr = ''] = raw.split('?');
    const cleanPath = TAB_ALIASES[rawPath] || rawPath;
    const tab = TABS[cleanPath] ? cleanPath : 'dashboard';
    const params = new URLSearchParams(queryStr);
    return {
      tab,
      docId: params.get('doc') || null,
      templateId: params.get('template') || null,
    };
  }

  function buildHash(tab, params = {}) {
    const search = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) search.set(k, v);
    });
    const qs = search.toString();
    return `#${tab}${qs ? `?${qs}` : ''}`;
  }

  function navigateTo(tab, params = {}) {
    const targetHash = buildHash(tab, params);
    if (location.hash !== targetHash) {
      history.replaceState(null, '', targetHash);
    }
    applyRoute(parseHashRoute());
  }

  function updateConnectionPill(syncing = false) {
    const pill = $('#api-connection-pill');
    if (!pill) return;
    pill.classList.remove('is-online', 'is-offline', 'is-syncing');
    if (syncing) {
      pill.textContent = 'Sincronizando...';
      pill.classList.add('is-syncing');
      pill.title = 'Verificando conexión con la API...';
      return;
    }
    const online = Store.isApiOnline();
    if (online === true) {
      pill.textContent = 'API conectada';
      pill.classList.add('is-online');
      pill.title = `${Store.apiUrl || 'API'} · Haz clic para reintentar`;
    } else if (online === false) {
      pill.textContent = 'Modo local (sin conexión)';
      pill.classList.add('is-offline');
      pill.title = 'Trabajando con respaldo local · Haz clic para reintentar';
    } else {
      pill.textContent = 'Sincronizando...';
      pill.classList.add('is-syncing');
    }
  }

  $('#api-connection-pill')?.addEventListener('click', () => {
    state.apiErrorDismissed = false;
    updateConnectionPill(true);
    refreshFromApi(true);
  });

  function showApiError(error, retryFn) {
    if (!error) return;
    state.lastRetryFn = typeof retryFn === 'function' ? retryFn : null;
    if (state.apiErrorDismissed) return;

    const banner = $('#api-error-banner');
    const text = $('#api-error-text');

    if (banner && text) {
      text.textContent = error.message;
      banner.hidden = false;
      const retryBtn = $('#api-retry-btn');
      if (retryBtn) retryBtn.hidden = !error.retryable && !state.lastRetryFn;
    }

    UI.toast(error.message, 'error', {
      actionLabel: error.retryable && state.lastRetryFn ? 'Reintentar' : undefined,
      onAction: state.lastRetryFn,
    });
  }

  function hideApiError() {
    const banner = $('#api-error-banner');
    if (banner) banner.hidden = true;
  }

  $('#api-retry-btn')?.addEventListener('click', async () => {
    state.apiErrorDismissed = false;
    hideApiError();
    if (state.lastRetryFn) {
      await state.lastRetryFn();
    } else {
      await refreshFromApi();
    }
  });

  $('#api-dismiss-btn')?.addEventListener('click', () => {
    state.apiErrorDismissed = true;
    hideApiError();
  });

  function applyRoute(route) {
    state.tab = route.tab;
    const info = TABS[state.tab];

    $('#dash-title').textContent = info.title;
    $('#dash-subtitle').textContent = info.subtitle;
    $('#dash-crumb').textContent = info.title;
    document.title = `${info.title} — {EG} DevBlog`;

    const actionBtn = $('#header-action-btn');
    if (actionBtn) {
      actionBtn.textContent = info.headerAction.label;
      actionBtn.className = info.headerAction.cls;
    }

    const livePreviewBtn = $('#toggle-live-preview-btn');
    if (livePreviewBtn) {
      livePreviewBtn.hidden = state.tab !== 'editor';
    }

    const dashContent = $('.dash-content');
    if (dashContent) {
      dashContent.classList.toggle('is-live-preview-open', state.tab === 'editor' && state.livePreviewOpen);
    }

    document.querySelectorAll('[data-tab]').forEach((el) => {
      const active = el.dataset.tab === state.tab;
      el.classList.toggle('is-active', active);
      if (el.getAttribute('role') === 'tab') el.setAttribute('aria-selected', String(active));
    });

    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.hidden = panel.id !== `panel-${state.tab}`;
    });

    if (state.tab === 'dashboard') renderTable();
    if (state.tab === 'editor') loadEditorRoute(route.docId, route.templateId);
    if (state.tab === 'templates') renderTemplates();
    if (state.tab === 'settings') renderSettingsTab();
    if (state.tab === 'metrics') renderAnalyticsTab();
  }

  window.addEventListener('hashchange', () => applyRoute(parseHashRoute()));

  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || href === '#') return;
    e.preventDefault();
    if (location.hash !== href) {
      history.replaceState(null, '', href);
    }
    applyRoute(parseHashRoute());
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (btn.tagName === 'BUTTON') {
        e.preventDefault();
        navigateTo(btn.dataset.tab);
      }
    });
  });

  $('#header-action-btn')?.addEventListener('click', () => {
    if (state.tab === 'dashboard') {
      navigateTo('editor');
    } else if (state.tab === 'editor') {
      navigateTo('dashboard');
    } else if (state.tab === 'templates') {
      openTemplateForm(null);
    } else if (state.tab === 'settings') {
      refreshFromApi(true);
    } else if (state.tab === 'metrics') {
      renderAnalyticsTab(true);
    }
  });

  /* ---------------------------------------------------------------
   * Editor Visual Asistido
   * ------------------------------------------------------------- */
  let activeTextareaForModal = null;
  let savedCursorPos = null;

  const undoHistory = {
    stack: [''],
    index: 0,
    ignoreInput: false,
    reset(initialValue = '') {
      this.stack = [String(initialValue)];
      this.index = 0;
    },
    push(val) {
      if (this.ignoreInput) return;
      if (this.stack[this.index] === val) return;
      this.stack = this.stack.slice(0, this.index + 1);
      this.stack.push(val);
      if (this.stack.length > 100) {
        this.stack.shift();
      } else {
        this.index += 1;
      }
    },
    undo(textarea) {
      if (!textarea || this.index <= 0) return false;
      this.index -= 1;
      this.ignoreInput = true;
      textarea.value = this.stack[this.index];
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      this.ignoreInput = false;
      return true;
    },
    redo(textarea) {
      if (!textarea || this.index >= this.stack.length - 1) return false;
      this.index += 1;
      this.ignoreInput = true;
      textarea.value = this.stack[this.index];
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      this.ignoreInput = false;
      return true;
    },
  };

  function insertFormatting(textarea, prefix, suffix, defaultText) {
    if (!textarea || textarea.disabled) return;
    textarea.focus();
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const val = textarea.value;
    const selected = val.substring(start, end);
    const insert = selected.length > 0 ? selected : defaultText;
    const replacement = prefix + insert + suffix;

    if (typeof textarea.setRangeText === 'function') {
      textarea.setRangeText(replacement, start, end, 'select');
      const newStart = start + prefix.length;
      const newEnd = newStart + insert.length;
      textarea.setSelectionRange(newStart, newEnd);
    } else {
      textarea.value = val.substring(0, start) + replacement + val.substring(end);
    }

    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function updateEditorMetrics() {
    const tx = $('#composer-content');
    const wordEl = $('#editor-word-count');
    const readEl = $('#editor-read-time');
    if (!tx || !wordEl || !readEl) return;
    const text = tx.value.trim();
    const words = text ? text.split(/\s+/).length : 0;
    const mins = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
    wordEl.textContent = `${words} ${words === 1 ? 'palabra' : 'palabras'}`;
    readEl.textContent = `${mins} min de lectura`;
  }

  function clampFontSize(val) {
    const n = parseInt(val, 10);
    if (Number.isNaN(n)) return 16;
    return Math.min(26, Math.max(13, n));
  }

  function applyEditorTypography() {
    const tx = $('#composer-content');
    const fontLabelEl = $('#editor-font-picker-label');
    const sizeInput = $('#editor-font-size');
    const familyKey = normalizeFontKey(state.styleConfig.fontFamily);
    const fontSize = clampFontSize(state.styleConfig.fontSize);
    const textAlign = normalizeTextAlign(state.styleConfig.textAlign);
    const fontMeta = FONT_CATALOG.find((f) => f.id === familyKey) || FONT_CATALOG[0];

    state.styleConfig.fontFamily = familyKey;
    state.styleConfig.fontSize = fontSize;
    state.styleConfig.textAlign = textAlign;

    if (fontLabelEl) {
      fontLabelEl.textContent = fontMeta.label;
      fontLabelEl.style.fontFamily = fontMeta.stack;
    }
    if (sizeInput) sizeInput.value = String(fontSize);

    document.querySelectorAll('.font-picker-option').forEach((opt) => {
      const active = opt.dataset.fontId === familyKey;
      opt.classList.toggle('is-active', active);
      opt.setAttribute('aria-selected', String(active));
    });

    document.querySelectorAll('[data-align]').forEach((btn) => {
      const active = btn.dataset.align === textAlign;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const stack = fontMeta.stack;
    if (tx) {
      tx.style.fontFamily = stack;
      tx.style.fontSize = `${fontSize}px`;
      tx.style.textAlign = textAlign;
    }

    const previewArticle = $('#live-preview-article');
    if (previewArticle) {
      previewArticle.style.setProperty('--doc-font-family', stack);
      previewArticle.style.setProperty('--doc-font-size', `${fontSize}px`);
      previewArticle.style.setProperty('--doc-text-align', textAlign);
    }
  }

  function updateLivePreview() {
    const pane = $('#live-preview-pane');
    const article = $('#live-preview-article');
    if (!pane || !article || !state.livePreviewOpen) return;

    const titleEl = $('#composer-title');
    const contentEl = $('#composer-content');
    const kindEl = $('#composer-kind');
    const layoutEl = $('#composer-layout');

    const title = titleEl?.value.trim() || 'Documento sin título';
    const content = contentEl?.value.trim() || '';
    const kind = kindEl?.value || 'Proyecto';
    const layout = layoutEl?.value || 'side';
    const tags = composerTags ? composerTags.get() : [];

    const rawUrl = imageInput?.value.trim() || '';
    const cover = state.composerImage || (rawUrl && !rawUrl.startsWith('Imagen cargada:') ? rawUrl : '');

    const md = window.DevBlog?.Markdown || window.Markdown;
    const renderedBody = content && md
      ? md.render(content).html
      : '<p class="muted">Empieza a escribir en el editor para ver tu documento en tiempo real...</p>';

    const coverHtml = cover
      ? `<div class="live-preview-cover live-preview-cover--${esc(layout)}"><img src="${esc(cover)}" alt="Portada"></div>`
      : '';

    const tagsHtml = tags.length
      ? `<div class="live-preview-tags">${tags.map((t, idx) => `<span class="tag tag--c${idx % 4}">${esc(t)}</span>`).join('')}</div>`
      : '';

    article.innerHTML = `
      ${coverHtml}
      <div class="live-preview-kicker">${esc(kind)}</div>
      <h1 class="live-preview-title">${esc(title)}</h1>
      ${tagsHtml}
      <div class="live-preview-body prose">${renderedBody}</div>
    `;
    applyEditorTypography();
  }

  function setLivePreviewOpen(open) {
    state.livePreviewOpen = Boolean(open);
    const workspace = $('#editor-workspace');
    const pane = $('#live-preview-pane');
    const btn = $('#toggle-live-preview-btn');
    const dashContent = $('.dash-content');

    if (workspace) workspace.classList.toggle('is-split-preview', state.livePreviewOpen);
    if (pane) pane.hidden = !state.livePreviewOpen;
    if (btn) {
      btn.setAttribute('aria-pressed', String(state.livePreviewOpen));
      btn.classList.toggle('is-active', state.livePreviewOpen);
    }
    if (dashContent) {
      dashContent.classList.toggle('is-live-preview-open', state.tab === 'editor' && state.livePreviewOpen);
    }
    if (state.livePreviewOpen) updateLivePreview();
  }

  $('#toggle-live-preview-btn')?.addEventListener('click', () => {
    setLivePreviewOpen(!state.livePreviewOpen);
  });

  function initEditorShell(shellEl) {
    if (!shellEl || shellEl.dataset.initialized) return;
    shellEl.dataset.initialized = 'true';

    const textarea = shellEl.querySelector('.editor-textarea');
    const cheatsheet = shellEl.querySelector('.editor-cheatsheet');
    const helpBtn = shellEl.querySelector('[data-toggle-help]');
    const toolBtns = shellEl.querySelectorAll('[data-tool]');
    const sizeMenuBtn = $('#editor-selection-size-btn');
    const sizeMenu = $('#editor-selection-size-menu');
    const fontPickerWrap = $('#editor-font-picker');
    const fontPickerBtn = $('#editor-font-picker-btn');
    const fontPickerMenu = $('#editor-font-picker-menu');
    const fontSearchInput = $('#editor-font-search');
    const fontListEl = $('#editor-font-list');
    const fontSizeInput = $('#editor-font-size');
    const fontDecBtn = $('#editor-font-dec');
    const fontIncBtn = $('#editor-font-inc');
    const alignBtns = shellEl.querySelectorAll('[data-align]');
    const dropWrap = $('#editor-drop-wrap');
    const dropOverlay = $('#editor-drop-overlay');

    helpBtn?.addEventListener('click', () => {
      if (cheatsheet) cheatsheet.hidden = !cheatsheet.hidden;
    });

    toolBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (textarea.disabled) return;
        const tool = btn.dataset.tool;
        if (tool === 'h2') insertFormatting(textarea, '\n\n## ', '\n', '01. Título de sección');
        else if (tool === 'h3') insertFormatting(textarea, '\n\n### ', '\n', 'Subtítulo');
        else if (tool === 'bold') insertFormatting(textarea, '**', '**', 'texto en negrita');
        else if (tool === 'italic') insertFormatting(textarea, '*', '*', 'texto en cursiva');
        else if (tool === 'code') insertFormatting(textarea, '\n\n```js\n', '\n```\n', '// Escribe tu código aquí');
        else if (tool === 'tip') insertFormatting(textarea, '\n\n> **LO QUE APRENDÍ:** ', '\n', 'Conclusión clave...');
        else if (tool === 'list') insertFormatting(textarea, '\n- ', '\n- Elemento 2\n- Elemento 3\n', 'Elemento 1');
        else if (tool === 'image') openImagePopover(textarea);
      });
    });

    // Menú de tamaño puntual para texto seleccionado
    sizeMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (textarea.disabled || !sizeMenu) return;
      const opening = sizeMenu.hidden;
      sizeMenu.hidden = !opening;
      sizeMenuBtn.setAttribute('aria-expanded', String(opening));
    });

    sizeMenu?.querySelectorAll('[data-selection-size]').forEach((item) => {
      item.addEventListener('click', () => {
        const sizeKey = item.dataset.selectionSize;
        sizeMenu.hidden = true;
        sizeMenuBtn?.setAttribute('aria-expanded', 'false');
        insertFormatting(textarea, `<span data-size="${sizeKey}">`, '</span>', 'texto');
      });
    });

    document.addEventListener('click', (e) => {
      if (sizeMenu && !sizeMenu.hidden && !e.target.closest('.tool-dropdown-wrap')) {
        sizeMenu.hidden = true;
        sizeMenuBtn?.setAttribute('aria-expanded', 'false');
      }
      if (fontPickerMenu && !fontPickerMenu.hidden && !e.target.closest('#editor-font-picker')) {
        fontPickerMenu.hidden = true;
        fontPickerBtn?.setAttribute('aria-expanded', 'false');
      }
    });

    // Catálogo de 12 tipografías con buscador rápido en vivo
    function renderFontPickerList(query = '') {
      if (!fontListEl) return;
      const q = query.trim().toLowerCase();
      const filtered = FONT_CATALOG.filter((f) => {
        if (!q) return true;
        const haystack = `${f.label} ${f.category} ${f.keywords} ${f.id}`.toLowerCase();
        return haystack.includes(q);
      });

      if (!filtered.length) {
        fontListEl.innerHTML = '<div class="font-picker-empty">Sin resultados para esa búsqueda</div>';
        return;
      }

      const groups = [];
      const seen = new Map();
      filtered.forEach((f) => {
        if (!seen.has(f.category)) {
          const list = [];
          seen.set(f.category, list);
          groups.push([f.category, list]);
        }
        seen.get(f.category).push(f);
      });

      fontListEl.innerHTML = groups
        .map(
          ([cat, items]) =>
            `<div class="font-picker-group">${esc(cat)}</div>` +
            items
              .map((f) => {
                const active = f.id === state.styleConfig.fontFamily;
                return `<button type="button" class="font-picker-option${active ? ' is-active' : ''}" role="option" aria-selected="${active}" data-font-id="${esc(f.id)}" style="font-family: ${esc(f.stack)}">${esc(f.label)}</button>`;
              })
              .join('')
        )
        .join('');
    }

    renderFontPickerList('');

    fontPickerBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (textarea.disabled || !fontPickerMenu) return;
      const opening = fontPickerMenu.hidden;
      fontPickerMenu.hidden = !opening;
      fontPickerBtn.setAttribute('aria-expanded', String(opening));
      if (opening && fontSearchInput) {
        fontSearchInput.value = '';
        renderFontPickerList('');
        requestAnimationFrame(() => fontSearchInput.focus());
      }
    });

    fontSearchInput?.addEventListener('input', () => {
      renderFontPickerList(fontSearchInput.value);
    });

    fontSearchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && fontPickerMenu) {
        fontPickerMenu.hidden = true;
        fontPickerBtn?.setAttribute('aria-expanded', 'false');
        fontPickerBtn?.focus();
      }
    });

    fontListEl?.addEventListener('click', (e) => {
      const opt = e.target.closest('.font-picker-option');
      if (!opt) return;
      state.styleConfig.fontFamily = normalizeFontKey(opt.dataset.fontId);
      if (fontPickerMenu) fontPickerMenu.hidden = true;
      fontPickerBtn?.setAttribute('aria-expanded', 'false');
      applyEditorTypography();
      updateLivePreview();
      scheduleAutosave();
    });

    // Alineación de texto: bloque seleccionado (:::align ... :::) o alineación base del documento
    alignBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (textarea.disabled) return;
        const align = normalizeTextAlign(btn.dataset.align);
        const hasSelection = textarea.selectionStart !== textarea.selectionEnd;
        if (hasSelection) {
          const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
          if (selected.includes('\n')) {
            insertFormatting(textarea, `\n:::${align}\n`, `\n:::\n`, '');
          } else {
            insertFormatting(textarea, `:::${align} `, ` :::`, '');
          }
          return;
        }
        state.styleConfig.textAlign = align;
        applyEditorTypography();
        updateLivePreview();
        scheduleAutosave();
      });
    });

    const updateBaseSize = (nextSize) => {
      state.styleConfig.fontSize = clampFontSize(nextSize);
      applyEditorTypography();
      updateLivePreview();
      scheduleAutosave();
    };

    fontDecBtn?.addEventListener('click', () => updateBaseSize(state.styleConfig.fontSize - 1));
    fontIncBtn?.addEventListener('click', () => updateBaseSize(state.styleConfig.fontSize + 1));
    fontSizeInput?.addEventListener('change', () => updateBaseSize(fontSizeInput.value));
    fontSizeInput?.addEventListener('input', () => {
      const val = parseInt(fontSizeInput.value, 10);
      if (val >= 13 && val <= 26) updateBaseSize(val);
    });

    // Contador de palabras, pila Undo/Redo y Vista Previa en vivo
    textarea?.addEventListener('input', () => {
      undoHistory.push(textarea.value);
      updateEditorMetrics();
      updateLivePreview();
    });

    // Atajos de teclado: Ctrl+B, Ctrl+I, Ctrl+S, Ctrl+Z, Ctrl+Y
    textarea?.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'b') {
        e.preventDefault();
        insertFormatting(textarea, '**', '**', 'texto en negrita');
      } else if (key === 'i') {
        e.preventDefault();
        insertFormatting(textarea, '*', '*', 'texto en cursiva');
      } else if (key === 's') {
        e.preventDefault();
        const doc = state.editingDocId ? Store.get(state.editingDocId) : null;
        const targetStatus = doc?.status === Store.STATUSES.PUBLICADO ? Store.STATUSES.PUBLICADO : Store.STATUSES.BORRADOR;
        saveEditorDocument(targetStatus);
      } else if (key === 'z' && !e.shiftKey) {
        if (undoHistory.undo(textarea)) e.preventDefault();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (undoHistory.redo(textarea)) e.preventDefault();
      }
    });

    // Pegado de imagen con Ctrl+V
    textarea?.addEventListener('paste', async (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((it) => it.type && it.type.startsWith('image/'));
      if (!imgItem) return;
      e.preventDefault();
      const file = imgItem.getAsFile();
      if (file) await openImagePopoverWithFile(textarea, file);
    });

    // Arrastrar y soltar imagen en el editor
    dropWrap?.addEventListener('dragover', (e) => {
      if (textarea.disabled) return;
      const hasFiles = Array.from(e.dataTransfer?.types || []).includes('Files');
      if (!hasFiles) return;
      e.preventDefault();
      if (dropOverlay) dropOverlay.hidden = false;
    });

    dropWrap?.addEventListener('dragleave', (e) => {
      if (!dropWrap.contains(e.relatedTarget) && dropOverlay) {
        dropOverlay.hidden = true;
      }
    });

    dropWrap?.addEventListener('drop', async (e) => {
      if (dropOverlay) dropOverlay.hidden = true;
      if (textarea.disabled) return;
      const file = Array.from(e.dataTransfer?.files || []).find((f) => f.type.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      await openImagePopoverWithFile(textarea, file);
    });
  }

  function updateCoverPreviewCard(containerEl, imgUrl, onRemove) {
    if (!containerEl) return;
    if (!imgUrl) {
      containerEl.hidden = true;
      containerEl.innerHTML = '';
      return;
    }
    containerEl.hidden = false;
    containerEl.innerHTML = `
      <img src="${esc(imgUrl)}" class="cover-preview-thumb" alt="Portada">
      <div class="cover-preview-info">
        <div class="cover-preview-title">Portada seleccionada</div>
        <div class="cover-preview-hint">Se mostrará en la tarjeta del documento</div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" data-remove-cover>Quitar</button>
    `;
    containerEl.querySelector('[data-remove-cover]')?.addEventListener('click', onRemove);
  }

  /* ---------------------------------------------------------------
   * Mini-Popover: Insertar y posicionar imagen (clic, Ctrl+V, drag&drop)
   * ------------------------------------------------------------- */
  const imgPopover = $('#image-insert-popover');
  const popoverBrowseBtn = $('#popover-browse-img');
  const popoverFileInput = $('#popover-img-file');
  const popoverUrlInput = $('#popover-img-url');
  const popoverCaptionInput = $('#popover-img-caption');
  const popoverPreview = $('#popover-img-preview');
  const popoverImgTag = $('#popover-img-tag');
  const popoverCloseBtn = $('#img-popover-close');
  const popoverCancelBtn = $('#img-popover-cancel');
  const popoverConfirmBtn = $('#img-popover-confirm');

  const popoverState = {
    pos: 'center',
    size: '60',
  };

  function setPopoverSelection(pos, size) {
    popoverState.pos = pos || 'center';
    popoverState.size = size || '60';
    imgPopover?.querySelectorAll('[data-img-pos]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.imgPos === popoverState.pos);
    });
    imgPopover?.querySelectorAll('[data-img-size]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.imgSize === popoverState.size);
    });
  }

  function openImagePopover(textarea) {
    activeTextareaForModal = textarea;
    savedCursorPos = { start: textarea.selectionStart, end: textarea.selectionEnd };
    if (!imgPopover) return;
    state.modalPendingImage = '';
    if (popoverUrlInput) popoverUrlInput.value = '';
    if (popoverCaptionInput) popoverCaptionInput.value = '';
    if (popoverPreview) popoverPreview.hidden = true;
    if (popoverImgTag) popoverImgTag.src = '';
    setPopoverSelection('center', '60');
    imgPopover.hidden = false;
    popoverUrlInput?.focus();
  }

  async function openImagePopoverWithFile(textarea, file) {
    openImagePopover(textarea);
    try {
      const dataUrl = await UI.readImage(file);
      state.modalPendingImage = dataUrl;
      if (popoverImgTag) popoverImgTag.src = dataUrl;
      if (popoverPreview) popoverPreview.hidden = false;
      if (popoverCaptionInput && !popoverCaptionInput.value.trim()) {
        popoverCaptionInput.value = (file.name || 'Captura').replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
      }
      popoverConfirmBtn?.focus();
    } catch (err) {
      closeImagePopover();
      UI.toast(err.message || 'No se pudo leer la imagen.', 'error');
    }
  }

  function closeImagePopover() {
    if (!imgPopover) return;
    imgPopover.hidden = true;
    activeTextareaForModal?.focus();
  }

  imgPopover?.querySelectorAll('[data-img-pos]').forEach((btn) => {
    btn.addEventListener('click', () => setPopoverSelection(btn.dataset.imgPos, popoverState.size));
  });

  imgPopover?.querySelectorAll('[data-img-size]').forEach((btn) => {
    btn.addEventListener('click', () => setPopoverSelection(popoverState.pos, btn.dataset.imgSize));
  });

  popoverBrowseBtn?.addEventListener('click', () => popoverFileInput?.click());

  popoverFileInput?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await UI.readImage(file);
      state.modalPendingImage = dataUrl;
      if (popoverImgTag) popoverImgTag.src = dataUrl;
      if (popoverPreview) popoverPreview.hidden = false;
      if (popoverCaptionInput && !popoverCaptionInput.value.trim()) {
        popoverCaptionInput.value = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
      }
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  });

  popoverUrlInput?.addEventListener('input', () => {
    const val = popoverUrlInput.value.trim();
    if (val) {
      state.modalPendingImage = '';
      if (popoverImgTag) popoverImgTag.src = val;
      if (popoverPreview) popoverPreview.hidden = false;
    } else if (!state.modalPendingImage) {
      if (popoverPreview) popoverPreview.hidden = true;
    }
  });

  popoverConfirmBtn?.addEventListener('click', () => {
    const finalUrl = state.modalPendingImage || popoverUrlInput?.value.trim();
    if (!finalUrl) {
      UI.toast('Selecciona una imagen o escribe una URL.', 'error');
      return;
    }
    const caption = popoverCaptionInput?.value.trim() || 'Captura';
    const mdSnippet = `\n\n![${caption}|pos=${popoverState.pos},size=${popoverState.size}](${finalUrl})\n\n`;

    if (activeTextareaForModal) {
      const tx = activeTextareaForModal;
      tx.focus();
      const start = savedCursorPos ? savedCursorPos.start : tx.selectionStart;
      const end = savedCursorPos ? savedCursorPos.end : tx.selectionEnd;
      if (typeof tx.setRangeText === 'function') {
        tx.setRangeText(mdSnippet, start, end, 'end');
      } else {
        tx.value = tx.value.substring(0, start) + mdSnippet + tx.value.substring(end);
      }
      tx.dispatchEvent(new Event('input', { bubbles: true }));
    }

    closeImagePopover();
    UI.toast('Imagen insertada en el documento.', 'success');
  });

  popoverCloseBtn?.addEventListener('click', closeImagePopover);
  popoverCancelBtn?.addEventListener('click', closeImagePopover);

  /* ---------------------------------------------------------------
   * Vista 2: Editor de Documentos + Auto-guardado + Contratos
   * ------------------------------------------------------------- */
  const composer = $('#composer');
  const composerEditorShell = $('#composer-editor-shell');
  if (composerEditorShell) initEditorShell(composerEditorShell);

  const composerTags = UI.TagInput($('#composer-tags'), ['Proyecto', 'UI/UX']);
  const imageInput = $('#composer-image-url');
  const fileInput = $('#composer-image-file');
  const composerCoverPreview = $('#composer-cover-preview');
  const templateSelect = $('#editor-template-select');
  const autosaveIndicator = $('#autosave-indicator');

  function populateTemplateSelector(selectedId = '') {
    if (!templateSelect) return;
    const templates = Store.allTemplates();
    templateSelect.innerHTML =
      '<option value="">Documento en blanco</option>' +
      templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (${esc(t.kind)})</option>`).join('');
    if (selectedId) templateSelect.value = selectedId;
  }

  function applyTemplateToEditor(templateId) {
    const tpl = Store.getTemplate(templateId);
    if (!tpl) return;
    if (!composer.title.value.trim()) {
      composer.title.value = tpl.name;
    }
    composer.content.value = tpl.content || '';
    if (composer.kind) composer.kind.value = tpl.kind || 'Proyecto';
    if (composer.layout) composer.layout.value = tpl.layout || 'side';
    composerTags.set(tpl.tags && tpl.tags.length ? tpl.tags : ['Proyecto']);
    undoHistory.reset(composer.content.value);
    updateEditorMetrics();
    updateLivePreview();
    scheduleAutosave();
    UI.toast(`Plantilla “${tpl.name}” aplicada al editor.`, 'info');
  }

  templateSelect?.addEventListener('change', () => {
    if (templateSelect.value) applyTemplateToEditor(templateSelect.value);
  });

  function setEditorLocked(locked, reason = '') {
    const banner = $('#editor-lock-banner');
    const text = $('#editor-lock-text');
    if (banner && text) {
      banner.hidden = !locked;
      text.textContent = locked ? `🔒 ${reason}` : '';
    }

    const controls = composer.querySelectorAll('input, textarea, select, button');
    controls.forEach((el) => {
      if (el.id === 'editor-cancel-btn') return;
      el.disabled = locked;
    });
  }

  function getEditorPayload() {
    const rawUrl = imageInput.value.trim();
    const cover =
      state.composerImage || (rawUrl && !rawUrl.startsWith('Imagen cargada:') ? rawUrl : '');
    return {
      title: composer.title.value.trim(),
      content: composer.content.value.trim(),
      kind: composer.kind?.value || 'Proyecto',
      layout: composer.layout?.value || 'side',
      image: cover,
      tags: composerTags.get(),
      template_id: templateSelect?.value || null,
      style_config: {
        font_family: state.styleConfig.fontFamily,
        font_size: state.styleConfig.fontSize,
        text_align: state.styleConfig.textAlign,
        fontFamily: state.styleConfig.fontFamily,
        fontSize: state.styleConfig.fontSize,
      },
    };
  }

  function scheduleAutosave() {
    if (!composer || composer.title.disabled) return;
    if (autosaveIndicator) autosaveIndicator.textContent = 'Guardando borrador...';
    clearTimeout(state.autosaveTimer);
    state.autosaveTimer = setTimeout(() => {
      const payload = getEditorPayload();
      if (!payload.title && !payload.content) {
        if (autosaveIndicator) autosaveIndicator.textContent = '';
        return;
      }
      Store.saveEditorAutosave(state.editingDocId, payload);
      if (autosaveIndicator) autosaveIndicator.textContent = 'Guardado hace un momento';
    }, 900);
  }

  composer?.addEventListener('input', () => {
    scheduleAutosave();
    updateLivePreview();
  });
  composer?.addEventListener('change', () => {
    scheduleAutosave();
    updateLivePreview();
  });
  $('#composer-tags')?.addEventListener('click', () => {
    setTimeout(() => {
      scheduleAutosave();
      updateLivePreview();
    }, 0);
  });
  $('#composer-tags')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      setTimeout(() => {
        scheduleAutosave();
        updateLivePreview();
      }, 0);
    }
  });

  function loadEditorRoute(docId, templateId) {
    populateTemplateSelector(templateId || '');
    clearTimeout(state.autosaveTimer);
    state.editingDocId = docId || null;
    state.composerImage = '';

    const doc = docId ? Store.get(docId) : null;
    const statusBadgeEl = $('#editor-status-badge');
    const archiveBtn = $('#editor-archive-btn');
    const reviewBtn = $('#editor-review-btn');
    const publishBtn = $('#editor-publish-btn');

    if (docId && !doc) {
      UI.toast('El documento solicitado no existe.', 'error');
      navigateTo('dashboard');
      return;
    }

    if (doc) {
      $('#editor-heading').textContent = 'Editar documento';
      $('#editor-subheading').textContent = `Editando “${doc.title}”`;
      if (statusBadgeEl) statusBadgeEl.innerHTML = UI.statusBadge(doc.status);

      composer.title.value = doc.title;
      composer.content.value = doc.content;
      if (composer.kind) composer.kind.value = doc.kind || 'Proyecto';
      if (composer.layout) composer.layout.value = doc.layout || 'side';
      composerTags.set(doc.tags || []);
      imageInput.value = doc.image || '';
      updateCoverPreviewCard(composerCoverPreview, doc.image || '', () => {
        state.composerImage = '';
        imageInput.value = '';
        updateCoverPreviewCard(composerCoverPreview, '');
      });

      const lock = Store.getDocumentLock(doc);
      setEditorLocked(lock.locked, lock.reason);

      if (archiveBtn) archiveBtn.hidden = doc.status === Store.STATUSES.ARCHIVADO;
      if (reviewBtn) reviewBtn.hidden = doc.status !== Store.STATUSES.BORRADOR;
      if (publishBtn) {
        publishBtn.textContent =
          doc.status === Store.STATUSES.PUBLICADO ? 'Guardar cambios' : 'Publicar documento';
      }

      // Recuperar autosave local si existe para este documento y no está bloqueado
      let restoredStyle = doc.style_config || null;
      if (!lock.locked) {
        const saved = Store.getEditorAutosave(doc.id);
        if (saved && saved.savedAt && new Date(saved.savedAt) > new Date(doc.updatedAt || doc.date)) {
          composer.title.value = saved.title || doc.title;
          composer.content.value = saved.content || doc.content;
          if (saved.style_config) restoredStyle = saved.style_config;
          if (autosaveIndicator) autosaveIndicator.textContent = 'Borrador recuperado automáticamente';
        } else if (autosaveIndicator) {
          autosaveIndicator.textContent = '';
        }
      } else if (autosaveIndicator) {
        autosaveIndicator.textContent = 'Solo lectura';
      }

      state.styleConfig = {
        fontFamily: normalizeFontKey(restoredStyle?.font_family || restoredStyle?.fontFamily),
        fontSize: clampFontSize(restoredStyle?.font_size ?? restoredStyle?.fontSize ?? 16),
        textAlign: normalizeTextAlign(restoredStyle?.text_align || restoredStyle?.textAlign),
      };
    } else {
      $('#editor-heading').textContent = 'Nuevo documento';
      $('#editor-subheading').textContent = 'Redacta tu borrador, aplica formato y gestiona su estado de publicación.';
      if (statusBadgeEl) statusBadgeEl.innerHTML = UI.statusBadge(Store.STATUSES.BORRADOR);
      setEditorLocked(false);

      if (archiveBtn) archiveBtn.hidden = true;
      if (reviewBtn) reviewBtn.hidden = false;
      if (publishBtn) publishBtn.textContent = 'Publicar documento';

      let restoredStyle = null;
      const savedNew = Store.getEditorAutosave(null);
      if (templateId) {
        composer.reset();
        composerTags.clear();
        updateCoverPreviewCard(composerCoverPreview, '');
        applyTemplateToEditor(templateId);
      } else if (savedNew && (savedNew.title || savedNew.content || savedNew.style_config)) {
        composer.title.value = savedNew.title || '';
        composer.content.value = savedNew.content || '';
        if (composer.kind && savedNew.kind) composer.kind.value = savedNew.kind;
        if (composer.layout && savedNew.layout) composer.layout.value = savedNew.layout;
        composerTags.set(savedNew.tags || ['Proyecto', 'UI/UX']);
        restoredStyle = savedNew.style_config || null;
        if (autosaveIndicator) autosaveIndicator.textContent = 'Borrador recuperado automáticamente';
      } else {
        composer.reset();
        composerTags.clear();
        updateCoverPreviewCard(composerCoverPreview, '');
        if (autosaveIndicator) autosaveIndicator.textContent = '';
      }

      state.styleConfig = {
        fontFamily: normalizeFontKey(restoredStyle?.font_family || restoredStyle?.fontFamily),
        fontSize: clampFontSize(restoredStyle?.font_size ?? restoredStyle?.fontSize ?? 16),
        textAlign: normalizeTextAlign(restoredStyle?.text_align || restoredStyle?.textAlign),
      };
    }

    undoHistory.reset(composer.content.value);
    applyEditorTypography();
    updateEditorMetrics();
    updateLivePreview();
  }

  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      state.composerImage = await UI.readImage(file);
      imageInput.value = `Imagen cargada: ${file.name}`;
      updateCoverPreviewCard(composerCoverPreview, state.composerImage, () => {
        state.composerImage = '';
        imageInput.value = '';
        updateCoverPreviewCard(composerCoverPreview, '');
        updateLivePreview();
        scheduleAutosave();
      });
      updateLivePreview();
      scheduleAutosave();
      UI.toast('Imagen de portada lista', 'success');
    } catch (error) {
      UI.toast(error.message, 'error');
    }
  });

  imageInput?.addEventListener('input', () => {
    const val = imageInput.value.trim();
    if (!state.composerImage && val) {
      updateCoverPreviewCard(composerCoverPreview, val, () => {
        imageInput.value = '';
        updateCoverPreviewCard(composerCoverPreview, '');
        updateLivePreview();
      });
    } else if (!val && !state.composerImage) {
      updateCoverPreviewCard(composerCoverPreview, '');
    }
    updateLivePreview();
  });

  async function saveEditorDocument(targetStatus) {
    const payload = getEditorPayload();
    if (!payload.title) {
      UI.toast('Escribe un título para tu documento.', 'error');
      composer.title.focus();
      return;
    }
    payload.content = payload.content || payload.title;

    let result;
    if (state.editingDocId) {
      result = await Store.updateDocument(state.editingDocId, {
        ...payload,
        status: targetStatus,
      });
    } else {
      result = await Store.createDocument({
        ...payload,
        status: targetStatus,
      });
    }

    updateConnectionPill();

    if (!result.ok) {
      showApiError(result.error, () => saveEditorDocument(targetStatus));
      return;
    }

    hideApiError();
    Store.clearEditorAutosave(state.editingDocId);
    if (result.offline && result.error) {
      UI.toast('Guardado localmente. Sin conexión con el servidor por ahora.', 'info', {
        actionLabel: 'Reintentar',
        onAction: () => refreshFromApi(true),
      });
    } else {
      const msg =
        targetStatus === Store.STATUSES.PUBLICADO
          ? 'Documento publicado correctamente.'
          : targetStatus === Store.STATUSES.EN_REVISION
          ? 'Documento enviado a revisión.'
          : 'Borrador guardado.';
      UI.toast(msg, 'success');
    }

    navigateTo('editor', { doc: result.doc.id });
  }

  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    saveEditorDocument(Store.STATUSES.PUBLICADO);
  });

  $('#editor-save-draft-btn')?.addEventListener('click', () => saveEditorDocument(Store.STATUSES.BORRADOR));

  $('#editor-review-btn')?.addEventListener('click', async () => {
    if (!state.editingDocId) {
      await saveEditorDocument(Store.STATUSES.EN_REVISION);
      return;
    }
    const res = await Store.transitionDocument(state.editingDocId, 'submit-review');
    updateConnectionPill();
    if (!res.ok) {
      showApiError(res.error, () => $('#editor-review-btn').click());
      return;
    }
    UI.toast('Documento enviado a revisión.', 'success');
    loadEditorRoute(state.editingDocId);
  });

  $('#editor-archive-btn')?.addEventListener('click', async () => {
    if (!state.editingDocId) return;
    await archiveDocumentWithConfirm(state.editingDocId);
  });

  $('#editor-cancel-btn')?.addEventListener('click', () => navigateTo('dashboard'));

  /* ---------------------------------------------------------------
   * Acciones destructivas con confirmación y reversibilidad (Deshacer)
   * ------------------------------------------------------------- */
  async function commitDeleteDocument(id) {
    state.pendingDeleteIds.delete(id);
    state.pendingDeleteTimers.delete(id);
    const res = await Store.removeDocument(id);
    updateConnectionPill();
    if (!res.ok) {
      showApiError(res.error, () => commitDeleteDocument(id));
      renderTable();
      return;
    }
    if (state.editingDocId === id) {
      navigateTo('dashboard');
    } else {
      renderTable();
    }
  }

  async function deleteDocumentWithUndo(id) {
    const doc = Store.get(id);
    if (!doc) return;
    const lock = Store.getDocumentLock(doc);
    if (lock.locked) {
      UI.toast(lock.reason, 'error');
      return;
    }

    // Para borradores: eliminación inmediata en UI con ventana de 5s para Deshacer sin modal bloqueante
    if (doc.status === Store.STATUSES.BORRADOR) {
      state.pendingDeleteIds.add(id);
      if (state.editingDocId === id) {
        navigateTo('dashboard');
      } else {
        renderTable();
      }

      const timerId = setTimeout(() => {
        commitDeleteDocument(id);
      }, 5000);
      state.pendingDeleteTimers.set(id, timerId);

      UI.toast(`Borrador “${doc.title}” eliminado.`, 'info', {
        duration: 5000,
        actionLabel: 'Deshacer',
        onAction: () => {
          const pendingTimer = state.pendingDeleteTimers.get(id);
          if (pendingTimer) clearTimeout(pendingTimer);
          state.pendingDeleteTimers.delete(id);
          state.pendingDeleteIds.delete(id);
          renderTable();
          UI.toast('Borrador restaurado.', 'success');
        },
      });
      return;
    }

    const confirmed = await UI.confirmDelete(doc.title);
    if (!confirmed) return;

    const res = await Store.removeDocument(id);
    updateConnectionPill();
    if (!res.ok) {
      showApiError(res.error, () => deleteDocumentWithUndo(id));
      return;
    }

    if (state.editingDocId === id) {
      navigateTo('dashboard');
    } else {
      renderTable();
    }

    UI.toast(`“${doc.title}” eliminado.`, 'info', {
      duration: 5000,
      actionLabel: 'Deshacer',
      onAction: async () => {
        await Store.restoreLocalDocument(res.deletedDoc);
        renderTable();
        UI.toast('Documento restaurado.', 'success');
      },
    });
  }

  async function archiveDocumentWithConfirm(id) {
    const doc = Store.get(id);
    if (!doc) return;
    const confirmed = await UI.confirmAction({
      title: '¿Archivar documento?',
      message: `“${doc.title}” pasará a estado ARCHIVADO y quedará bloqueado para edición y borrado.`,
      confirmText: 'Sí, archivar',
      danger: false,
    });
    if (!confirmed) return;

    const res = await Store.transitionDocument(id, 'archive');
    updateConnectionPill();
    if (!res.ok) {
      showApiError(res.error, () => archiveDocumentWithConfirm(id));
      return;
    }

    renderTable();
    if (state.tab === 'editor' && state.editingDocId === id) {
      loadEditorRoute(id);
    }

    UI.toast(`“${doc.title}” archivado.`, 'success');
  }

  async function transitionFromTable(id, action) {
    const res = await Store.transitionDocument(id, action);
    updateConnectionPill();
    if (!res.ok) {
      showApiError(res.error, () => transitionFromTable(id, action));
      return;
    }
    const labels = {
      'submit-review': 'Enviado a revisión.',
      publish: 'Documento publicado.',
      archive: 'Documento archivado.',
    };
    UI.toast(labels[action] || 'Estado actualizado.', 'success');
    renderTable();
  }

  /* ---------------------------------------------------------------
   * Vista 1: Dashboard / Lista de Documentos
   * ------------------------------------------------------------- */
  const filters = {
    search: $('#table-search'),
    status: $('#table-status'),
    category: $('#table-category'),
    sort: $('#table-sort'),
  };

  function hasActiveFilters() {
    return Boolean(
      (filters.search?.value.trim() || '') ||
      (filters.status?.value && filters.status.value !== 'TODOS') ||
      (filters.category?.value && filters.category.value !== 'todas')
    );
  }

  function syncStatusPills() {
    const currentStatus = filters.status?.value || 'TODOS';
    document.querySelectorAll('[data-status-filter]').forEach((pill) => {
      pill.classList.toggle('is-active', pill.dataset.statusFilter === currentStatus);
    });
  }

  function syncSortIndicator() {
    const indicator = $('#sort-direction-indicator');
    if (!indicator) return;
    indicator.textContent = filters.sort?.value === 'oldest' ? '↑' : '↓';
  }

  function renderTable() {
    const all = Store.all().filter((p) => !state.pendingDeleteIds.has(p.id));
    let posts = all;

    syncStatusPills();
    syncSortIndicator();

    const q = Utils.normalizeText(filters.search?.value.trim() || '');
    if (q) {
      posts = posts.filter((p) =>
        Utils.normalizeText(`${p.title} ${p.kind} ${p.tags.join(' ')}`).includes(q)
      );
    }
    if (filters.status && filters.status.value !== 'TODOS') {
      posts = posts.filter((p) => p.status === filters.status.value);
    }
    if (filters.category && filters.category.value !== 'todas') {
      posts = posts.filter(
        (p) => Utils.normalizeText(p.kind) === Utils.normalizeText(filters.category.value)
      );
    }
    if (filters.sort?.value === 'oldest') {
      posts = [...posts].reverse();
    }

    $('#table-summary').textContent = hasActiveFilters()
      ? `${posts.length} de ${all.length} ${all.length === 1 ? 'documento' : 'documentos'}`
      : `${all.length} ${all.length === 1 ? 'documento' : 'documentos'}`;

    const wrap = $('#dashboard-table-wrap');
    const emptyEl = $('#table-empty');
    const body = $('#table-body');

    if (posts.length === 0) {
      if (wrap) wrap.hidden = true;
      if (emptyEl) {
        emptyEl.hidden = false;
        const filtering = all.length > 0 && hasActiveFilters();
        $('#table-empty-title').textContent = filtering ? 'Sin coincidencias' : 'Aún no hay documentos';
        $('#table-empty-desc').textContent = filtering
          ? 'Ningún documento coincide con los filtros actuales.'
          : 'Crea tu primer borrador o usa una plantilla para empezar a publicar.';
        const btn = $('#table-empty-action');
        btn.textContent = filtering ? 'Limpiar filtros' : '+ Crear primer documento';
        btn.dataset.emptyMode = filtering ? 'clear' : 'create';
      }
      body.innerHTML = '';
      return;
    }

    if (wrap) wrap.hidden = false;
    if (emptyEl) emptyEl.hidden = true;

    body.innerHTML = posts
      .map((p) => {
        const lock = Store.getDocumentLock(p);
        const disabledAttr = lock.locked ? `disabled title="${esc(lock.reason)}"` : '';
        const canSubmitReview = p.status === Store.STATUSES.BORRADOR;
        const canPublish = p.status === Store.STATUSES.BORRADOR || p.status === Store.STATUSES.EN_REVISION;
        const canArchive = p.status !== Store.STATUSES.ARCHIVADO;

        return `
          <tr>
            <td>
              <a class="table-title" href="${buildHash('editor', { doc: p.id })}">${esc(p.title)}</a>
              ${lock.locked ? `<div class="lock-notice">🔒 ${esc(lock.reason)}</div>` : ''}
            </td>
            <td class="muted">${esc(p.kind || 'Proyecto')} · ${esc(p.category)}</td>
            <td class="nowrap muted">${Utils.formatDate(p.date)}</td>
            <td>${UI.statusBadge(p.status)}</td>
            <td>
              <div class="table-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${esc(p.id)}" ${disabledAttr}>${UI.Icons.edit}<span>Editar</span></button>
                ${canSubmitReview ? `<button type="button" class="btn btn-secondary btn-sm" data-action="submit-review" data-id="${esc(p.id)}">A revisión</button>` : ''}
                ${canPublish ? `<button type="button" class="btn btn-secondary btn-sm" data-action="publish" data-id="${esc(p.id)}">Publicar</button>` : ''}
                ${canArchive ? `<button type="button" class="btn btn-secondary btn-sm" data-action="archive" data-id="${esc(p.id)}">Archivar</button>` : ''}
                <button type="button" class="btn btn-secondary btn-sm btn-danger-soft" data-action="delete" data-id="${esc(p.id)}" ${disabledAttr}>${UI.Icons.trash}<span>Borrar</span></button>
              </div>
            </td>
          </tr>`;
      })
      .join('');
  }

  Object.values(filters).forEach((el) => el?.addEventListener('input', renderTable));

  $('#status-filter-pills')?.addEventListener('click', (e) => {
    const pill = e.target.closest('[data-status-filter]');
    if (!pill || !filters.status) return;
    filters.status.value = pill.dataset.statusFilter;
    renderTable();
  });

  $('#table-sort-btn')?.addEventListener('click', () => {
    if (!filters.sort) return;
    filters.sort.value = filters.sort.value === 'oldest' ? 'recent' : 'oldest';
    renderTable();
  });

  $('#table-empty-action')?.addEventListener('click', (e) => {
    if (e.target.dataset.emptyMode === 'clear') {
      if (filters.search) filters.search.value = '';
      if (filters.status) filters.status.value = 'TODOS';
      if (filters.category) filters.category.value = 'todas';
      renderTable();
    } else {
      navigateTo('editor');
    }
  });

  $('#table-body')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || btn.disabled) return;
    const { action, id } = btn.dataset;
    if (action === 'edit') navigateTo('editor', { doc: id });
    else if (action === 'delete') deleteDocumentWithUndo(id);
    else if (action === 'archive') archiveDocumentWithConfirm(id);
    else if (action === 'submit-review' || action === 'publish') transitionFromTable(id, action);
  });

  /* ---------------------------------------------------------------
   * Vista 3: Plantillas (/api/v1/templates)
   * ------------------------------------------------------------- */
  const tplCard = $('#template-form-card');
  const tplForm = $('#template-form');

  function openTemplateForm(tpl) {
    state.editingTemplateId = tpl ? tpl.id : null;
    $('#template-form-title').textContent = tpl ? `Editar plantilla: ${tpl.name}` : 'Nueva plantilla';
    tplForm.name.value = tpl ? tpl.name : '';
    tplForm.kind.value = tpl ? tpl.kind : 'Proyecto';
    tplForm.description.value = tpl ? tpl.description : '';
    tplForm.content.value = tpl ? tpl.content : '';
    tplCard.hidden = false;
    tplForm.name.focus();
  }

  function closeTemplateForm() {
    state.editingTemplateId = null;
    tplForm.reset();
    tplCard.hidden = true;
  }

  function renderTemplates() {
    const list = Store.allTemplates();
    $('#templates-count').textContent = `${list.length} ${list.length === 1 ? 'plantilla' : 'plantillas'}`;
    const container = $('#templates-list');
    const emptyEl = $('#templates-empty');

    if (list.length === 0) {
      container.innerHTML = '';
      container.hidden = true;
      emptyEl.hidden = false;
      return;
    }

    container.hidden = false;
    emptyEl.hidden = true;
    container.innerHTML = list
      .map(
        (tpl) => `
        <article class="template-card">
          <div>
            <div class="template-card-head">
              <h3 class="template-card-title">${esc(tpl.name)}</h3>
              <span class="tag tag--c0">${esc(tpl.kind || 'Proyecto')}</span>
            </div>
            <p class="template-card-desc">${esc(tpl.description || 'Plantilla lista para usar en el editor.')}</p>
          </div>
          <div class="template-card-actions">
            <button type="button" class="btn btn-primary btn-sm" data-tpl-action="use" data-id="${esc(tpl.id)}">Usar plantilla</button>
            <button type="button" class="btn btn-secondary btn-sm" data-tpl-action="edit" data-id="${esc(tpl.id)}">Editar</button>
            <button type="button" class="btn btn-secondary btn-sm btn-danger-soft" data-tpl-action="delete" data-id="${esc(tpl.id)}">Eliminar</button>
          </div>
        </article>`
      )
      .join('');
  }

  $('#templates-empty-action')?.addEventListener('click', () => openTemplateForm(null));
  $('#tpl-cancel-btn')?.addEventListener('click', closeTemplateForm);

  tplForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = tplForm.name.value.trim();
    if (!name) {
      UI.toast('Escribe un nombre para la plantilla.', 'error');
      tplForm.name.focus();
      return;
    }

    const payload = {
      name,
      kind: tplForm.kind.value,
      description: tplForm.description.value.trim(),
      content: tplForm.content.value,
    };

    const res = state.editingTemplateId
      ? await Store.updateTemplate(state.editingTemplateId, payload)
      : await Store.createTemplate(payload);

    updateConnectionPill();
    if (!res.ok) {
      showApiError(res.error, () => tplForm.dispatchEvent(new Event('submit')));
      return;
    }

    closeTemplateForm();
    renderTemplates();
    UI.toast('Plantilla guardada correctamente.', 'success');
  });

  $('#templates-list')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-tpl-action]');
    if (!btn) return;
    const { tplAction, id } = btn.dataset;
    const tpl = Store.getTemplate(id);
    if (!tpl) return;

    if (tplAction === 'use') {
      navigateTo('editor', { template: id });
    } else if (tplAction === 'edit') {
      openTemplateForm(tpl);
    } else if (tplAction === 'delete') {
      const ok = await UI.confirmAction({
        title: '¿Eliminar plantilla?',
        message: `Se eliminará la plantilla “${tpl.name}”. Los documentos ya creados con ella no se verán afectados.`,
        confirmText: 'Sí, eliminar',
        danger: true,
      });
      if (!ok) return;
      const res = await Store.removeTemplate(id);
      updateConnectionPill();
      if (!res.ok) {
        showApiError(res.error, () => btn.click());
        return;
      }
      renderTemplates();
      UI.toast('Plantilla eliminada.', 'info');
    }
  });

  /* ---------------------------------------------------------------
   * Vista 4: Configuración
   * ------------------------------------------------------------- */
  function renderSettingsTab() {
    const cfg = Store.getSiteConfig();
    const allowCheckbox = $('#cfg-allow-published-edit');
    if (allowCheckbox) allowCheckbox.checked = Boolean(cfg.allow_published_edit);

    const apiDisplay = $('#cfg-api-url-display');
    if (apiDisplay) apiDisplay.textContent = Store.apiUrl || 'No configurada';

    const pForm = $('#dash-profile-form');
    if (pForm) {
      pForm.name.value = cfg.profile.name || '';
      pForm.role.value = cfg.profile.role || '';
      pForm.bio.value = cfg.profile.bio || '';
      pForm.location.value = cfg.profile.location || '';
      pForm.githubUrl.value = cfg.profile.githubUrl || '';
      const sideName = document.querySelector('.dash-user-name');
      if (sideName) sideName.textContent = cfg.profile.name || 'Erick';
    }
  }

  $('#dash-contract-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const allow = Boolean($('#cfg-allow-published-edit')?.checked);
    Store.saveSiteConfig({ allow_published_edit: allow });
    UI.toast(
      allow
        ? 'Edición de publicados habilitada.'
        : 'Documentos publicados protegidos contra edición y borrado.',
      'success'
    );
  });

  $('#dash-profile-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target;
    Store.saveSiteConfig({
      profile: {
        name: f.name.value.trim() || 'Erick',
        role: f.role.value.trim() || 'Estudiante de Ingeniería · Dev',
        bio: f.bio.value.trim(),
        location: f.location.value.trim(),
        githubUrl: f.githubUrl.value.trim(),
      },
    });
    renderSettingsTab();
    UI.toast('Perfil actualizado.', 'success');
  });

  $('#avatar-upload-input')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await UI.readImage(file, 400);
      if (Store.setAvatar(dataUrl)) {
        UI.syncAvatars();
        UI.toast('Foto de perfil actualizada', 'success');
      }
    } catch (error) {
      UI.toast(error.message, 'error');
    }
  });

  $('#logout-btn')?.addEventListener('click', () => {
    Auth.logout();
    UI.openLogin();
  });

  /* ---------------------------------------------------------------
   * Vista 5: Métricas (/api/v1/documents/metrics)
   * ------------------------------------------------------------- */
  async function renderAnalyticsTab(showFeedback = false) {
    const root = $('#analytics-root');
    if (!root) return;

    const data = await Store.getAnalyticsSummary();
    updateConnectionPill();

    const totalViews = Number(data.total_views) || 0;
    const totalLikes = Number(data.total_likes) || 0;
    const topPosts = Array.isArray(data.top_posts) ? data.top_posts : [];
    const viewsByTag = data.views_by_tag && typeof data.views_by_tag === 'object' ? data.views_by_tag : {};
    const topPost = topPosts.length > 0 ? topPosts[0] : null;
    const tagEntries = Object.entries(viewsByTag);
    const maxTagViews = tagEntries.length > 0 ? Math.max(...tagEntries.map(([, v]) => Number(v) || 0), 1) : 1;

    root.innerHTML = `
      <div class="analytics-toolbar">
        <div class="analytics-status-info">
          <span class="analytics-live-dot" aria-hidden="true"></span>
          <span><strong>${data.source === 'api' ? 'Métricas en vivo' : 'Métricas locales'}</strong> · ${
            data.source === 'api' ? 'Sincronizadas con cms-core-api' : 'Calculadas desde el respaldo local'
          }</span>
        </div>
      </div>

      <div class="analytics-kpi-grid">
        <div class="kpi-card kpi-card--views">
          <div class="kpi-card-header"><span class="kpi-title">Vistas Totales</span></div>
          <div class="kpi-value">${totalViews.toLocaleString('es-MX')}</div>
          <p class="kpi-desc">Lecturas acumuladas en los documentos.</p>
        </div>

        <div class="kpi-card kpi-card--likes">
          <div class="kpi-card-header"><span class="kpi-title">Likes Totales</span></div>
          <div class="kpi-value">${totalLikes.toLocaleString('es-MX')}</div>
          <p class="kpi-desc">Reacciones registradas en tus publicaciones.</p>
        </div>

        <div class="kpi-card kpi-card--top">
          <div class="kpi-card-header"><span class="kpi-title">Documento destacado</span></div>
          ${
            topPost
              ? `<p class="kpi-top-post-title" title="${esc(topPost.title)}">${esc(topPost.title)}</p>
                 <div class="kpi-top-post-stats">
                   <span>👁️ <strong>${Number(topPost.views) || 0}</strong> vistas</span>
                   <span>❤️ <strong>${Number(topPost.likes) || 0}</strong> likes</span>
                 </div>`
              : `<p class="kpi-value" style="font-size:1.4rem;">—</p>
                 <p class="kpi-desc">Sin lecturas registradas aún.</p>`
          }
        </div>
      </div>

      <div class="analytics-grid-2">
        <div class="analytics-card">
          <div class="analytics-card-head">
            <h2 class="analytics-card-title">Top Documentos</h2>
            <span class="analytics-badge">${topPosts.length}</span>
          </div>
          ${
            topPosts.length === 0
              ? `<div class="empty-state" style="padding:24px 12px;">
                   <p class="empty-state-title">Sin documentos</p>
                   <p>Crea un documento para comenzar a medir su rendimiento.</p>
                 </div>`
              : `<div class="ranking-list">
                   ${topPosts
                     .map(
                       (p, idx) => `
                     <div class="ranking-item">
                       <span class="ranking-pos">${idx + 1}</span>
                       <div class="ranking-content">
                         <span class="ranking-title">
                           <a href="${buildHash('editor', { doc: p.id })}">${esc(p.title)}</a>
                         </span>
                         <div class="ranking-meta">${UI.statusBadge(p.status)}</div>
                       </div>
                       <div class="ranking-stats">
                         <span class="ranking-stat-pill">👁️ ${p.views || 0}</span>
                         <span class="ranking-stat-pill">❤️ ${p.likes || 0}</span>
                       </div>
                     </div>`
                     )
                     .join('')}
                 </div>`
          }
        </div>

        <div class="analytics-card">
          <div class="analytics-card-head">
            <h2 class="analytics-card-title">Rendimiento por Etiqueta</h2>
            <span class="analytics-badge">${tagEntries.length}</span>
          </div>
          ${
            tagEntries.length === 0
              ? `<div class="empty-state" style="padding:24px 12px;">
                   <p class="empty-state-title">Sin etiquetas con vistas</p>
                   <p>Las métricas por etiqueta aparecerán aquí.</p>
                 </div>`
              : `<div class="tag-bars-list">
                   ${tagEntries
                     .map(([tag, views]) => {
                       const v = Number(views) || 0;
                       const pct = Math.round((v / maxTagViews) * 100);
                       return `
                         <div class="tag-bar-item">
                           <div class="tag-bar-header">
                             <span class="tag-bar-name">#${esc(tag)}</span>
                             <span class="tag-bar-metrics"><strong>${v.toLocaleString('es-MX')}</strong> vistas</span>
                           </div>
                           <div class="tag-progress-track">
                             <div class="tag-progress-fill" style="width: ${Math.max(4, pct)}%;"></div>
                           </div>
                         </div>`;
                     })
                     .join('')}
                 </div>`
          }
        </div>
      </div>
    `;

    if (showFeedback) {
      UI.toast('Métricas actualizadas.', 'success');
    }
  }

  /* ---------------------------------------------------------------
   * Sincronización inicial
   * ------------------------------------------------------------- */
  async function refreshFromApi(showFeedback = false) {
    const res = await Store.syncFromApi();
    updateConnectionPill();
    if (!res.ok && showFeedback && res.error) {
      showApiError(res.error, () => refreshFromApi(true));
    } else if (res.ok) {
      state.apiErrorDismissed = false;
      hideApiError();
      if (showFeedback) UI.toast('Sincronizado con la API.', 'success');
    }
  }

  window.addEventListener('devblog:synced', () => {
    updateConnectionPill();
    if (state.tab === 'dashboard') renderTable();
    if (state.tab === 'templates') renderTemplates();
    if (state.tab === 'settings') renderSettingsTab();
    if (UI.syncAvatars) UI.syncAvatars();
  });

  applyRoute(parseHashRoute());
  refreshFromApi(false);
})();
