# Climber Indoor Cycling

Climber es una aplicacion web para entrenar en un rodillo inteligente usando perfiles reales de subida. Permite crear o importar rutas de altimetria, controlar la dureza del rodillo segun la pendiente de cada tramo, registrar la actividad y guardar entrenamientos completos o parciales.

FastAPI sirve la aplicacion, el navegador se conecta directamente al rodillo por Bluetooth y existen dos modos:

- Desarrollo local con SQLite y sin autenticacion.
- Produccion en Vercel con Supabase Auth, PostgreSQL y aislamiento por usuario mediante RLS.

## Rodillos Compatibles

La conexion real al rodillo usa Bluetooth Low Energy con el estandar FTMS (Fitness Machine Service). No se filtra por marca o modelo: al conectar, la app consulta las capacidades anunciadas por el dispositivo y usa solo las funciones disponibles. El rodillo debe exponer:

- Servicio FTMS (`0x1826`).
- `Indoor Bike Data` para leer velocidad, cadencia y potencia.
- `Fitness Machine Control Point` para enviar control de simulacion.
- Soporte de simulacion de bici indoor para enviar pendiente.

En la practica, esto cubre rodillos smart modernos con Bluetooth FTMS. El modo ERG y la calibracion solo se habilitan cuando el equipo anuncia esas capacidades. ANT+ FE-C no esta implementado, porque desde un navegador web local no hay una API ANT+ estandar equivalente a Web Bluetooth.

## Como Controla El Rodillo

Durante un entrenamiento, la app:

- Lee velocidad, cadencia y potencia reales del rodillo.
- Calcula el avance virtual por la ruta usando la velocidad recibida.
- Busca la pendiente correspondiente al kilometro actual.
- Envia esa pendiente al rodillo mediante FTMS.
- Deja que el propio rodillo gestione el limite fisico de su hardware.
- Puede bloquear pendientes negativas si se desactiva ese ajuste.
- Al pausar, guardar o terminar, intenta devolver el rodillo a `0%` y pausar el control FTMS.

Si el rodillo rechaza una orden FTMS concreta, la app muestra el error recibido. Algunos rodillos rechazan `Start/Resume` si ya estaban activos; ese caso se tolera para poder empezar una ruta nueva sin reconectar.

## Calibracion

Desde `Ajustes` puedes conectar el rodillo y usar `Calibrar ahora`. La calibracion usa el flujo FTMS de spindown cuando el rodillo lo anuncia:

1. La app solicita iniciar spindown.
2. El rodillo devuelve una velocidad objetivo o un rango.
3. Pedaleas hasta entrar en ese rango.
4. Cuando el rodillo lo indique, dejas de pedalear.
5. La app espera el resultado de calibracion.

Cada fabricante puede presentar una secuencia distinta. Si el rodillo no anuncia soporte FTMS de spindown, la app no ofrece calibracion desde el navegador.

## Funciones Principales

- Biblioteca de rutas con distancia, desnivel, pendiente media y pendiente maxima.
- Editor de segmentos con altitud inicial/final y pendiente calculada.
- Rutas privadas por defecto, con opción de compartirlas con todos los usuarios registrados.
- Puertos 3D para todos y una biblioteca privada de rutas personales por cuenta.
- Importacion de perfiles desde imagen usando OpenAI Vision.
- Grafico uniforme de altimetria en canvas.
- Entrenamiento en vivo con posicion sobre el perfil.
- Conexion Bluetooth FTMS al rodillo desde la pantalla de entrenamiento o Ajustes.
- Autopausa cuando no hay velocidad real del rodillo.
- Guardado de actividades parciales o completadas.
- Historial de actividades con distancia, desnivel, potencia, cadencia y velocidad.
- Conexion OAuth por usuario con Strava y subida automatica de actividades completadas como `VirtualRide`.
- Perfil con FTP, peso, zonas de potencia y evolucion. Incluye un ramp test y un test de 20 minutos guiados.
- Mejores tiempos de cada puerto 3D, con el mejor de cada usuario. El cronometro va de la salida a la cima, incluidas las pausas. Solo cuentan subidas completas, con potencia y posteriores al 22-12-2026.
- Vista 3D a pantalla completa con el boton de la escena o la tecla F. Los datos van en los bordes y los botones se ocultan al pedalear.
- Hasta 5 fantasmas de esa clasificacion suben contigo en la vista 3D con la velocidad que llevaron en cada punto.
- El ciclista 3D se pone de pie al superar el 120 % de tu FTP (sin FTP, 2,8 W/kg por tu peso). En rampas del 12 % basta un 107 %, y algo menos si la cadencia baja de 60 rpm. Se sienta cuando aflojas o dejas de pedalear. Los fantasmas no comparten su potencia: se levantan donde subieron mas fuerte que su propia media, segun velocidad y pendiente.
- Nombre publico opcional en Perfil. Sin el, los demas ven un seudonimo; nunca el email.
- Zona de potencia en vivo durante la ruta, con la media de los ultimos 10 segundos.
- Aviso cuando una actividad de los ultimos 90 dias demuestra un FTP mayor (media de 60 minutos o 95% de la de 20). Tu decides si usarlo.
- Ajustes de pendientes negativas y peso del ciclista.

