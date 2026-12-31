# Wil Chat Ws con Appwrite Cloud (gratis)

La app usa **Appwrite Cloud** como backend: cuentas con código por correo, base de datos
en tiempo real, archivos (fotos, videos, audios, stickers) y la función de bots.

## 1. Crear la cuenta y el proyecto (una vez)

1. Entra a <https://cloud.appwrite.io> y crea una cuenta gratis.
2. Crea un proyecto (por ejemplo "Wil Chat Ws"). Copia el **Project ID** y el **Endpoint**
   (normalmente `https://cloud.appwrite.io/v1`).
3. Crea una **API key**: proyecto > **Overview** > **API keys** > **Create API key**.
   Marca todos los permisos (o al menos: Databases, Collections, Attributes, Indexes,
   Documents, Buckets, Files, Functions, Executions, Platforms) y copia la clave.
4. Guarda los tres datos como secretos del proyecto (no en archivos):
   - `APPWRITE_ENDPOINT` = `https://cloud.appwrite.io/v1`
   - `APPWRITE_PROJECT_ID` = tu Project ID
   - `APPWRITE_API_KEY` = tu API key

## 2. Configurar todo automaticamente

```bash
cd tools && npm install
APPWRITE_ENDPOINT=... APPWRITE_PROJECT_ID=... APPWRITE_API_KEY=... node tools/setup-appwrite.js
```

El script crea la base de datos `chat`, las colecciones (`profiles`, `friend_requests`,
`messages`, `statuses`, `status_views`, `stickers`, `bots`), sus atributos, índices,
el bucket `media`, la plataforma web `wilchat.local` y la función `bots`.
Se puede repetir sin dañar lo ya creado.

Si no pudo crear la plataforma web, agrégala a mano:
proyecto > **Overview** > **Add platform** > **Web**, hostname: `wilchat.local`.

## 3. Poner el Project ID en la app y compilar

En `app/www/js/config.js`:

```js
window.WILCHAT_CONFIG = {
  APPWRITE_ENDPOINT: "https://cloud.appwrite.io/v1",
  APPWRITE_PROJECT_ID: "TU_PROJECT_ID",
  DATABASE_ID: "chat",
  BUCKET_ID: "media",
  BOT_FUNCTION_ID: "bots"
};
```

Luego `./build.sh` (genera `dist/WilChatWs-1.0.apk`).
Si el Project ID queda vacío, la app lo pide en la primera pantalla.

## Correos (código de verificación)

Appwrite Cloud envía el código por correo sin configurar nada. En la consola puedes cambiar
el texto en **Auth > Templates > One-time password** (es el que se usa para entrar).

## Bots

- La función `bots` (carpeta `appwrite/function/bot.js`) hace dos cosas:
  - cuando alguien escribe a un bot con webhook, llama al webhook;
  - expone la API para que el bot responda (con su token).
- `bot-example/server.js` es un bot de ejemplo listo para correr: copia el comando que
  muestra la app en **Ajustes > Bots > API**.

## Límites gratuitos de Appwrite Cloud

El plan gratis alcanza para pruebas y grupos pequeños. Revisa los límites actuales en
<https://appwrite.io/pricing>.
