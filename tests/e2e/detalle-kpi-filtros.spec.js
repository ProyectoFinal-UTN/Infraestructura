import { expect, test } from "../soporte/fixtures.js";
import { abrirComo, sumarMiembro } from "../soporte/equipo.js";
import { escenarioDeUbicaciones, vecinoConStock } from "../soporte/detalleKpis.js";
import {
  TOPE_RANGO_DIAS,
  diaEnArgentina,
  escenarioDeKpis,
  pedirKpis,
  rangoDePeriodo,
  sumarDias,
} from "../soporte/kpis.js";
import { PanelDeKpis } from "./soporte/kpis.js";
import { DetalleDeKpi, comoTexto } from "./soporte/detalleDeKpi.js";

/**
 * HU-24 — Los filtros del detalle de stock, el aislamiento y los permisos.
 *
 * Los filtros existen SOLO en `stock`: mandarlos a otro indicador es un 400,
 * porque aceptar un filtro y despues ignorarlo es peor que no aceptarlo.
 */
test.describe("HU-24 — Filtros, aislamiento y permisos del detalle", () => {
  test("elegir una ubicación deshabilita los otros filtros y esconde la columna «Mínimo»", async ({
    page,
    api,
  }) => {
    const { deposito, esperado, producto } = await escenarioDeUbicaciones(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();
    await detalle.abrirDesde("kpi-productos", "stock");

    // Antes de filtrar: los botones de estado responden y la columna «Mínimo»
    // esta. Es la contraprueba de lo que viene: sin esto, un test que afirme
    // "esta deshabilitado" pasaria igual si el boton nunca hubiera existido.
    await expect(detalle.botonEstado("todos")).toBeEnabled();
    await expect(detalle.sinVentas).toBeEnabled();
    await expect(detalle.tabla.getByRole("columnheader", { name: "Mínimo" })).toHaveCount(1);
    await expect(detalle.umbralGlobal).toHaveCount(0);

    // --- EL EJE DE UBICACION ES EXCLUYENTE ---
    const cuerpo = await detalle.elegirUbicacion(deposito.id, {
      ubicacionId: deposito.id,
    });

    // No existe forma de combinar `estado` + `ubicacionId`: elegir una ubicacion
    // LIMPIA `estado` y `sinVentas` y deshabilita sus botones. Por eso no se
    // busca un cartel de «no reconcilia» para esa combinacion: no se construyo
    // porque es inalcanzable.
    await expect(detalle.botonEstado("todos")).toBeDisabled();
    await expect(detalle.botonEstado("sin-stock")).toBeDisabled();
    await expect(detalle.botonEstado("bajo-umbral")).toBeDisabled();
    await expect(detalle.botonEstado("normal")).toBeDisabled();
    await expect(detalle.sinVentas).toBeDisabled();

    // Y ninguno queda marcado como aplicado: `aria-pressed` es false en todos,
    // incluido «Todos», porque el recorte ya no es por estado.
    for (const sufijo of ["todos", "sin-stock", "bajo-umbral", "normal"]) {
      await expect(detalle.botonEstado(sufijo)).toHaveAttribute("aria-pressed", "false");
    }
    await expect(detalle.sinVentas).toHaveAttribute("aria-pressed", "false");

    // --- LA COLUMNA «MINIMO» DESAPARECE DEL DOM ---
    // Es intencional: el umbral es del PRODUCTO y no del estante. Acá se ve la
    // el producto con 5 unidades en el deposito y estado «Bien», que es el
    // estado de sus 30 unidades TOTALES contra un minimo de 5. Mostrar «5 de un
    // mínimo de 5» al lado de «Bien» parece una contradiccion y no lo es.
    await expect(detalle.tabla.getByRole("columnheader", { name: "Mínimo" })).toHaveCount(0);
    await expect(detalle.umbralGlobal).toBeVisible();

    // Los totales de la ubicacion, que solo existen con el filtro puesto.
    expect(cuerpo.total.ubicacion).not.toBeNull();
    expect(cuerpo.total.ubicacion.nombre).toBe(deposito.nombre);
    await expect(detalle.total("ubicacion-unidades")).toHaveText(
      comoTexto(esperado.deposito.unidades),
    );
    await expect(detalle.total("ubicacion-productos")).toHaveText(
      comoTexto(esperado.deposito.productos),
    );

    // El deposito tiene UN producto: el que se transfirio. Y la fila es la
    // suya, no la de cualquiera.
    await expect(detalle.filas).toHaveCount(1);
    await expect(detalle.fila(producto.id)).toHaveCount(1);
    await expect(detalle.contenedor.getByRole("alert")).toHaveCount(0);
  });

  test("`estado` y `sinVentas` SÍ se combinan, y entonces el número del panel deja de valer", async ({
    page,
    api,
  }) => {
    await escenarioDeKpis(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();

    // Se abre por un cubo, asi que el panel sembro `estado` y mando su numero
    // como `esperado`: la pantalla lo confirma con `kpi-detalle-coincide`.
    await detalle.abrirDesde("kpi-sin-stock", "stock", { estado: "sinStock" });
    await expect(detalle.coincide).toBeVisible();

    // Ahora se suma el segundo eje. `estado` y `sinVentas` son ORTOGONALES, no
    // cuatro cubos: un producto puede ser `normal` y ademas no haber vendido
    // nada en el periodo. Los dos viajan juntos.
    const cuerpo = await detalle.filtrar(detalle.sinVentas, {
      estado: "sinStock",
      sinVentas: "true",
    });

    await expect(detalle.sinVentas).toHaveAttribute("aria-pressed", "true");
    await expect(detalle.botonEstado("sin-stock")).toHaveAttribute("aria-pressed", "true");

    // NO EXISTE `kpi-detalle-recorte-combinado`. El brief de esta HU lo daba por
    // hecho y en el Frontend no esta: se decidio NO construirlo, y el motivo
    // esta escrito en `Totales` (DetalleDeKpi.jsx:644-646) — con dos filtros el
    // recorte es mas angosto que CUALQUIER numero del panel, asi que dibujar un
    // "de N" tomado del panel mentiria.
    //
    // Lo que si es observable, y es lo que se prueba acá, es la consecuencia: el
    // `esperado` que mando el panel se invalida al cambiar un filtro, asi que el
    // aviso de coincidencia DESAPARECE. Sin esto, abrir «Sin ventas» con 30 dias
    // y pasar a 7 hacia aparecer un desfasaje falso.
    await expect(detalle.coincide).toHaveCount(0);
    await expect(page.getByTestId("kpi-detalle-recorte-combinado")).toHaveCount(0);

    // Y el numero del recorte sigue a la vista, que es la informacion que
    // reemplaza al cartel: es `paginacion.total`, no un total del panel.
    await expect(detalle.filasValor).toHaveText(comoTexto(cuerpo.paginacion.total));
    expect(cuerpo.paginacion.total).toBeLessThanOrEqual(cuerpo.total.sinStock);
  });

  test("una ubicación de otro comercio da 200 vacío, no un 403", async ({
    page,
    api,
    playwright,
  }) => {
    const { deposito } = await escenarioDeUbicaciones(api);
    const vecino = await vecinoConStock(playwright);

    try {
      // ---------------------------------------------------------------------
      // 1. EL BACKEND, por la API. Es la mitad que SÍ se puede ejercitar.
      // ---------------------------------------------------------------------
      const ajena = await api.get(
        `/api/kpis/stock/detalle?ubicacionId=${vecino.ubicacion.id}`,
      );

      // 200 Y NO 403, a proposito: un 403 confirmaria que esa ubicacion existe.
      // El filtro por `comercio_id` la deja fuera y el resultado es
      // indistinguible del de un id inventado, que es la respuesta correcta.
      // Esto cuenta ademas como prueba de aislamiento: el id es real y de otro
      // comercio, no un UUID al azar.
      expect(
        ajena.status(),
        "una ubicación ajena no se niega: se ignora, para no confirmar que existe",
      ).toBe(200);

      const cuerpo = await ajena.json();
      expect(cuerpo.items).toEqual([]);
      expect(cuerpo.paginacion.total).toBe(0);
      // Los TRES estados de `total.ubicacion`: AUSENTE sin filtro, el objeto con
      // una propia, y `null` con una ajena. Un chequeo de truthiness aplastaria
      // los tres a dos y perderia justo este.
      expect(cuerpo.total.ubicacion).toBeNull();
      expect(JSON.stringify(cuerpo)).not.toContain(vecino.producto.nombre);

      // Y el contraste, para que el `null` de arriba signifique algo: la misma
      // consulta con una ubicacion PROPIA trae el objeto.
      const propia = await api.get(
        `/api/kpis/stock/detalle?ubicacionId=${deposito.id}`,
      );
      expect(propia.status()).toBe(200);
      expect((await propia.json()).total.ubicacion).not.toBeNull();

      // ---------------------------------------------------------------------
      // 2. LA PANTALLA. El cartel `kpi-detalle-ubicacion-ajena` es
      //    INALCANZABLE POR LA UI, y por eso se prueba otra cosa.
      // ---------------------------------------------------------------------
      // El `<select>` se llena con `panel?.porUbicacion`, o sea con las
      // ubicaciones que vinieron en el propio `GET /api/kpis` del comercio: no
      // hay forma de elegir una ajena. Inyectar el id con `page.route` NO sirve
      // para llegar al cartel —se probo—: el componente decide con
      // `filtros.ubicacionId`, que es su estado, asi que un id que viaja en la
      // URL sin pasar por el `<select>` da el vacio comun y no el cartel.
      //
      // Forzarlo metiendo un `<option>` falso en el DOM probaria el render del
      // cartel contra un DOM que el producto no construye, que es exactamente lo
      // que ya cubren los tests del Frontend con el service mockeado. Asi que
      // acá se prueba LA CONSECUENCIA OBSERVABLE: que la lista no ofrezca
      // ninguna ubicacion ajena. Va al documento de deuda.
      const panel = new PanelDeKpis(page);
      const detalle = new DetalleDeKpi(page);

      await panel.ir();
      await detalle.abrirDesde("kpi-productos", "stock");

      const valores = await detalle.ubicacion
        .locator("option")
        .evaluateAll((opciones) => opciones.map((una) => una.value));

      expect(
        valores,
        "el selector no puede ofrecer una ubicación de otro comercio",
      ).not.toContain(vecino.ubicacion.id);
      // Y ofrece las propias, para que el `not.toContain` no pase por estar vacío.
      expect(valores).toContain(deposito.id);
      await expect(detalle.ubicacionAjena).toHaveCount(0);
    } finally {
      await vecino.api.dispose();
    }
  });

  test("los datos del otro comercio no aparecen en ninguno de los tres indicadores", async ({
    page,
    api,
    playwright,
  }) => {
    const propio = await escenarioDeKpis(api);
    const vecino = await vecinoConStock(playwright);

    try {
      const panel = new PanelDeKpis(page);
      const detalle = new DetalleDeKpi(page);

      await panel.ir();

      // Los tres indicadores, cada uno por su disparador. El aislamiento se
      // afirma de las dos formas que pueden fallar distinto: por los NUMEROS
      // (que no sumen lo del vecino) y por el CONTENIDO (que su producto no
      // aparezca en ninguna fila).
      const recorrido = [
        { testId: "kpi-productos", indicador: "stock", esperado: propio.esperado.stock.productos },
        { testId: "kpi-ventas", indicador: "rotacion", esperado: propio.esperado.rotacion.ventas },
        {
          testId: "kpi-compras",
          indicador: "comprasPorProveedor",
          esperado: propio.esperado.compras.compras,
        },
      ];

      for (const { testId, indicador, esperado } of recorrido) {
        const cuerpo = await detalle.abrirDesde(testId, indicador);

        // El vecino tiene 1 producto, 1 venta de 7 unidades y 1 compra (el alta
        // con stock inicial): si se filtrara, cualquiera de estos numeros se
        // pasaria de largo.
        const campo = indicador === "stock" ? "productos" : indicador === "rotacion" ? "ventas" : "compras";
        expect(
          cuerpo.total[campo],
          `«${testId}»: el total no puede incluir nada del otro comercio`,
        ).toBe(esperado);

        await expect(detalle.contenedor).not.toContainText(vecino.producto.nombre);
      }
    } finally {
      await vecino.api.dispose();
    }
  });

  test("el empleado no monta la sección de KPIs, así que no tiene ningún disparador", async ({
    browser,
    playwright,
    api,
  }) => {
    await escenarioDeKpis(api);

    // El rol MENOS privilegiado. El permiso es recurso + accion —
    // `puede("kpi", "read")` con dos argumentos— y lo tienen propietario y
    // gerente; el empleado no.
    const empleado = await sumarMiembro(playwright, api, { rol: "empleado" });
    const comoEmpleado = await abrirComo(browser, empleado.storageState);

    try {
      const pedidos = [];
      comoEmpleado.page.on("request", (pedido) => {
        if (pedido.url().includes("/api/kpis")) pedidos.push(pedido.url());
      });

      await comoEmpleado.page.goto("/");

      // Inicio carga: se ve su panel de alertas, que si tiene. Asi se distingue
      // "no monta los KPIs" de "la pagina no cargo".
      await expect(comoEmpleado.page.getByTestId("alertas")).toHaveAttribute(
        "aria-busy",
        "false",
        { timeout: 25_000 },
      );

      // La seccion NO SE MONTA: no hay `kpis` en el DOM, no es que este vacio.
      await expect(comoEmpleado.page.getByTestId("kpis")).toHaveCount(0);

      // Y por lo tanto no hay disparadores ni detalle. Sin nodo que tocar, el
      // drill-down es inalcanzable: no hace falta un chequeo de permiso propio.
      for (const testId of ["kpi-productos", "kpi-ventas", "kpi-compras", "kpi-sin-ventas"]) {
        await expect(comoEmpleado.page.getByTestId(testId)).toHaveCount(0);
      }
      await expect(comoEmpleado.page.getByTestId("kpi-detalle")).toHaveCount(0);

      // Ni un pedido: ni al panel ni al detalle. Un 403 por cada carga seria
      // ruido en los logs y una pista de que la seccion se monta y falla.
      expect(pedidos, "el empleado no tiene que disparar ningún pedido a /api/kpis").toEqual([]);
    } finally {
      await comoEmpleado.context.close();
    }
  });

  test("el 400 del período dice LO MISMO, carácter por carácter, que el del panel", async ({
    page,
    api,
  }) => {
    await escenarioDeKpis(api);

    // Un rango de mas de 366 dias. El CLIENTE lo para antes de pedir nada
    // (HU-23 ya lo cubre por la pantalla), asi que por la UI este 400 es
    // INALCANZABLE: el criterio queda partido y hay que entrar por los dos
    // lados. Acá se reescribe el pedido del detalle para que el rango llegue al
    // backend, que es la unica forma de ver su 400 de verdad.
    const hasta = diaEnArgentina();
    const desde = sumarDias(hasta, -(TOPE_RANGO_DIAS + 5));
    const rango = rangoDePeriodo(desde, hasta);

    await page.route(
      (url) => url.pathname === "/api/kpis/stock/detalle",
      async (ruta) => {
        const url = new URL(ruta.request().url());
        url.searchParams.set("desde", rango.desde);
        url.searchParams.set("hasta", rango.hasta);
        await ruta.continue({ url: url.toString() });
      },
    );

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);
    await panel.ir();

    const respuesta = detalle.esperarDetalle("stock", rango);
    await page.getByTestId("kpi-productos").click();
    const recibida = await respuesta;
    await detalle.esperarCarga();

    expect(recibida.status()).toBe(400);
    const delDetalle = (await recibida.json()).error;

    // El MISMO rango contra `GET /api/kpis`. Los dos endpoints llaman al mismo
    // `validarParametrosKpis`, y el Frontend lo verifico POR CODIGO; lo que
    // nunca se hizo es comparar los strings contra dos respuestas reales. Un
    // validador duplicado que divergiera en una coma pasaria esa revision y
    // caeria acá.
    const delPanel = await pedirKpis(api, `?${new URLSearchParams(rango)}`);
    expect(delPanel.status()).toBe(400);

    expect(
      delDetalle,
      "los dos endpoints comparten el validador: el mensaje tiene que ser idéntico",
    ).toBe((await delPanel.json()).error);

    // Y es el mensaje del backend TAL CUAL, sin reescribir: lo que se ve en
    // pantalla es el string que vino.
    await expect(detalle.periodoError).toHaveText(delDetalle);
    expect(delDetalle).toContain(String(TOPE_RANGO_DIAS));

    // `periodo-error` y NO `error`: son dos carteles distintos. Este lleva alert
    // y NO lleva boton de reintentar — reintentar el mismo rango invalido daria
    // el mismo 400.
    await expect(detalle.periodoError).toBeVisible();
    await expect(detalle.error).toHaveCount(0);
    await expect(detalle.contenedor.getByRole("alert")).toHaveCount(1);
    await expect(detalle.contenedor.getByRole("button", { name: /reintentar/i })).toHaveCount(0);
  });
});
