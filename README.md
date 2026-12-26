# Infraestructura — Centralización y Optimización de la Gestión Comercial

Orquestación del stack completo: Nginx como reverse proxy, Docker Compose levantando Frontend + Backend + Nginx juntos, y (a futuro) tests de integración end-to-end sobre el sistema completo.

## Para qué sirve este repo

Los repos `Frontend` y `Backend` funcionan cada uno de forma independiente en desarrollo (`npm run dev`, sin Docker). Este repo une a los tres en un solo stack local, útil para probar la integración completa y como evidencia de la arquitectura de contenedores. **La producción real no usa este Nginx**: el despliegue final es Backend en Render y Frontend en Vercel, cada uno como servicio independiente con su propio dominio y TLS gestionado por la plataforma (ver Informe de Arquitectura y Despliegue).

**No contiene código de la aplicación** — solo configuración de infraestructura y (eventualmente) tests.

## Requisitos previos

- **Docker Desktop** instalado y corriendo (con backend WSL2 si es Windows).
- Los repos `Frontend`, `Backend` e `Infraestructura` clonados **como carpetas hermanas**, al mismo nivel:

```
Desarrollo/
├── Backend/
├── Frontend/
└── Infraestructura/   ← este repo
```

- Un archivo `.env` real en `Backend/` con `DATABASE_URL` y demás variables completas (ver el README de `Backend`). Este repo **no tiene su propio `.env`** — usa el del backend directamente.

## Levantar el stack completo

Desde la raíz de este repo:

```bash
docker compose up --build
```

- App completa disponible en `http://localhost` (puerto 80)
- `http://localhost/` → sirve el Frontend
- `http://localhost/api/...` → redirige al Backend
- `http://localhost/api-docs/` → redirige al Swagger UI del Backend

Para detener todo:

```bash
docker compose down
```

Para reconstruir un solo servicio después de un cambio (por ejemplo, tras un pull de `Backend`):

```bash
docker compose up --build backend
```

## HTTPS local (para probar la cámara desde el celular — HU-10)

Los navegadores bloquean el acceso a la cámara (`getUserMedia`) fuera de un "contexto seguro": HTTPS, con la única excepción de `http://localhost`. Eso alcanza para probar en la misma PC, pero **no** para un celular real conectándose por la IP de LAN de la PC (ej. `http://192.168.1.23`) — ahí el navegador bloquea la cámara aunque el resto de la app funcione bien.

`docker compose up --build` (sin nada más) sigue funcionando exactamente igual que siempre, solo en HTTP — este paso es **opcional**, hace falta únicamente para probar el escaneo de código de barras en un celular.

1. Instalar `mkcert` una vez por PC (`choco install mkcert` en Windows, `brew install mkcert` en Mac) y correr `mkcert -install` para confiar el CA raíz local.
2. Averiguar la IP de LAN de la PC (`ipconfig` en Windows, `ifconfig`/`ip a` en Mac/Linux — buscar la IP de la red Wi-Fi, ej. `192.168.1.23`).
3. Generar el certificado para esa IP, dentro de este repo:
   ```bash
   mkdir certs
   mkcert -cert-file certs/cert.pem -key-file certs/key.pem <IP-LAN> localhost 127.0.0.1
   ```
   `certs/` está en `.gitignore` — el cert es local a cada developer/red, nunca se commitea.
4. (Opcional pero recomendado) crear un `.env` en este repo con la misma IP, para que Better Auth acepte el origin:
   ```
   HTTPS_LOCAL_ORIGIN=https://<IP-LAN>
   ```
5. Levantar el stack con el override de HTTPS sumado al de siempre:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.https.yml up --build
   ```
6. Confiar el CA raíz de mkcert en el celular — es un paso único por dispositivo. Hay que transferirle el archivo `rootCA.pem` (mkcert indica su ubicación con `mkcert -CAROOT`) e instalarlo como perfil de confianza:
   - **Mac**: AirDrop directo al celular.
   - **Windows** (sin AirDrop): la forma más simple es copiarlo dentro del contenedor de `frontend`, que ya sirve HTTP en el puerto 80 sin necesitar certificado — `curl` desde el celular no hace falta, alcanza con Safari:
     ```bash
     docker cp "$(mkcert -CAROOT)/rootCA.pem" infraestructura-frontend-1:/usr/share/nginx/html/rootCA.pem
     ```
     Después, desde el celular, en Safari: `http://<IP-LAN>/rootCA.pem` → "Permitir" para descargar el perfil → Ajustes → tocar el banner "Perfil descargado" (o Ajustes > General > VPN y administración de dispositivos) → **Instalar** (pide el código de bloqueo) → confirmar el aviso de "Perfil no verificado" con **Instalar** de nuevo → **Listo**. Ese archivo es público (no es sensible, es el certificado raíz, no la clave privada), así que no importa si queda servido un rato en HTTP plano.
   - Con el perfil instalado, todavía falta activar la confianza total: Ajustes > General > Información > **Config. certificados de confianza**, y activar el switch de "mkcert ..." bajo "Certificados raíz de confianza completa". Sin este paso, iOS instala el certificado pero Safari lo sigue tratando como no confiable.
7. Desde el celular, en la **misma red Wi-Fi** que la PC, entrar a `https://<IP-LAN>`.

**Alternativa sin instalar nada**, si el proyecto ya tiene Vercel conectado: probar directo contra el preview URL de la PR del Frontend, que ya tiene HTTPS real de Vercel sin configurar nada acá. mkcert queda para cuando hace falta todo el stack local (Backend + Nginx incluidos), no solo el Frontend.

### Si el celular no encuentra el servidor (Docker Desktop + WSL2)

Con Docker Desktop sobre WSL2, es común que `http://<IP-LAN>` funcione perfecto desde la propia PC (incluso `Test-NetConnection` da OK) pero **no conteste desde otro dispositivo** — el puerto está escuchando en `0.0.0.0` y el firewall lo permite, pero WSL2 en modo NAT (el default) no reenvía bien las conexiones que llegan desde fuera de la PC. Vite no tiene este problema porque corre como proceso nativo de Windows, no a través de WSL2.

Arreglo, una sola vez por PC:

1. Crear (o editar) `%UserProfile%\.wslconfig` con:
   ```ini
   [wsl2]
   networkingMode=mirrored
   ```
2. Reiniciar WSL2 desde una terminal cualquiera: `wsl --shutdown` (esto corta cualquier otra sesión de WSL2 que tengas abierta, no solo Docker).
3. Esperar a que Docker Desktop vuelva a levantar el motor (unos segundos) y volver a correr `docker compose ... up --build`.

Con eso, `com.docker.backend.exe` pasa a escuchar de forma que sí acepta conexiones entrantes desde otros dispositivos de la LAN. Confirmado funcionando con un iPhone real.

**Además del firewall para mkcert/Nginx**, si vas a bajar `rootCA.pem` desde el celular (paso 6), necesitás permitir explícitamente el puerto por el que lo serví (80 y 443) si Windows no lo dejó pasar solo — en PowerShell **como administrador**:
```powershell
New-NetFirewallRule -DisplayName "Docker HTTP-HTTPS LAN" -Direction Inbound -Protocol TCP -LocalPort 80,443 -Action Allow -Profile Any
```

## Notificaciones push (HU-18)

Cuando un movimiento deja un producto en su umbral mínimo o por debajo (partiendo de un stock que estaba por encima), el Backend manda una notificación **Web Push** a cada dispositivo suscripto del comercio. Para firmar esos envíos usa un par de claves **VAPID**: la privada se queda en el Backend y la pública se la pide el Frontend al suscribirse (`GET /api/push/clave-publica`).

Este repo **no guarda ninguna clave**. Lo único que hace es dejar pasar las del Backend (`docker-compose.yml` no las pisa, a diferencia de las del LLM; el porqué está comentado ahí) y servir el service worker `/sw.js` con `Cache-Control: no-cache` (ver `nginx/locations.conf`). Cómo se activa el interruptor y qué ve cada navegador está en el README del Frontend, sección "Probar las notificaciones push (HU-18)".

### Generar las claves y dónde van

```bash
cd ../Backend
npx web-push generate-vapid-keys
```

Las tres variables van en **`Backend/.env`** (que no se commitea), nunca en este repo:

```
VAPID_PUBLIC_KEY=<clave pública>
VAPID_PRIVATE_KEY=<clave privada>
VAPID_SUBJECT=mailto:<un correo del equipo>
```

`VAPID_SUBJECT` es el contacto que el servicio de push puede usar si hay un problema con los envíos: `mailto:...` o una URL `https://...`. Apple rechaza los envíos sin uno válido.

**Sin claves no se rompe nada**: el Backend arranca igual, avisa por consola, no manda pushes y `GET /api/push/clave-publica` responde 503, y el Frontend muestra el interruptor deshabilitado con un aviso. Los E2E de `tests/api/push.spec.js` pasan con o sin claves.

### Un par por base de datos, no por persona

Cada suscripción queda atada a la clave pública con la que se creó: si después el Backend firma con otro par, el servicio de push rechaza los envíos a ese dispositivo. Por eso **todo entorno que comparte base usa el mismo par**:

- **Local**: los tres usamos la misma base de Neon, así que hay **un solo par para local**. Lo genera una persona y se pasa **de a uno**, igual que el `DATABASE_URL` (nunca por el grupo). Cada uno lo carga en su `Backend/.env`. Si alguien genera un par propio, las suscripciones que crearon los demás dejan de recibirle avisos, y al revés.
- **Render**: tiene su propia base, así que lleva **otro par, distinto del de local**.

Cambiar el par de un entorno deja sin avisos a todas las suscripciones de esa base: cada dispositivo tiene que volver a activar el interruptor.

### Producción (Render + Vercel)

- **Render** (servicio del Backend → Environment): crear `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT`, con el par de producción.
- **Vercel**: no hace falta nada. El Frontend no tiene claves propias, pide la pública al Backend.

Las dos plataformas sirven HTTPS por defecto, que es lo que push necesita.

### HTTPS: cuándo alcanza con localhost

Push y service workers solo funcionan en un "contexto seguro": HTTPS con un certificado **de confianza**, con la única excepción de `http://localhost`.

