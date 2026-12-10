# Staging en GitHub Pages

El workflow publica un único sitio: compila `main` en la raíz y `develop` en
`staging/`. Ambos builds se incluyen en cada despliegue, que se serializa bajo
el mismo grupo de concurrencia. Si falta alguna de las ramas o falla una
compilación, no se publica un artefacto incompleto.

Para activarlo, integrar estos cambios en `main` y `develop`, publicar ambas
ramas en el mismo repositorio y configurar Pages para usar GitHub Actions. El
entorno `github-pages` debe permitir despliegues desde ambas ramas. Las variables
`GOOGLE_CLIENT_ID` y `GOOGLE_API_KEY` se comparten en ambos builds; el origen
OAuth sigue siendo el mismo. La URL de pruebas es la URL actual seguida de
`staging/`.

Staging usa sus propias claves de almacenamiento local e IndexedDB, pero Google
Drive y Calendar no están aislados por ambiente. Al usar la misma cuenta, staging puede leer y modificar los mismos datos que
producción.
