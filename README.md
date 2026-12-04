# CMS Frontend — `{EG} DevBlog`

Frontend estático del panel de administración del CMS, conectado a `cms-core-api` (`/api/v1`) y diseñado con rutas relativas para funcionar sin Node.js ni paso de compilación en producción.

## Levantar en local

1. Sirve la carpeta raíz del proyecto con cualquier servidor HTTP estático (por ejemplo Python):

   ```bash
   python -m http.server 8080
   ```

2. Abre `http://localhost:8080` en tu navegador.

3. *(Opcional)* Si deseas probar conectado al backend local (`cms-core-api`), asegúrate de que la API esté corriendo en `http://127.0.0.1:8001`. Si no está disponible, el frontend opera con respaldo local automático (`localStorage`).

## Configuración de la API

La URL del backend se define en `js/config.js` mediante `window.CMS_API_URL` (cargado antes que `js/store.js` en `index.html`):

- **Local** (`localhost`, `127.0.0.1` o `file:`): `http://127.0.0.1:8001`
- **Producción** (cualquier otro dominio): `https://cms-back-5izr.onrender.com`

Todas las mutaciones (`POST`, `PUT`, `DELETE`) envían automáticamente la cabecera `Idempotency-Key` (UUID v4) y respetan los bloqueos de contrato (`ARCHIVADO` y `PUBLICADO` cuando `allow_published_edit == false`).

## Despliegue estático (sin Node.js)

Todas las rutas a `css/`, `js/` y `assets/` son relativas, por lo que puedes publicar la raíz del repositorio directamente:

- **Render (Static Site):**
  - **Build Command:** *(vacío)*
  - **Publish Directory:** `.`
- **Vercel:**
  - **Framework Preset:** `Other`
  - **Build Command:** *(vacío)*
  - **Output Directory:** `.`
- **Netlify:**
  - **Build command:** *(vacío)*
  - **Publish directory:** `.`

Si tu API en producción tiene una URL distinta a `https://cms-back-5izr.onrender.com`, actualiza el valor de producción en `js/config.js`.
