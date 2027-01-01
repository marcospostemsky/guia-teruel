# Guía de viajes

App web instalable (PWA), sin dependencias ni paso de build. Lo publicable es la carpeta `web/`.

- `npm start`: la sirve en http://localhost:8765
- `npm test`: pruebas de distancias, rutas e indicaciones sobre los mapas reales
- `npm run data`: regenera `web/data/<viaje>/day*.json` desde `tools/raw/<viaje>.json` (consulta en `tools/raw/<viaje>.q`)

Cada viaje está en `web/data/<viaje>/` (`trip.json`: paradas y relatos) y se lista en `web/data/trips.json`.
Curiosidades del mapa (texto propio, con su fuente en Wikipedia): `web/data/<viaje>/curios.json`.
La cámara ubica lugares con GPS y brújula; no reconoce imágenes.
Al publicar un cambio, subir `VERSION` en `web/sw.js`.

Mapa y lugares: © colaboradores de OpenStreetMap, licencia ODbL.

## Publicación

https://marcospostemsky.github.io/guia-teruel/ sirve la rama `gh-pages`, que es la carpeta `web/`:

    git push origin main
    git subtree push --prefix web origin gh-pages

La capa de toda la ciudad (`web/data/<viaje>/city.json`) se genera aparte con `python3 tools/city.py`.
