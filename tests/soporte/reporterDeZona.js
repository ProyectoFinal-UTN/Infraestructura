import { ZONA, diaEnArgentina } from "./kpis.js";

/**
 * Reporter que dice, DESDE ADENTRO del proceso que corre los specs, en que zona
 * horaria esta ese proceso y si su dia difiere del argentino.
 *
 * ## Por que existe
 *
 * En este sistema hay TRES zonas distintas y es facil creer que se verifico una
 * cuando en realidad se toco otra:
 *
 *   1. la del NAVEGADOR, que fija `timezoneId` en playwright.config.js;
 *   2. la de los CONTENEDORES, que `docker-compose.yml` pone en el backend y que
 *      es DEFENSIVA Y NO-OP: Backend y Frontend fijan la zona en el codigo con
 *      `timeZone` explicito y no leen `TZ`;
 *   3. la del PROCESO DE NODE QUE CORRE LOS SPECS, que es la que decide que dia
 *      calculan los helpers del test. En los runners de GitHub Actions es UTC
 *      salvo que el workflow la fije, y el de T-17 la fija en `env.TZ`.
 *
 * La numero 3 es la unica que puede meter un off-by-one en lo ESPERADO, y es la
 * mas facil de dar por verificada sin haberlo hecho. En HU-23 este reporter fue
 * el instrumento que distinguio una verificacion real de una falsa, y por eso
 * esta vez queda commiteado en vez de reescribirse cada HU que toque fechas.
 *
 * ## Dos trampas que este archivo hace visibles
 *
 * - Desde GIT BASH EN WINDOWS, un valor de `TZ` CON BARRA no llega al proceso:
 *   MSYS2 lo trata como una ruta y lo transforma. Desde PowerShell si llega. Si
 *   esto imprime `TZ=(sin definir)` despues de haberla puesto, el problema es
 *   la shell, no Node.
 * - Exportar `TZ` DESPUES de que Node arranco no cambia nada: la zona se
 *   resuelve al iniciar el proceso.
 *
 * ## Como se usa
 *
 * Apagado por defecto, para no agregar ruido a ninguna corrida:
 *
 *   PowerShell:  $env:TZ="Pacific/Kiritimati"; $env:E2E_REPORTAR_ZONA="1"; npx playwright test
 *   Git Bash:    E2E_REPORTAR_ZONA=1 npx playwright test     (sin TZ con barra)
 *
 * LA ZONA QUE SIRVE PARA PROBAR DEPENDE DE LA HORA, porque lo que se busca es
 * que el dia del sistema CRUCE al del calendario argentino:
 *
 *   Pacific/Pago_Pago   (UTC-11)  cruza entre las 00:00 y las 08:00 de Argentina
 *   Pacific/Kiritimati  (UTC+14)  cruza de las 07:00 en adelante
 *
 * Con la zona equivocada para la hora en que se corre, el dia NO cruza, el
 * reporter dice «coinciden» y la corrida da verde sin haber probado nada. Eso es
 * lo que este archivo esta para evitar: si no imprime `DIFIEREN`, la
 * verificacion de independencia de zona no se hizo.
 */
export default class ReporterDeZona {
  onBegin() {
    // `resolvedOptions()` da la zona EFECTIVA del proceso, que es lo que
    // importa: `process.env.TZ` puede estar puesta y no haber llegado (ver la
    // trampa de Git Bash), o estar sin definir y el proceso igual tener una
    // zona, la del sistema operativo.
    const zonaDelProceso = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const ahora = new Date();

    // El dia del proceso, en su propia zona. `en-CA` da "AAAA-MM-DD".
    const diaDelProceso = ahora.toLocaleDateString("en-CA");
    const diaArgentino = diaEnArgentina();

    const difieren = diaDelProceso !== diaArgentino;

    console.log(
      [
        "",
        "  ── Zona del proceso que corre los specs ──────────────────────────",
        `  TZ=${process.env.TZ ?? "(sin definir)"}  efectiva=${zonaDelProceso}`,
        `  offset=${-ahora.getTimezoneOffset() / 60} h  contra ${ZONA}`,
        `  dia del proceso: ${diaDelProceso}   dia en Argentina: ${diaArgentino}`,
        difieren
          ? "  >> DIFIEREN: la corrida esta cruzando el dia. Un helper que use " +
            "`new Date()` pelado va a calcular el dia equivocado y los tests " +
            "que dependan de fechas tienen que seguir pasando igual."
          : "  >> COINCIDEN: esta corrida NO prueba independencia de zona. " +
            "Para probarla hace falta una zona que cruce el dia A ESTA HORA " +
            "(Pago_Pago entre 00:00 y 08:00 de Argentina; Kiritimati de las " +
            "07:00 en adelante).",
        "  ──────────────────────────────────────────────────────────────────",
        "",
      ].join("\n"),
    );
  }
}
