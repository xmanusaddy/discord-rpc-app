# Instalador de Presence

Desde la raíz del repositorio, ejecuta:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File installer/build.ps1
```

El script compila el instalador de Windows x64, verifica los archivos públicos incluidos y prueba la migración de configuración. El `.exe` y su hash SHA-256 se guardan en `dist/`. No se incluyen datos privados.
