/**
 * DevBlog CMS — Capa de datos, API REST (/api/v1), contratos y autenticación
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'devblog:posts:v4';
  const TEMPLATES_KEY = 'devblog:templates:v1';
  const DRAFT_AUTOSAVE_KEY = 'devblog:editor:autosave:v1';
  const AVATAR_KEY = 'devblog:avatar:v1';
  const SITE_KEY = 'devblog:siteconfig:v1';
  const AUTH_KEY = 'devblog:admin:session';
  const DEFAULT_AVATAR = 'assets/images/avatar.svg';

  // Toda petición HTTP usa window.CMS_API_URL definido en js/config.js
  const API_BASE_URL = String(window.CMS_API_URL || '').replace(/\/+$/, '');

  const DOCUMENT_STATUSES = {
    BORRADOR: 'BORRADOR',
    EN_REVISION: 'EN_REVISION',
    PUBLICADO: 'PUBLICADO',
    ARCHIVADO: 'ARCHIVADO',
  };

  const DEFAULT_SITE_CONFIG = {
    allow_published_edit: false,
    profile: {
      name: 'Erick',
      role: 'Estudiante de Ingeniería · Dev',
      bio: 'Estudiante de ingeniería construyendo proyectos web.',
      location: 'México',
      githubUrl: 'https://github.com/Z3K-Erick',
      githubLabel: 'GitHub',
    },
    technologies: ['React', 'UI/UX', 'Python', 'JavaScript', 'HTML/CSS', 'FastAPI'],
    projects: [
      {
        icon: '</>',
        name: 'DevBlog',
        desc: 'Maquetado + panel de administración',
      },
    ],
  };

  const ADMIN_ACCOUNT = {
    email: 'erick@devblog.com',
    user: 'z3k-erick',
    passwordHash: 'Erick#DevBlog2026!',
  };

  /* ---------------------------------------------------------------
   * Utils
   * ------------------------------------------------------------- */
  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
  }

  function normalizeText(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function slugify(value) {
    return normalizeText(value)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function generateUUID() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function normalizeStatus(status) {
    const raw = normalizeText(status).replace(/[\s-]+/g, '_');
    if (raw === 'borrador' || raw === 'draft') return DOCUMENT_STATUSES.BORRADOR;
    if (raw === 'en_revision' || raw === 'review' || raw === 'in_review') return DOCUMENT_STATUSES.EN_REVISION;
    if (raw === 'archivado' || raw === 'archived') return DOCUMENT_STATUSES.ARCHIVADO;
    if (raw === 'publicado' || raw === 'published') return DOCUMENT_STATUSES.PUBLICADO;
    return DOCUMENT_STATUSES.BORRADOR;
  }

  const dateFormatter = new Intl.DateTimeFormat('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  function formatDate(iso) {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '' : dateFormatter.format(date).replace('.', '');
  }

  function readTime(content) {
    const words = String(content || '').trim().split(/\s+/).filter(Boolean).length;
    return `${Math.max(1, Math.round(words / 180))} min de lectura`;
  }

  function makeExcerpt(content, max = 175) {
    const blocks = String(content || '')
      .replace(/\r\n?/g, '\n')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/!\[.*?\]\(.*?\)/g, '')
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter((b) => b && !/^(#{1,3}\s|>|[-*]\s|\d+\.\s)/.test(b));

    const text = (blocks[0] || '')
      .replace(/!\[.*?\]\(.*?\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (text.length <= max) return text;
    return text.slice(0, text.lastIndexOf(' ', max)).replace(/[,.;:]$/, '') + '…';
  }

  function uid(prefix = 'doc') {
    return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }

  function cleanTags(tags) {
    const seen = new Set();
    return (Array.isArray(tags) ? tags : [])
      .map((t) => String(t).trim().replace(/^#/, ''))
      .filter((t) => {
        const key = t.toLowerCase();
        if (!t || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  /* ---------------------------------------------------------------
   * Traducción humana de errores de red y HTTP
   * ------------------------------------------------------------- */
  function translateApiError(status, detail = '') {
    if (!status || status === 0) {
      return {
        code: 'NETWORK',
        retryable: true,
        message: 'No pudimos conectar con el servidor. Tu borrador está a salvo en este dispositivo.',
      };
    }
    if (status === 409) {
      return {
        code: 'CONFLICT',
        retryable: false,
        message:
          'Este documento cambió o su estado actual bloquea esta operación. Actualiza la vista para ver la versión más reciente.',
      };
    }
    if (status === 422) {
      return {
        code: 'VALIDATION',
        retryable: false,
        message: 'Algunos campos necesitan revisión antes de guardar. Verifica el título y el contenido.',
      };
    }
    if (status === 401 || status === 403) {
      return {
        code: 'AUTH',
        retryable: false,
        message: 'No tienes permisos para realizar esta acción en este momento.',
      };
    }
    if (status === 404) {
      return {
        code: 'NOT_FOUND',
        retryable: false,
        message: 'No encontramos el documento o plantilla solicitada en el servidor.',
      };
    }
    if (status >= 500) {
      return {
        code: 'SERVER',
        retryable: true,
        message: 'El servidor tuvo un inconveniente temporal. Tu borrador está a salvo; puedes reintentar.',
      };
    }
    return {
      code: 'UNKNOWN',
      retryable: true,
      message: detail || 'Ocurrió un problema inesperado al guardar. Tu borrador está a salvo.',
    };
  }

  /* ---------------------------------------------------------------
   * Datos iniciales de respaldo (modo local / sin API)
   * ------------------------------------------------------------- */
  const SEED_POSTS = [
    {
      id: 'proyecto-devblog',
      title: 'Construyendo mi propio DevBlog: del diseño en Figma al código',
      kind: 'Proyecto',
      layout: 'side',
      tags: ['HTML/CSS', 'JavaScript', 'UI/UX'],
      image: 'assets/images/thumb-design.svg',
      status: DOCUMENT_STATUSES.PUBLICADO,
      allow_published_edit: false,
      date: '2026-11-02T12:00:00',
      views: 12,
      likes: 4,
      content: [
        'Este es el primer post oficial de mi DevBlog: una plataforma creada desde cero para documentar mis proyectos, prácticas y avances mientras estudio ingeniería.',
        '',
        '## 01. El diseño y la estructura',
        '',
        'Antes de programar definí en Figma las vistas principales sobre una paleta oscura en tonos slate e índigo, separando la lectura pública de mi panel privado de administración.',
        '',
        '- **Feed público:** donde cualquiera puede leer las publicaciones terminadas y filtrarlas por tecnología.',
        '- **Vista de lectura:** artículos completos con bloques de código, imágenes y tabla de contenido.',
        '- **Panel de administrador:** mi espacio privado para publicar avances, editar en caliente y gestionar entradas.',
        '',
        '> **LO QUE APRENDÍ:** Diseñar primero la estructura de tarjetas y componentes hace que pasar de Figma a código sea mucho más limpio y ordenado.',
      ].join('\n'),
    },
  ];

  const SEED_TEMPLATES = [
    {
      id: 'tpl-bitacora-proyecto',
      name: 'Bitácora de Proyecto',
      description: 'Estructura estándar para documentar avances, arquitectura y aprendizajes.',
      kind: 'Proyecto',
      layout: 'side',
      tags: ['Proyecto', 'UI/UX'],
      content: [
        '## 01. Contexto y objetivo',
        '',
        'Describe brevemente qué problema resuelve este avance.',
        '',
        '## 02. Implementación técnica',
        '',
        '```js ejemplo.js',
        '// Agrega aquí el fragmento clave',
        '```',
        '',
        '> **LO QUE APRENDÍ:** Resume el aprendizaje principal de esta iteración.',
      ].join('\n'),
      updatedAt: '2026-11-02T12:00:00',
    },
    {
      id: 'tpl-guia-rapida',
      name: 'Guía Técnica Paso a Paso',
      description: 'Plantilla para tutoriales cortos con requisitos y pasos reproducibles.',
      kind: 'Guía',
      layout: 'top',
      tags: ['Guía', 'JavaScript'],
      content: [
        '## Requisitos previos',
        '',
        '- Herramienta o dependencia 1',
        '- Herramienta o dependencia 2',
        '',
        '## Paso 1: Configuración inicial',
        '',
        'Explica cómo preparar el entorno.',
        '',
        '## Paso 2: Verificación',
        '',
        'Indica cómo comprobar que todo funciona correctamente.',
      ].join('\n'),
      updatedAt: '2026-11-02T12:00:00',
    },
  ];

  /* ---------------------------------------------------------------
   * Persistencia local
   * ------------------------------------------------------------- */
  const clone = (value) => JSON.parse(JSON.stringify(value));

  function readList(key, seed) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) {
        writeList(key, seed);
        return clone(seed);
      }
      const data = JSON.parse(raw);
      return Array.isArray(data) ? data : [];
    } catch (error) {
      console.error(`[DevBlog] Error al leer ${key}:`, error);
      return clone(seed);
    }
  }

  function writeList(key, items) {
    try {
      localStorage.setItem(key, JSON.stringify(items));
      return true;
    } catch (error) {
      console.error(`[DevBlog] Error al guardar ${key}:`, error);
      return false;
    }
  }

  function mapApiDocument(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const content = raw.content ?? raw.body ?? '';
    return {
      id: String(raw.id),
      title: String(raw.title || 'Sin título'),
      kind: raw.kind || raw.category || 'Proyecto',
      layout: raw.layout || 'side',
      tags: cleanTags(raw.tags || []),
      image: raw.image ?? raw.cover_image ?? '',
      status: normalizeStatus(raw.status),
      allow_published_edit:
        raw.allow_published_edit !== undefined ? Boolean(raw.allow_published_edit) : undefined,
      template_id: raw.template_id || null,
      date: raw.date || raw.created_at || new Date().toISOString(),
      updatedAt: raw.updatedAt || raw.updated_at || raw.date || new Date().toISOString(),
      views: Number(raw.views) || 0,
      likes: Number(raw.likes) || 0,
      content: String(content),
      excerpt: raw.excerpt || '',
      style_config: raw.style_config && typeof raw.style_config === 'object' ? raw.style_config : null,
    };
  }

  function mapApiTemplate(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {
      id: String(raw.id),
      name: String(raw.name || raw.title || 'Plantilla sin nombre'),
      description: String(raw.description || ''),
      kind: raw.kind || raw.category || 'Proyecto',
      layout: raw.layout || raw.default_layout || 'side',
      tags: cleanTags(raw.tags || []),
      content: String(raw.content ?? raw.body ?? raw.structure ?? ''),
      updatedAt: raw.updatedAt || raw.updated_at || raw.created_at || new Date().toISOString(),
    };
  }

  function enrich(post) {
    const tags = cleanTags(post.tags);
    const kind = post.kind || 'Proyecto';
    const status = normalizeStatus(post.status);
    return {
      ...post,
      kind,
      status,
      tags,
      views: Number(post.views) || 0,
      likes: Number(post.likes) || 0,
      category: tags[0] || 'General',
      excerpt: post.excerpt || makeExcerpt(post.content),
      readTime: readTime(post.content),
    };
  }

  const byDateDesc = (a, b) => new Date(b.date || b.updatedAt) - new Date(a.date || a.updatedAt);

  function notifyStoreUpdate() {
    window.dispatchEvent(new Event('storage'));
    window.dispatchEvent(new CustomEvent('devblog:synced'));
  }

  /* ---------------------------------------------------------------
   * Cliente HTTP con Idempotency-Key y manejo de errores humanos
   * ------------------------------------------------------------- */
  let apiOnline = null; // null = desconocido, true = conectada, false = sin conexión

  async function apiFetch(path, options = {}) {
    if (!API_BASE_URL) {
      apiOnline = false;
      return { ok: false, status: 0, data: null, error: translateApiError(0) };
    }

    const method = (options.method || 'GET').toUpperCase();
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const headers = {
      'Content-Type': 'application/json',
      'X-CMS-Cliente': 'DevBlog-Web-CMS',
      ...(isMutation ? { 'Idempotency-Key': generateUUID() } : {}),
      ...(options.headers || {}),
    };

    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? 15000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        method,
        headers,
        signal: controller.signal,
      });

      let data = null;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        data = await res.json().catch(() => null);
      }

      if (!res.ok) {
        apiOnline = true;
        const detail = data?.detail || data?.message || '';
        return {
          ok: false,
          status: res.status,
          data,
          error: translateApiError(res.status, typeof detail === 'string' ? detail : ''),
        };
      }

      apiOnline = true;
      return { ok: true, status: res.status, data, error: null };
    } catch {
      apiOnline = false;
      return { ok: false, status: 0, data: null, error: translateApiError(0) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function syncFromApi() {
    const [docsRes, tplRes] = await Promise.all([
      apiFetch('/api/v1/documents'),
      apiFetch('/api/v1/templates'),
    ]);

    let changed = false;

    if (docsRes.ok && Array.isArray(docsRes.data)) {
      const mapped = docsRes.data.map(mapApiDocument).filter(Boolean);
      writeList(STORAGE_KEY, mapped);
      changed = true;
    }

    if (tplRes.ok && Array.isArray(tplRes.data)) {
      const mapped = tplRes.data.map(mapApiTemplate).filter(Boolean);
      writeList(TEMPLATES_KEY, mapped);
      changed = true;
    }

    notifyStoreUpdate();
    return {
      ok: docsRes.ok || tplRes.ok,
      changed,
      error: !docsRes.ok && !tplRes.ok ? docsRes.error : null,
    };
  }

  /* ---------------------------------------------------------------
   * Store API pública
   * ------------------------------------------------------------- */
  const Store = {
    apiUrl: API_BASE_URL,
    STATUSES: DOCUMENT_STATUSES,
    syncFromApi,

    isApiOnline() {
      return apiOnline;
    },

    getAllowPublishedEdit() {
      return Boolean(this.getSiteConfig().allow_published_edit);
    },

    getDocumentLock(doc) {
      if (!doc) return { locked: false, reason: '' };
      const status = normalizeStatus(doc.status);
      if (status === DOCUMENT_STATUSES.ARCHIVADO) {
        return {
          locked: true,
          reason: 'Documento archivado: la edición y el borrado están bloqueados.',
        };
      }
      if (status === DOCUMENT_STATUSES.PUBLICADO) {
        const allowEdit =
          doc.allow_published_edit !== undefined
            ? Boolean(doc.allow_published_edit)
            : this.getAllowPublishedEdit();
        if (!allowEdit) {
          return {
            locked: true,
            reason:
              'Documento publicado protegido: no se puede editar ni eliminar mientras esté publicado. Puedes archivarlo o habilitar la edición en Configuración.',
          };
        }
      }
      return { locked: false, reason: '' };
    },

    all() {
      return readList(STORAGE_KEY, SEED_POSTS).map(enrich).sort(byDateDesc);
    },

    published() {
      return this.all().filter((p) => p.status === DOCUMENT_STATUSES.PUBLICADO);
    },

    get(id) {
      const post = readList(STORAGE_KEY, SEED_POSTS).find((p) => p.id === id);
      return post ? enrich(post) : null;
    },

    async createDocument({
      title,
      content = '',
      tags = [],
      image = '',
      kind = 'Proyecto',
      layout = 'side',
      status = DOCUMENT_STATUSES.BORRADOR,
      template_id = null,
      style_config = null,
    }) {
      const clean = cleanTags(tags);
      const normalizedStatus = normalizeStatus(status);
      const localDoc = {
        id: uid('doc'),
        title: String(title).trim(),
        kind,
        layout: layout || 'side',
        content: String(content).trim(),
        tags: clean.length ? clean : ['Proyecto'],
        image: image || '',
        status: normalizedStatus,
        template_id,
        style_config: style_config && typeof style_config === 'object' ? style_config : null,
        date: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        views: 0,
        likes: 0,
      };

      const posts = readList(STORAGE_KEY, SEED_POSTS);
      posts.unshift(localDoc);
      writeList(STORAGE_KEY, posts);

      const res = await apiFetch('/api/v1/documents', {
        method: 'POST',
        body: JSON.stringify({
          title: localDoc.title,
          content: localDoc.content,
          body: localDoc.content,
          kind: localDoc.kind,
          category: localDoc.kind,
          layout: localDoc.layout,
          tags: localDoc.tags,
          image: localDoc.image,
          status: localDoc.status,
          template_id: localDoc.template_id,
          style_config: localDoc.style_config,
        }),
      });

      if (res.ok && res.data && res.data.id) {
        const mapped = mapApiDocument(res.data);
        const current = readList(STORAGE_KEY, SEED_POSTS);
        const idx = current.findIndex((p) => p.id === localDoc.id);
        if (idx !== -1 && mapped) {
          current[idx] = mapped;
          writeList(STORAGE_KEY, current);
          notifyStoreUpdate();
          return { ok: true, doc: enrich(mapped), offline: false, error: null };
        }
      }

      notifyStoreUpdate();
      if (!res.ok && res.status !== 0) {
        // Error de validación o conflicto en servidor: revertimos creación local
        const reverted = readList(STORAGE_KEY, SEED_POSTS).filter((p) => p.id !== localDoc.id);
        writeList(STORAGE_KEY, reverted);
        notifyStoreUpdate();
        return { ok: false, doc: null, offline: false, error: res.error };
      }

      return {
        ok: true,
        doc: enrich(localDoc),
        offline: !res.ok,
        error: !res.ok ? res.error : null,
      };
    },

    async updateDocument(id, patch) {
      const posts = readList(STORAGE_KEY, SEED_POSTS);
      const index = posts.findIndex((p) => p.id === id);
      if (index === -1) {
        return { ok: false, doc: null, error: translateApiError(404) };
      }

      const lock = this.getDocumentLock(posts[index]);
      if (lock.locked) {
        return { ok: false, doc: null, error: { code: 'LOCKED', retryable: false, message: lock.reason } };
      }

      const allowed = ['title', 'content', 'tags', 'image', 'kind', 'status', 'layout', 'style_config'];
      const next = { ...posts[index] };
      allowed.forEach((key) => {
        if (patch[key] !== undefined) next[key] = patch[key];
      });
      next.title = String(next.title).trim();
      next.content = String(next.content).trim();
      next.tags = cleanTags(next.tags);
      next.status = normalizeStatus(next.status);
      next.updatedAt = new Date().toISOString();

      const res = await apiFetch(`/api/v1/documents/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: next.title,
          content: next.content,
          body: next.content,
          kind: next.kind,
          category: next.kind,
          layout: next.layout,
          tags: next.tags,
          image: next.image,
          status: next.status,
          style_config: next.style_config || null,
        }),
      });

      if (!res.ok && res.status !== 0) {
        return { ok: false, doc: null, error: res.error };
      }

      const finalDoc = res.ok && res.data ? mapApiDocument(res.data) || next : next;
      posts[index] = finalDoc;
      writeList(STORAGE_KEY, posts);
      notifyStoreUpdate();

      return {
        ok: true,
        doc: enrich(finalDoc),
        offline: !res.ok,
        error: !res.ok ? res.error : null,
      };
    },

    async transitionDocument(id, action) {
      const posts = readList(STORAGE_KEY, SEED_POSTS);
      const index = posts.findIndex((p) => p.id === id);
      if (index === -1) {
        return { ok: false, doc: null, error: translateApiError(404) };
      }

      const current = posts[index];
      const currentStatus = normalizeStatus(current.status);
      if (currentStatus === DOCUMENT_STATUSES.ARCHIVADO) {
        return {
          ok: false,
          doc: null,
          error: {
            code: 'LOCKED',
            retryable: false,
            message: 'Este documento está archivado y no admite cambios de estado.',
          },
        };
      }

      const actionMap = {
        'submit-review': DOCUMENT_STATUSES.EN_REVISION,
        publish: DOCUMENT_STATUSES.PUBLICADO,
        archive: DOCUMENT_STATUSES.ARCHIVADO,
      };
      const targetStatus = actionMap[action];
      if (!targetStatus) {
        return { ok: false, doc: null, error: translateApiError(422) };
      }

      const res = await apiFetch(`/api/v1/documents/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });

      if (!res.ok && res.status !== 0) {
        return { ok: false, doc: null, error: res.error };
      }

      const previousStatus = current.status;
      const updated =
        res.ok && res.data
          ? mapApiDocument(res.data) || { ...current, status: targetStatus }
          : { ...current, status: targetStatus, updatedAt: new Date().toISOString() };

      posts[index] = updated;
      writeList(STORAGE_KEY, posts);
      notifyStoreUpdate();

      return {
        ok: true,
        doc: enrich(updated),
        previousStatus,
        offline: !res.ok,
        error: !res.ok ? res.error : null,
      };
    },

    async removeDocument(id) {
      const posts = readList(STORAGE_KEY, SEED_POSTS);
      const target = posts.find((p) => p.id === id);
      if (!target) {
        return { ok: false, error: translateApiError(404) };
      }

      const lock = this.getDocumentLock(target);
      if (lock.locked) {
        return { ok: false, error: { code: 'LOCKED', retryable: false, message: lock.reason } };
      }

      const res = await apiFetch(`/api/v1/documents/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });

      if (!res.ok && res.status !== 0) {
        return { ok: false, error: res.error };
      }

      const next = posts.filter((p) => p.id !== id);
      writeList(STORAGE_KEY, next);
      notifyStoreUpdate();

      return {
        ok: true,
        deletedDoc: clone(target),
        offline: !res.ok,
        error: !res.ok ? res.error : null,
      };
    },

    async restoreLocalDocument(doc) {
      if (!doc || !doc.id) return { ok: false };
      const posts = readList(STORAGE_KEY, SEED_POSTS);
      if (!posts.some((p) => p.id === doc.id)) {
        posts.unshift(doc);
        writeList(STORAGE_KEY, posts);
      }
      const res = await apiFetch('/api/v1/documents', {
        method: 'POST',
        body: JSON.stringify({
          title: doc.title,
          content: doc.content,
          body: doc.content,
          kind: doc.kind,
          category: doc.kind,
          layout: doc.layout,
          tags: doc.tags,
          image: doc.image,
          status: normalizeStatus(doc.status),
        }),
      });
      if (res.ok && res.data && res.data.id) {
        const mapped = mapApiDocument(res.data);
        const current = readList(STORAGE_KEY, SEED_POSTS);
        const idx = current.findIndex((p) => p.id === doc.id);
        if (idx !== -1 && mapped) {
          current[idx] = mapped;
          writeList(STORAGE_KEY, current);
        }
      }
      notifyStoreUpdate();
      return { ok: true };
    },

    /* -------------------------------------------------------------
     * Plantillas (/api/v1/templates)
     * ----------------------------------------------------------- */
    allTemplates() {
      return readList(TEMPLATES_KEY, SEED_TEMPLATES).sort(byDateDesc);
    },

    getTemplate(id) {
      return readList(TEMPLATES_KEY, SEED_TEMPLATES).find((t) => t.id === id) || null;
    },

    async createTemplate({ name, description = '', kind = 'Proyecto', layout = 'side', tags = [], content = '' }) {
      const localTpl = {
        id: uid('tpl'),
        name: String(name).trim(),
        description: String(description).trim(),
        kind: kind || 'Proyecto',
        layout: layout || 'side',
        tags: cleanTags(tags),
        content: String(content),
        updatedAt: new Date().toISOString(),
      };

      const list = readList(TEMPLATES_KEY, SEED_TEMPLATES);
      list.unshift(localTpl);
      writeList(TEMPLATES_KEY, list);

      const res = await apiFetch('/api/v1/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: localTpl.name,
          title: localTpl.name,
          description: localTpl.description,
          kind: localTpl.kind,
          category: localTpl.kind,
          layout: localTpl.layout,
          tags: localTpl.tags,
          content: localTpl.content,
          body: localTpl.content,
        }),
      });

      if (res.ok && res.data && res.data.id) {
        const mapped = mapApiTemplate(res.data);
        const current = readList(TEMPLATES_KEY, SEED_TEMPLATES);
        const idx = current.findIndex((t) => t.id === localTpl.id);
        if (idx !== -1 && mapped) {
          current[idx] = mapped;
          writeList(TEMPLATES_KEY, current);
          notifyStoreUpdate();
          return { ok: true, template: mapped, offline: false, error: null };
        }
      }

      if (!res.ok && res.status !== 0) {
        const reverted = readList(TEMPLATES_KEY, SEED_TEMPLATES).filter((t) => t.id !== localTpl.id);
        writeList(TEMPLATES_KEY, reverted);
        notifyStoreUpdate();
        return { ok: false, template: null, offline: false, error: res.error };
      }

      notifyStoreUpdate();
      return { ok: true, template: localTpl, offline: !res.ok, error: !res.ok ? res.error : null };
    },

    async updateTemplate(id, patch) {
      const list = readList(TEMPLATES_KEY, SEED_TEMPLATES);
      const idx = list.findIndex((t) => t.id === id);
      if (idx === -1) return { ok: false, template: null, error: translateApiError(404) };

      const next = {
        ...list[idx],
        name: patch.name !== undefined ? String(patch.name).trim() : list[idx].name,
        description: patch.description !== undefined ? String(patch.description).trim() : list[idx].description,
        kind: patch.kind || list[idx].kind,
        layout: patch.layout || list[idx].layout,
        tags: patch.tags !== undefined ? cleanTags(patch.tags) : list[idx].tags,
        content: patch.content !== undefined ? String(patch.content) : list[idx].content,
        updatedAt: new Date().toISOString(),
      };

      const res = await apiFetch(`/api/v1/templates/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: next.name,
          title: next.name,
          description: next.description,
          kind: next.kind,
          category: next.kind,
          layout: next.layout,
          tags: next.tags,
          content: next.content,
          body: next.content,
        }),
      });

      if (!res.ok && res.status !== 0) {
        return { ok: false, template: null, error: res.error };
      }

      const finalTpl = res.ok && res.data ? mapApiTemplate(res.data) || next : next;
      list[idx] = finalTpl;
      writeList(TEMPLATES_KEY, list);
      notifyStoreUpdate();
      return { ok: true, template: finalTpl, offline: !res.ok, error: !res.ok ? res.error : null };
    },

    async removeTemplate(id) {
      const list = readList(TEMPLATES_KEY, SEED_TEMPLATES);
      const target = list.find((t) => t.id === id);
      if (!target) return { ok: false, error: translateApiError(404) };

      const res = await apiFetch(`/api/v1/templates/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });

      if (!res.ok && res.status !== 0) {
        return { ok: false, error: res.error };
      }

      writeList(
        TEMPLATES_KEY,
        list.filter((t) => t.id !== id)
      );
      notifyStoreUpdate();
      return { ok: true, deletedTemplate: clone(target), offline: !res.ok, error: !res.ok ? res.error : null };
    },

    /* -------------------------------------------------------------
     * Auto-guardado local de borrador en el editor
     * ----------------------------------------------------------- */
    saveEditorAutosave(docId, draftData) {
      try {
        const key = `${DRAFT_AUTOSAVE_KEY}:${docId || 'new'}`;
        localStorage.setItem(
          key,
          JSON.stringify({
            ...draftData,
            savedAt: new Date().toISOString(),
          })
        );
        return true;
      } catch {
        return false;
      }
    },

    getEditorAutosave(docId) {
      try {
        const raw = localStorage.getItem(`${DRAFT_AUTOSAVE_KEY}:${docId || 'new'}`);
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },

    clearEditorAutosave(docId) {
      try {
        localStorage.removeItem(`${DRAFT_AUTOSAVE_KEY}:${docId || 'new'}`);
      } catch {
        // noop
      }
    },

    /* -------------------------------------------------------------
     * Métricas (/api/analytics/summary)
     * ----------------------------------------------------------- */
    async getAnalyticsSummary() {
      const res = await apiFetch('/api/analytics/summary');
      if (res.ok && res.data && typeof res.data === 'object') {
        const d = res.data;
        if (typeof d.total_views === 'number' || typeof d.total_documents === 'number') {
          return {
            ...d,
            total_views: Number(d.total_views) || 0,
            total_likes: Number(d.total_likes) || 0,
            top_posts: Array.isArray(d.top_posts) ? d.top_posts.map(mapApiDocument).filter(Boolean) : this.all().slice(0, 5),
            views_by_tag: d.views_by_tag || {},
            source: 'api',
          };
        }
      }

      const allPosts = this.all();
      const totalViews = allPosts.reduce((acc, p) => acc + (Number(p.views) || 0), 0);
      const totalLikes = allPosts.reduce((acc, p) => acc + (Number(p.likes) || 0), 0);
      const topPosts = [...allPosts]
        .sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0))
        .slice(0, 5);

      const viewsByTag = {};
      allPosts.forEach((p) => {
        const v = Number(p.views) || 0;
        (p.tags || []).forEach((t) => {
          const clean = String(t).trim();
          if (clean) viewsByTag[clean] = (viewsByTag[clean] || 0) + v;
        });
      });

      return {
        total_views: totalViews,
        total_likes: totalLikes,
        top_posts: topPosts,
        views_by_tag: viewsByTag,
        source: 'local',
      };
    },

    /* -------------------------------------------------------------
     * Configuración editable del sitio
     * ----------------------------------------------------------- */
    getSiteConfig() {
      try {
        const raw = localStorage.getItem(SITE_KEY);
        if (!raw) return clone(DEFAULT_SITE_CONFIG);
        const parsed = JSON.parse(raw);
        return {
          allow_published_edit:
            parsed.allow_published_edit !== undefined
              ? Boolean(parsed.allow_published_edit)
              : DEFAULT_SITE_CONFIG.allow_published_edit,
          profile: { ...DEFAULT_SITE_CONFIG.profile, ...(parsed.profile || {}) },
          technologies: Array.isArray(parsed.technologies)
            ? parsed.technologies
            : [...DEFAULT_SITE_CONFIG.technologies],
          projects: Array.isArray(parsed.projects)
            ? parsed.projects
            : clone(DEFAULT_SITE_CONFIG.projects),
        };
      } catch {
        return clone(DEFAULT_SITE_CONFIG);
      }
    },

    saveSiteConfig(patch) {
      try {
        const current = this.getSiteConfig();
        const next = {
          allow_published_edit:
            patch.allow_published_edit !== undefined
              ? Boolean(patch.allow_published_edit)
              : current.allow_published_edit,
          profile: { ...current.profile, ...(patch.profile || {}) },
          technologies:
            patch.technologies !== undefined
              ? cleanTags(patch.technologies)
              : current.technologies,
          projects:
            patch.projects !== undefined ? patch.projects : current.projects,
        };
        localStorage.setItem(SITE_KEY, JSON.stringify(next));
        notifyStoreUpdate();
        return next;
      } catch {
        return null;
      }
    },

    getAvatar() {
      try {
        return localStorage.getItem(AVATAR_KEY) || DEFAULT_AVATAR;
      } catch {
        return DEFAULT_AVATAR;
      }
    },

    setAvatar(dataUrl) {
      try {
        if (!dataUrl) localStorage.removeItem(AVATAR_KEY);
        else localStorage.setItem(AVATAR_KEY, dataUrl);
        return true;
      } catch {
        return false;
      }
    },
  };

  /* ---------------------------------------------------------------
   * Auth — Validación de administrador (sin redirección infinita en despliegue estático)
   * ------------------------------------------------------------- */
  const Auth = {
    login(user, password) {
      const u = String(user || '').trim().toLowerCase();
      const p = String(password || '');
      const validUser = u === ADMIN_ACCOUNT.email || u === ADMIN_ACCOUNT.user;
      const validPass = p === ADMIN_ACCOUNT.passwordHash;
      if (validUser && validPass) {
        localStorage.removeItem('isAdmin');
        localStorage.setItem(AUTH_KEY, 'active');
        return true;
      }
      return false;
    },
    logout() {
      localStorage.removeItem('isAdmin');
      localStorage.setItem(AUTH_KEY, 'logged_out');
    },
    isAdmin() {
      const state = localStorage.getItem(AUTH_KEY);
      if (state === null && !window.DEVBLOG_BLOG_URL) {
        localStorage.setItem(AUTH_KEY, 'active');
        return true;
      }
      return state === 'active';
    },
  };

  window.DevBlog = {
    Store,
    Auth,
    Utils: {
      escapeHtml,
      normalizeText,
      slugify,
      formatDate,
      readTime,
      makeExcerpt,
      normalizeStatus,
      generateUUID,
    },
  };
})();
