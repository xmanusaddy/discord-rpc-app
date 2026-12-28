# Presence — Discord Rich Presence Local

Personaliza la actividad que muestra Discord desde una interfaz local con vista previa en vivo. Presence utiliza Node.js y Discord IPC, sin Electron, sin dependencias externas y sin `node_modules`.

## Requisitos

- Windows 10 u 11.
- [Node.js](https://nodejs.org/) v18 o superior (se recomienda una versión LTS vigente). Comprueba la instalación con `node --version`.
- [Discord de escritorio](https://discord.com/download), abierto con tu sesión iniciada; Discord Web no es compatible con IPC local.
- Microsoft Edge, Chrome u otro navegador predeterminado para la interfaz.

## Descargar e iniciar

1. Abre [GitHub Releases](https://github.com/xmanusaddy/discord-rpc-app/releases) y descarga el ZIP de la última versión (si no hay un archivo ZIP adjunto, usa **Source code (zip)**). Si todavía no se ha publicado una release, usa **Code → Download ZIP** en el repositorio.
2. Extrae **todo** el ZIP en una carpeta de tu PC en la que tengas permisos de escritura. No ejecutes los archivos desde dentro del ZIP.
3. Instala Node.js si todavía no lo tienes y abre Discord.
4. Haz doble clic en **`Iniciar.vbs`** para abrir Presence sin ventana de consola. Si quieres, crea un acceso directo a ese archivo en el escritorio (clic derecho → Enviar a → Escritorio).

Alternativas: usa `Iniciar.bat` o abre una terminal en la carpeta extraída:

```powershell
node server.js --open
```

No es necesario ejecutar `npm install`. También puedes abrir la interfaz en [http://127.0.0.1:47291](http://127.0.0.1:47291) mientras el servidor está en ejecución.

Al cerrar la ventana, Presence permanece en la bandeja del sistema. Para detenerlo y limpiar tu actividad, usa el botón de apagado de la barra superior o la opción de salida de la bandeja.

## Configurar Discord (solo la primera vez)

1. Entra en el [Discord Developer Portal](https://discord.com/developers/applications) e inicia sesión.
2. Pulsa **New Application** y elige un nombre para tu propia aplicación.
3. En **General Information**, copia el **Application ID** (también llamado Client ID).
4. En Presence, abre la pestaña **Básico**, pega el ID en **Client ID de Discord** y pulsa **Conectar**.
5. Personaliza tu actividad y pulsa **Aplicar**. Si no aparece en tu perfil, revisa que Discord permita mostrar la actividad actual.

No necesitas crear un bot, compartir tu token personal ni introducir tu contraseña de Discord en Presence. El Client Secret tampoco es necesario para el Rich Presence básico.

### Opcional: sincronizar el Party con tus llamadas de voz

Si quieres actualizar automáticamente el número de integrantes del grupo cuando entras o sales de una llamada:

1. En la misma aplicación del Discord Developer Portal, abre **OAuth2**.
2. En **Redirects**, añade exactamente esta URI y guarda los cambios:

   ```text
   http://127.0.0.1:47291
   ```

3. En **OAuth2**, copia el **Client Secret** de tu aplicación (si no lo tienes disponible, el portal permite restablecerlo). No lo compartas.
4. Con Discord conectado, entra en **Básico → Grupo / Party → Sincronizar con mi llamada → Configurar**.
5. Pega el Client Secret, elige si el máximo de integrantes debe coincidir con el total o mantenerse fijo y pulsa **Autorizar y sincronizar**.
6. Acepta la autorización que aparezca en Discord. Para mostrar el grupo en la actividad, utiliza el tipo **Jugando**.

Si cambias el puerto local, registra la URI exacta que indique Presence. Esta función usa los permisos OAuth2 `rpc` y `rpc.voice.read`, que Discord restringe a aplicaciones autorizadas. Si Discord rechaza la solicitud, la sincronización puede no estar disponible para tu aplicación; puedes seguir usando el Rich Presence y el Party manual sin el secreto. Consulta la [documentación de OAuth2 de Discord](https://docs.discord.com/developers/topics/oauth2).

Puedes detener la sincronización con **Desactivar** y eliminar el secreto guardado con **Borrar guardado**.

## Funciones

- Conexión local mediante Discord IPC, con tu avatar y usuario.
- Actividades: Jugando, Escuchando, Viendo y Compitiendo.
- Imágenes grandes y pequeñas mediante URL o claves de Art Assets, con textos y enlaces.
- Temporizadores y barra de progreso, grupo o Party, y hasta dos botones con enlaces.
- Presets locales, importación/exportación, colores de acento y vista previa de perfil o tarjeta.
- Modo de segundo plano con bandeja del sistema y atajo `Ctrl + Enter` para aplicar cambios.
- Avisos de nuevas versiones de GitHub, sin actualizar automáticamente.

## Actualizaciones

Al abrir Presence se consulta la última release estable pública de GitHub y se compara su etiqueta de versión con `package.json`. Puedes comprobarlo manualmente desde el botón de actualizaciones en la barra superior. Si hay una versión nueva, aparecerá un aviso verde; al pulsarlo verás las notas de cambios y el botón para abrir GitHub Releases.

La comprobación usa HTTPS, tiene un tiempo límite de seis segundos y conserva el resultado en memoria durante un minuto. Si estás sin internet, GitHub limita las solicitudes o todavía no hay releases públicas, podrás seguir utilizando Presence normalmente.

Para instalar una actualización:

1. Descarga el ZIP desde Releases y extráelo en una carpeta nueva.
2. Cierra Presence completamente (botón de apagado, no solo la X).
3. Si quieres conservar tu configuración, copia tu `data.json` de la carpeta anterior a la nueva, manteniéndolo privado. También puedes conservar una copia de seguridad local.
4. Abre `Iniciar.vbs` en la carpeta nueva y actualiza tu acceso directo si lo usas.

## Privacidad y seguridad

- `data.json` se genera localmente y contiene el Client ID, el Client Secret (si lo guardaste), configuración y presets. El secreto se almacena en texto plano, así que protege ese archivo y no lo publiques ni lo incluyas en ZIP distribuidos.
- El `.gitignore` excluye los datos locales, temporales, exportaciones y otros archivos sensibles. Revisa siempre los archivos preparados con `git diff --cached --name-only` antes de publicar.
- Presence escucha únicamente en la interfaz local `127.0.0.1`. La comprobación de actualizaciones solo solicita información pública de GitHub; no envía tus credenciales de Discord.

## Desarrollo y publicación

Ejecuta las pruebas con `npm test` (solo módulos incorporados de Node.js).

Para publicar una nueva versión:

1. Actualiza `version` en `package.json` (por ejemplo, de `1.0.0` a `1.0.1`). Puedes usar `npm version patch --no-git-tag-version`.
2. Ejecuta las pruebas, revisa los cambios y súbelos a GitHub.
3. En **Releases → Draft a new release**, crea una etiqueta que coincida exactamente con la versión del paquete, por ejemplo `v1.0.1`, selecciona el commit publicado y escribe las notas de cambios.
4. Publica como release estable (no draft ni pre-release), y márcala como la última release. GitHub genera automáticamente los archivos **Source code (zip)** y **Source code (tar.gz)** a partir de Git. Si adjuntas otro ZIP, asegúrate de que no incluya datos privados; es preferible generarlo desde los archivos versionados con `git archive --format=zip --output=Presence.zip HEAD`.

Si haces un fork o cambias el nombre del repositorio, actualiza `repository.url` en `package.json` y los enlaces de este README. El comprobador utiliza esa URL para localizar las releases.

---

Hecho por [xmanusaddy](https://github.com/xmanusaddy). Proyecto independiente, no afiliado a Discord.

