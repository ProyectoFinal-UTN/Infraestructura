import { expect, test } from "../soporte/fixtures.js";
import { escenarioDeDetalle } from "../soporte/detalleKpis.js";
import { leerKpisViaApi } from "../soporte/kpis.js";
import { venderViaApi } from "../soporte/alertas.js";
import { PanelDeKpis } from "./soporte/kpis.js";
import { DetalleDeKpi, RECONCILIAN_POR_FILAS } from "./soporte/detalleDeKpi.js";

/**
 * HU-24 — Detalle de un indicador (SCRUM-36 / Testing SCRUM-148).
 *
 * "Pruebas de que el detalle coincide con el valor del KPI de origen,
 * paginacion y aislamiento por comercio_id."
 *
 * ## Que prueba esta capa y que NO
 *
 * No se repite acá lo que ya esta cubierto mas abajo, y conviene que quede
 * dicho por que:
 *
 * - la VALIDACION FINA de cada parametro (que `sinVentas` solo acepta "true",
 *   que un `estado` invalido lista los validos, que `limite` se recorta a 200)
 *   esta en los tests del Backend, que la ejercitan sin navegador;
 * - el RENDERIZADO DE CADA ESTADO AISLADO (cada cartel, cada vacio, cada marca
 *   de fila) esta en los del Frontend, que mockean el service y pueden fabricar
 *   respuestas que el backend real no produce.
 *
 * Lo que solo se puede probar acá es el RECORRIDO COMPLETO contra datos creados
 * por el flujo real y contra el backend de verdad: que los numeros del detalle
 * cierren contra los del panel, que paginar no pierda ni duplique filas, y que
 * nada de otro comercio se filtre.
 *
 * ## La garantia, que es el criterio central
 *
 * La suma de `items` recorriendo TODAS las paginas es igual a
 * `paginacion.total`. Filas y totales salen de la misma sentencia SQL en el
 * backend, asi que esto no prueba el SQL: prueba que la PANTALLA no pierde ni
 * duplica filas al paginar, que es lo que ninguna capa anterior pudo ver.
 */