- **En la misma PC**: `docker compose up --build` y entrar a `http://localhost`. Alcanza.
- **Desde el celular**: entra por la IP de LAN, que no es localhost, así que hace falta HTTPS de verdad. `npm run dev:lan` del Frontend **no sirve** para push: su certificado es autofirmado, y aunque se acepte la advertencia, el navegador no instala un service worker con un certificado no confiable.

### Probar en el celular

1. Tener las claves en `Backend/.env` (las del par de local).
2. Seguir los pasos de [HTTPS local](#https-local-para-probar-la-cámara-desde-el-celular--hu-10): generar el certificado con mkcert para la IP de la PC, cargar `HTTPS_LOCAL_ORIGIN` y levantar con el override:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.https.yml up --build
   ```
3. **Confiar el CA raíz de mkcert en el celular** (paso 6 de esa sección). Para push no es opcional: con el certificado sin confiar la página puede cargar, pero el service worker no se instala.
   - **iPhone**: instalar el perfil **y además** activar la confianza total en Ajustes → General → Información → Config. certificados de confianza.
   - **Android**: Ajustes → Seguridad → Cifrado y credenciales → Instalar un certificado → Certificado de CA (el nombre exacto cambia según la marca).
4. **En iPhone, instalar la app en la pantalla de inicio** (iOS 16.4 o superior): en Safari, Compartir → "Agregar a pantalla de inicio", y abrirla desde ese ícono. Como pestaña común de Safari, push no existe.
5. Iniciar sesión, ir a Configuración → Notificaciones, activar el interruptor y aceptar el permiso.
6. Registrar una venta que haga cruzar el umbral a un producto. Llega el aviso; al tocarlo se abre `/productos/<id>` (Nginx devuelve `index.html` para las rutas del Frontend, así que entrar directo a esa URL funciona).

## Reportes en PDF (HU-25)

El propietario y el gerente pueden exportar los movimientos del comercio en PDF, por período, por producto o por proveedor (`GET /api/reportes/movimientos`, permiso `reporte: ["generar"]`). El empleado no: no ve el acceso y el backend le responde 403.

Este repo **no necesita nada especial** para el reporte: sin variables nuevas, sin fuentes y sin binarios nativos (`pdfkit` es JavaScript puro, así que el `npm install` del Dockerfile del Backend alcanza). Nginx tampoco tiene una regla propia: `/api/reportes/...` entra por la `location /api/` de siempre, que no saca ni pisa ningún header. Los cuatro que importan llegan intactos y `tests/api/reportes-pdf.spec.js` lo verifica en cada corrida:

| Header | Para qué |
|---|---|
| `Content-Type: application/pdf` | Que sea un PDF |
| `Content-Disposition: attachment; filename="..."` | El nombre del archivo descargado |
| `Cache-Control: no-store` | Son datos del comercio: que no queden en ningún caché |
| `Access-Control-Expose-Headers: Content-Disposition` | Sin él, un Frontend en otro origen no puede leer el nombre y el PDF baja como `reporte-movimientos.pdf` |

### Probarlo a mano

1. `docker compose up --build` y entrar a `http://localhost` como propietario o gerente.
2. Menú lateral → **Reportes** (en el celular: barra de abajo → **Más** → **Reportes**).
3. Elegir el tipo, las fechas (por defecto, del 1° del mes a hoy) y, si corresponde, el producto o el proveedor, y tocar **Generar y descargar**.

El archivo baja como `reporte-movimientos-<tipo>[-<producto o proveedor>]-<desde>_<hasta>.pdf` y trae el nombre del comercio, la fecha de generación, el tipo, el rango, la tabla filtrada y los totales. Un rango sin movimientos **no es un error**: baja igual un PDF que lo dice. Por ahora `/reportes` es una página provisoria con solo esta tarjeta, hasta que lleguen los KPIs de HU-22/23.

### Producción (Render + Vercel)

El Frontend (Vercel) y el Backend (Render) están en orígenes distintos, así que ahí sí importa que el Backend siga mandando `Access-Control-Expose-Headers: Content-Disposition`. Lo pone el propio Express (`exposedHeaders` en `Backend/src/app.js`), sin config de plataforma. Ninguno de los tres repos tiene `vercel.json` ni `render.yaml`, así que no hay nada que lo saque; si algún día se agregan headers desde la plataforma, revisar que no lo pisen.

### Correr sus E2E

```bash
npm run test:e2e -- reportes-pdf       # los dos specs de HU-25 (api y e2e)
```

Mientras Backend y Frontend estén en su rama, con `E2E_RAMA_ESPERADA=feature/HU25-reportes-pdf` (ver [Escribir los E2E de una HU que todavía no está en `dev`](#escribir-los-e2e-de-una-hu-que-todavía-no-está-en-dev)). Los specs leen el PDF descargado con `pdf-parse`, el mismo parser que usan los tests del Backend (dependencia de desarrollo de este repo; se instala con el `npm install` de siempre).

## Estructura

```
nginx/
├── Dockerfile           # empaqueta Nginx con la config de este repo
├── nginx.conf           # config por defecto, HTTP en :80
├── nginx.https.conf     # variante opt-in con HTTPS en :443 (ver arriba)
└── locations.conf       # reglas de enrutamiento (/ , /api/, /api-docs/, /sw.js), compartidas por ambas
tests/
├── global-setup.js       # chequeos previos: ramas de Backend/Frontend y stack arriba
├── global-teardown.js    # borra de la base lo que creó la corrida
├── soporte/              # andamiaje compartido: fixtures, datos y altas por API
├── e2e/                  # flujos de usuario por la interfaz (+ soporte/: page objects)
└── api/                  # lo que no se ve por pantalla (+ soporte/: lectura de la base)
playwright.config.js      # dos proyectos: `chromium` (e2e) y `api` (sin navegador)
docker-compose.yml        # orquesta nginx + frontend + backend (uso normal)
docker-compose.https.yml  # override opcional para sumar HTTPS local
```

## Cómo funciona el enrutamiento (Nginx)

| Ruta | Va a | Sirve |
|---|---|---|
| `/` | contenedor `frontend` | Archivos estáticos del build de React |
| `/api/*` | contenedor `backend` | API REST (Express) |
| `/api-docs/*` | contenedor `backend` | Documentación Swagger |
| `/sw.js` | contenedor `frontend` | Service worker de push (HU-18), con `Cache-Control: no-cache` y sin el fallback a `index.html` |

Los contenedores `frontend` y `backend` **no están expuestos directamente** al exterior — solo son alcanzables entre sí dentro de la red interna de Docker Compose. Nginx es el único punto de entrada público.

## Tests E2E

Acá viven los tests que necesitan **todo el stack levantado** para tener sentido: simulan a un usuario real contra `http://localhost`, con el build de producción del Frontend servido por Nginx hablando con el Backend y con la base real. El framework es **Playwright**.

Es una capa distinta de las otras dos, no un reemplazo:

| Nivel | Dónde vive | Runner |
|---|---|---|
| Unitario de componentes | `Frontend/src/**/*.test.jsx` | Vitest |
| Unitario de lógica | `Backend/tests/*.service.test.js` | Jest |
| Integración de API (sin UI) | `Backend/tests/*.test.js` | Jest + supertest |
| **E2E sobre el stack completo** | **`Infraestructura/tests/e2e/`** | **Playwright** |
| **API sobre el stack completo** | **`Infraestructura/tests/api/`** | **Playwright** |

Los tests de `tests/e2e/` cubren **flujos de usuario por la interfaz**. No repiten las validaciones, los códigos de estado ni el multi-tenant que ya cubren los tests de integración del Backend: la API se usa como andamiaje (armar el escenario de un test) y para verificar lo que la pantalla no muestra.

Los de `tests/api/` son la excepción, y son pocos a propósito: van ahí las propiedades que **no se ven en ninguna pantalla** y que hay que verificar contra la API o contra el enrutamiento crudo de Nginx, sin que un navegador aporte nada. Corren en su propio proyecto de Playwright (`--project=api`), sin navegador.

### Correrlos

Requisito previo: **el stack tiene que estar levantado**, y `Backend` y `Frontend` tienen que estar en la rama que se quiere probar (normalmente `dev`, que es lo que exige el chequeo previo). `docker-compose.yml` construye con `context: ../Backend` y `../Frontend`, así que la imagen sale de lo que esté checkouteado en la carpeta hermana — el checkout es lo único que define contra qué código se testea.

```bash
git -C ../Backend  checkout dev && git -C ../Backend  pull origin dev
git -C ../Frontend checkout dev && git -C ../Frontend pull origin dev
docker compose up --build          # dejar corriendo en otra terminal
```

Y en este repo, una vez por máquina:

```bash
npm install
npx playwright install chromium
```

Después:

```bash
npm run test:e2e            # corre todo (los dos proyectos)
npm run test:e2e:api        # solo los de tests/api/, sin navegador
npm run test:e2e:ui         # modo interactivo, para depurar
npm run test:e2e:headed     # con el navegador a la vista
npm run test:e2e:report     # abre el reporte HTML de la última corrida

npm run test:e2e -- movimientos      # filtra por ruta: acá, los dos specs de HU-13
npm run test:e2e -- -g "merma"       # filtra por nombre de test
```

Antes de correr nada, `tests/global-setup.js` verifica dos cosas y aborta con un mensaje claro si alguna falla: que `Backend` y `Frontend` estén en `dev` **y al día** (una feature branch olvidada, o un repo en `dev` pero atrasado, darían una corrida verde que no prueba lo que dice probar), y que el stack responda en `http://localhost/health` — esto último suple el `healthcheck` pendiente del que habla el Troubleshooting.

#### Escribir los E2E de una HU que todavía no está en `dev`

Es lo normal, no la excepción: los E2E de una HU se escriben mientras Backend y Frontend están en sus feature branches, y el PR de infraestructura se mergea **después** de que las dos entren a `dev`. Así se hizo con HU-16, HU-18, HU-19, HU-20, HU-21, HU-17, HU-25, HU-22, HU-23, HU-24 y HU-34.

En HU-24 las ramas quedaron **apiladas**, que es una vuelta más: `feature/HU24-detalle-indicador` sale de `feature/HU23-filtro-periodo-kpis` en los dos repos, y la de E2E sale de la de HU-23 acá. Lo bueno del apilado es que hacer `checkout` de la rama de HU-24 trae también el código de HU-23, así que no hay que esperar ningún merge para correr la suite; lo malo es que son **seis PRs** con un orden de merge obligado (HU-23 backend → HU-23 frontend → HU-23 e2e → HU-24 backend → HU-24 frontend → HU-24 e2e) y que el check de `pull_request` del último está rojo hasta que entren los cinco anteriores.

Para eso están los repos hermanos en la rama de la HU y `E2E_RAMA_ESPERADA` apuntada ahí:

```bash
export RAMA=feature/HU21-historial-compras-proveedor

git -C ../Backend  checkout $RAMA && git -C ../Backend  pull origin $RAMA
git -C ../Frontend checkout $RAMA && git -C ../Frontend pull origin $RAMA
docker compose up --build

E2E_RAMA_ESPERADA=$RAMA npm run test:e2e
```

Dos cosas que hay que saber, y las dos muerden:

- **Backend y Frontend tienen que usar el MISMO nombre de rama**, porque `E2E_RAMA_ESPERADA` es un solo valor para los dos. La convención (`feature/HU<número>-<slug>`, ver `git-workflow.md`) ya lleva a eso; el que se desalinea es el Frontend cuando le agrega un `frontend-` de más. Si los nombres difieren, alineálos antes de correr — y si ya hay PR abierto, renombrá desde la UI de GitHub, que reapunta el PR sola (por CLI se cierra). **Volvió a pasar en HU-17**: el Backend salió como `feature/HU17-alertas-dashboard` y el Frontend como `feature/HU17-frontend-alertas-dashboard`, y hubo que renombrar el segundo antes de poder correr la suite. No se arregla con un `if` en el gate: el día que los dos repos puedan estar en ramas con nombres distintos, nada obliga a que sean dos ramas de la misma HU.
- **Hay que fetchear después de cambiar de rama.** El chequeo de atraso compara contra el ref remoto que ya está en disco y **no** hace `fetch` (el enlace es lento y el setup ya espera hasta 60s por el stack). Si el ref no existe, el chequeo no se hace: avisa `[!] No se pudo comparar …` por consola y sigue. Si ves ese warning, falta un `git fetch` y el repo podría estar atrasado sin que nadie se entere.

Al terminar, con las dos ramas ya en `dev`, conviene correr la suite una vez más sin la variable antes de mergear el PR de infraestructura.

**Y en la CI (desde HU-23).** Lo de arriba resuelve el entorno local; el workflow hacía `checkout` de `dev` fijo, así que el check del PR se iba a rojo **por construcción** mientras la HU no estuviera mergeada. Ahora la corrida **manual** acepta la rama como input:

> Actions → **E2E** → *Run workflow* → `rama_backend` y `rama_frontend` = `feature/HU24-detalle-indicador`

Los dos inputs tienen que llevar **el mismo nombre de rama**, por lo mismo que `E2E_RAMA_ESPERADA`. Y solo aplican a la corrida manual: en `pull_request`, `push` y `schedule` el contexto `inputs` viene vacío y las tres siguen yendo a `dev` sin cambios.

Eso da la corrida en Linux antes del merge, pero **no pone verde el check del PR**: ese sigue corriendo contra `dev`. El orden sigue siendo backend → frontend → e2e, y una vez que las dos están en `dev`, un «Re-run jobs» en el PR de infraestructura lo pone verde sin tocar una línea.

Variables de entorno opcionales:

| Variable | Para qué |
|---|---|
| `E2E_CHANNEL=chrome` | Usa el Chrome (o `msedge`) ya instalado en vez del Chromium de Playwright. Sirve cuando bajar esos 200 MB no es viable, con la salvedad de que se testea contra una versión del navegador que no controlamos. |
| `E2E_RAMA_ESPERADA` | Cambia la rama que se exige en `Backend`/`Frontend`. Por defecto `dev`. |
| `E2E_BASE_URL` | Apunta la suite a otra URL. Por defecto `http://localhost`. |
| `E2E_VERIFICAR_ZONA=1` | **El chequeo duro** de independencia de zona, en `tests/global-setup.js`. Sin la variable no hace nada. Con ella, **corta la corrida** si la zona del proceso **no cruza el día** respecto de Argentina — porque en ese caso la corrida daría verde sin haber verificado nada, y ese verde es indistinguible del bueno. El mensaje de error dice cuál zona usar **calculada para esa hora**, y distingue «la zona no cruza a esta hora» de «la `TZ` nunca llegó al proceso». Vive en el `globalSetup` y no en un reporter porque un reporter **siempre** se puede reemplazar desde la CLI, así que no puede ser infalsificable; un `globalSetup` lo invoca Playwright por configuración y ningún flag lo saca. |
| `E2E_REPORTAR_ZONA=1` | Agrega un reporter que imprime en qué zona horaria está corriendo Playwright y si su día difiere del argentino. Mide el **proceso principal**, no los workers —un reporter corre ahí—; en la práctica es el mismo valor porque los workers heredan el entorno, y el archivo lo dice en vez de prometer lo que no mide. **Ojo:** `--reporter=list` en la línea de comandos **reemplaza** los reporters del config, así que con eso puesto no se carga; hay que pedirlo explícito (`--reporter=list,./tests/soporte/reporterDeZona.js`) o no pasar `--reporter` (`tests/soporte/reporterDeZona.js`). Apagado por defecto: sin la variable el `reporter` queda idéntico y ninguna corrida de CI cambia. Es **salida informativa**, no una verificación: imprime y sigue, nunca falla. El que verifica de verdad —y falla— es `E2E_VERIFICAR_ZONA`, arriba; este reporter sirve para ver la zona efectiva, el offset y la brecha cuando ese chequeo corta. |
| `TZ` | La zona del **proceso que corre los specs** (no la del navegador, que la fija `timezoneId` en `playwright.config.js`, ni la del contenedor). El workflow la pone en Argentina porque los runners corren en UTC. Los specs no deberían depender de ella —calculan los días con la zona explícita, ver `diaEnArgentina` en `tests/soporte/kpis.js`—, así que `TZ=UTC npm run test:e2e` tiene que dar el mismo resultado: si algo se cae con eso, el hallazgo es un `new Date()` pelado. **Dos trampas al verificarlo:** desde Git Bash en Windows un `TZ` **con barra** no llega al proceso (MSYS2 se lo come) y desde PowerShell sí, así que un `TZ=Pacific/Kiritimati` que "no hace nada" suele ser la shell y no Node; y la zona que sirve **depende de la hora**, porque lo que se busca es que el día del sistema cruce al argentino — `Pacific/Pago_Pago` (UTC−11) cruza entre las 00:00 y las 08:00 de Argentina y `Pacific/Kiritimati` (UTC+14) de las 07:00 en adelante. Con la zona equivocada para la hora, la corrida daría verde sin haber probado nada; **`E2E_VERIFICAR_ZONA=1` es lo que lo impide**, cortando la corrida en vez de avisar. |

Los workers están fijados en 2: el cuello de botella no es la CPU sino Neon, que es remota y compartida, y por encima de eso las consultas de sesión empiezan a cortar por timeout.

### Contra una base descartable en vez de Neon

`docker-compose.ci.yml` suma un Postgres propio al stack (con SSL, como Neon) y apunta el backend a él. Es lo que usa el CI, y sirve en local para no dejar datos de prueba en la base compartida o para probar una migración antes de aplicarla en Neon:

```bash
docker compose -f docker-compose.yml -f docker-compose.ci.yml up -d --wait postgres
# migraciones sobre la base vacía (desde ../Backend)
DATABASE_URL="postgres://postgres:e2e@localhost:54329/e2e?sslmode=require&uselibpqcompat=true" npx drizzle-kit migrate
docker compose -f docker-compose.yml -f docker-compose.ci.yml up -d --build --wait
DATABASE_URL="postgres://postgres:e2e@localhost:54329/e2e?sslmode=require&uselibpqcompat=true" npm run test:e2e
```

El `DATABASE_URL` del último comando es para los fixtures y el teardown, que corren afuera de Docker. La base vive en el contenedor: `docker compose ... down -v` la borra entera.

### Integración continua

Los tres repos tienen GitHub Actions (T-17):

| Repo | Workflow | Qué corre | Cuándo |
|---|---|---|---|
| Backend | `.github/workflows/ci.yml` | lint, migraciones sobre un Postgres descartable con SSL y la suite de Jest | cada PR y cada push a `dev` y `main` |
| Frontend | `.github/workflows/ci.yml` | lint, Vitest y `vite build` | cada PR y cada push a `dev` y `main` |
| Infraestructura | `.github/workflows/e2e.yml` | esta suite completa contra el stack de Docker, con `Backend` y `Frontend` en `dev` y `docker-compose.ci.yml` | cada PR a `dev` o `main` (el de `dev` → `main` es la promoción), cada push a `dev`, todas las noches y a mano desde la pestaña Actions — la corrida a mano acepta otra rama para Backend y Frontend, ver [arriba](#escribir-los-e2e-de-una-hu-que-todavía-no-está-en-dev) |

Ninguno usa Neon ni llama al LLM: la base es descartable y las keys quedan vacías. Si un E2E falla en CI, el reporte de Playwright (traces y screenshots) queda como artifact de la corrida durante 14 días.

### Datos de prueba

Cada test registra **su propio comercio** (`test-e2e-...@test.local`), así que arranca con el catálogo vacío y no puede pisar lo que hizo otro: los tests corren sueltos, en cualquier orden y en paralelo. Al terminar la corrida, `tests/global-teardown.js` borra de la base todo lo que se creó, identificándolo por el sufijo de esa corrida —el mismo criterio que el `afterAll` de `Backend/tests/productos.test.js`— usando la `DATABASE_URL` de `../Backend/.env`.

**Entre tests no se limpia nada, y es a propósito**: el aislamiento sale de no compartir datos, no de borrarlos. Es además lo único coherente con el modelo, porque `movimiento` es un libro append-only —no hay DELETE por diseño— y borrar filas para dejar el terreno limpio contradiría justo el invariante que HU-13 viene a probar. El orden del teardown (primero `comercio`, que se lleva todo en cascada; después el `user`) es obligatorio por el `onDelete: restrict` de `movimiento.usuario_id`.

El andamiaje compartido por las dos suites vive en `tests/soporte/`: el fixture del comercio autenticado, los generadores de datos y las altas por API. Los *page objects* —los selectores de cada pantalla— quedan en `tests/e2e/soporte/`.

Los CSV de la importación (HU-7) son la excepción a que los datos se generen: son archivos estáticos commiteados en `tests/soporte/csv/`, porque son exactamente la planilla que subiría un comercio y se revisan de un vistazo en el PR. Pueden tener códigos de barras fijos justamente porque cada test trae su propio comercio: el índice único es `(comercio_id, codigo_barras)`, así que dos tests con el mismo archivo nunca se ven entre sí. Lo que se espera de cada archivo —números de fila, motivos de rechazo— vive en `tests/soporte/csv.js` y no en los specs, para que agregarle una fila a un CSV no deje una aserción apuntando a otra cosa.

### Cobertura actual

- `tests/e2e/registro.spec.js` — HU-1: registro real por el formulario de `/registro` (no por API, a diferencia del resto de la suite), la sesión queda iniciada tras el alta, y desde ahí se navega por un link real hasta `/productos` y se ve el catálogo vacío. Es el único spec que ejercita el camino completo de un usuario que nunca tuvo sesión a través de los tres contenedores.
- `tests/e2e/productos.spec.js` — HU-9 (SCRUM-21 / SCRUM-91): alta con datos válidos, rechazo de datos incompletos o inválidos, edición, y baja lógica con confirmación previa.
- `tests/e2e/movimientos.spec.js` — HU-13 (SCRUM-25 / SCRUM-94): un movimiento de cada tipo (compra, venta, merma y ajuste en los dos sentidos; los dos últimos con su motivo, obligatorio desde HU-15) con el stock resultante verificado contra `GET /api/productos/:id`; rechazo de la salida que dejaría el stock en negativo; el flujo en 3 pasos desde el inicio (RNF1); y el caso de ubicación —con una sola no se pide el campo, con más de una es obligatoria y el saldo cae en la elegida—.
- `tests/api/enrutamiento.spec.js` — enrutamiento de Nginx contra el stack real (ver `nginx/locations.conf`): `/` sirve el HTML del Frontend, `/health` devuelve el estado del Backend (además funciona como smoke test reportado, no solo como gate de `global-setup.js`), `/api/...` sin sesión devuelve 401 con el path intacto (confirma que no está el bug de la barra final en `proxy_pass` que comenta `nginx.conf`), y `/api-docs/` sirve el Swagger UI.
- `tests/api/atomicidad-movimientos.spec.js` — HU-13, criterio de rollback: que un rechazo no deje el sistema a medias. Es lo único que no se puede ver por pantalla, así que va contra la API y lee `movimiento` y `stock` directo de la base.

Sobre este último, para que nadie lo lea de más: los dos guardas del backend (stock insuficiente y desborde del `integer`) corren **antes** del INSERT del movimiento, así que por HTTP no hay forma de forzar un fallo *después* de insertar. Lo que se verifica no es el `ROLLBACK` de Postgres sino su consecuencia observable —ningún rechazo deja rastro, el saldo cacheado nunca se despega del libro—, atravesando Nginx y el contenedor real. `Backend/tests/movimientos.test.js` ya prueba la lógica en proceso; acá se comprueba que la propiedad sobrevive al stack completo, que es la condición de la promoción `dev` → `main`.

- `tests/e2e/importacion.spec.js` — HU-7 (SCRUM-82): la importación del catálogo inicial recorrida por la pantalla `/productos/importar`, entrando por el link real del catálogo. Cubre el CSV válido completo (con los encabezados escritos de todas las formas en que llega una planilla real —acentos, camelCase, mayúsculas— y una columna `precio` que se ignora sin rechazar el archivo); el archivo con filas mixtas, que es el corazón de la historia: las tres rechazadas se informan con su número de línea y su motivo, y las cuatro válidas entran igual —una de ellas *después* de las tres malas, así que un aborto se vería—; que lo importado queda en el catálogo y cada producto con su fila en `STOCK`, incluido el que trae `stock_actual` vacío, que debe quedar en 0 pero con su fila creada; y el CSV exportado con `;` y BOM, que es el que sale de Excel en es-AR.
- `tests/api/importacion-csv.spec.js` — HU-7, el contrato de `POST /api/productos/importar`. Verifica los 400 —los que invalidan el archivo entero: falta una columna obligatoria, no hay filas de datos— afirmando explícitamente que **no** son un 200 con errores por fila, que es la distinción que pide la historia; el invariante `importados + fallidos === procesadas` en todos los 200; y que volver a subir el mismo archivo no duplica nada, sino que reporta cada fila como código de barras repetido.

Los dos casos de "falta una columna obligatoria" son el mismo criterio partido en dos, y conviene saber por qué: el Frontend lee el archivo antes de mandarlo, así que ese CSV **nunca llega al backend desde la pantalla** — el spec de `e2e` verifica que la pantalla lo frena sin subir nada, y el de `api` que el endpoint igual lo rechaza con 400 para cualquier cliente que no sea esa pantalla.

El caso `interrumpido: true` **queda sin cubrir**, y es a propósito. Ese estado se activa solo si `crearProducto` lanza, a mitad del archivo, algo que no es un `ErrorDeNegocio` de menos de 500 —un bug propio o la base caída— y además ya hay filas commiteadas. Por HTTP no se puede pedir: todo lo que un cliente manda deriva en un error de fila, que por diseño no interrumpe; y la base es Neon, remota y compartida, no un contenedor del compose que se pueda pausar. `Backend/tests/importacion.test.js` lo prueba llamando al service directo, y `Frontend/src/components/ResumenImportacion.test.jsx` prueba cómo se muestra: los dos lugares correctos. Lo que sí queda verificado acá es su consecuencia observable —el invariante se afirma en todos los 200— y la recuperación que documenta el endpoint, volver a subir el mismo archivo, que se prueba de verdad contra el stack.

- `tests/e2e/transferencias.spec.js` — HU-12 (SCRUM-24 / SCRUM-103): la transferencia entre ubicaciones por la pantalla `/transferencias`, entrando por el link real del inicio. Cubre el camino feliz con los dos criterios de la historia verificados por separado —la confirmación con los dos saldos, el stock por ubicación contra `GET /api/productos/:id`, y el par de movimientos ligados por `transferenciaId` (uno negativo en el origen, uno positivo en el destino) contra `GET /api/movimientos?tipo=transferencia`—; el bloqueo local por stock, afirmando que **no sale ningún POST**; el 409 real del backend cuando alguien vende entre que se cargó la pantalla y el envío, con el panel corrigiéndose solo sin recargar; el doble envío en el mismo tick, que es el test crítico porque el endpoint no es idempotente; el 409 por superar el máximo de stock en el destino; el estado vacío de menos de dos ubicaciones; la entrada desde el detalle del producto con el producto ya elegido; y el aviso de cantidades enteras de un producto en kg.
- `tests/api/transferencias.spec.js` — HU-12, consistencia bajo concurrencia: dos transferencias simultáneas en sentidos opuestos terminan sin 500 y con el invariante `stock = SUM(movimiento)` intacto.

Este último **es probabilístico y conviene saberlo antes de confiar en un verde**: `Promise.all` no garantiza que las dos transacciones se crucen, así que puede pasar sin haber ejercitado el cruce. Puede fallar si hay un problema, pero no puede demostrar que no lo hay. Lo que sostiene el caso del lado del backend es `bloquearFilasDeStock`, que toma los `FOR UPDATE` de las dos filas antes de escribir y con `ORDER BY stock.ubicacion_id ASC`, o sea el mismo orden para los dos sentidos. Eso **no es una garantía documentada de Postgres** —el orden de bloqueo depende del orden en que el plan devuelve las filas— y el aislamiento es el default, `READ COMMITTED`. Si el test cae con un 500, no es flaky: es el hallazgo, y el síntoma a buscar en los logs es un `40P01`.

El 400 por origen igual al destino **queda sin cubrir por E2E**, y es a propósito: el `<select>` de destino excluye lo que esté elegido como origen, así que desde la pantalla ese pedido no se puede armar. Forzarlo escribiendo un `value` inexistente probaría el `evaluate`, no la pantalla. Es el mismo criterio partido que el de la columna faltante del CSV: el 400 lo cubre `Backend/tests/transferencias.service.test.js` para cualquier otro cliente, y que el selector filtre lo cubre el unitario del Frontend.

- `tests/e2e/control-acceso.spec.js` — HU-32 (SCRUM-44 / SCRUM-109): el control de acceso por rol recorrido en el navegador con los tres roles logueados de verdad. Cubre la matriz completa de visibilidad —qué accesos del inicio, qué acciones del catálogo, qué pestañas de Configuración y qué controles del equipo aparecen para propietario, gerente y empleado—, declarada como una tabla y recorrida con un test por rol; el recorte del correo del equipo en el historial, afirmado sobre el payload que recibe cada navegador; las dos rutas con guarda que un empleado puede alcanzar escribiendo la URL (`/productos/importar` y `/productos/escanear`), que muestran el cartel sin redirigir ni romperse; que la separación de `transferencia:create` no dejó a ningún rol afuera de `/transferencias` ni de `/movimientos/nuevo`; el cambio de rol en caliente, donde bajar a alguien corta la acción con el aviso de permiso, **sin desloguearlo** y haciendo desaparecer los botones sin recargar; y el 401 real, que sí lleva al login.

El correo del historial se verifica sobre el payload y no por pantalla, y conviene saber por qué: la pantalla renderiza `nombre || correo`, o sea que el correo es el *fallback* del nombre, no un campo aparte. Como el andamiaje siempre da de alta con nombre, el correo no se renderiza nunca para ningún rol, así que un `getByText(correo)` ausente pasaría igual si el backend empezara a filtrarlo mal. Lo que agrega sobre `Backend/tests/controlAcceso.test.js`, que ya prueba el recorte: acá el rol sale de la cookie real que emitió el alta y la respuesta cruza Nginx, así que si el rol se perdiera en el proxy el supertest seguiría verde y esto caería.

HU-32 además **invirtió un criterio de HU-4 y HU-5**, así que este PR corrige dos tests que afirmaban el comportamiento anterior. Antes, un empleado que abría `?seccion=usuarios` o `?seccion=auditoria` entraba a la sección y el 403 del backend explicaba por qué no podía leerla — el comentario de `auditoria.spec.js` decía literal «no se esconde la pestaña: quien no puede leerla ve por qué». Ahora la pestaña se filtra con `member: ["read"]` y `auditoria: ["read"]`, así que no existe y no hay sección donde mostrar un error. Los dos tests pasaron a afirmar lo nuevo: que la pestaña no está y que la URL escrita a mano cae en Perfil, que es donde `activa` se resuelve contra las pestañas visibles.

Dos cosas que este spec **no** hace, a propósito. No bloquea `/api/configuracion` para simular un rol sin permiso: eso dispara el *fail-open* de HU-32 —ante un error la UI muestra todo y las rutas dejan pasar, porque la autoridad es el 403 del backend—, así que se verían todos los botones y no ninguno; un rol sin permiso se prueba con un rol real logueado. Y no reproduce los cinco bugs de condición de carrera que HU-32 arregló con el contador de generación: eso vive en los unitarios del Frontend, con dos respuestas en vuelo, que es donde se puede controlar el orden. Si algún test de acá sale flaky justo en un cambio de rol o un logout rápido, es candidato a regresión de eso y hay que mirarlo, no taparlo con un retry.

- `tests/e2e/escanear.spec.js` — HU-10: escanea el código de barras de un producto ya cargado y entra a su detalle desde el resultado. Usa una cámara falsa de verdad, no un mock de `getUserMedia`: `tests/e2e/soporte/camara-falsa.js` arma un archivo Y4M con un EAN-13 válido (dígito de control incluido, si no zxing lo descarta como ilegible) y Chromium lo sirve como si fuera una webcam vía `--use-fake-device-for-media-stream` + `--use-file-for-fake-video-capture`. Así se prueba la cadena real: cámara → `@zxing/browser` decodificando frames del `<video>` → `GET /api/productos/codigo/:codigoBarras`. El escenario es el de "producto ya existe": es el único de los dos que no depende de Open Food Facts (API externa), así que no se vuelve flaky por un servicio de terceros. La sugerencia de Open Food Facts para códigos nuevos queda sin cubrir por esta suite — es un problema de datos de terceros, no del stack propio.
- `tests/e2e/ajustes-mermas.spec.js` — HU-15: el motivo obligatorio en las correcciones de stock, por los dos caminos que las registran. En «Registrar movimiento», una merma o un ajuste sin motivo —o con un motivo de solo espacios— muestra el error anclado al campo y **no sale ningún POST** (se cuentan, igual que en el detalle, para distinguir la validación del navegador de un rechazo del backend mostrado en pantalla); al escribirlo, se registra y el campo se limpia. En compra y venta el campo no existe, y cambiar de merma a venta no arrastra el motivo escrito. El ajuste inline del detalle (HU-11) se frena igual. Por último, el motivo queda guardado (`GET /api/movimientos`) y se ve en el historial, con el movimiento marcado como «corrección» y una venta sin motivo como contraste. El historial es la pantalla de HU-14: acá se usa solo para este criterio, sin probar sus filtros ni su paginación.
- `tests/api/ajustes-mermas.spec.js` — HU-15, el contrato de `POST /api/movimientos` sobre el motivo: merma y ajuste sin motivo, vacío o en blanco responden 400 con el mensaje del motivo (no por otra causa) y sin dejar fila en `movimiento` ni tocar `stock`, leídos de la base; el límite de 255 caracteres (256 da 400, 255 entra) y el recorte de espacios al guardar; y que en compra y venta sigue siendo opcional y se guarda `null`.

Los dos specs de HU-15 se complementan como los de HU-7: la pantalla nunca deja salir un ajuste sin motivo, así que la única forma de comprobar que el backend tampoco confía en el navegador es postear directo. Además, desde HU-15 los specs de HU-11 y HU-13 mandan motivo en cada ajuste y merma; en `atomicidad-movimientos.spec.js` eso es lo que mantiene vivo el paso que espera 409: sin motivo, el backend lo cortaría antes con un 400 y el chequeo de stock no se ejercitaría.

- `tests/e2e/asistente.spec.js` — HU-26 (SCRUM-38): el Asistente Inteligente. Que el botón esté en todas las pantallas con sesión (el primer criterio de aceptación: "accesible desde cualquier pantalla") y en ninguna sin sesión; el circuito completo pregunta → backend → respuesta, con el aviso de respuesta limitada; que la conversación sobreviva a navegar por un link de la app —con `goto` no se probaría, porque recarga la página—; y que el empleado, el rol con menos permisos, también lo pueda usar.
- `tests/api/asistente.spec.js` — HU-26, el contrato de `POST /api/asistente/consultas`: 401 sin sesión, 400 con la pregunta vacía o de más de 500 caracteres, y 200 en modo limitado.
- `tests/e2e/modo-degradado.spec.js` — HU-28 (SCRUM-40): las respuestas por reglas con datos reales, leídas en la pantalla. Un producto bajo mínimo aparece al preguntar qué reponer (y uno con stock de sobra no), el asistente dice cuánto queda de un producto buscándolo por una parte del nombre, y lo que no entiende lo dice y explica qué se puede preguntar, sin mostrarlo como error.
- `tests/api/modo-degradado.spec.js` — HU-28, lo que la pantalla no muestra: que la respuesta sale de los datos del comercio que pregunta y de ningún otro. Un comercio vacío pregunta qué reponer y no ve el producto bajo mínimo de otro comercio.

**Estos dos specs no llaman al modelo de lenguaje, y es a propósito.** La key del AI Gateway es una sola para los tres integrantes, con US$ 5 de crédito por mes. Si llegara al stack, cada corrida de los E2E gastaría crédito compartido y, encima, recibiría respuestas distintas en cada corrida. Por eso `docker-compose.yml` vacía `LLM_API_KEY` y `AI_GATEWAY_API_KEY` para el backend (pisan lo que traiga `../Backend/.env`), y el asistente responde en modo limitado (HU-28): determinístico y gratis. El último test de `tests/api/asistente.spec.js` es además un **detector de gasto**: si alguna vez el stack responde con el modelo, falla y dice dónde mirar.

Lo que queda sin cubrir acá es la calidad de lo que redacta el modelo. Eso lo prueban los unitarios de `Backend/tests/asistente.service.test.js` contra un mock, y en vivo solo se prueba a mano, con pocas preguntas puntuales (ver `references/asistente-llm.md` en la skill del equipo). Tampoco se afirma sobre el texto exacto de la respuesta limitada: lo escribe HU-28 y va a cambiar; se afirma sobre el contrato, que la pantalla avise que la respuesta es limitada.

- `tests/e2e/historial.spec.js` — HU-14: el historial de movimientos recorrido por la pantalla. Que se llegue desde el inicio y muestre el libro del más nuevo al más viejo; que cada movimiento muestre lo necesario para auditarlo —cantidad con signo y su nombre accesible de entrada o salida, ubicación, quién lo registró, código y, en las correcciones, el motivo y la marca de corrección de HU-15—; los filtros por producto, tipo, rango de fechas y ubicación (este último solo aparece con más de una), combinados entre sí; que vivan en la URL y sobrevivan a una recarga; los dos estados vacíos, que dicen cosas distintas (comercio sin movimientos y filtro sin resultados) y «Limpiar filtros»; el rango invertido, que llega por link y se avisa al lado de las fechas sin consultar; que el producto dado de baja siga apareciendo, porque esconderlo rompería la auditoría; que una transferencia se vea como sus dos patas; y la paginación de a 50, con la página en la URL. `Backend/tests/historial.test.js` ya cubre la validación de cada filtro contra la API: acá se prueba la pantalla.

El page object (`tests/e2e/soporte/historial.js`) es el mismo que usa HU-32, extendido. Todo está acotado al `<main>` de la pantalla, porque la lista de movimientos es un `<ul>` sin nombre y contar `listitem` en toda la página se rompería en cuanto aparezca otra lista afuera (la del asistente, o la de una navegación lateral).

- `tests/e2e/recomendaciones.spec.js` — HU-27 (SCRUM-39 / SCRUM-106): las recomendaciones proactivas de la sección «Sugerencias para tu negocio» del inicio, **montadas con datos reales**. Cubre los tres tipos de tarjeta producidos por el análisis del backend y no por una API mockeada: `sin_historial` en un comercio sin ventas (con los dos roles que tienen el permiso, propietario y gerente), `reponer` en sus dos prioridades —`alta` con stock exactamente 0, `media` con stock en el umbral o por debajo—, y `baja_rotacion` con un producto con stock que no se vendió en la ventana; el comercio ordenado, que no recibe ninguna sugerencia y **tampoco el aviso de degradación**; el refresco manual; y el empleado, que no ve la sección, **no dispara ninguna llamada** y recibe 403 si pega igual al endpoint, con el 200 del propietario por la misma ruta como contraste.
  
  Lo que agrega sobre los 635 unitarios del Frontend —que ya cubren las tres tarjetas en escritorio y celular, los tres valores de `modo`, el link navegando y el 403 sin redirigir al login— es el circuito completo: la sesión por cookie que emitió el sign-up, Nginx en el medio, el `requirePermission({ asistente: ["recomendaciones"] })` real del middleware, y el análisis corriendo contra Postgres. Acá se verifica que el escenario que la pantalla dibuja **salga de los datos**, que es lo único que un mock no puede probar.

**La mayor parte de ese spec es montaje, y el montaje es el aporte**: las recetas no se deducen del contrato. Un `umbralMinimo` en 0 se filtra —es el default del schema y lo que deja la importación de HU-7 con la celda vacía—, así que un fixture armado por importación nunca produce una tarjeta de reponer; un producto bajo el mínimo nunca sale como baja rotación, porque el backend deduplica y gana la reposición; y con menos ventas que `RECOMENDACIONES_VENTAS_MINIMAS` el análisis de rotación no corre y todo devuelve `sin_historial`. Por eso `docker-compose.yml` baja ese piso a 1: con el valor de producción (3) harían falta tres ventas de andamiaje por test para llegar al mismo escenario. `RECOMENDACIONES_DIAS` **no** se pisa, así que la ventana que se ejercita es la real, de 30 días.

`baja_rotacion` es el único caso que **no se puede montar por HTTP**, y conviene saber por qué antes de leer el fixture: el análisis solo mira productos que ya existían cuando empezó la ventana (`lte(producto.createdAt, desde)`), `producto.created_at` es `defaultNow()` y el alta no acepta el campo, así que ningún producto creado durante la corrida puede ser candidato — con cualquier valor de `RECOMENDACIONES_DIAS`. `tests/e2e/soporte/base.js` lo resuelve con un `UPDATE` que corre el alta 45 días atrás, sobre el producto de ese test y nada más; es el mismo patrón de pool por worker que `tests/api/soporte/base.js`. Lo fabricado es la antigüedad del alta, que no se puede fabricar de otra forma: el stock, las ventas y el análisis siguen siendo de verdad.

Tres cosas que este spec **no afirma**, y no por omisión. El contenido de `texto` y `porQue`, que son plantillas del backend y van a cambiar: se afirma el contrato (la tarjeta de ese tipo existe, su `data-prioridad`, si lleva link y a dónde). El `resumen`, más allá de que no esté vacío: está cacheado 10 minutos del lado del servidor y comparte cupo con HU-26/HU-28, así que dos refrescos seguidos pueden traer el mismo párrafo. Y que la hora cambie al refrescar: se muestra con precisión de minutos, así que dos clics en el mismo minuto dan la misma hora — el refresco se verifica **contando los GET**, que es lo único que no depende ni del caché ni del reloj. Por lo mismo que los specs del asistente, acá `modo: "ia"` **no aparece nunca** y el aviso de degradación sale siempre que haya al menos una tarjeta: es correcto, no es una falla. Ese caso lo cubren los unitarios del Frontend, y el último test funciona además como detector de gasto, igual que el de HU-26.

- `tests/e2e/proveedores.spec.js` — HU-19 (SCRUM-31 / SCRUM-136): el directorio de proveedores recorrido por la pantalla. Que se llegue desde la navegación; el alta con nombre, contacto, teléfono, correo, rubro y condiciones de pago, con el teléfono y el correo como links para llamar y escribir; el nombre obligatorio y el nombre repetido (409, sin distinguir mayúsculas) anclado al campo; la edición, incluido vaciar un dato para borrarlo; la baja con confirmación, donde cancelar no borra y confirmar no se lleva las compras ya registradas (la baja es lógica y el historial las sigue mostrando); «Ver compras», que abre el historial de compras de ese proveedor (`/proveedores/:id/compras`, HU-21 — hasta ese sprint iba a `/movimientos?proveedorId=...`); y el empleado, que consulta pero no ve ninguna acción para modificar. El aislamiento entre comercios y la validación del proveedor de un movimiento los cubre `Backend/tests/proveedores.test.js`.

- `tests/e2e/productos-proveedores.spec.js` — HU-20 (SCRUM-32 / SCRUM-139): la asociación de productos a proveedores. Desde la ficha del producto se le asocian dos proveedores y se ven también desde el proveedor (su panel «Productos»); quitar un proveedor borra el vínculo pero no el proveedor. Al registrar una compra, los proveedores del producto se ofrecen primero, ninguno viene elegido de antemano y el elegido queda en el movimiento; en una venta el campo no existe. La tarjeta `reponer` del Inicio sugiere a quién pedirle, con el teléfono para llamar (era la alerta de reposición del criterio 2 hasta HU-17, que ya tiene su propio panel y su spec). El empleado ve los proveedores del producto sin poder modificarlos. El 409 por duplicado y el aislamiento entre comercios los cubre `Backend/tests/productoProveedor.test.js`.
- `tests/api/push.spec.js` — HU-18 (SCRUM-30): el contrato de `/api/push/suscripciones` y el aviso de reposición contra el stack real, leyendo `suscripcion_push` directo de la base. Sin sesión, las tres rutas responden 401; la clave pública responde 200 (y es una clave P-256 válida) o 503, según haya claves VAPID; suscribirse da 201 y reenviar la misma suscripción no duplica la fila; un endpoint que no es https o una suscripción sin claves da 400 y no se guarda; la baja da 204 también si no existía; si otra persona del comercio se suscribe desde el mismo navegador, la fila pasa a ser suya con las claves nuevas, y la baja del dueño anterior ya no la borra; y una venta que cruza el umbral con una suscripción a un endpoint falso se registra igual y el backend sigue en pie. Los endpoints son de `.invalid`, un dominio que nunca resuelve, así que ningún test manda un push de verdad. Pasa con y sin claves VAPID, y deja anotado en el reporte cuál de los dos modos corrió. Necesita el Backend de HU-18 (`/api/push/*`).

- `tests/e2e/umbrales.spec.js` — HU-16 (SCRUM-28 / SCRUM-124): el bloque «Umbral de reposición» del detalle del producto. El propietario pasa de «Sin umbral configurado.» a un valor, ve la confirmación y el texto nuevo, y el valor sigue ahí después de recargar; vacío, `-1` y `2.5` muestran el error anclado al campo y **no sale ningún PUT** (se cuentan, igual que en el detalle de HU-11); el umbral se cambia dos veces seguidas y vuelve a 0, que es «sin umbral»; el gerente lo cambia y el empleado lo ve sin formulario. Además, los dos rechazos que pueden llegar con la pantalla abierta: el producto dado de baja mientras tanto («Ese producto ya no existe.») y el gerente bajado a empleado, que ve el aviso de permiso **sin perder la sesión** y pierde el formulario sin recargar. Por último, que convive con HU-9: lo cargado en el alta se ve en el detalle, y el detalle y la edición del catálogo leen y escriben el mismo umbral.
- `tests/api/umbrales.spec.js` — HU-16, el contrato de `GET/PUT /api/productos/:id/umbral`: lectura y cambio confirmados por el endpoint propio y por `GET /api/productos/:id`, los bordes 0 y 2147483647, que el PUT ignore cualquier otro campo del body; los 400 con su mensaje (falta el campo, negativo, decimal, `"10"` como texto, `null` y 2147483648); 401 sin sesión; 403 para el empleado en el PUT con 200 en el GET, y el gerente como contraste; y 404 para un id inexistente, uno que no es uuid, un producto dado de baja y uno de otro comercio. En cada rechazo se verifica además que el umbral guardado no cambió.

En el test del empleado hay un detalle que no se ve a simple vista: el formulario depende de los permisos, que llegan en otro pedido, así que afirmar que no está antes de que lleguen pasaría aunque después apareciera. Por eso el test crea una segunda ubicación y espera el link «Transferir entre ubicaciones», que está detrás de la misma condición y que los tres roles tienen: verlo es saber que los permisos ya se resolvieron.

- `tests/e2e/historial-compras-proveedor.spec.js` — HU-21 (SCRUM-33 / SCRUM-133): el historial de compras de un proveedor (`/proveedores/:id/compras`) recorrido por la pantalla. Se entra por «Ver compras» del directorio y se verifica el encabezado, el resumen del período (3 compras, 22 unidades) y las filas por su `data-compra-id`, con la cantidad **sin signo** —son entradas, a diferencia de HU-14—. Un período que deja todo afuera muestra el vacío con el resumen en cero y **sin** paginación; `?pagina=99` muestra el estado de página vacía, que no es un error y conserva el resumen del período; un rango invertido lo frena la pantalla pegado al campo «Desde», sin consultar al backend. Un proveedor dado de baja sigue sirviendo sus compras entrando por URL directa (único camino: el directorio lista solo activos) y se etiqueta con su badge, igual que un producto dado de baja dentro de su fila —esconderlo haría que las unidades del resumen no cerraran con lo visible—. El empleado entra, porque el permiso que la ruta exige es `movimiento: ["read"]`. Y dos verificaciones contra datos reales: una compra registrada por el flujo de HU-13 aparece y suma en el resumen, y un comercio no ve las compras de otro (recibe el "no existe", y las del primero quedan intactas).

  Las compras se crean por el flujo real de movimientos y **no** con fechas fijas, que es imposible: `movimiento.fecha` es `defaultNow()` y el POST no acepta una fecha, así que lo fijo es el período que las deja afuera (enero de 2026, anterior al proyecto) y el día que las incluye se le pregunta al navegador. Eso último es la trampa de esta HU: el filtro es un `<input type="date">` que el **Frontend** convierte a instantes en la hora local **del navegador**, así que `playwright.config.js` fija `timezoneId`; sin eso un movimiento de las 22 h se va un día. Tres cosas que este spec **no afirma**: montos (no existen en el sistema, `resumen.montos` es siempre `null`), quién registró cada compra (no viene en este endpoint) y los botones de paginación (la pantalla nunca manda `limite`, así que harían falta 51 compras para que se dibujen; los cubren los unitarios del Frontend).

- `tests/api/historial-compras-proveedor.spec.js` — HU-21, lo único del contrato que no se puede provocar desde el navegador: que el filtro se valide **antes** de buscar el proveedor, o sea que un id inexistente con una fecha sin zona dé 400 y no 404. Con la contraprueba del 404 cuando la fecha es válida, que es la que hace que el test pruebe el orden y no sólo "contesta 400". Desde la UI es inalcanzable porque el service del Frontend normaliza o descarta las fechas antes de mandarlas. Los formatos uno por uno y el resto de los códigos los cubre `Backend/tests/`.

- `tests/e2e/alertas-dashboard.spec.js` — HU-17 (SCRUM-29 / SCRUM-130): el panel de alertas de reposición del dashboard. Las alertas no se insertan: se **provocan** por los dos disparadores reales, un movimiento de HU-13 y `PUT /api/productos/:id/umbral` de HU-16. Cubre el ciclo completo —una venta que deja el stock bajo el umbral hace aparecer la fila con su faltante, una segunda venta **no la duplica**, y una compra que repone la resuelve sola, sin que exista ningún botón de descartar—; el producto **justo en el mínimo**, que aparece igual con su propio mensaje porque alcanzar el umbral ya es estar en falta; el producto **sin proveedor**, que aparece igual avisando que no tiene; el stock repartido en dos ubicaciones, desglosado y verificado **por ubicación** y no por el total; el estado vacío, probado con un producto de stock 0 y umbral 0 —que es «sin umbral» y no alerta nunca, aunque `0 <= 0`— y con la contraprueba de que subir el umbral a 1 lo hace aparecer; el empleado, que ve el panel porque `alerta.read` lo tienen los tres roles; y el aislamiento, con dos comercios que ven solo lo suyo.

  Tres detalles que muerden. El panel **no espera por la desaparición del cartel de carga** sino por `aria-busy="false"` del contenedor: el cartel solo existe en la primera carga. Los números van por `aria-label` y no por el texto visible, que sale pegado — y el del stock **no** es «3 unidad» sino «Te quedan 3 unidad, el mínimo es 5», con los dos lados de la comparación. Y el refresco automático **no se espera**: la cadencia es de 60 s contra un timeout de 45 s, y el refresco de fondo no mueve `aria-busy` a propósito, así que los tests que necesitan datos nuevos recargan. Que el panel se actualice solo lo cubren los unitarios del Frontend.

- `tests/api/alertas.spec.js` — HU-17, lo que no se puede provocar desde el navegador. La página **no vive en la URL**: es un `useState` del panel (es deliberado, para no ensuciar la URL del dashboard) y `pagina-siguiente` está `disabled` en la última, así que ni escribiendo la URL a mano se pide una página de más. Igual importa, porque `alertas-pagina-vacia` es un estado distinto del vacío de verdad: un 200 con la lista vacía y `total > 0`. Si el backend contestara 404, o `total: 0`, la pantalla diría «no tenés nada que reponer» cuando sí hay. También el límite por encima del máximo, que se recorta en silencio (se afirma el límite **efectivo**, leído de `paginacion.limite`, nunca el pedido), y el 401 sin sesión con su mensaje exacto: el Frontend compara `No hay sesion activa` tal cual para distinguir sesión vencida de falta de permiso, así que una tilde de más rompería un aviso lejos de acá.

- `tests/e2e/reportes-pdf.spec.js` — HU-25 (SCRUM-37 / SCRUM-151): el reporte de movimientos en PDF recorrido por la pantalla. El gerente llega desde el menú y descarga los tres tipos —por período, por producto y por proveedor—; en cada uno se verifica el nombre sugerido del archivo (el del `Content-Disposition` del backend, no el de respaldo), el aviso «Reporte descargado», la query que salió, y **se abre el PDF descargado**: trae el nombre del comercio de la sesión, la fecha de generación, el tipo, el rango aplicado y solo los movimientos que el filtro deja pasar (el producto y el proveedor que no corresponden no aparecen ni por nombre). Un rango sin movimientos descarga igual un PDF que lo dice; «Desde» posterior a «Hasta» avisa al lado del campo **sin pedir nada al backend** (se cuentan los GET); el empleado no ve el acceso y por URL ve el cartel de sin permiso; y en un celular de 375 px se llega desde «Más» y la página no tiene scroll horizontal.
- `tests/api/reportes-pdf.spec.js` — HU-25, lo que supertest no ve porque le pega a Express directo: que `Content-Type`, `Content-Disposition`, `Cache-Control` y `Access-Control-Expose-Headers` lleguen intactos **a través de Nginx** para los tres tipos, con el nombre de archivo esperado y un cuerpo que es un PDF completo (`%PDF-` … `%%EOF`) y abre con un parser real; 403 para el empleado con el 200 del propietario como contraste; 401 sin sesión; 400 con el rango invertido (JSON, no PDF); y 404 con un producto o un proveedor de otro comercio, con la contraprueba de que su dueño sí los reporta. Los 400 uno por uno y el tope de 5000 filas los cubre `Backend/tests/reportes.test.js`.

- `tests/e2e/kpis-dashboard.spec.js` — HU-22 (SCRUM-34 / SCRUM-142): los KPIs principales del dashboard (estado del stock, rotación y compras por proveedor). El escenario se arma por los caminos reales —altas, compras y ventas por API, ninguna fila a mano— con números elegidos para que ningún total salga bien por casualidad (`tests/soporte/kpis.js`), y cada tarjeta se compara contra lo que devuelve `GET /api/kpis`. Cubre los dos criterios de la historia: **tiempo real** —una venta registrada por fuera de la pestaña aparece al volver a la ventana, **sin recargar**, porque el backend descarta solo su caché— y **RNF2**; que los gráficos de Recharts, que se cargan en un chunk diferido, lleguen a dibujarse en un navegador de verdad y tengan su tabla para lectores de pantalla; el selector de período; los estados vacíos; el aislamiento entre comercios; y que el gerente los ve y el empleado no (ni siquiera se pide el endpoint, para no disparar un 403 en cada carga de Inicio).

  Sobre RNF2, para no leerlo de más: se le exige menos de 2 s a la **carga de los KPIs** —desde que sale el pedido hasta que la sección termina de cargar, con el cálculo entero y no un acierto de caché—, y la de Inicio completa queda como anotación en el reporte. Contra Neon desde la máquina de desarrollo cada ida y vuelta a la base es de ~200 ms y abrir una conexión nueva cuesta ~1,4 s, e Inicio encadena sesión → permisos → KPIs; medido: ~1 s los KPIs y ~2,1 s la página entera. Antes de medir se hace una visita de calentamiento, porque cuántas conexiones tiene abiertas el pool en ese momento no depende de esta HU. Esta suite encontró dos problemas que se arreglaron en el Backend: la primera versión del endpoint hacía cinco consultas en paralelo (página en 3,5 s; ahora es una sola sentencia), y el pool de `pg` no escuchaba `error`, así que cuando Neon cortaba una conexión inactiva el backend se caía entero y Nginx contestaba 502.

  Lo que **no** se prueba acá: la ventana larga contra datos viejos y los «productos sin ventas», porque el libro es append-only y por la API no se registra en el pasado (los cubre `Backend/tests/kpis.test.js` corriendo fechas en la base, junto con el rendimiento con 30.000 movimientos); y el refresco por reloj de 60 s, que no entra en el timeout (lo cubren los unitarios del Frontend con temporizadores falsos).

- `tests/api/kpis.spec.js` — HU-22, el contrato de `GET /api/kpis` a través del stack: el cálculo en frío por debajo de 2 s medido en el endpoint; que dos lecturas sin cambios devuelven el mismo cálculo (mismo `generadoEn`) y una venta en el medio lo invalida; la ventana pedida, el recorte a 90 días y el 400; el 401 sin sesión; y el 403 del empleado frente al 200 del gerente.

- `tests/e2e/filtro-periodo-kpis.spec.js` — HU-23 (SCRUM-35 / SCRUM-145): el filtrado de los KPIs por período, recorrido por el selector de 7 botones. Es **la primera capa que corre HU-23 contra el backend real**: el Backend la probó con supertest sin stack y el Frontend con el service mockeado. Cubre el arranque en «30 días» —cuyo primer pedido va **sin query**, porque es el default del backend—; que cada preset emita los instantes que le corresponden al día en que se lo toca, con el offset `-03:00` encodeado y los dos extremos inclusive (la semana es de lunes a domingo **de calendario**, y el domingo pertenece a la semana que *termina*); un rango válido por «Personalizado»; las fechas invertidas, que **las para el cliente** sin gastar el viaje; el período sin datos, que es un 200 con ceros y **sin un solo `role="alert"`**; los dos extremos del rango inclusive, con un cuarto rango que los **excluye** para que los otros tres signifiquen algo; el recorte silencioso de la ventana; las tres granularidades del gráfico con la suma de las barras contra la tarjeta; que el stock **no** se mueva al cambiar de período; el aislamiento por comercio con un rango explícito; el selector en ancho de celular; y el RNF2 medido sobre un **cambio** de período, que es el pedido que nunca acierta la caché.

  Dos cosas que conviene saber antes de escribir un test acá. **Las fechas se prueban en dos mitades**, y no por gusto: `movimiento.fecha` es `defaultNow()` y el POST no acepta fecha, así que todo movimiento creado por el flujo real es de hoy y no hay forma de repartir un libro entre varios días. Entonces los presets de calendario se afirman **solo por los parámetros que emiten** —calculados en Node con la zona explícita en `tests/soporte/kpis.js`, nunca preguntándoselos a la página— y las afirmaciones sobre datos van por «Personalizado» con los días anclados a «hoy en Argentina». Lo fijo y literal se conserva donde sí vale: `PERIODO_SIN_DATOS` (enero de 2026), que es el período que tiene que dejar los datos **afuera**. Y **los page objects de HU-22 no se reusan para el selector**: `elegirVentana()` espera cualquier GET a `/api/kpis`, y acá eso resuelve con la respuesta equivocada —el refresco de fondo dispara pedidos que nadie pidió, y escribir un rango de dos campos dispara uno **intermedio** por el extremo que ya estaba—. `SelectorDePeriodo` espera por los parámetros.

- `tests/api/kpis.spec.js` — HU-23 además, el contrato del período, que **por la UI es inalcanzable**: el cliente para el rango invertido y el que se pasa del tope antes de pedir, y `parametrosDePeriodo` nunca manda las dos formas juntas. Verifica los **dos topes, que se comportan distinto** —`dias` se recorta en silencio a 90 con un 200; un rango se **rechaza** con 400 arriba de 366 días, y 366 exactos pasan—; que las dos formas sean excluyentes; que un solo extremo sea 400 y no «desde siempre hasta marzo»; que la zona tenga que ser explícita (`Z` vale, un ISO sin offset no); que el **403 se evalúe antes que el rango**, con el 400 del propietario por la misma ruta como contraste; que `comercioId` no exista y se descarte; y los invariantes que sostienen el gráfico (`porDia` trae exactamente `periodo.dias` elementos, del más viejo al más nuevo).

- `tests/e2e/detalle-kpi.spec.js`, `detalle-kpi-navegacion.spec.js` y `detalle-kpi-filtros.spec.js` — HU-24 (SCRUM-36 / SCRUM-148): el detalle (drill-down) de un indicador, que es una `<section>` hermana dentro de `/` y **no una ruta** (`/kpis/stock` no existe, y eso está afirmado en un test, no anotado al pie). Partido en tres archivos por tiempo y no por tema: el recorrido de los 14 disparadores son 14 remontes con ida y vuelta al backend, y el test más lento de HU-23 ya estaba en 38,6 s contra un `timeout` de 45.

  **El criterio central es la garantía**: la suma de `items` recorriendo **todas** las páginas es igual a `paginacion.total`, y ninguna fila se repite entre páginas — una suma correcta con la misma fila contada dos veces cierra igual y el usuario ve un producto repetido y otro que no aparece nunca. Es lo que ninguna capa anterior pudo probar: el Backend la cubre con supertest y el Frontend con el service mockeado.

  Además: los **14 disparadores**, uno por test, afirmando el indicador **y el set exacto de parámetros** — lo que no está en la tabla es una afirmación de que **no viaja**, y las tres ausencias que importan son `dias` con el preset de 30, `pagina` en 1 y `limite`, que no viaja nunca; la reconciliación **partida en dos**, porque confundirla es el error que más fácil se cuela: los tres cubos de stock y «sin ventas» son conteos de filas y reconcilian contra `paginacion.total`, mientras que los otros diez son sumas y reconcilian contra `total.*`, que no depende de los filtros; `kpi-sin-ventas`, que **está en el bloque de rotación y abre el detalle de stock** (no es un bug: `sinVentas` es el único eje de stock que sigue al período); `kpi-proveedores`, que da `proveedoresConCompras + 1` filas porque la de `proveedor: null` es `kpi-detalle-fila` como las demás; la paginación completa, con la página pasada del final (200 con `items: []` → `kpi-detalle-pagina-vacia`, **no** `kpi-detalle-vacio`) y `kpi-detalle-mostrando` leído de `paginacion.limite` **de la respuesta**; `totalPaginas: 0` con 0 filas, que no dibuja el bloque de paginación en absoluto; el remonte al cambiar de contador contra el atenuado al cambiar de período; el eje de ubicación **excluyente**, que deshabilita `estado` y `sinVentas` y esconde la columna «Mínimo» del DOM; una ubicación de otro comercio, que es **200 vacío y no 403** a propósito, porque un 403 confirmaría que esa ubicación existe; el aislamiento por `comercio_id` en los tres indicadores, por números y por contenido; el empleado, que **no monta** la sección y por lo tanto no tiene ningún disparador; y el 400 del período comparado **carácter por carácter** contra el de `GET /api/kpis`, que comparten validador.

  Cuatro cosas que conviene saber antes de escribir un test acá. **Los testids de paginación van prefijados**: `SeccionAlertas` vive en el mismo `Inicio` con `pagina-anterior`/`pagina-actual`/`pagina-siguiente` sin prefijo, así que sin `kpi-detalle-pagina-*` hay dos matches y Playwright corta por strict mode. **`kpi-detalle-pagina-actual` se mueve con la página pedida** y `kpi-detalle-mostrando` con la que volvió, así que leer los dos juntos sin esperar `aria-busy="false"` falla de a ratos. **Se espera `kpi-detalle[aria-busy="false"]`, nunca la desaparición de `kpi-detalle-cargando`**: ese cartel existe sólo en la primera carga y en las recargas aparece `kpi-detalle-actualizando`. Y **`page.route` que reescribe la URL cambia también `respuesta.url()`**, así que lo inyectado tiene que estar en los parámetros esperados o el predicado no matchea nunca; eso lo lleva `paramsFijos` en el page object.

  **La paginación se prueba inyectando `limite=2`** con `page.route`, y es una mitigación, no un arreglo: la pantalla no manda `limite` nunca —no hay control de filas por página, porque el tope de 200 recorta en silencio y el aviso sería inalcanzable— y el default del backend es 50, así que con datos creados por el flujo real no habría segunda página sin 51 altas por test. Lo que se cambia es el límite **pedido**: el que pagina sigue siendo el backend real, con su `LIMIT`/`OFFSET`, y la pantalla arma los carteles con `paginacion.limite` de la respuesta. **`total.productosSinVentas` no se puede sembrar en más de 0** por la misma familia de limitación que las fechas de HU-23: el predicado exige `created_at <= desde` y `producto.created_at` es `defaultNow()` sin forma de fecharlo, así que ese test afirma el mecanismo y no la cuenta. Las dos cosas están en el documento de deuda.

- `tests/e2e/operaciones.spec.js` — HU-34 (SCRUM-159 / SCRUM-167): vender o comprar varios productos en una sola operación, por la pantalla `/movimientos/varios`. Se entra por los links reales —el acceso «Registrar movimiento» del menú y, desde ahí, «¿Son varios productos? Cargalos juntos →»—, con el menú marcado en la pantalla nueva. Cubre la venta de tres productos quitando el del medio, con el total que se recalcula, la confirmación con el saldo de cada producto y el stock verificado por API, incluido el del producto quitado, que queda intacto; la compra con un solo proveedor, que se vacía después y cuyas dos compras aparecen en el historial de compras de ese proveedor (HU-21: el historial general no muestra el nombre del proveedor); el renglón sin stock, con el cartel «No se registró nada.» que lo nombra, el mensaje del backend en **ese** renglón, lo cargado intacto, el stock sin tocar —tampoco el del renglón que sí tenía— y la corrección desde «Ir al renglón»; el doble envío por los dos caminos —el doble clic, que es el gesto literal pero probablemente se lo come el botón ya deshabilitado, y dos `requestSubmit()` en el mismo tick, que es el que de verdad prueba el candado de la pantalla, igual que en HU-12—, cada uno con **un solo POST** y una venta por producto; el empleado, cuya venta queda a su nombre; y un celular emulado de 360 px (`isMobile`, `hasTouch`) con dos ubicaciones, sin scroll horizontal y con el botón de confirmar y el último renglón sin quedar debajo de la barra de navegación fija al final del scroll. La precarga de renglones (la usan HU-35 y HU-36), el corte de red, el 5xx, la sesión vencida y el tope de 100 los cubren los unitarios del Frontend.
- `tests/api/operaciones.spec.js` — HU-34, lo que no se ve en ninguna pantalla. El **todo o nada** con el renglón que falla aplicado **último** (los renglones se aplican ordenados por producto, así que el test ordena los ids para que los dos anteriores ya estén grabados cuando el tercero falla): 409 con `renglon: 2`, y el libro y los saldos de los tres idénticos, leídos de la base. La compra con proveedor, con el proveedor en los tres movimientos y cada saldo en su ubicación. Tres escenarios de **operaciones simultáneas**, cada uno de 5 vueltas con productos nuevos: los productos en orden inverso, los mismos productos desde ubicaciones distintas —el caso del bloqueo cruzado, que se cruza en la fila de `producto` al evaluar la alerta y que evita el `FOR NO KEY UPDATE` de `leerSituacion`, con un umbral elegido para que la alerta dependa de que la segunda evaluación vea lo que dejó la primera— y una operación contra una venta suelta de HU-13 por las mismas unidades, donde entra exactamente una. Las alertas: una por producto que cruza el umbral, ninguna por una operación rechazada y cerradas por una compra. El aislamiento entre comercios (producto y ubicación ajenos con su `renglon`, proveedor ajeno sin él, nada escrito en ninguno de los dos) y el 401. En todos, `STOCK = SUM(MOVIMIENTO)` contra la base, tomando como 0 la fila de stock que el alta crea en «Principal» aunque nunca haya tenido movimientos. Las validaciones del body una por una las cubre `Backend/tests/movimientosOperacion.test.js`.

  Los tres de simultáneas **son probabilísticos**, igual que el de `transferencias.spec.js`: `Promise.all` no garantiza que las transacciones se crucen, y las vueltas suben la probabilidad sin volverla certeza. Pueden fallar si hay un problema, pero no demostrar que no lo hay. Si caen con un 500 no es un test frágil sino el hallazgo, y el síntoma a buscar en los logs del backend es un `40P01`. Además, `tests/e2e/control-acceso.spec.js` suma `/movimientos/varios` al recorrido de los tres roles.

## Flujo de trabajo con Git

- **`main`**: versión estable, la que se muestra en cada Sprint Review. Protegida — nadie pushea directo.
- **`dev`**: rama de integración del Sprint en curso. También protegida — nadie pushea directo.
- Cada tarea de infraestructura se desarrolla en su propia rama, creada desde `dev`:

```bash
  git checkout dev
  git pull origin dev
  git checkout -b chore/nombre-descriptivo
```

- Al terminar, se abre un Pull Request hacia `dev` (no hacia `main`), asignando a otro integrante como reviewer.
- Este repo tiene un rol particular en la promoción `dev` → `main` de **los tres repos**: es donde la persona a cargo de testing corre los tests de integración sobre el estado combinado de `dev` en Frontend/Backend/Infraestructura antes de aprobar que se promueva a `main`.
- Después de mergear una rama, borrarla.
- Commits descriptivos, no genéricos.

## Troubleshooting

- **`docker compose up --build` falla en el build de `frontend` o `backend`**: confirmar que esos repos ya tienen su propio `Dockerfile` en la raíz, y que están clonados como carpetas hermanas de este repo (no anidadas una dentro de otra).
- **El backend no arranca / no conecta a la base**: confirmar que existe `Backend/.env` con `DATABASE_URL` real. Este repo no crea ese archivo, solo lo referencia.
- **`depends_on` no espera a que el backend esté realmente listo**: es una limitación conocida de Docker Compose — `depends_on` solo espera a que el contenedor arranque, no a que el servicio esté sano. Si aparecen errores intermitentes de conexión al levantar todo por primera vez, reintentar `docker compose up` suele resolverlo; un `healthcheck` es la solución definitiva, pendiente de agregar.
- **Cambios en el código de `Backend` o `Frontend` no se reflejan**: Docker usa la imagen construida en el último build, no el código actual. Correr `docker compose up --build` de nuevo (no solo `docker compose up`) para reconstruir con los cambios.