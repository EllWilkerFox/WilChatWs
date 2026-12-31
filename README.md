# Wil Chat Ws

App Android de chat (WebView + backend gratuito Appwrite Cloud).

- Cuenta con correo y codigo de verificacion (OTP).
- Perfil con usuario unico, nombre y foto. El correo es privado.
- Bots, amigos, solicitudes, busqueda de usuarios.
- Mensajes de texto, audio, video (max. 30 s con audio), stickers y Live Photos.
- Estados que vencen a las 24 horas.
- Fondo animado de galeria.
- Edicion de fotos y video (rayar + filtros).

## Estructura

- `app/www/` - interfaz web que usa la app (HTML, CSS, JS).
- `app/android/` - proyecto Android nativo (WebView).
- `build.sh` - compila el APK sin Gradle (aapt2 + javac + d8 + apksigner).
- `appwrite/` - guia y funcion para los bots.
- `tools/setup-appwrite.js` - crea la base de datos, colecciones, bucket y funcion.
- `bot-example/` - ejemplo de bot conectado por webhook.

## Backend y secretos

La app usa Appwrite Cloud. Los datos se guardan en un solo proyecto y una sola base
compartida para todos los usuarios.

Los secretos NO van en este repo. Se guardan como variables de entorno:

- `APPWRITE_PROJECT_ID`
- `APPWRITE_API_KEY`

Pasos completos en [appwrite/README.md](appwrite/README.md).

## APK

El APK firmado se publica en la seccion **Releases** de este repositorio.
