import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BASE_URL, RAMA_ESPERADA, crearCorrida } from "./soporte/entorno.js";
import { ZONA, diaEnArgentina } from "./soporte/kpis.js";

/**
 * Chequeos previos a la corrida de tests.
 *
 * 0. SOLO SI SE PIDIO: que la zona horaria del proceso efectivamente CRUCE el dia
 *    respecto de Argentina. Apagado por defecto; con `E2E_VERIFICAR_ZONA` puesta,
 *    corta la corrida si NO cruza.
 *
 *    Por que vive acá y no en un reporter, que es donde estuvo primero: un
 *    reporter SIEMPRE se puede reemplazar desde la linea de comandos
 *    —`--reporter=list` pisa los del config— asi que por diseño nunca puede ser
 *    infalsificable. Y eso ya casi costo un reporte de una verificacion que no
 *    habia corrido: el instrumento se apagaba solo, en silencio, y la corrida
 *    terminaba en verde igual. Un `globalSetup` lo invoca Playwright por
 *    configuracion y ningun flag de `playwright test` lo saca.
 * 1. Que Backend y Frontend esten en `dev` Y AL DIA. No es un detalle formal:
 *    `docker-compose.yml` construye con `context: ../Backend` y `../Frontend`,
 *    o sea que la imagen sale de lo que este checkouteado en la carpeta
 *    hermana. No hay submodules ni tags de imagen, asi que el checkout es lo
 *    unico que define contra que codigo se testea, y una feature branch
 *    olvidada daria una corrida verde que no prueba lo que dice probar.
 *
 *    Estar en la rama correcta no alcanza: un repo en `dev` pero atrasado
 *    tambien miente, y mas caro, porque el sintoma no apunta a la causa. Paso
 *    real: con el Backend 6 commits atras de `origin/dev` le faltaba HU-32,
 *    `GET /api/configuracion` contestaba sin el campo `permisos`, el Frontend
 *    entraba en su fail-closed y hasta el propietario veia solo Configuracion.
 *    Visto desde los tests eso parece "los tests de permisos estan mal
 *    escritos", no "falta codigo en la imagen".
 * 2. Que el stack responda. `depends_on` no espera a que el backend este sano
 *    (limitacion conocida, documentada en el README), asi que sin este polling
 *    la primera corrida despues de un `up` falla con timeouts cripticos.
 * 3. Dejar en disco el sufijo de la corrida, para el teardown.
 */

const REPOS = {
  Backend: fileURLToPath(new URL("../../Backend", import.meta.url)),
  Frontend: fileURLToPath(new URL("../../Frontend", import.meta.url)),
  Infraestructura: fileURLToPath(new URL("..", import.meta.url)),
};

function git(ruta, ...argumentos) {
  return execFileSync("git", ["-C", ruta, ...argumentos], {
    encoding: "utf8",
  }).trim();
}

/**
 * Cuantos commits de `origin/<rama>` le faltan al checkout, o `null` si no se
 * puede saber.
 *
 * A proposito NO hace `git fetch`: compara contra el ref remoto que ya esta en
 * disco. El enlace de la maquina de desarrollo es lento y este setup ya se
 * gasta hasta 60s esperando al stack; sumarle red lo volveria lento y fragil
 * para toda la suite. El precio es que, si hace rato que nadie fetchea, el
 * chequeo no se entera: es un piso, no una garantia.
 *
 * Devuelve `null` —y no 0— cuando el ref remoto no existe (clon sin fetchear,
 * remoto con otro nombre). Son casos en los que no se sabe, y no saber no es lo
 * mismo que estar al dia.
 */
function commitsAtrasados(ruta) {
  try {
    return Number(
      git(ruta, "rev-list", "--count", `HEAD..origin/${RAMA_ESPERADA}`),
    );
  } catch {
    return null;
  }
}