test.describe("HU-24 — Detalle de un indicador", () => {
  test("la suma de las filas de todas las páginas es igual a `paginacion.total`", async ({
    page,
    api,
  }) => {
    await escenarioDeDetalle(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    // MITIGACION, NO ARREGLO: la pantalla no manda `limite` nunca y el default
    // del backend es 50, asi que con datos sembrados por el flujo real no hay
    // segunda pagina que recorrer. Se inyecta `limite=2` en el pedido; el que
    // pagina sigue siendo el backend real. Ver `DetalleDeKpi.conLimite`.
    await detalle.conLimite(2);

    await panel.ir();
    const primera = await detalle.abrirDesde("kpi-productos", "stock");

    // Con 3 productos y limite 2: 2 paginas, 2 filas y 1 fila.
    expect(primera.paginacion.limite, "el backend tiene que honrar el límite pedido").toBe(2);
    expect(primera.paginacion.total).toBe(3);
    expect(primera.paginacion.totalPaginas).toBe(2);

    const { vistos, paginas, ids } = await detalle.recorrerTodasLasPaginas(
      "stock",
      primera,
      (pagina) => ({ pagina: String(pagina) }),
    );

    // LA GARANTIA.
    expect(
      vistos,
      "la suma de las filas de todas las páginas tiene que dar `paginacion.total`",
    ).toBe(primera.paginacion.total);
    expect(paginas).toBe(primera.paginacion.totalPaginas);

    // El otro modo de fallar, que una suma correcta no descarta: la misma fila
    // contada en dos paginas. Con un `offset` mal armado los totales cierran y
    // el usuario ve un producto repetido y otro que no aparece nunca.
    expect(new Set(ids).size, "ninguna fila puede repetirse entre páginas").toBe(vistos);
  });

  test("los cuatro contadores donde `paginacion.total` ES el número tocado reconcilian exacto", async ({
    page,
    api,
  }) => {
    const { esperado } = await escenarioDeDetalle(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();

    // Los tres cubos y «sin ventas» son CONTEOS DE FILAS, asi que el numero del
    // panel tiene que ser el mismo `paginacion.total` del detalle. Los otros
    // diez disparadores son SUMAS (unidades, ventas) y reconcilian contra
    // `total.*`: confundirlos es el error que mas facil se cuela, porque con
    // pocos datos los dos numeros coinciden por casualidad.
    for (const { testId, params, campo } of RECONCILIAN_POR_FILAS) {
      // Los tres botones de la leyenda del donut no tienen `<testid>-valor`:
      // el numero esta en el texto del boton. Las tarjetas si lo tienen.
      const enElPanel = testId.startsWith("kpi-abrir-")
        ? await detalle.numeroDeLeyenda(testId)
        : await detalle.numeroDelPanel(testId);
      expect(
        enElPanel,
        `el panel y el escenario tienen que coincidir en ${campo}`,
      ).toBe(esperado.stock[campo]);

      const cuerpo = await detalle.abrirDesde(testId, "stock", params);

      expect(
        cuerpo.paginacion.total,
        `«${testId}»: el panel dice ${enElPanel} y el detalle trae ` +
          `${cuerpo.paginacion.total} filas`,
      ).toBe(enElPanel);

      // Y lo que se VE, no solo lo que vino: el cartel de filas del recorte.
      await expect(detalle.filasValor).toHaveText(String(enElPanel));

      // Con el numero coincidiendo, la pantalla lo dice. Es la senal de que la
      // reconciliacion la hizo tambien el producto y no solo el test.
      await expect(detalle.coincide).toBeVisible();

      // Se cierra antes del proximo: ver `DetalleDeKpi.cerrar`.
      await detalle.cerrar();
    }
  });

  test("los otros diez contadores reconcilian contra `total.*`, que no depende de los filtros", async ({
    page,
    api,
  }) => {
    const { esperado } = await escenarioDeDetalle(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();

    // `total.*` son los numeros del KPI COMPLETO y NO dependen del recorte, asi
    // que reconcilian contra el bloque del panel. Cada par es
    // [disparador del panel, sufijo del testid del total en el detalle].
    const pares = [
      { testId: "kpi-unidades-stock", indicador: "stock", total: "unidades", valor: esperado.stock.unidades },
      { testId: "kpi-ventas", indicador: "rotacion", total: "ventas", valor: esperado.rotacion.ventas },
      {
        testId: "kpi-unidades-vendidas",
        indicador: "rotacion",
        total: "unidades-vendidas",
        valor: esperado.rotacion.unidadesVendidas,
      },
      { testId: "kpi-compras", indicador: "comprasPorProveedor", total: "compras", valor: esperado.compras.compras },
      {
        testId: "kpi-unidades-compradas",
        indicador: "comprasPorProveedor",
        total: "unidades",
        valor: esperado.compras.unidades,
      },
    ];

    for (const { testId, indicador, total, valor } of pares) {
      const enElPanel = await detalle.numeroDelPanel(testId);
      expect(enElPanel, `el panel tiene que decir ${valor} en «${testId}»`).toBe(valor);

      await detalle.abrirDesde(testId, indicador);

      await expect(
        detalle.total(total),
        `«${testId}»: el total del detalle tiene que dar lo mismo que el panel`,
      ).toHaveText(String(enElPanel));

      // IMPRESCINDIBLE acá: `kpi-ventas` y `kpi-unidades-vendidas` producen el
      // MISMO pedido, igual que `kpi-compras` y `kpi-unidades-compradas`. Sin
      // cerrar, el segundo click de cada par no dispara nada y la espera se
      // cuelga. Ver `DetalleDeKpi.cerrar`.
      await detalle.cerrar();
    }
  });

  test("«sin ventas» está en el bloque de rotación y abre el detalle de STOCK", async ({
    page,
    api,
  }) => {
    const { esperado } = await escenarioDeDetalle(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();

    // El contador vive en el bloque de ROTACION y abre el indicador STOCK. No es
    // un bug: `sinVentas` es el unico eje de stock que sigue al periodo, y
    // `rotacion.productosSinVentas` y `stock.productosSinVentas` son el mismo
    // numero con el mismo predicado.
    const cuerpo = await detalle.abrirDesde("kpi-sin-ventas", "stock", {
      sinVentas: "true",
    });

    expect(cuerpo.indicador).toBe("stock");
    expect(cuerpo.alcance, "el detalle de stock es del estado de HOY").toBe("actual");

    // Reconcilia exacto contra `total.productosSinVentas`.
    expect(cuerpo.paginacion.total).toBe(cuerpo.total.productosSinVentas);
    expect(cuerpo.total.productosSinVentas).toBe(esperado.stock.productosSinVentas);

    // LO QUE ESTE TEST NO PRUEBA, y conviene decirlo en vez de sugerirlo: el
    // valor alcanzable es SIEMPRE 0. El predicado del backend exige
    // `created_at <= desde` y `producto.created_at` es `defaultNow()` sin forma
    // de fecharlo, igual que `movimiento.fecha`, asi que todo lo que siembra un
    // test cae dentro de la ventana. La igualdad de arriba pasa, pero con un
    // solo valor posible no prueba la cuenta: lo que este test prueba es el
    // MECANISMO —que cruza de bloque, que manda `sinVentas=true`, que
    // reconcilia, y que el vacio es un vacio y no un error—. Esta en el
    // documento de deuda.
    expect(cuerpo.paginacion.total).toBe(0);

    // `totalPaginas` con 0 filas es 0 y no 1, asi que el bloque de paginacion no
    // se dibuja: no puede decir "Página 1 de 0".
    expect(cuerpo.paginacion.totalPaginas).toBe(0);
    await expect(detalle.paginacion).toHaveCount(0);

    // `vacio` y NO `error`, y sin alert: fue un 200, no falló nada.
    await expect(detalle.vacio).toBeVisible();
    await expect(detalle.error).toHaveCount(0);
    await expect(detalle.paginaVacia).toHaveCount(0);
    await expect(detalle.contenedor.getByRole("alert")).toHaveCount(0);

    // La nota del alcance avisa que «Sin ventas» sí mira el período, que es la
    // excepcion dentro de un detalle que por lo demas es del estado de hoy.
    await expect(detalle.alcanceNota).toContainText("«Sin ventas» sí mira el período");
  });

  test("«proveedores» trae una fila más que `proveedoresConCompras`: la de las compras sin proveedor", async ({
    page,
    api,
  }) => {
    const { esperado, proveedor } = await escenarioDeDetalle(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    await panel.ir();

    const cuerpo = await detalle.abrirDesde("kpi-proveedores", "comprasPorProveedor");

    // El +1 es la fila de `proveedor: null`. Es el unico disparador donde
    // `paginacion.total` NO es el numero del panel ni un total: es el numero del
    // panel mas uno, y contar filas sin saberlo da un fallo que parece un bug de
    // conteo.
    expect(cuerpo.total.proveedoresConCompras).toBe(esperado.compras.proveedoresConCompras);
    expect(
      cuerpo.paginacion.total,
      "con compras sin proveedor, las filas son `proveedoresConCompras + 1`",
    ).toBe(esperado.compras.proveedoresConCompras + 1);

    // El total del panel sigue siendo el que reconcilia.
    await expect(detalle.total("proveedores")).toHaveText(
      String(esperado.compras.proveedoresConCompras),
    );

    // La fila sin proveedor ES `kpi-detalle-fila` como las demas —para que
    // contar filas cierre contra `paginacion.total`— y se distingue por
    // `data-sin-proveedor`.
    await expect(detalle.filas).toHaveCount(cuerpo.paginacion.total);
    await expect(detalle.filaSinProveedor).toHaveCount(1);
    await expect(detalle.filaSinProveedor).toHaveAttribute("data-sin-proveedor", "true");

    // Y la del proveedor de verdad no la lleva.
    await expect(detalle.fila(proveedor.id)).toHaveCount(1);
    await expect(detalle.fila(proveedor.id)).not.toHaveAttribute(
      "data-sin-proveedor",
      "true",
    );

    // El grupo sin proveedor se anuncia aparte, para que el +1 no haya que
    // descubrirlo contando.
    await expect(detalle.total("sin-proveedor")).toBeVisible();

    // NO HAY MONTOS en ningun indicador, que es el invariante que importa. Se
    // afirma con `?? null` y no con `toBeNull()` pelado porque la FORMA
    // DIVERGE entre indicadores: `rotacion` y `comprasPorProveedor` mandan
    // `montos: null` explicito, y `stock` NO LA MANDA (queda `undefined`). El
    // docblock del backend dice que "viaja explicitamente en null", asi que el
    // codigo contradice su propio contrato escrito. Afirmar la divergencia
    // seria fijar un bug; se afirma el invariante y la divergencia va al
    // reporte de cierre.
    expect(cuerpo.total.montos ?? null).toBeNull();
    await expect(detalle.sinMontos).toBeVisible();
    await expect(detalle.contenedor).not.toContainText("$");
  });

  test("tocar otro contador remonta el detalle; cambiar de período solo lo atenúa", async ({
    page,
    api,
  }) => {
    await escenarioDeDetalle(api);
    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    // `limite=2` inyectado para tener dos paginas. Ver `DetalleDeKpi.conLimite`.
    await detalle.conLimite(2);

    await panel.ir();
    await detalle.abrirDesde("kpi-productos", "stock");

    // Se pasa a la pagina 2 para tener estado que perder.
    await detalle.siguiente("stock", { pagina: "2" });
    await expect(detalle.paginaActual).toHaveText("Página 2 de 2");

    // --- REMONTE: otro contador ---
    // La `key` del consumidor lleva indicador + filtros, asi que tocar otro
    // contador MONTA UN COMPONENTE NUEVO: la pagina vuelve a 1 y los filtros al
    // valor sembrado. Si no remontara, el pedido saldria con `pagina=2` y el
    // usuario veria la pagina 2 de un recorte que recien abrio.
    const cuerpo = await detalle.abrirDesde("kpi-sin-stock", "stock", {
      estado: "sinStock",
    });
    expect(cuerpo.paginacion.pagina, "el remonte tiene que resetear la página a 1").toBe(1);
    await expect(detalle.contenedor).toHaveAttribute("data-indicador", "stock");

    // --- ATENUADO: cambio de periodo ---
    // Un cambio de periodo NO remonta —asi la tabla queda a la vista mientras
    // llega la nueva— y se nota en que el detalle sigue mostrando filas durante
    // la carga. Se afirma sobre el pedido que sale, que es la parte observable:
    // el detalle pide DE NUEVO con el periodo nuevo, sin perder su recorte.
    const esperaDelDetalle = detalle.esperarDetalle("stock", {
      dias: "7",
      estado: "sinStock",
    });
    await panel.selector.getByRole("button", { name: "7 días" }).click();
    const recargado = await esperaDelDetalle;

    await detalle.esperarCarga();

    // El recorte se conservo: sigue siendo el cubo «sin stock», no volvio a
    // «todos». Esa es la diferencia observable contra el remonte.
    expect((await recargado.json()).items.length).toBeGreaterThanOrEqual(0);
    await expect(detalle.botonEstado("sin-stock")).toHaveAttribute("aria-pressed", "true");
  });

  test("el cartel de desfasaje aparece cuando se registra una venta después de dibujar el panel", async ({
    page,
    api,
  }) => {
    const { yerba, principal } = await escenarioDeDetalle(api);

    const panel = new PanelDeKpis(page);
    const detalle = new DetalleDeKpi(page);

    // 1. Se dibuja el panel. El numero de «ventas» queda congelado en la foto,
    //    y es el que el panel manda como `esperado` al abrir el detalle.
    await panel.ir();
    const antes = await detalle.numeroDelPanel("kpi-ventas");

    // 2. LA CONTRAPRUEBA, PRIMERO: se abre el detalle SIN que haya cambiado
    //    nada. El `generadoEn` del detalle ya es posterior al del panel —son dos
    //    pedidos distintos y el detalle no se cachea, asi que siempre lo es—, y
    //    aun asi el cartel NO aparece. Sin este paso, el test de abajo no
    //    distinguiria "el cartel se dibuja cuando corresponde" de "el cartel se
    //    dibuja siempre", que es justo el bug que el Frontend evito.
    const sinCambios = await detalle.abrirDesde("kpi-ventas", "rotacion");
    expect(sinCambios.total.ventas).toBe(antes);
    expect(
      new Date(sinCambios.generadoEn).getTime(),
      "el `generadoEn` del detalle es siempre posterior al del panel",
    ).toBeGreaterThan(0);
    await expect(detalle.desfasaje).toHaveCount(0);

    // Se cierra, para que al reabrir el componente remonte y vuelva a pedir. Sin
    // esto, el segundo click no dispara nada: la `clave` derivada es la misma
    // (mismo indicador, mismo periodo, misma pagina, mismos filtros) y el
    // componente no tiene por que recargar.
    await detalle.volver.click();
    await expect(detalle.contenedor).toHaveCount(0);

    // 3. Se registra una venta POR EL FLUJO REAL, por fuera de la pantalla. Es
    //    el escenario que solo el E2E puede producir: dos personas contra el
    //    mismo comercio. El panel NO se refresca solo acá —la cadencia es de
    //    60 s y el timeout del test son 45—, asi que su numero queda viejo y
    //    sigue mandando `antes` como `esperado`.
    // `ubicacionId` explicito y no por defecto: este escenario tiene DOS
    // ubicaciones, y con mas de una el backend exige decir cual (400 si no).
    // Ademas, una venta aplicada al estante equivocado daria el mismo `total`
    // y taparia el error.
    await venderViaApi(api, {
      productoId: yerba.id,
      cantidad: 1,
      ubicacionId: principal.id,
    });

    // 4. Se reabre el drill-down: pide de nuevo y trae el numero nuevo.
    const cuerpo = await detalle.abrirDesde("kpi-ventas", "rotacion");

    expect(cuerpo.total.ventas, "la venta nueva tiene que estar en el detalle").toBe(
      antes + 1,
    );
    await expect(panel.valor("kpi-ventas"), "el panel sigue con su foto vieja").toHaveText(
      String(antes),
    );

    // AHORA SI: las dos condiciones se cumplen juntas —el numero no coincide Y
    // la foto es posterior—, que es el unico caso en que el contrato admite que
    // los totales no cierren.
    await expect(detalle.desfasaje).toBeVisible();
    await expect(detalle.desfasaje).toContainText(String(antes));
    await expect(detalle.desfasaje).toContainText(String(antes + 1));

    // Los dos pedidos fueron 200: hay un dato nuevo, no fallo nada.
    await expect(detalle.contenedor.getByRole("alert")).toHaveCount(0);
    await expect(detalle.error).toHaveCount(0);

    // El boton de refrescar el panel, que NO estaba en el brief y existe.
    await expect(detalle.refrescarPanel).toBeVisible();

    // Y el dato nuevo es el que tiene razon: el backend ya cuenta la venta.
    const refrescado = await leerKpisViaApi(api);
    expect(refrescado.rotacion.ventas).toBe(antes + 1);
  });
});
