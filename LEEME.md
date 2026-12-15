# Dineros web (iPhone, sin servidor)

App web instalable que lee y escribe tu Dineros.xlsx directamente en Dropbox.
No necesita PC encendido ni servidor. Todo corre en el móvil.

## 1. Publicarla gratis (GitHub Pages)
1. Crea una cuenta en github.com y un repositorio nuevo, público (p. ej. `dineros`).
   El repositorio solo contiene el código: tus datos nunca pasan por él.
2. En el repositorio: Add file > Upload files. Arrastra TODO el contenido de esta carpeta
   (index.html, app.js, engine.js, dropbox.js, style.css, sw.js, manifest.webmanifest y las carpetas vendor e icons). Commit.
3. Settings > Pages > Source: "Deploy from a branch" > rama main, carpeta /(root) > Save.
4. En 1-2 minutos tendrás la dirección  https://TU-USUARIO.github.io/dineros/

## 2. Instalarla en el iPhone
1. Abre esa dirección en Safari > Compartir > "Añadir a pantalla de inicio".
2. Abre la app desde el icono nuevo (no desde Safari) y sigue los pasos de la pestaña Ajustes
   para crear la app de Dropbox y conectarla. Se hace una sola vez.

## Notas
- Antes de cada guardado se copia el Excel a la carpeta Dineros_backups de Dropbox (últimas 30).
- Si el archivo cambia en Dropbox mientras tienes la app abierta, no sobrescribe: te pide recargar.
- Evita guardar desde Excel del PC y desde el móvil a la vez; Dropbox crearía una "copia en conflicto".
- Los totales de las fórmulas se recalculan en Excel al abrir el archivo en el PC.
- Año nuevo: copia en Excel el bloque del año anterior (título, cabecera y 12 meses) debajo del último.
