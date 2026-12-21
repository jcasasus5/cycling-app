# Geografía de los puertos 3D

Las escenas son reconstrucciones. Se muestrea la carretera cada 5 m. La pendiente se deriva de la cota suavizada y no representa una medición directa. Las vistas de mañana, tarde y niebla simulan condiciones ambientales. La geometría de protecciones, fachadas, cubiertas, árboles, marcas viales y carteles es ilustrativa. El sombreado y los materiales no proceden de fotografías a pie de carretera.

## Angliru

Trazado de OpenStreetMap vía OSRM. Relieve MDT05 y MDT25, ortofoto PNOA-MA y Mapa LiDAR © Instituto Geográfico Nacional de España, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Solo 556 perfiles transversales permiten estimar una anchura por color del firme. Se interpola el resto y se suaviza el resultado. El color del mapa LiDAR permite aproximar vegetación y porte, sin medir la altura de cada árbol.

## Portalet

D934 desde Laruns hasta la frontera. [IGN France](https://geoservices.ign.fr/), BD TOPO, ortofoto, relieve y LiDAR HD, Licence Ouverte 2.0. Se conservan las cotas del eje excepto en pasos cubiertos, donde se interpola entre accesos para evitar saltos al techo. La anchura cartográfica es de 5,5 m en casi toda la subida. El modelo de alturas LiDAR incluye objetos distintos de árboles. Se excluye el entorno inmediato de edificios. Los embalses usan el contorno cartográfico y una cota fija.

Relieve lejano del Portalet adaptado de [Copernicus DEM](https://doi.org/10.5270/ESA-c5d3d65), produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

## Datos derivados y límites

© [OpenStreetMap y colaboradores](https://www.openstreetmap.org/copyright), ODbL. [Angliru](../angliru-scene.json) y [Portalet](../portalet-scene.json). Se usan las barreras y algunas señales cartografiadas cercanas al eje. Cuando faltan protecciones se infieren quitamiedos a partir del desnivel lateral o de la presencia de un puente. Los hitos kilométricos indican distancia recorrida, no la numeración oficial. Los puentes se representan con la calzada y protecciones, sin reconstruir el tablero inferior. Se ajusta el terreno bajo la carretera para evitar intersecciones.

Cada fila contiene anchura en cm, tipo de tramo (−2 galería, −1 túnel, 0 normal, 1 puente), cinco valores por margen y un indicador de edificación próxima. Por margen se guarda el desnivel a 15 m en decímetros, barrera (0 sin identificar, 1 quitamiedos, 2 muro) y tres alturas de vegetación a 8, 17 y 29 m.

## Entradas del generador

Ejecutar scripts/lab_terrain.py desde la raíz con los rásteres de scripts/angliru.py y el MDT25 en /tmp/hill.tif (−6.12,43.11,−5.72,43.36). Los demás ficheros de entrada van en /tmp/ports. Descargas de diciembre de 2026.

- WFS data.geopf.fr/wfs/ows, BDTOPO_V3, GeoJSON EPSG:4326, caja −0.46,42.797,−0.365,43.0. Guardar troncon_de_route, batiment y surface_hydrographique con esos nombres.
- WMS 1.3.0 data.geopf.fr/wms-r/wms, EPSG:4326, BBOX=42.79,-0.46,43,-0.36, 2048 × 4096. dem y trees en BIL float32 little-endian de ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES e IGNF_LIDAR-HD_MNH_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93. ortho en JPEG de ORTHOIMAGERY.ORTHOPHOTOS.
- Copernicus GLO-30 N42W001 y N43W001 en 42.tif y 43.tif.
- API OSM map.json en aosm (−5.95,43.215,−5.885,43.25) y p80, p85, p90, p95 (bandas de 0,05° desde 42,80 hasta 43,00, oeste −0,46 y este −0,37 excepto la última con este −0,41).
- PNOA-MA OI.OrthoimageCoverage en aij.jpg, 3 × 2 teselas de 4000 × 4000 desde −5.95,43.215 hacia el este y norte, pasos 0,022° y 0,018°. WMTS wmts-mapa-lidar.idee.es/lidar EL.GridCoverageDSM, GoogleMapsCompatible nivel 16, tileX-Y.png para el corredor de 30 m.

## Puertos de la biblioteca

Navafría desde Lozoya (M-637), La Morcuera desde Miraflores (M-611), Navacerrada desde Collado Villalba (M-601), Aubisque desde Laruns (D934 y D918) y Marie Blanque desde Escot (D294). Ejes de OpenStreetMap vía OSRM. Se utilizan los mismos proveedores y licencias indicados arriba para cada país. En España las anchuras son aproximadas, 5,4 m en Navafría y Morcuera y 6,8 m en Navacerrada. En Francia se interpola la anchura de BD TOPO. Las cotas del terreno se complementan con cotas de carretera en Francia. La simulación interpola y suaviza las mediciones. Las pendientes locales pueden diferir de las reales.

El generador admite como argumentos navafria, morcuera, navacerrada, aubisque y blanque. En /tmp/cols se usan los límites de boxes y el identificador de ruta seguido de .route (OSRM GeoJSON completo), .map0 y sucesivos (OSM map.json), .jpg (ortofoto), .tif (MDT05) y .hill (MDT25 ampliado 0,12°). En Navacerrada se divide el MDT05 por latitud en 40.62,40.715.tif y 40.715,40.81.tif. En Francia se usan .dem y .trees de 3072 × 2048 y los GeoJSON .troncon_de_route y .batiment. Se reutilizan las teselas de Copernicus de /tmp/ports. Los ficheros de escena contienen los parámetros de malla en grid y las mismas filas descritas arriba.

## Nuevas vertientes

El generador local resuelve nombres con Nominatim, calcula el itinerario con OSRM y consulta los elementos cercanos en OpenStreetMap (© colaboradores de OpenStreetMap, ODbL). En España combina MDT05, MDT25, PNOA-MA y Mapa LiDAR del IGN. La anchura por defecto es de 5,4 m. En Francia utiliza el relieve, ortofoto, vegetación LiDAR y BD TOPO del IGN francés y el modelo Copernicus GLO-30 para el horizonte. Se aplican las licencias y limitaciones descritas arriba. La altimetría suavizada puede divergir de la calzada, especialmente en viaductos, túneles y zonas urbanas.
