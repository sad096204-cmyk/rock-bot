# Guía para montar a Rock en Render — paso a paso

Rock va a vivir en Render (gratis), encendido 24/7, sin depender de
que tu teléfono esté encendido. Esta carpeta (`despliegue`) trae todo
el programa listo: tú solo tienes que subirlo y rellenar unas casillas.

**Lo que necesitas:** tu cuenta de GitHub, tu cuenta de Render (la
misma del servidor de La Reunión), tu teléfono con WhatsApp y esta
guía. Todo es gratis. Tómate tu tiempo: cada paso espera al anterior.

> ⚠️ **Las llaves no se comparten.** En los pasos 3 y 4 vas a crear dos
> llaves (un token de GitHub y una clave de Gemini) y en el paso 5 vas
> a inventar una frase secreta. Nada de eso se manda por chat a nadie:
> se pega solo en las casillas de Render.

---

## Paso 1 — Crear el repo público «rock-bot» y subir el programa

1. Entra a **github.com** con tu cuenta.
2. Arriba a la derecha, botón **«+»** → **«New repository»**.
3. En «Repository name» escribe: **rock-bot**
4. Déjalo en **Public**.
5. **No marques ninguna casilla** de abajo (ni README ni nada).
6. Botón verde **«Create repository»**.
7. En la página que sale, busca el enlace **«uploading an existing
   file»** y púlsalo.
8. Arrastra **TODOS** los archivos de esta carpeta `despliegue`
   (también la carpeta `stickers` completa, con sus 3 archivos
   `.webp` dentro). La lista completa es:
   `bot.js`, `cerebro.js`, `clima.js`, `config.js`, `config.json`,
   `datos.js`, `funciones.js`, `logica.js`, `memoria.js`,
   `package.json`, `package-lock.json`, `recordatorios.js`,
   `relevo.js`, `respaldo.js`, `servidor-web.js`, `stickers.js`,
   `util.js`, `GUIA-PARA-DANIEL.md` y la carpeta `stickers`.
9. Abajo, botón verde **«Commit changes»**.

**Si la carpeta `stickers` no se deja arrastrar:** sube primero los
demás archivos y confirma. Después, dentro del repo: **«Add file» →
«Create new file»**, y en el nombre escribe `stickers/nota.txt` (al
escribir la `/` se crea la carpeta); pon cualquier letra de contenido
y confirma. Entra luego a la carpeta `stickers`, **«Add file» →
«Upload files»** y sube los 3 archivos `.webp` (`risa.webp`,
`eso.webp`, `rock.webp`).

## Paso 2 — Crear el repo PRIVADO «rock-sesion»

Aquí Rock guardará su sesión **cifrada** para no perder la
vinculación si el servidor se reinicia.

1. En GitHub: **«+»** → **«New repository»**.
2. Nombre: **rock-sesion**
3. Elige **Private** (muy importante: privado).
4. **Sí marca** la casilla **«Add a README file»** (sin esto, Rock no
   podrá guardar su archivo).
5. **«Create repository»**. No hay que subirle nada más: Rock escribe
   ahí solo.

## Paso 3 — Crear el token de GitHub (solo para «rock-sesion»)

Este token es la llave que le permite a Rock guardar su sesión en el
repo privado. Solo vale para ese repo.

1. En GitHub, pulsa tu **foto de perfil** (arriba a la derecha) →
   **«Settings»**.
2. En la columna de la izquierda, baja hasta el final: **«Developer
   settings»**.
3. **«Personal access tokens»** → **«Fine-grained tokens»** →
   **«Generate new token»**.
4. «Token name»: **rock-sesion**
5. «Expiration»: elige **1 año** (lo máximo que deje).
6. «Resource owner»: tu cuenta.
7. «Repository access»: elige **«Only select repositories»** y marca
   **rock-sesion** (solo ese).
8. Abre **«Permissions»** → **«Repository permissions»** → busca
   **«Contents»** y ponlo en **«Read and write»**.
9. Abajo, **«Generate token»**.
10. El token se muestra **una sola vez**: cópialo y guárdalo en un
    lugar seguro (lo vas a pegar en el Paso 5 como `GITHUB_TOKEN`).

## Paso 4 — Crear tu clave de Gemini (gratis)

Es el cerebro principal de Rock. Google la da gratis.