function verificarRamas() {
  const desviadas = [];
  const atrasadas = [];

  for (const [nombre, ruta] of Object.entries(REPOS)) {
    let rama;
    let sha;

    try {
      rama = git(ruta, "rev-parse", "--abbrev-ref", "HEAD");
      sha = git(ruta, "rev-parse", "--short", "HEAD");
    } catch (fallo) {
      throw new Error(
        `No se pudo leer el estado de git de ${nombre} (${ruta}). ` +
          "Los tres repos tienen que estar clonados como carpetas hermanas. " +
          `Detalle: ${fallo.message}`,
      );
    }

    // Infraestructura corre desde su propia branch de trabajo; las que tienen
    // que estar en `dev` son las que aportan el codigo bajo prueba.
    const aportaCodigo = nombre !== "Infraestructura";

    if (aportaCodigo && rama !== RAMA_ESPERADA) {
      console.log(`  ${nombre.padEnd(16)} ${rama} @ ${sha}`);
      desviadas.push(`${nombre} esta en "${rama}"`);
      continue;
    }

    // Solo tiene sentido preguntar por el atraso de quien ya esta en la rama
    // correcta: si esta en otra, lo que hay que arreglar primero es la rama.
    const atraso = aportaCodigo ? commitsAtrasados(ruta) : null;

    if (atraso === null) {
      console.log(`  ${nombre.padEnd(16)} ${rama} @ ${sha}`);
    } else if (atraso === 0) {
      console.log(`  ${nombre.padEnd(16)} ${rama} @ ${sha} (al dia)`);
    } else {
      console.log(
        `  ${nombre.padEnd(16)} ${rama} @ ${sha} (${atraso} commits atras)`,
      );
      atrasadas.push(
        `${nombre} esta ${atraso} ${atraso === 1 ? "commit" : "commits"} atras`,
      );
    }

    // No corta la corrida: romperle el setup a toda la suite porque falta un
    // ref remoto seria un remedio peor que la enfermedad. Avisa y sigue.
    if (aportaCodigo && atraso === null) {
      console.warn(
        `  [!] No se pudo comparar ${nombre} contra origin/${RAMA_ESPERADA} ` +
          "(falta el ref remoto; probablemente nunca se fetcheo). " +
          "El chequeo de atraso queda sin hacer para este repo.",
      );
    }
  }

  if (desviadas.length > 0) {
    throw new Error(
      `Los tests corren contra "${RAMA_ESPERADA}", pero ${desviadas.join(" y ")}.\n` +
        `Pone los repos en ${RAMA_ESPERADA} y reconstrui el stack:\n` +
        `  git -C ../Backend checkout ${RAMA_ESPERADA} && git -C ../Backend pull origin ${RAMA_ESPERADA}\n` +
        `  git -C ../Frontend checkout ${RAMA_ESPERADA} && git -C ../Frontend pull origin ${RAMA_ESPERADA}\n` +
        "  docker compose up --build",
    );
  }

  if (atrasadas.length > 0) {
    throw new Error(
      `${atrasadas.join(" y ")} respecto de origin/${RAMA_ESPERADA}, asi que el ` +
        "stack se construiria con codigo viejo y la corrida no probaria lo que dice.\n" +
        "Actualizalos y reconstrui el stack:\n" +
        `  git -C ../Backend pull origin ${RAMA_ESPERADA}\n` +
        `  git -C ../Frontend pull origin ${RAMA_ESPERADA}\n` +
        "  docker compose up --build",
    );
  }
}

/**
 * Si se pidio verificar la independencia de zona horaria, exige que la zona
 * elegida REALMENTE cruce el dia. Si no cruza, corta la corrida.
 *
 * ## El punto: que no se pueda fingir
 *
 * Verificar independencia de zona es correr la suite con una zona cuyo dia NO
 * coincide con el argentino, y ver que nada se rompa. El problema es que si la
 * zona elegida no cruza el dia a esa hora, la corrida da verde IGUAL y no probo
 * nada — y el verde es indistinguible del bueno. Por eso acá no se avisa: se
 * falla. Si pediste verificar y la zona no sirve, la corrida no termina.
 *
 * ## LA ZONA QUE SIRVE DEPENDE DE LA HORA
 *
 * No hay una zona "correcta" fija, y es la trampa principal:
 *
 *   Pacific/Pago_Pago   (UTC-11)  cruza cuando en Argentina son 00:00 a 08:00
 *   Pacific/Kiritimati  (UTC+14)  cruza de las 07:00 en adelante
 *
 * Entre las 07:00 y las 08:00 sirven las dos. Fuera de su franja, cada una da
 * un falso verde. El mensaje de error calcula cual corresponde al momento del
 * fallo en vez de listar las dos y dejarte elegir mal de nuevo.
 *
 * ## Dos causas, un solo chequeo
 *
 * Que el dia no cruce tiene dos explicaciones posibles, y el mensaje distingue
 * cual es imprimiendo `TZ` tal como llego y la zona EFECTIVA:
 *
 *   - la zona elegida no cruza el dia a esta hora, o
 *   - la `TZ` nunca llego al proceso. Desde Git Bash en Windows un valor CON
 *     BARRA no llega: MSYS2 lo trata como una ruta y lo transforma. Desde
 *     PowerShell si llega. Si `TZ` dice una cosa y la efectiva dice otra, el
 *     problema es la shell y no Node.
 */
