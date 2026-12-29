# Despliegue Seguro — Control Caja (Google Apps Script + Sheets + PWA)

Guía paso a paso para poner en producción la versión móvil **Google Apps Script + Google Sheets + PWA instalable en Android** de **Control Caja — Movimientos Internos** con autenticación por PIN y aislamiento de Drive.

---

## 1. Configurar Google Sheets + Google Apps Script

1. Creá o abrí tu hoja de cálculo en Google Sheets (recomendado llamarla `Control_Movimientos_Internos`).
2. En el menú superior entrá en **Extensiones > Apps Script**.
3. En el archivo **`Code.gs`**, reemplazá todo el contenido con el archivo [`apps-script/Code.gs`](./Code.gs).
4. Creá un archivo HTML nuevo (**`+` > HTML**) llamado exactamente **`Index`** (`Index.html`) y pegá el contenido de [`apps-script/Index.html`](./Index.html).
5. Guardá con **`Ctrl+S`**.
6. En el selector de funciones superior, elegí **`setup`** y tocá **Ejecutar** una sola vez:
   - Autorizá los permisos de Sheets y Drive.
   - `setup()` creará las 3 pestañas (`Control_Diario`, `Importacion_PDF_MP`, `Historial_Cierres`) y la carpeta `Control_Movimientos_Internos_Respaldos` sin sobrescribir datos existentes.
   - Al mismo tiempo generará automáticamente un **PIN de Dueño (6 dígitos)** y un **PIN de Cajero (4 dígitos)** guardados con hash `SHA-256` en `ScriptProperties` y los imprimirá en el **Registro de ejecución** (anotalos).

> **Cómo cambiar o recuperar los PINs después:**
> - Desde Google Sheets: menú **Control Caja > Configurar PIN Dueño y Cajero**.
> - Desde la app web (ingresando como Dueño): botón **🔑** arriba a la derecha.
> - Si olvidaste ambos PINs: ejecutá `resetearPinsDesdeEditor()` en Apps Script y mirá el registro de ejecución.

### Roles de Seguridad
- **Dueño (`owner`):** acceso completo (ver/editar caja, importar PDFs, guardar cierres, iniciar **Nuevo Día**, borrar cierres de `Historial_Cierres`, respaldar historial CSV, cambiar PINs y ver links directos a Sheets/Drive).
- **Cajero (`staff`):** puede cargar ventas/gastos del día, importar PDFs de Mercado Pago de la carpeta de respaldos y guardar cierres diarios, pero **no** puede borrar historial, iniciar Nuevo Día ni ver el resto de tu Google Drive.

---

## 2. Publicar la Web App (`/exec`) y Rotar Links Antiguos

1. Si ya tenías una implementación antigua cuya URL `/exec` se filtró:
   - Entrá a **Implementar > Administrar implementaciones**.
   - Seleccioná la implementación vieja y tocá **Archivar** (esto invalida de inmediato la URL anterior).
2. Tocá **Implementar > Nueva implementación**.
3. Tipo: **Aplicación web**.
4. Configuración recomendada:
   - **Ejecutar como:** Yo (tu cuenta dueña de la planilla)
   - **Quién tiene acceso:** Cualquier persona (la app exige el PIN de Dueño o Cajero antes de mostrar o modificar cualquier dato)
5. Tocá **Implementar** y copiá la nueva URL que termina en **`/exec`**.

> **Cómo actualizar futuras versiones sin cambiar la nueva URL `/exec`:**
> Pegá los cambios en `Code.gs` / `Index.html` → **`Ctrl+S`** → **Implementar > Administrar implementaciones > Editar (lápiz) > Versión: Nueva versión > Implementar**.

---

## 3. Publicar la PWA instalable en Android (GitHub Pages)

> **Regla de seguridad:** **NUNCA** pegues tu URL real `/exec` dentro de `DEFAULT_APP_URL` en un repositorio público.

1. Dejá `DEFAULT_APP_URL = ''` en [`pwa/index.html`](../pwa/index.html).
2. Publicá la carpeta `pwa/` en GitHub Pages.
3. En tu celular (o PC), abrí `<pages_url>` y pegá tu URL `/exec` privada en la pantalla inicial (se guarda solo en el `localStorage` de tu dispositivo) o abrí `<pages_url>/?exec=TU_URL_EXEC` una vez (la página guarda la URL y limpia el parámetro de la barra de direcciones automáticamente).
4. Verificá que respondan **HTTP 200**:
   - `<pages_url>/`
   - `<pages_url>/manifest.webmanifest` (`application/manifest+json`)
   - `<pages_url>/sw.js`
   - `<pages_url>/icon-192.png` y `<pages_url>/icon-512.png`
5. Desde **Chrome en Android** tocá **"Instalar"** (o menú `⋮` > **Instalar aplicación**).