1. Entra a **aistudio.google.com** con tu cuenta de Google.
2. Busca **«Get API key»** (a la izquierda o arriba) y púlsalo.
3. Botón **«Create API key»**.
4. Si te pide un proyecto, crea uno nuevo con el nombre **rock** (o
   elige el que te ofrezca) y confirma.
5. Copia la clave que te muestra y guárdala: es tu `GEMINI_API_KEY`.

## Paso 5 — Crear el servicio en Render y rellenar las variables

1. Entra a **render.com** → tu panel («Dashboard»).
2. **«New +»** → **«Web Service»**.
3. Si te lo pide, conecta tu GitHub y elige el repo **rock-bot** →
   **«Connect»** / «Continue».
4. Rellena:
   - **Name:** `rock` (la dirección quedará parecida a
     `rock-xxxx.onrender.com`).
   - **Region:** la que sea (Oregon o Virginia van bien).
   - **Branch:** `main`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** **Free** (0 $).
5. Busca la sección **«Environment Variables»** y añade una por una
   con **«Add Environment Variable»**:

   | Variable | Qué poner |
   |---|---|
   | `WA_NUMBER` | Tu número de WhatsApp, solo dígitos con código de país (ej.: `53XXXXXXXX`) |
   | `GEMINI_API_KEY` | La clave del Paso 4 |
   | `GITHUB_TOKEN` | El token del Paso 3 (el del repo rock-sesion) |
   | `GITHUB_REPO` | `sad096204-cmyk/rock-sesion` (tu usuario de GitHub / rock-sesion) |
   | `ROCK_BACKUP_KEY` | **Inventa una frase larga** (varias palabras) y **guárdala bien**: es la llave del cifrado de tu sesión. Si la pierdes o la cambias después, el respaldo no se podrá abrir y habrá que vincular de nuevo. |
   | `COHERE_API_KEY` | *Opcional:* solo si tienes cuenta de Cohere. Si no, no la pongas: Rock trabaja con los modelos que existan. |
   | `GITHUB_MODELS_TOKEN` | *Opcional:* un token de GitHub con acceso a GitHub Models. Si no, no lo pongas. |

   (La variable `PORT` NO se pone: Render la crea solo.)
6. Botón **«Create Web Service»** y espera a que termine de montar
   (tarda unos minutos; verás el registro moviéndose y al final
   «Live»).

## Paso 6 — Vincular Rock con tu WhatsApp (el código)

1. En Render, abre la dirección de tu servicio (arriba, algo como
   `https://rock-xxxx.onrender.com`).
2. La página dirá **«Rock está pendiente de vinculación»** y mostrará
   el **código de 8 dígitos en grande**. Si aún dice «Generando el
   código…», espera un momento y recarga.
3. En tu teléfono: **WhatsApp → Ajustes → Dispositivos vinculados →
   Vincular un dispositivo → «Vincular con número de teléfono»** y
   escribe el código.
4. La página cambiará a **«Rock en línea 🤖»**. ¡Ya está vinculado!
5. El código caduca en pocos minutos: si caducó, recarga la página y
   usa el código nuevo que aparezca.

## Paso 7 — Activar el primer chat

1. En tu WhatsApp, abre tu chat de **«Mensajes a ti mismo»** (o
   cualquier chat donde quieras usarlo).
2. Escribe: **«Rock, actívate»**
3. Rock te saluda y queda activo **solo en ese chat**. En los demás
   sigue en silencio hasta que lo actives igual. Con «Rock,
   desactívate» se duerme en ese chat.

---

## Avisos honestos

- **Las horas gratis se comparten.** Render gratis da unas 750 horas
  al mes por cuenta: eso alcanza para **un** servicio encendido 24/7.
  El servidor de **La Reunión vive en esta misma cuenta**: si las
  horas se acaban, los dos servicios se pausan hasta el mes siguiente.
  La Reunión duerme cuando nadie la usa, así que normalmente se
  reparten bien — pero tenlo presente.
- **El servicio gratis se duerme si nadie lo visita.** Rock se visita
  a sí mismo cada rato para seguir despierto, y Muse también lo
  vigilará desde su máquina.
- **El respaldo se guarda solo:** al vincular, cada cierto rato
  mientras Rock trabaja y al apagarse. Si Render reinicia el
  servicio, Rock restaura su sesión desde `rock-sesion` y sigue sin
  pedirte el código otra vez — mientras no cambies `ROCK_BACKUP_KEY`.
- **Si algo sale mal**, haz una captura de la página o del registro de
  Render y mándasela a Muse: no toques las variables sin avisar.
