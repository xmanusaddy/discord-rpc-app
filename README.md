<p align="center">
  <img src="public/presence.png" width="84" height="84" alt="Presence" />
</p>

<h1 align="center">Presence</h1>

<p align="center">Tu actividad de Discord, a tu manera.</p>

<p align="center">
  <a href="https://github.com/xmanusaddy/discord-rpc-app/releases/latest"><strong>Descargar para Windows</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/xmanusaddy/discord-rpc-app/releases">Versiones y novedades</a>
</p>

Presence es una herramienta local y ligera para personalizar tu Discord Rich Presence. Edita los textos, imágenes, botones y temporizadores de tu actividad, guarda tus configuraciones favoritas y previsualiza los cambios antes de aplicarlos.

Funciona con Node.js y Discord IPC, sin Electron, sin dependencias externas de npm y sin necesidad de crear una cuenta adicional.

## Qué puedes hacer

- Personalizar actividades de tipo Jugando, Escuchando, Viendo y Compitiendo.
- Configurar textos, enlaces, imágenes grandes y pequeñas, y hasta dos botones.
- Mostrar tiempo transcurrido, barra de progreso o grupo (Party).
- Guardar, cargar, importar y exportar presets.
- Elegir colores de acento y previsualizar tu actividad como perfil o tarjeta.
- Trabajar con una interfaz adaptable: pestañas en ventanas compactas o paneles en pantallas grandes.
- Mantener Presence en segundo plano y recibir avisos de nuevas versiones.

## Instalación

