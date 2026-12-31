// Configuracion de Wil Chat Ws (Appwrite Cloud)
// Se llena solo cuando el proyecto de Appwrite ya esta creado (ver appwrite/README.md).
// Si queda vacio, la app pide el endpoint y el Project ID en la primera pantalla.
window.WILCHAT_CONFIG = {
  APPWRITE_ENDPOINT: "https://cloud.appwrite.io/v1",
  APPWRITE_PROJECT_ID: "",
  DATABASE_ID: "chat",
  BUCKET_ID: "media",
  BOT_FUNCTION_ID: "bots"
};

// Boton circular + en la pestana Chats (se crea si el HTML no lo trae).
(function () {
  var view = document.getElementById('view-chats');
  if (!view || document.getElementById('fab-new-chat')) return;
  var b = document.createElement('button');
  b.className = 'fab';
  b.id = 'fab-new-chat';
  b.title = 'Nuevo chat';
  b.textContent = '\uFF0B';
  view.appendChild(b);
})();