function verificarZonaHoraria() {
  if (!process.env.E2E_VERIFICAR_ZONA) return;

  const efectiva = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const pedida = process.env.TZ ?? "(sin definir)";

  const ahora = new Date();
  const diaDelProceso = ahora.toLocaleDateString("en-CA");
  const diaArgentino = diaEnArgentina();

  if (diaDelProceso !== diaArgentino) {
    console.log(
      `\nZona verificada: TZ=${pedida} (efectiva ${efectiva}).\n` +
        `  El proceso esta en ${diaDelProceso} y Argentina en ${diaArgentino}: ` +
        "cruza el dia, asi que esta corrida SI prueba independencia de zona.",
    );
    return;
  }

  // La hora argentina decide cual recomendar. Se lee con `timeZone` explicito y
  // no con `getHours()`, que daria la hora del proceso — justo la que no sirve.
  const horaArgentina = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: ZONA,
      hour: "2-digit",
      hour12: false,
    }).format(ahora),
  );

  const sugerida =
    horaArgentina < 8 ? "Pacific/Pago_Pago" : "Pacific/Kiritimati";
  const franja =
    horaArgentina >= 7 && horaArgentina < 8
      ? "A esta hora (entre las 07:00 y las 08:00) sirven las dos."
      : `A esta hora sirve ${sugerida}, y la otra NO.`;

  throw new Error(
    `Pediste verificar la zona horaria (E2E_VERIFICAR_ZONA), pero la zona de esta ` +
      "corrida NO CRUZA EL DIA, asi que no prueba independencia de zona.\n" +
      "Esta corrida habria terminado en verde sin verificar nada, y por eso corta acá.\n\n" +
      `  TZ pedida:      ${pedida}\n` +
      `  zona efectiva:  ${efectiva}\n` +
      `  dia del proceso: ${diaDelProceso}\n` +
      `  dia en Argentina: ${diaArgentino}   (son las ${horaArgentina} h allá)\n\n` +
      (pedida !== "(sin definir)" && !efectiva.includes(pedida.split("/").pop())
        ? "OJO: `TZ` NO LLEGO AL PROCESO —la pedida y la efectiva no coinciden—. " +
          "Desde Git Bash en Windows un valor con barra se transforma (MSYS2 lo " +
          "trata como ruta). Corré esto desde PowerShell.\n\n"
        : "") +
      `Usá una zona que cruce el dia A ESTA HORA. ${franja}\n` +
      "  Pacific/Pago_Pago   (UTC-11)  cruza de 00:00 a 08:00 de Argentina\n" +
      "  Pacific/Kiritimati  (UTC+14)  cruza de las 07:00 en adelante\n\n" +
      "Desde PowerShell:\n" +
      `  $env:E2E_VERIFICAR_ZONA="1"; $env:TZ="${sugerida}"; npx playwright test`,
  );
}

async function esperarAlStack() {
  const limite = Date.now() + 60_000;
  let ultimoFallo = "sin respuesta";

  while (Date.now() < limite) {
    try {
      const respuesta = await fetch(`${BASE_URL}/health`);

      if (respuesta.ok) {
        const cuerpo = await respuesta.json();
        if (cuerpo?.status === "ok") return;
        ultimoFallo = `/health respondio ${JSON.stringify(cuerpo)}`;
      } else {
        ultimoFallo = `/health respondio ${respuesta.status}`;
      }
    } catch (fallo) {
      ultimoFallo = fallo.message;
    }

    await new Promise((seguir) => setTimeout(seguir, 2000));
  }

  throw new Error(
    `El stack no responde en ${BASE_URL}/health despues de 60s (${ultimoFallo}).\n` +
      "Levantalo desde la raiz de este repo con:\n" +
      "  docker compose up --build\n" +
      "y confirma que exista ../Backend/.env con DATABASE_URL.",
  );
}

export default async function globalSetup() {
  // Primero, y a proposito: es el chequeo mas barato y el que invalida la corrida
  // entera. Fallar acá es fallar antes de levantar el stack y antes de tocar la
  // base.
  verificarZonaHoraria();

  console.log("\nEstado de los repos:");
  verificarRamas();

  console.log(`\nEsperando al stack en ${BASE_URL} …`);
  await esperarAlStack();

  const sufijo = crearCorrida();
  console.log(`Stack listo. Sufijo de esta corrida: ${sufijo}\n`);
}
