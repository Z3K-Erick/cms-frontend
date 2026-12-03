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

  const state = {
    tab: 'dashboard',
    editingDocId: null,
    editingTemplateId: null,
    composerImage: '',
    modalPendingImage: '',
    autosaveTimer: null,
    lastRetryFn: null,
  };

  const $ = (sel) => document.querySelector(sel);

  /* ---------------------------------------------------------------
   * Deep-linking y sincronización de URL (#vista?param=valor)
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
      location.hash = targetHash;
    } else {
      applyRoute(parseHashRoute());
    }
  }

  function updateConnectionPill() {
    const pill = $('#api-connection-pill');
    if (!pill) return;
    const online = Store.isApiOnline();
    if (online === true) {
      pill.textContent = 'API conectada';
      pill.title = Store.apiUrl;
    } else if (online === false) {
      pill.textContent = 'Modo local (sin conexión)';
      pill.title = 'Trabajando con respaldo local hasta reconectar';
    } else {
      pill.textContent = 'Sincronizando...';
    }
  }

  function showApiError(error, retryFn) {
    if (!error) return;
    const banner = $('#api-error-banner');
    const text = $('#api-error-text');
    state.lastRetryFn = typeof retryFn === 'function' ? retryFn : null;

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
    hideApiError();
    if (state.lastRetryFn) {
      await state.lastRetryFn();
    } else {
      await refreshFromApi();
    }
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

  function initEditorShell(shellEl) {
    if (!shellEl || shellEl.dataset.initialized) return;
    shellEl.dataset.initialized = 'true';

    const textarea = shellEl.querySelector('.editor-textarea');
    const previewEl = shellEl.querySelector('.editor-preview');
    const cheatsheet = shellEl.querySelector('.editor-cheatsheet');
    const helpBtn = shellEl.querySelector('[data-toggle-help]');
    const tabBtns = shellEl.querySelectorAll('[data-editor-mode]');
    const toolBtns = shellEl.querySelectorAll('[data-tool]');

    helpBtn?.addEventListener('click', () => {
      if (cheatsheet) cheatsheet.hidden = !cheatsheet.hidden;
    });

    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.editorMode;
        tabBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
        if (mode === 'preview') {
          const md = window.DevBlog?.Markdown || window.Markdown;
          const content = textarea.value.trim();
          previewEl.innerHTML = content && md ? md.render(content).html : '<p class="muted">Sin contenido para previsualizar.</p>';
          previewEl.hidden = false;
          textarea.hidden = true;
        } else {
          previewEl.hidden = true;
          textarea.hidden = false;
          textarea.focus();
        }
      });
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
        else if (tool === 'image') openImageInsertModal(textarea);
      });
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
   * Modal: Insertar Imagen en el Texto
   * ------------------------------------------------------------- */
  const insertImgModal = $('#insert-image-modal');
  const insertImgForm = $('#insert-image-form');
  const insertImgFile = $('#input-modal-img-file');
  const insertImgBrowse = $('#btn-browse-insert-img');
  const insertImgUrl = $('#modal-input-img-url');
  const insertImgCaption = $('#modal-input-caption');
  const insertImgPreviewBox = $('#modal-img-preview-box');
  const insertImgPreviewTag = $('#modal-preview-img-tag');
  const insertImgStatus = $('#modal-img-status');

  function openImageInsertModal(textarea) {
    activeTextareaForModal = textarea;
    savedCursorPos = { start: textarea.selectionStart, end: textarea.selectionEnd };
    if (!insertImgModal) return;
    insertImgForm?.reset();
    state.modalPendingImage = '';
    if (insertImgPreviewBox) insertImgPreviewBox.hidden = true;
    if (insertImgPreviewTag) insertImgPreviewTag.src = '';
    if (insertImgStatus) insertImgStatus.textContent = 'PNG, JPG, SVG o WebP';
    insertImgModal.hidden = false;
    void insertImgModal.offsetWidth;
    insertImgModal.classList.add('is-open');
    document.body.classList.add('has-modal');
    insertImgBrowse?.focus();
  }

  function closeImageInsertModal() {
    if (!insertImgModal) return;
    insertImgModal.classList.remove('is-open');
    document.body.classList.remove('has-modal');
    setTimeout(() => {
      insertImgModal.hidden = true;
    }, 160);
    activeTextareaForModal?.focus();
  }

  insertImgBrowse?.addEventListener('click', () => insertImgFile?.click());

  insertImgFile?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      insertImgStatus.textContent = `Cargando ${file.name}...`;
      const dataUrl = await UI.readImage(file);
      state.modalPendingImage = dataUrl;
      if (insertImgPreviewTag) insertImgPreviewTag.src = dataUrl;
      if (insertImgPreviewBox) insertImgPreviewBox.hidden = false;
      insertImgStatus.textContent = `Archivo listo: ${file.name}`;
      if (!insertImgCaption.value.trim()) {
        insertImgCaption.value = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
      }
    } catch (err) {
      UI.toast(err.message, 'error');
      insertImgStatus.textContent = 'Error al leer el archivo';
    }
  });

  insertImgUrl?.addEventListener('input', () => {
    const val = insertImgUrl.value.trim();
    if (val && !state.modalPendingImage) {
      if (insertImgPreviewTag) insertImgPreviewTag.src = val;
      if (insertImgPreviewBox) insertImgPreviewBox.hidden = false;
    } else if (!val && !state.modalPendingImage) {
      if (insertImgPreviewBox) insertImgPreviewBox.hidden = true;
    }
  });

  insertImgForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const finalUrl = state.modalPendingImage || insertImgUrl.value.trim();
    if (!finalUrl) {
      UI.toast('Selecciona una imagen o escribe una URL.', 'error');
      return;
    }
    const caption = insertImgCaption.value.trim() || 'Captura';
    const mdSnippet = `\n\n![${caption}](${finalUrl})\n\n`;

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

    closeImageInsertModal();
    UI.toast('Imagen insertada en el documento.', 'success');
  });

  insertImgModal?.querySelectorAll('[data-dismiss]').forEach((btn) => btn.addEventListener('click', closeImageInsertModal));
  insertImgModal?.addEventListener('mousedown', (e) => {
    if (e.target === insertImgModal) closeImageInsertModal();
  });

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

  composer?.addEventListener('input', scheduleAutosave);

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
      if (!lock.locked) {
        const saved = Store.getEditorAutosave(doc.id);
        if (saved && saved.savedAt && new Date(saved.savedAt) > new Date(doc.updatedAt || doc.date)) {
          composer.title.value = saved.title || doc.title;
          composer.content.value = saved.content || doc.content;
          if (autosaveIndicator) autosaveIndicator.textContent = 'Borrador recuperado automáticamente';
        } else if (autosaveIndicator) {
          autosaveIndicator.textContent = '';
        }
      } else if (autosaveIndicator) {
        autosaveIndicator.textContent = 'Solo lectura';
      }
    } else {
      $('#editor-heading').textContent = 'Nuevo documento';
      $('#editor-subheading').textContent = 'Redacta tu borrador, aplica formato y gestiona su estado de publicación.';
      if (statusBadgeEl) statusBadgeEl.innerHTML = UI.statusBadge(Store.STATUSES.BORRADOR);
      setEditorLocked(false);

      if (archiveBtn) archiveBtn.hidden = true;
      if (reviewBtn) reviewBtn.hidden = false;
      if (publishBtn) publishBtn.textContent = 'Publicar documento';

      const savedNew = Store.getEditorAutosave(null);
      if (templateId) {
        composer.reset();
        composerTags.clear();
        updateCoverPreviewCard(composerCoverPreview, '');
        applyTemplateToEditor(templateId);
      } else if (savedNew && (savedNew.title || savedNew.content)) {
        composer.title.value = savedNew.title || '';
        composer.content.value = savedNew.content || '';
        if (composer.kind && savedNew.kind) composer.kind.value = savedNew.kind;
        if (composer.layout && savedNew.layout) composer.layout.value = savedNew.layout;
        composerTags.set(savedNew.tags || ['Proyecto', 'UI/UX']);
        if (autosaveIndicator) autosaveIndicator.textContent = 'Borrador recuperado automáticamente';
      } else {
        composer.reset();
        composerTags.clear();
        updateCoverPreviewCard(composerCoverPreview, '');
        if (autosaveIndicator) autosaveIndicator.textContent = '';
      }
    }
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
      });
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
      });
    } else if (!val && !state.composerImage) {
      updateCoverPreviewCard(composerCoverPreview, '');
    }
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
  async function deleteDocumentWithUndo(id) {
    const doc = Store.get(id);
    if (!doc) return;
    const lock = Store.getDocumentLock(doc);
    if (lock.locked) {
      UI.toast(lock.reason, 'error');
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

  function renderTable() {
    const all = Store.all();
    let posts = all;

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

    $('#table-summary').textContent = `${all.length} ${all.length === 1 ? 'documento' : 'documentos'}`;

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
