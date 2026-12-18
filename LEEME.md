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

## Paso 3 — Base de datos para las ligas (MongoDB Atlas, gratis)

Sin este paso el juego anda igual, pero las ligas, las tablas y el historial se borran cada vez que Render reinicia o duerme el servidor.

1. Creá una cuenta en <https://www.mongodb.com/cloud/atlas/register> y un cluster **M0 (Free)**.
2. En **Database Access** creá un usuario con contraseña (anotala).
3. En **Network Access** agregá la IP `0.0.0.0/0` (permite que Render se conecte).
4. En **Connect → Drivers** copiá la cadena de conexión (`mongodb+srv://usuario:<password>@...`) y reemplazá `<password>` por la contraseña.
5. En Render, abrí el servicio → **Environment** → **Add Environment Variable**: nombre `MONGODB_URI`, valor la cadena del paso 4 → **Save, rebuild and deploy**.

En el registro de Render tiene que aparecer "Ligas: guardadas en MongoDB".

## Cómo se juega Pelota Caliente

1. Uno entra a `TU-LINK/pelota`, arma su jugador (nombre y selección) y crea su liga con **Crea tu Liga**: queda como **líder**.
2. Toca **Copiar link de invitación** y lo manda por WhatsApp. Los demás entran, arman su jugador y tocan **Unirme**. La liga les queda guardada en ese dispositivo, en **Mis ligas**.
3. Los que quieren jugar tocan **Entrar a la cancha**. Con 3 o más, el líder elige la mecha y toca **Iniciar juego**.
4. Cada jugador recibe 2 cartas al azar: Reversa, +2, +4 (muy rara), Cambiar consigna, Pasar a otro jugador y Pelota a punto de explotar. Solo se usan cuando tenés la pelota.
5. Cada partida suma a la **tabla de posiciones** (partidas ganadas) y a la **tabla de goleadores** (respuestas correctas).

## Cómo se juega Once de Oro

1. Uno entra a `TU-LINK/once`, arma su jugador, elige el presupuesto y toca **Crear partida**. Comparte el código o el link.
2. Con 3 a 8 jugadores, el creador toca **Sortear liga y empezar**: sale una de las 15 ligas.
3. Cada uno arma en secreto su 11 (formación a elección) sin pasarse del presupuesto. Hay 15 minutos; si todos confirman antes, se pasa a votar.
4. Se vota puesto por puesto (11 rondas de 15 segundos). Las cartas son anónimas hasta que termina cada ronda y nadie puede votarse a sí mismo. Gana el que suma más votos (desempate: el que gastó menos).

Los planteles están en `draft_*.json` (uno por liga) con valores de mercado aproximados en millones de euros.

## Cosas a tener en cuenta

- **Plan gratis de Render**: si nadie entra durante 15 minutos, el servidor "se duerme". La primera persona que entre después va a esperar unos 30–60 segundos a que despierte. Después anda normal. Si querés que no se duerma nunca, Render tiene un plan pago (unos 7 USD por mes).
- **Si reiniciás o actualizás el servidor**, la partida que se esté jugando en ese momento se corta (las ligas y tablas quedan guardadas si configuraste MongoDB).
- **Para actualizar el sitio** (por ejemplo, cuando agreguemos más consignas): en GitHub entrá al repositorio, tocá **Add file → Upload files**, arrastrá los archivos nuevos (se reemplazan los que tienen el mismo nombre) y **Commit changes**. Después, en Render, tocá **Manual Deploy → Deploy latest commit**.

## Dónde están las cosas

- `index.html` — portada y La Cumbre de los 8000.
- `pelota.html` — Pelota Caliente (pantallas, muñequitos, camisetas y banderas).
- `consignas_*.json` — las consignas con sus respuestas válidas. Cada archivo es una lista de consignas: `{"id", "titulo", "tema", "respuestas": [{"r": "Nombre", "a": ["alias"]}]}`.
- `server.js` — el servidor: salas, turnos, mecha, vidas y validación de respuestas.
- Banderas: librería country-flag-icons (licencia MIT), incluidas dentro de las páginas.

## Probarlo en tu computadora (opcional)

Si tenés Node.js instalado: abrí una terminal en la carpeta, escribí `npm install` y después `npm start`, y entrá a <http://localhost:3000>.