## Requisitos

- Python 3.12 o compatible.
- Chrome o Microsoft Edge para usar Web Bluetooth.
- Abrir la app desde `localhost` o `127.0.0.1`; Web Bluetooth no funciona desde cualquier contexto inseguro.
- Rodillo Bluetooth FTMS encendido y no conectado en exclusiva a otra app.
- Clave de OpenAI solo si quieres importar rutas desde imagen.

## Arrancar En WSL/Linux

```bash
cd /home/jcasas/projects/cycling-app
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Despues abre:

```text
http://127.0.0.1:8001
```

Tambien puedes usar:

```bash
bash start_linux.sh
```

## Arrancar En Windows

Desde PowerShell, entra en la carpeta del proyecto y ejecuta:

```powershell
.\start_windows.bat
```

Despues abre:

```text
http://127.0.0.1:8000
```

## Uso Basico

1. Crea una ruta manualmente o importa una imagen de altimetria.
2. Revisa y guarda los segmentos.
3. Entra en una ruta y pulsa `Entrenar`.
4. Pulsa `Conectar rodillo` y selecciona un equipo Bluetooth FTMS.
5. Inicia el entrenamiento.
6. Guarda parcial, termina manualmente o deja que se complete al llegar al final.

## Generar un puerto 3D

Con **uv** y **Google Chrome** instalados, abre **Generar puerto 3D.command** en macOS o ejecuta `uv run scripts/puertos.py` en la raíz del proyecto. Introduce el nombre, la salida, la cima y el país. El asistente descarga los datos, calcula la altimetría cada 5 m, construye el paisaje y abre una demo local. Al cerrar Chrome, escribe `aprobar` para incorporar el puerto al catálogo local o pulsa Intro para mantener el borrador.

También puedes ejecutar las fases por separado.

```sh
uv run scripts/puertos.py generar Canencia "Miraflores de la Sierra" "Puerto de Canencia"
uv run scripts/puertos.py generar Soulor Arrens-Marsous "Col du Soulor" --pais fr
uv run scripts/puertos.py revisar canencia
uv run scripts/puertos.py aprobar canencia
```

- La cobertura depende de los servicios cartográficos de España peninsular y Francia continental. Elige puntos dentro de un solo país. Los nombres se resuelven con Nominatim y se utiliza la primera coincidencia. El trazado de carretera de OSRM puede incluir accesos urbanos o vías inadecuadas para ciclismo. Comprueba las calles, los extremos y las pendientes antes de aprobar.
- Las curvas imposibles del mapa, como las esquinas de pueblo en ángulo recto, se redondean solas (`scripts/curvas.py`). El trazado se aparta como mucho 6 m del original y las horquillas reales se respetan. El asistente indica el kilómetro de cada curva retocada y avisa si queda algún giro casi en redondo, normalmente por un punto mal colocado.
- Para precisar el trazado usa `--via` tantas veces como necesites. También puedes indicar coordenadas en orden longitud,latitud. Para valores negativos usa `--via=-3.76,40.82` o separa las opciones de los tres argumentos con `--`. Por ejemplo, `uv run scripts/puertos.py generar --id canencia-sur --desde Miraflores -- Canencia -3.76672,40.81375 -3.76379,40.86888`.
- El borrador, la portada, el origen de la ruta y las descargas se conservan en `data/puertos/<id>/`, fuera de Git. Repite el comando para reutilizar las descargas. Para cambiar el trazado usa otro `--id`. Evita los lotes masivos con los servicios públicos.
- Aprobar añade los ocho archivos del puerto a `static/lab/` y actualiza `catalog.json`, compartido por la web y la API. No modifica la base de datos. Para hacerlo público se debe desplegar el cambio con el flujo habitual. Los usuarios de la web solo ven los recorridos publicados.
- [Fuentes y precisión de los modelos](static/lab/sources/geography.md).

### Paisaje

El paisaje se genera en una segunda fase que no modifica la altimetría ni las pendientes. Se puede repetir sin volver a trazar la carretera. Reutiliza las descargas de `data/puertos/`:

```sh
uv run scripts/puertos.py paisaje angliru soulor
```

`scripts/paisaje.py` calcula el relieve a 10 m, los márgenes de la carretera cada 2,5 m, la sombra de las montañas por la mañana y por la tarde, el bosque y el horizonte. `scripts/materiales.py` reconstruye lo que comparten todos los puertos: árboles, texturas del suelo y cielos. `scripts/ciclista.py` genera el cuerpo del ciclista.

El motor está en `static/lab/alpine.js` y `static/lab/engine/`. Funciona sin compilación con la copia local de three.js:

- `light.js`: sol, cielo, niebla, sombras y tono de todos los materiales.
- `land.js` y `ground.js`: trazado, relieve, márgenes, asfalto y montañas lejanas.
- `flora.js` y `grass.js`: árboles, arbustos y hierba.
- `build.js` y `town.js`: protecciones, carteles, túneles, galerías, puentes y edificios.
- `../rider.js`, `../body.js` y `../stance.js`: ciclista y bicicleta, su cuerpo y cuándo se pone de pie.
- `../ghosts.js` y `../ghost-track.js`: fantasmas de la clasificación, con su sitio en la carretera, nombre y ritmo grabado.
- `stream.js` y `quality.js`: construcción por tramos y ajuste automático de la calidad si el equipo no mantiene la fluidez.

## Puertos 3D y rutas personales

Al entrar en **Rutas** aparece el catálogo 3D. Despliega **Mis rutas** para crear o abrir tus propios recorridos. Al abrirlos verás el panel de entrenamiento con su perfil. Pulsa **Editar** antes de iniciar la sesión para cambiar los segmentos, duplicar o eliminar la ruta. **Cerrar** te devuelve a la lista. Cada copia conserva sus segmentos y se puede modificar de forma independiente.

La migración `private_personal_routes` deja las rutas compartidas anteriormente en la cuenta de su creador e impide volver a publicarlas. Las actividades de otros ciclistas se desvinculan del recorrido y conservan el nombre registrado, métricas y muestras para consulta y exportación. Lo mismo ocurre cuando eliminas una ruta.

Las pruebas de API y SQLite se ejecutan con `python3 -m pytest -q -s`. La prueba adicional `tests/sql/public_routes.sql` comprueba permisos reales entre dos usuarios en PostgreSQL y revierte sus datos al finalizar. Con un contenedor desechable que tenga el esquema de autenticación de Supabase y las migraciones aplicadas:

```bash
CYCLING_TEST_POSTGRES_CONTAINER=nombre-del-contenedor python3 -m pytest tests/test_public_routes_postgres.py -q -s
```

## OpenAI

Todos los usuarios autenticados pueden importar perfiles con la clave compartida. Solo la cuenta designada puede configurarla o borrarla desde **Ajustes**. El consumo se factura a esa cuenta de OpenAI. En modo local, la instalación de un solo usuario conserva sus propios ajustes.

En Supabase, aplica la migración `shared_openai_import`. El operador configura una única fila en `climber_private.import_owner` con el UUID de la cuenta verificada y el SHA-256 binario de un token aleatorio de servidor de al menos 32 bytes. Guarda el token original como secreto `CLIMBER_SHARED_KEY_TOKEN` en el entorno de producción de GitHub. Este token es independiente de la clave de OpenAI. Solo el servidor puede recuperar la clave cifrada del administrador para una importación autenticada. Las claves antiguas de otras cuentas se ignoran.

La clave solo se usa para analizar imagenes de perfiles de altimetria. El control del rodillo no usa OpenAI.

## Blog e iFlySEO

El blog es público y se sirve en `/blog`, con una página por artículo, `sitemap.xml` y `robots.txt`. `app/blog.py` genera el HTML en el servidor para que los buscadores lo lean completo. Dentro de la app, **Blog** muestra esas mismas páginas junto al menú (`static/blog.js`) y filtra su HTML. Los artículos llegan desde iFlySEO por un webhook firmado y se guardan en `blog_posts` (Supabase en producción, SQLite en local).

Para conectarlo:

1. Crea un secreto aleatorio, guárdalo en GitHub y deja una copia en el portapapeles:

   ```sh
   S=$(openssl rand -hex 32); gh secret set IFLYSEO_WEBHOOK_SECRET --env production --body "$S"; printf %s "$S" | pbcopy
   ```

2. Despliega `main`. El secreto solo se aplica al desplegar. Si lo cambias, vuelve a ejecutar el workflow.
3. En iFlySEO, abre **Conexión** en el panel del dominio, elige la plataforma genérica, escribe `https://<dominio>/api/iflyseo`, pega el secreto y pulsa **Comprobar endpoint**.