**Requisitos:** Windows 10 u 11 de 64 bits (x64), [Discord de escritorio](https://discord.com/download) y Microsoft Edge o Chrome (o un navegador predeterminado para la interfaz). Discord Web no admite la conexión IPC local.

1. Abre la [última release](https://github.com/xmanusaddy/discord-rpc-app/releases/latest) y descarga el instalador `Presence-Setup-*-x64.exe` desde **Assets**.
2. Ejecuta el instalador y pulsa **Instalar**. Se reutilizará Node.js v18 o superior si ya está instalado en su ubicación estándar; de lo contrario, se descargará y verificará automáticamente desde nodejs.org. No necesitas instalarlo manualmente, pero en ese caso necesitas internet.
3. Pulsa **Abrir Presence**. En adelante puedes iniciarlo desde el menú Inicio o el acceso directo del escritorio.

La aplicación se instala para tu usuario de Windows, sin permisos de administrador. El instalador no está firmado digitalmente, por lo que Windows puede identificarlo como un editor desconocido. Descárgalo únicamente de este repositorio y compara el hash SHA-256 con el archivo `.sha256` de la release si quieres verificar su integridad.

### Ejecutar desde el código fuente

Descarga **Source code (zip)** de una release, extrae todos sus archivos, instala [Node.js](https://nodejs.org/) v18 o superior y abre `Iniciar.vbs`. También puedes ejecutar:

```powershell
node server.js --open
```

No necesitas ejecutar `npm install`. La interfaz local está disponible en [127.0.0.1:47291](http://127.0.0.1:47291) mientras Presence está activo.

## Configurar tu actividad

### Conexión rápida (recomendada)

1. Abre Discord de escritorio con tu sesión iniciada.
2. Abre Presence y selecciona **Conexión rápida · Presence** (predeterminada para instalaciones nuevas).
3. Pulsa **Conectar**, personaliza la actividad y pulsa **Aplicar**.

No necesitas crear una aplicación en Discord Developer Portal ni introducir un Client ID, un Client Secret o un token. Presence utiliza su propio identificador público; cada instalación se conecta exclusivamente al cliente local de Discord y configura su propia actividad. Las imágenes mediante URL, los botones, temporizadores, presets y el Party manual están disponibles sin configuración adicional.

### Conexión avanzada (opcional)

Si prefieres utilizar los recursos registrados en tu propia aplicación, desconecta Discord en Presence y selecciona **Avanzada · Mi aplicación**. Las configuraciones existentes con Client ID propio conservan este modo, sus datos y presets al actualizar.

1. Abre el [Discord Developer Portal](https://discord.com/developers/applications) e inicia sesión.
2. Pulsa **New Application** y asigna un nombre a tu aplicación.
3. Copia el **Application ID** desde **General Information**. Este es tu Client ID.
4. Pega el ID en **Client ID de Discord** y pulsa **Conectar** con Discord de escritorio abierto.
5. Personaliza los campos y pulsa **Aplicar** (también puedes usar `Ctrl + Enter`). Si la actividad no aparece, comprueba que Discord permita compartir tu actividad actual.

No necesitas un bot, tu contraseña de Discord ni un token personal. El Client Secret no es necesario para el Rich Presence básico.

### Sincronizar el Party con una llamada (opcional)

Esta función permite actualizar automáticamente el número de integrantes cuando alguien entra o sale de tu llamada de voz.

**Conexión rápida:** abre **Grupo / Party > Sincronizar con mi llamada > Configurar**, pulsa **Autorizar y sincronizar** y después **Abrir Discord**. Acepta los permisos en Discord y vuelve a Presence. Se utiliza OAuth2 con PKCE, sin Client Secret compartido; el token de acceso solo se conserva en memoria durante la conexión.

**Importante:** el modo de voz rápido es experimental. Discord reserva los permisos RPC de voz a integraciones aprobadas. Si Discord rechaza la autorización o no permite leer la llamada, sigue usando el Party manual. No es necesario crear bots ni proporcionar tokens personales.

**Conexión avanzada:** si ya tienes una aplicación propia con permisos adecuados, puedes seguir usando el método original:

1. En tu aplicación del Developer Portal, abre **OAuth2**.
2. En **Redirects**, añade exactamente esta URI y guarda los cambios:

   ```text
   http://127.0.0.1:47291
   ```

3. Copia el **Client Secret** de tu aplicación (si no está disponible, puedes restablecerlo en el portal).
4. En Presence, con Discord conectado, abre **Grupo / Party > Sincronizar con mi llamada > Configurar**.
5. Introduce el Client Secret, elige el comportamiento del máximo de integrantes y pulsa **Autorizar y sincronizar**. Acepta la autorización en Discord.

Utiliza el tipo **Jugando** para mostrar el Party. Los permisos OAuth2 `rpc` y `rpc.voice.read` están restringidos por Discord; si la autorización es rechazada, es posible que la sincronización no esté disponible para tu aplicación. El Party manual y el Rich Presence básico seguirán funcionando. Consulta la [documentación de OAuth2 de Discord](https://docs.discord.com/developers/topics/oauth2).

Puedes detener la sincronización con **Desactivar** y eliminar el secreto guardado con **Borrar guardado**. No compartas tu Client Secret.

## Uso diario

El selector **Vista** permite cambiar entre **Automática**, **Paneles** y **Pestañas**. La modalidad automática aprovecha el ancho y alto de la ventana; los modos no alteran la actividad ni los presets.

| Acción | Resultado |
| --- | --- |
| Cerrar la ventana con la X | Presence sigue activo en la bandeja del sistema y conserva tu actividad. |
| Doble clic en el icono de la bandeja | Vuelve a abrir Presence. |
| Salir desde la bandeja o usar el botón de apagado | Cierra Presence completamente, limpia la actividad y desconecta Discord. |

Si abriste Presence en una pestaña normal del navegador y este bloquea el cierre automático, se mostrará una pantalla de cierre. Presence no termina el navegador ni otras pestañas.

## Actualizaciones y datos

Presence comprueba la última release estable de GitHub al iniciarse. Si existe una versión nueva, verás un aviso con las novedades y un enlace a la descarga. La instalación de actualizaciones es manual, para que decidas cuándo actualizar.

Para actualizar, cierra Presence completamente desde la bandeja, descarga el instalador nuevo y ejecútalo. No desinstales la versión anterior: el instalador conserva tus ajustes y presets.

Los datos de la instalación se guardan por separado en `%LOCALAPPDATA%\Presence\data.json`. Si vienes de una versión de código fuente o ZIP, puedes marcar **Conservar mi configuración anterior** y seleccionar tu `data.json` durante la instalación. El archivo original no se modifica ni se sobrescribe una configuración ya instalada.

Para desinstalar, abre **Configuración de Windows > Aplicaciones > Aplicaciones instaladas > Presence**. Los datos personales se conservan.

## Privacidad

- Presence escucha únicamente en `127.0.0.1`, no en la red local.
- Tus presets, Client ID personal y Client Secret opcional se guardan localmente. El secreto del modo avanzado se almacena en texto plano: protege `data.json` y no lo publiques ni lo compartas. El modo rápido utiliza un ID público y no incluye ningún secreto. La autorización rápida mantiene el verificador y el token únicamente en memoria; no registra el contenido de tus llamadas.
- El aviso de actualizaciones consulta la API pública de GitHub por HTTPS, sin enviar credenciales de Discord.
- Las imágenes por URL y los enlaces que elijas pueden solicitar contenido a sus respectivos servicios externos.

## Desarrollo

El proyecto utiliza módulos nativos de Node.js. Para ejecutar la suite de pruebas:

```powershell
npm test
```

Para generar el instalador de Windows x64 y su SHA-256 (requiere el compilador de .NET Framework de Windows):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer/build.ps1
```

Los resultados se guardan en `dist/`. El script empaqueta solamente archivos públicos autorizados, sin `data.json`, exportaciones, credenciales ni historial Git. La etiqueta de cada release debe coincidir con la versión de `package.json`.

Consulta el [historial de cambios](CHANGELOG.md). Si haces un fork, actualiza `repository.url` en `package.json` para que el aviso de actualizaciones consulte tu repositorio.

---

Creado por [xmanusaddy](https://github.com/xmanusaddy). Proyecto independiente, no afiliado a Discord. Licencia [MIT](LICENSE).
