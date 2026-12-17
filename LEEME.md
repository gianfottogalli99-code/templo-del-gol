# Templo del Gol — cómo publicarlo en internet

El sitio tiene la portada, **La Cumbre de los 8000** y **Pelota Caliente** (online, de 3 a 8 jugadores).
Para que funcione online necesita un servidor. Vamos a usar dos servicios gratis:

- **GitHub**: guarda el código.
- **Render**: lo pone en marcha y te da el link para compartir.

No hace falta saber programar. Son unos 15 minutos.

---

## Paso 1 — Subir el código a GitHub

1. Entrá a <https://github.com> y creá una cuenta (botón **Sign up**).
2. Arriba a la derecha tocá **+** → **New repository**.
3. En **Repository name** poné `templo-del-gol`. Dejalo en **Public** y tocá **Create repository**.
4. En la página que aparece, tocá el link **uploading an existing file**.
5. Descomprimí el archivo `templo-del-gol.zip` en tu computadora. Abrí la carpeta `templo-del-gol` y **arrastrá todos los archivos** (`server.js`, `package.json`, `index.html`, `pelota.html`, los `consignas_*.json`, etc.) a la página de GitHub.
   - Importante: arrastrá lo que está *adentro* de la carpeta, no el .zip ni la carpeta entera.
6. Abajo tocá **Commit changes** y esperá a que termine de subir.

## Paso 2 — Ponerlo en marcha en Render

1. Entrá a <https://render.com> y tocá **Get Started**. Registrate con **GitHub** (es lo más fácil) y aceptá los permisos.
2. En el panel tocá **New +** → **Web Service**.
3. Elegí el repositorio `templo-del-gol` (si no aparece, tocá **Configure account** y dale acceso).
4. Completá así:
   - **Name**: `templo-del-gol` (este nombre va a ser parte del link)
   - **Language / Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: **Free**
5. Tocá **Create Web Service** (o **Deploy**). Vas a ver un registro que avanza. Cuando diga **Live** o **Your service is live**, listo.
6. Arriba aparece tu link, algo como `https://templo-del-gol.onrender.com`. Ese es el sitio.

## Cómo se juega Pelota Caliente

1. Uno entra a `TU-LINK/pelota`, pone su nombre, elige bandera y toca **Crear sala**: queda como **líder**.
2. Toca **Copiar link de invitación** y lo manda por WhatsApp. Los demás entran, ponen nombre y bandera y tocan **Unirme** (o escriben el código de 4 letras).
3. Con 3 o más jugadores, el líder elige la mecha (corta, media o larga) y toca **Iniciar juego**.

## Cosas a tener en cuenta

- **Plan gratis de Render**: si nadie entra durante 15 minutos, el servidor "se duerme". La primera persona que entre después va a esperar unos 30–60 segundos a que despierte. Después anda normal. Si querés que no se duerma nunca, Render tiene un plan pago (unos 7 USD por mes).
- **Si reiniciás o actualizás el servidor**, las salas abiertas en ese momento se pierden (las partidas no se guardan).
- **Para actualizar el sitio** (por ejemplo, cuando agreguemos más consignas): en GitHub entrá al repositorio, tocá **Add file → Upload files**, arrastrá los archivos nuevos (se reemplazan los que tienen el mismo nombre) y **Commit changes**. Render se actualiza solo en un par de minutos.

## Dónde están las cosas

- `index.html` — portada y La Cumbre de los 8000.
- `pelota.html` — Pelota Caliente (pantallas, muñequitos, camisetas y banderas).
- `consignas_*.json` — las consignas con sus respuestas válidas. Cada archivo es una lista de consignas: `{"id", "titulo", "tema", "respuestas": [{"r": "Nombre", "a": ["alias"]}]}`.
- `server.js` — el servidor: salas, turnos, mecha, vidas y validación de respuestas.
- Banderas: librería country-flag-icons (licencia MIT), incluidas dentro de las páginas.

## Probarlo en tu computadora (opcional)

Si tenés Node.js instalado: abrí una terminal en la carpeta, escribí `npm install` y después `npm start`, y entrá a <http://localhost:3000>.
