import { expect, test } from "../soporte/fixtures.js";
import { darDeBajaViaApi } from "../soporte/detalleKpis.js";
import { escenarioDeKpis } from "../soporte/kpis.js";
import { PanelDeKpis } from "./soporte/kpis.js";
import { DISPARADORES, DetalleDeKpi } from "./soporte/detalleDeKpi.js";

/**
 * HU-24 — Los disparadores, la paginacion y la ausencia de ruta propia.
 *
 * Va aparte de detalle-kpi.spec.js por tiempo, no por tema: el recorrido de los
 * 14 disparadores son 14 remontes con ida y vuelta al backend, y el test mas
 * lento de HU-23 ya estaba en 38,6 s contra un timeout de 45. Partido en tres
 * archivos, cada test queda holgado en el runner.
 */
test.describe("HU-24 — Disparadores y paginación del detalle", () => {
  /**
   * LOS 14 DISPARADORES, uno por uno.
   *
   * Lo que se afirma no es solo que abra el indicador correcto: es EL SET EXACTO
   * de parametros. `esperarDetalle` compara la query completa, asi que lo que no
   * esta en la tabla es una afirmacion de que NO VIAJA. Las tres ausencias que
   * importan:
   *
   *   - `dias` no viaja con el preset de 30, que es el default del backend;
   *   - `pagina` no viaja en 1;
   *   - `limite` no viaja nunca.
   *
   * Es la misma clase de trampa que «30 dias no manda ningun parametro» de
   * HU-23: un `waitForResponse` que esperara `pagina=1` o `dias=30` no
   * resolveria nunca y el test moriria por timeout sin decir por que.
   *
   * Se corre como un test por disparador y no como un bucle dentro de uno solo
   * para que el reporte diga CUAL falló, y para que ninguno se acerque al techo
   * de tiempo.
   */
  for (const { testId, indicador, params } of DISPARADORES) {
    const query = new URLSearchParams(params).toString();

    test(`«${testId}» abre ${indicador} con ${query || "la URL pelada"}`, async ({
      page,
      api,
    }) => {
      await escenarioDeKpis(api);

      const panel = new PanelDeKpis(page);
      const detalle = new DetalleDeKpi(page);

      await panel.ir();

      // Los contadores pasaron de `<div>` a `<button>`: ahora tienen rol
      // accesible. El `textContent` de `<testid>-valor` no cambio.
      await expect(page.getByTestId(testId)).toBeVisible();

      const cuerpo = await detalle.abrirDesde(testId, indicador, params);

      expect(cuerpo.indicador, "el cuerpo tiene que declarar el indicador pedido").toBe(
        indicador,
      );

      // El alcance es parte del contrato de cada indicador y es lo que decide si
      // el titulo nombra el periodo.
      expect(cuerpo.alcance).toBe(indicador === "stock" ? "actual" : "periodo");
      await expect(detalle.alcance).toHaveAttribute("data-alcance", cuerpo.alcance);

      // La nota del alcance existe SOLO con alcance "actual".
      await expect(detalle.alcanceNota).toHaveCount(indicador === "stock" ? 1 : 0);

      // Los filtros existen SOLO en stock: mandarlos a otro indicador es un 400,
      // asi que la pantalla no los dibuja.
      await expect(detalle.filtros).toHaveCount(indicador === "stock" ? 1 : 0);

      // NO HAY MONTOS, que es el invariante. Con `?? null` porque la FORMA
      // diverge: `rotacion` y `comprasPorProveedor` mandan `montos: null`
      // explicito y `stock` no la manda (queda `undefined`), aunque el docblock
      // del backend dice que "viaja explicitamente en null". Va al reporte.
      expect(cuerpo.total.montos ?? null).toBeNull();
    });
  }

  test("paginar va y vuelve sin perder el recorte, y «volver a la primera» rescata la página pasada del final", async ({
    page,
    api,
  }) => {
    await escenarioDeKpis(api);
    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();

    // La ruta se registra DESPUES del `goto`, no antes, y no es cosmetico: un
    // `page.route` activo hace que Playwright evalue el predicado contra TODOS
    // los pedidos de la pagina —el HTML, cada chunk de JS, los diferidos de
    // Recharts— y eso mete latencia en la carga inicial, que es la parte mas
    // pesada del test. La ruta solo tiene que estar viva antes de los pedidos
    // DEL DETALLE, que salen despues de tocar un contador.
    // `limite=2` para tener dos paginas. Ver `DetalleDeKpi.conLimite`.
    await detalle.conLimite(2);
    const primera = await detalle.abrirDesde("kpi-productos", "stock");

    expect(primera.paginacion.total).toBe(3);
    expect(primera.paginacion.totalPaginas).toBe(2);

    // `kpi-detalle-mostrando` se lee de `paginacion.limite` DE LA RESPUESTA y no
    // del valor pedido: el backend recorta en silencio cualquier limite por
    // encima de 200, y un contador armado con lo pedido mentiria.
    // OJO con el guion: es un EN DASH (–), no un hyphen.
    await expect(detalle.mostrando).toHaveText("Mostrando 1–2 de 3");
    await expect(detalle.paginaActual).toHaveText("Página 1 de 2");
    await expect(detalle.paginaAnterior).toBeDisabled();
    await expect(detalle.filas).toHaveCount(2);

    // --- SIGUIENTE ---
    const segunda = await detalle.siguiente("stock", { pagina: "2" });
    expect(segunda.paginacion.pagina).toBe(2);
    await expect(detalle.mostrando).toHaveText("Mostrando 3–3 de 3");
    await expect(detalle.paginaActual).toHaveText("Página 2 de 2");
    await expect(detalle.paginaSiguiente).toBeDisabled();
    await expect(detalle.filas).toHaveCount(1);

    // --- ANTERIOR ---
    // Vuelve a la 1, y la 1 no manda `pagina`: es el default del backend.
    await detalle.anterior("stock", {});
    await expect(detalle.paginaActual).toHaveText("Página 1 de 2");
    await expect(detalle.mostrando).toHaveText("Mostrando 1–2 de 3");
  });

  test("si borran filas mientras paginás, la página vacía se distingue del vacío total", async ({
    page,
    api,
  }) => {
    const { arroz } = await escenarioDeKpis(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);
    await panel.ir();

    // La ruta se registra DESPUES del `goto`, no antes, y no es cosmetico: un
    // `page.route` activo hace que Playwright evalue el predicado contra TODOS
    // los pedidos de la pagina —el HTML, cada chunk de JS, los diferidos de
    // Recharts— y eso mete latencia en la carga inicial, que es la parte mas
    // pesada del test. La ruta solo tiene que estar viva antes de los pedidos
    // DEL DETALLE, que salen despues de tocar un contador.
    await detalle.conLimite(2);
    const primera = await detalle.abrirDesde("kpi-productos", "stock");

    expect(primera.paginacion.total).toBe(3);
    expect(primera.paginacion.totalPaginas).toBe(2);

    // Se da de baja un producto CON LA PANTALLA YA ABIERTA. Es el camino real a
    // este estado: alguien borra filas —en otra pestaña, en otra sucursal—
    // mientras vos tenés el detalle abierto, y el boton «Siguiente» sigue
    // habilitado porque se dibujo con la paginacion vieja (totalPaginas 2).
    //
    // NO se fuerza la pagina con `page.route`, y conviene decir por que: el
    // componente compara `respuesta.paginacion.pagina` contra la que PIDIO y
    // tira un error si no coinciden (es su cinturon capa 3). Una pagina
    // inyectada en la URL cae en `kpi-detalle-error`, no en la pagina vacia, asi
    // que ese atajo probaria el cartel equivocado.
    await darDeBajaViaApi(api, arroz.id);

    const cuerpo = await detalle.siguiente("stock", { pagina: "2" });

    // Quedan 2 filas y el `offset` de la pagina 2 ya las paso: hay filas en
    // total, pero ninguna acá.
    expect(cuerpo.paginacion.total).toBe(2);
    expect(cuerpo.paginacion.totalPaginas).toBe(1);
    expect(cuerpo.items).toEqual([]);
    expect(cuerpo.paginacion.pagina, "la respuesta es de la página que se pidió").toBe(2);

    // Son DOS carteles distintos y el test afirma el que espera Y LA AUSENCIA
    // DEL HERMANO: acá hay filas en total, solo que no en esta pagina.
    await expect(detalle.paginaVacia).toBeVisible();
    await expect(detalle.vacio).toHaveCount(0);

    // Ninguno de los dos lleva alert: los dos son 200. Y no es un error: el
    // cinturon del componente no se disparo, porque la pagina que volvio es la
    // que se pidio.
    await expect(detalle.error).toHaveCount(0);
    await expect(detalle.contenedor.getByRole("alert")).toHaveCount(0);

    // Y desde ahi se sale: el boton de rescate vuelve a la primera, que es la
    // unica salida porque «Anterior» tambien quedo con la paginacion vieja.
    await expect(detalle.volverPrimera).toBeVisible();
    const rescatada = await detalle.primera("stock", {});
    expect(rescatada.paginacion.pagina).toBe(1);
    await expect(detalle.filas).toHaveCount(2);
    await expect(detalle.paginaVacia).toHaveCount(0);
  });

  test("con 0 filas no se dibuja la paginación: `totalPaginas` es 0, no 1", async ({
    page,
  }) => {
    // SIN SEMBRAR NADA, a proposito: el fixture `comercio` da un comercio nuevo
    // y vacio, que es el camino mas corto y mas firme a un recorte de 0 filas.
    //
    // Se descarto llegar por un periodo sin datos: eso ademas arrastra el
    // selector, el rango y los instantes ISO con offset, y un desajuste de un
    // caracter en esos strings hace fallar el test por el motivo equivocado.
    // Acá lo que se prueba es la paginacion con cero filas, nada mas.
    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();

    // Las tarjetas se dibujan igual con 0 productos —el vacio viene despues, en
    // el lugar de la barra—, asi que el disparador existe y se puede tocar.
    await expect(panel.valor("kpi-productos")).toHaveText("0");

    const cuerpo = await detalle.abrirDesde("kpi-productos", "stock");

    expect(cuerpo.paginacion.total).toBe(0);
    expect(
      cuerpo.paginacion.totalPaginas,
      "con 0 filas `totalPaginas` es 0, no 1",
    ).toBe(0);

    // El bloque entero no esta en el DOM, asi que no puede decir «Página 1 de 0».
    await expect(detalle.paginacion).toHaveCount(0);
    await expect(detalle.paginaActual).toHaveCount(0);
    await expect(detalle.mostrando).toHaveCount(0);
    await expect(detalle.contenedor).not.toContainText("Página 1 de 0");

    // `vacio` y no `pagina-vacia`: no hay nada en absoluto. Y sin alert: fue un
    // 200, no falló nada.
    await expect(detalle.vacio).toBeVisible();
    await expect(detalle.paginaVacia).toHaveCount(0);
    await expect(detalle.error).toHaveCount(0);
    await expect(detalle.contenedor.getByRole("alert")).toHaveCount(0);

    // Y la tabla tampoco: no hay un encabezado huerfano sobre cero filas.
    await expect(detalle.tabla).toHaveCount(0);
    await expect(detalle.filas).toHaveCount(0);
  });

  test("«volver al dashboard» cierra el detalle y deja el panel montado", async ({
    page,
    api,
  }) => {
    await escenarioDeKpis(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();
    await detalle.abrirDesde("kpi-ventas", "rotacion");

    await detalle.volver.click();

    await expect(detalle.contenedor).toHaveCount(0);
    // El panel queda montado y conserva su periodo: es la razon por la que el
    // detalle es una seccion hermana y no una ruta.
    await expect(panel.contenedor).toBeVisible();
    await expect(panel.valor("kpi-ventas")).toBeVisible();
  });

  test("NO hay ruta propia para el detalle: `/kpis/stock` no lo monta", async ({
    page,
    api,
  }) => {
    await escenarioDeKpis(api);

    // El caso "se llega por URL directa" NO EXISTE, y esto lo deja afirmado en
    // vez de anotado: no hay ruta propia ni periodo en la URL. El detalle es una
    // `<section>` dentro de "/" y solo se abre tocando un contador.
    await page.goto("/kpis/stock");

    const detalle = new DetalleDeKpi(page);
    const panel = new PanelDeKpis(page);

    // Lo que NO pasa: el detalle no se monta, ni con indicador en la ruta.
    await expect(detalle.contenedor).toHaveCount(0);
    await expect(detalle.tabla).toHaveCount(0);

    // Y lo que SI pasa, que no es lo que uno supondria: el SPA no da un 404,
    // cae al DASHBOARD. O sea que un enlace a `/kpis/stock` no explota, pero
    // tampoco lleva a ninguna parte util: deja al usuario en "/" con el panel y
    // sin el drill-down que el enlace prometia.
    //
    // La consecuencia practica es que el detalle no se puede compartir por
    // enlace ni recuperar con un refresh. Esta en el documento de deuda, junto
    // con la decision de HU-23 de no meter el periodo en la URL.
    await panel.esperarCarga();
    await expect(panel.contenedor).toHaveCount(1);
  });
});
