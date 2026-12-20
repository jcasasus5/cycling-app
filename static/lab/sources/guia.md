# Cómo ampliar el catálogo de vídeo de Climber

Revisión del 20 de diciembre de 2026. El objetivo es que un ciclista pueda variar la velocidad, saltar de tramo y ver su avatar sobre el asfalto. Hace falta una grabación continua, una correspondencia entre tiempo y distancia, y permiso para ofrecer esta experiencia en la web pública.

## Primera opción para el laboratorio no comercial

El [catálogo de Fred Van Gestel](https://cycling.vangestel.online/indoor/videos/) tiene 23 entradas, 19 de Francia y 4 de Alemania. Suman 564,6 km publicados y 66,51 GB de descargas según las fichas. Hay tramos de un mismo itinerario y recorridos en sentidos opuestos. El total no equivale a kilómetros únicos ni a 23 puertos.

El [inventario CSV](catalogo-van-gestel.csv) reúne recorrido, distancia, desnivel, duración, tamaño, códec y página de origen. Se comprobaron los nombres de archivo del directorio central de cada ZIP mediante solicitudes HTTP parciales. Los 23 contienen MP4, GPX y XML. Esa comprobación no valida la calidad ni la sincronización de cada recorrido. Las cifras de tamaño y duración son las publicadas.

El [autor](https://cycling.vangestel.online/) publica el material con [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.es). Este inventario adapta su lista con la misma licencia y añade la revisión de los ZIP. En cada ruta hay que indicar autor, enlace, licencia y modificaciones, mantener la licencia de las adaptaciones compartidas y limitar el uso a fines no comerciales. Antes de monetizar, separar estos activos y obtener permiso adicional o sustituirlos.

1. Completar [Valdrôme 2](https://cycling.vangestel.online/indoor/videos/france/valdrome-2/), 17,1 km. Ya se ha usado el tramo 15:00–16:30. Aprovechar el mismo máster y comprobar especialmente adelantamientos, cortes y cambios de sentido.
2. Probar [Col de Grimone, subida](https://cycling.vangestel.online/indoor/videos/france/col-de-grimone-2/), 8,6 km, 428 m, 45 minutos, 0,92 GB. Es el piloto recomendado para medir coste, fluidez y esfuerzo de calibración de una subida completa.
3. Pasar a [Col de Menée](https://cycling.vangestel.online/indoor/videos/france/menee-2/), 23,5 km y 736 m. Su descarga de 7,21 GB justifica probar antes la conversión y la entrega por segmentos.

## Conseguir el Angliru

| Candidato | Qué hay | Qué falta |
|---|---|---|
| [Bike the World](https://www.youtube.com/watch?v=b9fY0Av-n50) | Grabación desde La Vega | Solicitar por [formulario](https://bikethe.world/contact-us/) el archivo continuo y el track original. La descripción restringe el uso externo y sus [condiciones](https://bikethe.world/terms-and-conditions/) no conceden una licencia de integración. |
| [Kinomap, ruta 187137](https://www.kinomap.com/browse/watch/187137) | 13,2 km y 1 h 21 min 32 s | Preguntar por licencia de integración o contacto con el titular. Sus [condiciones](https://www.kinomap.com/en-us/terms) contemplan acuerdos de licencia. Confirmar que permiten nuestro reproductor, el avatar y la sincronización. |
| [BigRingVR](https://www.bigringvr.com/ride?rideid=2631) | Ruta del Angliru | Consultar si licencian el material original a terceros. La ficha solo demuestra que existe la ruta. |
| Grabación propia o de un club asturiano | Control de cámara, recorrido y derechos | Encargar o acordar una toma continua con GPS y una autorización no exclusiva por escrito. |

No hay un precio confirmado ni autorización de redistribución para estos candidatos. Los 13,2 km de Kinomap difieren de los 12,28 km del prototipo. Alinear por coordenadas, sentido y cruces, recortar al tramo común y comprobar La Vega, el área de descanso y la cima. Escalar por duración total desplaza las curvas cuando cambia la velocidad.

Para otras zonas, [Real Life Video](https://www.reallifevideo.de/rlv.php?lang=en&rlv=vuelta) ofrece recorridos de Mallorca y [Niels](https://nielspn.dk/index.php/indoor-cycling/rlv-oversigt) publica vídeos para Incyclist. Tratarlos como posibles colaboradores pendientes de autorización. Un enlace de YouTube sirve para localizar al autor. Las [reglas del reproductor de YouTube](https://developers.google.com/youtube/terms/required-minimum-functionality) impiden superponer el avatar al reproductor integrado.

## Mensaje para solicitar una prueba

> Hola, estoy desarrollando Climber, una aplicación web de ciclismo indoor. Me interesa probar vuestra grabación del Angliru desde La Vega en una demo pública gratuita. ¿Podríais facilitar una muestra de dos minutos con curvas y el GPS con tiempos, y presupuestar una licencia no exclusiva de la subida completa? Necesitamos poder alojar y servir el vídeo desde nuestra infraestructura, recortar, estabilizar, transcodificar, variar la velocidad y superponer un ciclista 3D y métricas. ¿Qué atribución, territorios, plazo y límites de reproducciones aplicarían? Agradecería que indicarais por separado las condiciones para un futuro uso comercial y si el material incluye derechos de terceros.

## Captura y publicación

- Solicitar una cámara fija centrada, horizonte estable, encuadre frontal sin manillar y, si se puede, 4K a 60 fps. Grabar con GPS integrado o GPX/FIT con hora sincronizada. Evitar pausas automáticas. [Referencia de captura de ROUVY](https://support.rouvy.com/hc/es/articles/33978637248785-C%C3%B3mo-grabar-el-mejor-v%C3%ADdeo-para-el-ROUVY-Route-Creator) y [flujo de Van Gestel](https://cycling.vangestel.online/indoor/faq/video-production/).
- Revisar matrículas, caras, música, cortes y permisos antes de publicar. Mantener el original privado y un registro de derechos, vencimiento y contacto. No publicar directamente los archivos subidos por usuarios.
- Extraer dos series separadas. El GPX con tiempo controla el avance. La posición del asfalto y su dirección en imagen controlan el encuadre del avatar. Para una ruta completa, estimar bordes por fotograma, suavizar y corregir manualmente tramos dudosos. El GPS por sí solo no da la posición de las ruedas en pantalla.
- Servir desde almacenamiento de objetos con CDN, rangos HTTP o HLS y varios niveles de calidad. Mantener solo los metadatos en la app. A 4 Mbit/s de media, 45 minutos son aproximadamente 1,35 GB por reproducción completa y 135 GB por 100 reproducciones, sin contar sobrecarga. Medir antes de contratar.
- Validar a 6, 12 y 24 km/h, al detenerse, al saltar de tramo y en móvil. Si faltan permisos, datos o vídeo utilizable, ofrecer el modo 3D.