Reglas del webhook:

- Sin `IFLYSEO_WEBHOOK_SECRET` responde 503. Con una firma incorrecta responde 401.
- Repetir una entrega no crea duplicados. Una versión nueva sustituye el texto y conserva la dirección y la fecha.
- Las páginas del blog no ejecutan scripts (cabecera `Content-Security-Policy`), porque comparten dominio con la sesión de la app.
- Para escribir en Supabase el servidor usa `CLIMBER_SHARED_KEY_TOKEN`, el mismo token de la importación compartida.
- iFlySEO no avisa de los borrados. Para retirar un artículo, borra su fila en `blog_posts` desde el panel de Supabase.

## Strava

### Descarga de datos sin conectar Strava

En `Actividades`, abre un entrenamiento y pulsa `Descargar TCX`. El archivo contiene las muestras registradas de tiempo, distancia, velocidad, cadencia, potencia y altitud virtual. Puedes descargar actividades completadas o parciales; las actividades sin muestras no se pueden exportar.

La descarga no requiere credenciales ni conexion con Strava y no publica nada automaticamente. Para subir el archivo manualmente, utiliza el enlace `Importar archivo en Strava` del detalle de actividad o [el cargador de archivos de Strava](https://www.strava.com/upload/select).

Tampoco requiere la migracion opcional de Strava en Supabase: mientras la integracion no este configurada, la app no consulta sus tablas ni columnas.

El endpoint `GET /api/activities/{id}/export.tcx` utiliza la misma autenticacion y permisos que la consulta de actividades. El archivo se genera al descargarlo, sin guardar copias en el servidor ni modificar la actividad. La integracion OAuth descrita a continuacion se conserva para activarla mas adelante.

### Conexion automatica opcional

Cada usuario puede conectar su propia cuenta desde `Ajustes`. Cuando termina una actividad, la app genera un archivo TCX con tiempo, distancia, velocidad, cadencia, potencia y altitud virtual, y lo envia a Strava como actividad de bici estatica (`VirtualRide`). Las actividades parciales no se publican.

Para activarla con Supabase, aplica primero `supabase/migrations/20260831113543_strava_integration.sql`. Despues registra una aplicacion en el panel de desarrolladores de Strava y configura estas variables en el servidor:

```text
STRAVA_CLIENT_ID
STRAVA_CLIENT_SECRET
STRAVA_REDIRECT_URI
APP_ENCRYPTION_KEY
```

`STRAVA_REDIRECT_URI` debe ser la URL raiz exacta a la que vuelve el navegador, por ejemplo `http://127.0.0.1:8001/` en local o `https://tu-dominio.example/` en produccion. El dominio debe coincidir con el callback registrado en Strava. Los tokens de acceso y renovacion se cifran antes de guardarse y nunca se devuelven al navegador.

## Despliegue automático desde main

`.github/workflows/deploy.yml` ejecuta las pruebas en cada pull request y cada push a `main`. Primero aplica todas las migraciones en PostgreSQL desechable y prueba los permisos entre usuarios. En `main`, si las pruebas pasan, construye la aplicación, aplica las migraciones pendientes a Supabase y despliega ese mismo build en Vercel producción. También se puede ejecutar manualmente desde GitHub Actions.

Configura estos secretos en GitHub, en `Settings > Secrets and variables > Actions` (o en el entorno `production`):

| Secreto | Valor |
| --- | --- |
| `VERCEL_TOKEN` | Token de Vercel con acceso al proyecto |
| `VERCEL_ORG_ID` | `orgId` del archivo local `.vercel/project.json` |
| `VERCEL_PROJECT_ID` | `projectId` del archivo local `.vercel/project.json` |
| `CLIMBER_SHARED_KEY_TOKEN` | Credencial del servidor para la importación compartida |
| `IFLYSEO_WEBHOOK_SECRET` | Opcional. Secreto compartido con iFlySEO para publicar en el blog |
| `SUPABASE_DB_PASSWORD` | Contraseña de la base de datos del proyecto |
| `SUPABASE_PROJECT_ID` | Referencia del proyecto Supabase de producción |

Las migraciones se comprueban en cada despliegue mediante el pooler de sesión de Supabase en Irlanda (puerto 5432). La contraseña solo se pasa como `PGPASSWORD` al paso de migración. El flujo funciona sin token personal de Supabase. Si cambias de proyecto, confirma el host en el panel de Supabase y actualiza el workflow.

La conexión usa `sslmode=verify-full`. El archivo `.github/supabase-ca.crt` reúne los certificados raíz públicos de [Supabase CLI v2.116.0](https://github.com/supabase/cli/tree/v2.116.0/apps/cli-go/internal/gen/types/templates) (`prod-ca-2021.crt` y `prod-ca-2025.crt`). Si Supabase cambia de autoridad certificadora, actualiza el archivo con las raíces oficiales.

No guardes tokens, contraseñas ni archivos `.env` en Git. Si caduca el token de Vercel o cambia la contraseña de PostgreSQL, actualiza el secreto en GitHub y vuelve a ejecutar el workflow.

`vercel.json` desactiva el despliegue directo de la integración Git para `main`: la publicación debe pasar por el workflow para no adelantarse a las migraciones. Los previews de otras ramas conservan su comportamiento. No hay despliegue automático efectivo hasta configurar los secretos anteriores. Se serializan los despliegues y se comprueba que el commit sigue siendo el último de `main` antes de publicarlo.

El historial local de `supabase/migrations/` coincide con las versiones registradas en producción, incluido el índice histórico de imágenes importadas. No cambies versiones de migraciones ya aplicadas ni uses `db reset` contra producción. Si falla una migración, el workflow no despliega. Si falla el despliegue después de migrar, la base de datos no se revierte automáticamente; las migraciones deben ser compatibles con la versión anterior durante la transición.

## Despliegue Y Seguridad

El despliegue de produccion usa:

- Vercel conectado al repositorio de GitHub.
- `main` como rama de produccion.
- Supabase Auth con registro publico por correo y contraseña.
- PostgreSQL con RLS en todas las tablas expuestas.
- Una variable secreta `APP_ENCRYPTION_KEY` para cifrar la clave compartida de OpenAI y las credenciales de Strava.

Los forks de GitHub no tienen permiso para hacer push al repositorio original. Sus cambios solo pueden llegar mediante una pull request que el propietario revise y fusione. Un fork puede desplegar su propia copia, pero necesita crear su propio proyecto de Supabase y configurar sus propias variables.

Los secretos no se guardan en Git. Las variables necesarias para produccion son:

```text
SUPABASE_URL
SUPABASE_PUBLISHABLE_KEY
APP_ENCRYPTION_KEY
CLIMBER_SHARED_KEY_TOKEN
```

`IFLYSEO_WEBHOOK_SECRET` es opcional y activa la publicación en el blog. Las variables `STRAVA_*` son opcionales y solo deben configurarse al activar la conexion automatica, despues de aplicar su migracion.

La publishable key de Supabase puede aparecer en el navegador; la seguridad de los datos depende de la autenticacion y las politicas RLS. No se debe usar una `service_role` key en el frontend.

## Datos Locales

La base de datos SQLite se guarda por defecto en:

```text
data/cycling-app.db
```

Puedes cambiar la ruta usando la variable de entorno:

```bash
CYCLING_APP_DB=/ruta/a/otro.db
```

El modo SQLite solo se activa fuera de Vercel. Un despliegue de Vercel sin variables de Supabase queda bloqueado para evitar que se publique accidentalmente sin autenticacion.

## Tests

```bash
python -m pytest -q -s
```
