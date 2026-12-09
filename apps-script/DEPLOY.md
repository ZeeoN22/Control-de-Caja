# Despliegue — Control Caja (Google Apps Script + Sheets + PWA)

Guía paso a paso para poner en producción la versión móvil **Google Apps Script + Google Sheets + PWA instalable en Android** de **Control Caja — Movimientos Internos**.

---

## 1. Configurar Google Sheets + Google Apps Script

1. Creá o abrí tu hoja de cálculo en Google Sheets (recomendado llamarla `Control_Movimientos_Internos`).
2. En el menú superior entrá en **Extensiones > Apps Script**.
3. En el archivo **`Code.gs`**, reemplazá todo el contenido con el archivo [`apps-script/Code.gs`](./Code.gs).
4. Creá un archivo HTML nuevo (**`+` > HTML**) llamado exactamente **`Index`** (`Index.html`) y pegá el contenido de [`apps-script/Index.html`](./Index.html).
5. Guardá con **`Ctrl+S`**.
6. En el selector de funciones superior, elegí **`setup`** y tocá **Ejecutar** una sola vez para autorizar permisos (Sheets + Drive) y crear automáticamente las 3 pestañas (`Control_Diario`, `Importacion_PDF_MP`, `Historial_Cierres`) y la carpeta de respaldos `Control_Movimientos_Internos_Respaldos` sin sobrescribir datos existentes.

## 2. Publicar la Web App (`/exec`)

1. Tocá **Implementar > Nueva implementación**.
2. Tipo: **Aplicación web**.
3. Configuración recomendada:
   - **Ejecutar como:** Yo (tu cuenta dueña de la planilla)
   - **Quién tiene acceso:** Cualquier persona (o Solo usuarios de tu organización si usás Google Workspace)
4. Tocá **Implementar** y copiá la URL que termina en **`/exec`**.

> **Cómo actualizar futuras versiones sin cambiar la URL `/exec`:**
> Pegá los cambios en `Code.gs` / `Index.html` → **`Ctrl+S`** → **Implementar > Administrar implementaciones > Editar (lápiz) > Versión: Nueva versión > Implementar**.

> **Bonus:** Esta misma URL `/exec` también funciona en el campo **"Enlace de equipo"** de `https://controldecajas.netlify.app/`, porque `Code.gs` responde tanto a `HtmlService` como a la API JSON (`?action=ping|getState` y `doPost`).

---

## 3. Publicar la PWA instalable en Android (GitHub Pages)

1. Abrí [`pwa/index.html`](../pwa/index.html) y reemplazá:
   ```js
   var DEFAULT_APP_URL = 'PEGA_AQUI_TU_URL_EXEC_DE_APPS_SCRIPT';
   ```
   por tu URL real de Apps Script (`/exec`).
   *(También podés pasarla dinámicamente por URL como `?exec=https://script.google.com/macros/s/.../exec` o cargarla desde la pantalla inicial).*
2. Publicá la carpeta `pwa/` en GitHub Pages (o en una rama `gh-pages` / carpeta raíz de tu repo Pages).
3. Verificá que respondan **HTTP 200**:
   - `<pages_url>/`
   - `<pages_url>/manifest.webmanifest` (`application/manifest+json`)
   - `<pages_url>/sw.js`
   - `<pages_url>/icon-192.png` y `<pages_url>/icon-512.png`
4. Abrí `<pages_url>` desde **Chrome en Android** y tocá **"Instalar"** (o menú `⋮` > **Instalar aplicación**).
