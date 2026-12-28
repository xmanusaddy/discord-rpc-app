# Historial de cambios

## 1.3.1

- El enlace de descarga de actualizaciones abre Google Chrome cuando está instalado; de lo contrario, utiliza el navegador predeterminado.

## 1.3.0

- Conexión rápida mediante la aplicación oficial de Presence; no necesitas configurar un Client ID.
- Modo avanzado con Client ID propio, compatible con las configuraciones anteriores.
- Autorización de voz experimental mediante OAuth2 con PKCE, sin Client Secret compartido. La disponibilidad depende de los permisos de Discord y el Party manual sigue disponible.
- Inicio limpio para nuevos usuarios, guía actualizada y preservación de ajustes y presets.

## 1.2.2

Primera versión distribuida con un instalador de Windows integrado. Esta release reúne las mejoras realizadas desde la publicación inicial.

### Instalación

- Instalador de Windows x64 para el usuario actual, sin permisos de administrador.
- Reutilización de Node.js compatible o descarga y verificación automática del runtime oficial.
- Accesos directos, desinstalador e importación opcional de la configuración anterior.

### Interfaz

- Nueva identidad visual e icono original de Presence.
- Distribución automática en dos o tres columnas, vista de paneles y vista compacta por pestañas.
- Barra de acciones visible al desplazarse en el modo de paneles, vista previa y presets accesibles, y navegación por teclado.
- Acento menta y mejoras de contraste y accesibilidad.

### Funcionamiento

- Cerrar la ventana con la X mantiene la actividad en segundo plano.
- Salir desde la bandeja o desde la interfaz notifica a todas las ventanas, limpia la actividad y detiene el servidor local.
- Límite de espera durante el cierre si Discord no responde; cierre de respaldo limitado a las ventanas de Presence.
- Comprobación de nuevas releases y visualización de sus notas de cambios desde la aplicación.
- Conservación de la configuración y los presets al actualizar.

### Verificación

- Pruebas automatizadas de distribución, actualizaciones, migración de datos y ciclos de cierre de ventanas y servidor.
- El archivo de configuración privado no se incluye en el instalador.

## 1.0.0

Publicación inicial del código fuente de Presence con Discord IPC, editor local, presets y vista previa.
