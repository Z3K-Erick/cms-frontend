# CMS Frontend

Frontend estático del panel de administración del CMS.

## Levantar en local

Puedes servir los archivos estáticos con cualquier servidor HTTP local, por ejemplo con Python:

```bash
python -m http.server 8080
```

Luego abre `http://localhost:8080` en tu navegador.

## Configuración de la API

La URL del backend se configura automáticamente en `js/config.js` mediante `window.CMS_API_URL`:

- `http://127.0.0.1:8001` cuando `window.location.hostname` es `localhost` o `127.0.0.1` (o protocolo `file:`).
- `https://cms-core-api.onrender.com` en cualquier otro host (producción).

Para apuntar a otro servidor en producción o desarrollo, edita `js/config.js`.
