import { expect } from "@playwright/test";

/**
 * Cuanto se espera un pedido del detalle antes de dar un error QUE SE ENTIENDA.
 *
 * Por debajo del timeout del test (45 s) a proposito. Un `waitForResponse` que
 * se come todo el presupuesto falla con "Test timeout of 45000ms exceeded" y
 * nada mas: no dice que esperaba ni que llego. Cortando antes queda margen para
 * levantar los pedidos que SI salieron y decirlo, que es la diferencia entre
 * "algo se rompio" y "esperabas limite=50 y viajo la URL pelada".
 */
const TIMEOUT_PEDIDO = 20_000;

/**
 * Un numero como lo ESCRIBE la pantalla.
 *
 * `formatear` del Frontend es `toLocaleString("es-AR")`, que separa los miles
 * con PUNTO. Comparar con `String(1200)` da "1200" contra "1.200" y falla recien
 * cuando un escenario pasa de las cuatro cifras — o sea, en la HU que agregue
 * datos, no en esta. `numeroDelPanel` ya cuida el lado de la LECTURA; esto
 * cuida el de la ASERCION, que es el que faltaba.
 */
export const comoTexto = (valor) => Number(valor).toLocaleString("es-AR");

/**
 * Page object del detalle (drill-down) de un KPI (HU-24, SCRUM-148).
 *
 * Como el panel de HU-22 y el selector de HU-23, no es una pantalla: es una
 * `<section>` hermana dentro de "/" (`DetalleDeKpi` en `pages/Inicio.jsx`). NO
 * hay ruta propia ni periodo en la URL — `/kpis/stock` no existe—, asi que acá
 * no hay `ir()`: se entra por el panel y se abre tocando un contador.
 *
 * ## Por que no se reusan `PanelDeKpis` ni `SelectorDePeriodo`
 *
 * Los tres metodos que harian falta estan atados al panel y no se pueden
 * apuntar acá:
 *
 * - `PanelDeKpis.esperarCarga()` mira el `aria-busy` de `kpis`. El del detalle
 *   es otro nodo y se mueve en otros momentos, asi que hace falta el propio.
 * - `SelectorDePeriodo.esperarPedido()` solo matchea `/api/kpis` y solo compara
 *   `dias`/`desde`/`hasta`. Con el detalle abierto, un cambio de periodo
 *   dispara DOS pedidos (el del panel y el del detalle): colgarse del primero
 *   deja el test afirmando sobre la tabla vieja.
 * - `PanelDeKpis.elegirVentana()` espera CUALQUIER GET a /api/kpis, que acá es
 *   peor todavia porque el refresco de fondo del panel sigue corriendo.
 *
 * ## Los testids de paginacion van PREFIJADOS, siempre
 *
 * `SeccionAlertas` (HU-17) vive en el mismo `Inicio` con `pagina-anterior`,
 * `pagina-actual` y `pagina-siguiente` SIN prefijo. Un `getByTestId` sin
 * prefijo da dos matches en la misma pagina y Playwright tira strict mode
 * violation. Todo lo de acá usa `kpi-detalle-pagina-*` y, encima, se ancla
 * dentro del contenedor.
 *
 * ## `kpi-detalle-pagina-actual` se mueve con la pagina PEDIDA
 *
 * Los botones y el cartel "Página N de M" se dibujan con lo que se pidio, y
 * `kpi-detalle-mostrando` con `paginacion.pagina` de lo que VOLVIO
 * (`DetalleDeKpi.jsx:1177-1179`). En vuelo las dos difieren a proposito. Por eso
 * todo metodo que pagine espera `aria-busy="false"` antes de devolver, y los
 * tests leen los dos carteles juntos recien ahi.
 */
export class DetalleDeKpi {
  constructor(page) {
    this.page = page;

    /**
     * Parametros que un `page.route` INYECTA en todos los pedidos del detalle.
     *
     * Hacen falta porque `ruta.continue({ url })` cambia la URL del pedido de
     * verdad, asi que `respuesta.url()` ya trae lo inyectado. Sin esto, el
     * predicado estricto de `esperarDetalle` —que compara el set COMPLETO— no
     * matchearia nunca y el test moriria por timeout sin decir por que.
     *
     * Los llena `conLimite()`. Lo que un test inyecta a mano lo pasa el test en
     * los params esperados, que ahi se lee mejor.
     */
    this.paramsFijos = {};

    // Todos los pedidos del detalle que pasaron, para poder decir QUE llego
    // cuando lo esperado no llega. Se engancha en el constructor y no en cada
    // espera: un listener por espera se perderia justo el pedido anterior, que
    // suele ser el que explica el fallo.
    this.pedidosVistos = [];
    page.on("response", (respuesta) => {
      const url = new URL(respuesta.url());
      if (
        url.pathname.startsWith("/api/kpis/") &&
        url.pathname.endsWith("/detalle")
      ) {
        this.pedidosVistos.push(`${url.pathname}${url.search}`);
      }
    });

    this.contenedor = page.getByTestId("kpi-detalle");
    this.titulo = page.getByTestId("kpi-detalle-titulo");
    this.volver = page.getByTestId("kpi-detalle-volver");
    this.alcance = page.getByTestId("kpi-detalle-alcance");
    this.alcanceNota = page.getByTestId("kpi-detalle-alcance-nota");
    this.tabla = page.getByTestId("kpi-detalle-tabla");
    this.filas = page.getByTestId("kpi-detalle-fila");
    this.sinMontos = page.getByTestId("kpi-detalle-sin-montos");

    // El cartel de carga de la PRIMERA carga, y el de las recargas. No se
    // espera la desaparicion de ninguno de los dos: `kpi-detalle-cargando` solo
    // existe la primera vez, y en las recargas aparece `actualizando` con la
    // tabla atenuada. Lo que hay que esperar es `aria-busy`.
    this.cargando = page.getByTestId("kpi-detalle-cargando");
    this.actualizando = page.getByTestId("kpi-detalle-actualizando");

    // Los pares que se parecen y significan cosas distintas. Cada test afirma
    // el que espera Y LA AUSENCIA DEL HERMANO:
    //   vacio           paginacion.total === 0, fue un 200.      SIN alert
    //   paginaVacia     total > 0 && items: [] (pagina pasada).  SIN alert
    //   ubicacionAjena  total.ubicacion === null, 200 vacio.     SIN alert
    //   periodoError    400 del periodo, mensaje del backend.    CON alert
    //   error           401/403/404/red via AvisoDeError.        CON alert
    this.vacio = page.getByTestId("kpi-detalle-vacio");
    this.paginaVacia = page.getByTestId("kpi-detalle-pagina-vacia");
    this.ubicacionAjena = page.getByTestId("kpi-detalle-ubicacion-ajena");
    this.periodoError = page.getByTestId("kpi-detalle-periodo-error");
    this.error = page.getByTestId("kpi-detalle-error");

    // `paginacion.total` (las filas del recorte) y el aviso de que coincide con
    // el numero que se toco en el panel.
    this.filasDelRecorte = page.getByTestId("kpi-detalle-filas");
    this.coincide = page.getByTestId("kpi-detalle-coincide");

    // El cartel de desfasaje y su boton. El boton NO estaba en el brief: existe
    // y esta condicionado a `alRefrescarPanel`, que `Inicio` si pasa.
    this.desfasaje = page.getByTestId("kpi-detalle-desfasaje");
    this.refrescarPanel = page.getByTestId("kpi-detalle-refrescar-panel");

    // Paginacion. SIEMPRE con el prefijo: ver el comentario de la clase.
    this.paginacion = page.getByTestId("kpi-detalle-paginacion");
    this.paginaActual = page.getByTestId("kpi-detalle-pagina-actual");
    this.paginaAnterior = page.getByTestId("kpi-detalle-pagina-anterior");
    this.paginaSiguiente = page.getByTestId("kpi-detalle-pagina-siguiente");
    this.mostrando = page.getByTestId("kpi-detalle-mostrando");
    this.volverPrimera = page.getByTestId("kpi-detalle-volver-primera");

    // Filtros. SOLO existen en `stock`: mandarlos a otro indicador es un 400.
    this.filtros = page.getByTestId("kpi-detalle-filtros");
    this.sinVentas = page.getByTestId("kpi-detalle-sin-ventas");
    this.ubicacion = page.getByTestId("kpi-detalle-ubicacion");
    this.umbralGlobal = page.getByTestId("kpi-detalle-umbral-global");
  }

  /**
   * Espera a que el detalle termine de cargar.
   *
   * Timeout propio de 25 s por lo mismo que `PanelDeKpis`: la primera carga
   * contra Neon despues de varias escrituras pasa los 10 s del `expect` en una
   * corrida con dos workers.
   *
   * OJO: `aria-busy` tambien baja a "false" cuando NO SE PIDIO NADA porque el
   * periodo esta a medio escribir (`cargando = listo && …`). Esperar esto no
   * prueba que haya llegado una respuesta; para eso esta `esperarDetalle`.
   */
  async esperarCarga() {
    await expect(this.contenedor).toHaveAttribute("aria-busy", "false", {
      timeout: 25_000,
    });
  }

  /**
   * Un predicado de `waitForResponse` que exige EL SET EXACTO de parametros.
   *
   * La igualdad es TOTAL, no clave por clave como `esperarPedido` de HU-23. Es
   * a proposito: las tres reglas mas tramposas del armado de la query son
   * AUSENCIAS, y una comparacion parcial no las ve.
   *
   *   - `dias` NO viaja cuando es 30 (el default del backend);
   *   - `pagina` NO viaja cuando es 1;
   *   - `limite` NO VIAJA NUNCA (la pantalla usa el default 50 del backend).
   *
   * Con la igualdad total, pasar `{}` afirma que la URL quedo pelada y pasar
   * `{ estado: "sinStock" }` afirma que viajo ESO Y NADA MAS. Un predicado que
   * esperara `pagina=1` o `dias=30` no resolveria nunca, que es la misma trampa
   * que «30 dias no manda ningun parametro» de HU-23.
   */
  esperarDetalle(indicador, params = {}) {
    const esperados = { ...params, ...this.paramsFijos };
    const consulta = new URLSearchParams(esperados).toString();
    const descripcion = `/api/kpis/${indicador}/detalle${consulta ? `?${consulta}` : ""}`;
    const desde = this.pedidosVistos.length;

    return this.page
      .waitForResponse(
        (respuesta) => {
          const peticion = respuesta.request();
          if (peticion.method() !== "GET") return false;

          const url = new URL(respuesta.url());
          if (url.pathname !== `/api/kpis/${indicador}/detalle`) return false;

          const recibidos = Object.fromEntries(url.searchParams);
          const claves = new Set([
            ...Object.keys(recibidos),
            ...Object.keys(esperados),
          ]);

          for (const clave of claves) {
            if (recibidos[clave] !== esperados[clave]) return false;
          }

          return true;
        },
        { timeout: TIMEOUT_PEDIDO },
      )
      .catch((error) => {
        const vistos = this.pedidosVistos.slice(desde);

        throw new Error(
          [
            "No llegó el pedido del detalle que esperaba este test.",
            `  esperaba:  ${descripcion}`,
            vistos.length
              ? `  llegaron:  ${vistos.join("\n             ")}`
              : "  llegaron:  NINGUNO",
            vistos.length
              ? "Si la ruta coincide y la query no, el armado de la query cambió: " +
                "acordate de que `dias` no viaja en 30, `pagina` no viaja en 1 y " +
                "`limite` no viaja nunca."
              : "Sin ningún pedido, el click no disparó nada. El caso típico: el " +
                "detalle ya estaba abierto con ESE indicador y ESOS filtros, así que " +
                "no cambia ni la `key` ni la `clave` y no hay recarga. Cerralo antes " +
                "con `cerrar()`.",
            `(${error.message.split("\n")[0]})`,
          ].join("\n"),
        );
      });
  }

  /**
   * Toca un disparador del panel y espera LA respuesta de ese indicador con
   * esos parametros. Devuelve el cuerpo ya parseado.
   *
   * Tocar otro contador REMONTA el detalle (la `key` del consumidor lleva
   * indicador + filtros), asi que no se puede guardar nada entre llamadas: los
   * filtros vuelven al valor sembrado y la pagina a 1.
   */
  async abrirDesde(testId, indicador, params = {}) {
    const respuesta = this.esperarDetalle(indicador, params);
    await this.page.getByTestId(testId).click();
    const recibida = await respuesta;
    await this.esperarCarga();
    await expect(this.contenedor).toHaveAttribute("data-indicador", indicador);
    return recibida.json();
  }

  /** El numero de un total, por el sufijo de su testid (`sin-stock`, `ventas`…). */
  total(sufijo) {
    return this.page.getByTestId(`kpi-detalle-total-${sufijo}-valor`);
  }

  /** `paginacion.total`: las filas del recorte, que es otro numero que `total.*`. */
  get filasValor() {
    return this.page.getByTestId("kpi-detalle-filas-valor");
  }

  /**
   * Las filas que hay EN EL DOM AHORA MISMO, sin esperar nada.
   *
   * Es lo que distingue el atenuado del remonte: en una recarga por cambio de
   * periodo el componente NO se desmonta y la tabla vieja queda a la vista
   * mientras llega la nueva; en un remonte no hay tabla hasta que llega la
   * respuesta. Un `expect` con reintentos no puede ver la diferencia, porque
   * espera hasta que el estado final coincide.
   */
  async filasAhora() {
    return this.filas.count();
  }

  /** Un boton de filtro de estado, por su sufijo (`todos`, `sin-stock`…). */
  botonEstado(sufijo) {
    return this.page.getByTestId(`kpi-detalle-estado-${sufijo}`);
  }

  /** La fila de un producto o de un proveedor, por su id. */
  fila(id) {
    return this.page.locator(
      `[data-testid="kpi-detalle-fila"][data-kpi-producto-id="${id}"], ` +
        `[data-testid="kpi-detalle-fila"][data-kpi-proveedor-id="${id}"]`,
    );
  }

  /** La fila del grupo sin proveedor. Es `kpi-detalle-fila` igual que las otras. */
  get filaSinProveedor() {
    return this.page.locator(
      '[data-testid="kpi-detalle-fila"][data-sin-proveedor="true"]',
    );
  }

  /**
   * Pide una pagina por el boton que corresponda y espera la respuesta.
   *
   * Espera `aria-busy="false"` antes de devolver: sin eso, `pagina-actual` ya
   * dice la pagina pedida mientras `mostrando` todavia refleja la anterior, y
   * un test que lea los dos juntos falla de forma intermitente.
   */
  async irAPagina(locator, indicador, params) {
    const respuesta = this.esperarDetalle(indicador, params);
    await locator.click();
    const recibida = await respuesta;
    await this.esperarCarga();
    return recibida.json();
  }

  siguiente(indicador, params) {
    return this.irAPagina(this.paginaSiguiente, indicador, params);
  }

  anterior(indicador, params) {
    return this.irAPagina(this.paginaAnterior, indicador, params);
  }

  primera(indicador, params) {
    return this.irAPagina(this.volverPrimera, indicador, params);
  }

  /**
   * Cambia un filtro de stock y espera la respuesta.
   *
   * Un cambio de filtro NO remonta por si solo —remonta cuando lo cambia el
   * PANEL, porque ahi cambia la `key`—, asi que la tabla queda atenuada
   * mientras llega la nueva.
   */
  async filtrar(locator, params) {
    const respuesta = this.esperarDetalle("stock", params);
    await locator.click();
    const recibida = await respuesta;
    await this.esperarCarga();
    return recibida.json();
  }

  /** Elige una ubicacion del `<select>`. El eje es EXCLUYENTE: limpia los otros. */
  async elegirUbicacion(ubicacionId, params) {
    const respuesta = this.esperarDetalle("stock", params);
    await this.ubicacion.selectOption(ubicacionId);
    const recibida = await respuesta;
    await this.esperarCarga();
    return recibida.json();
  }

  /**
   * Recorre TODAS las paginas de un indicador y devuelve cuantos items vio.
   *
   * Es el instrumento de LA GARANTIA, que es el criterio de la HU: la suma de
   * `items` recorriendo todas las paginas tiene que ser igual a
   * `paginacion.total`. Filas y totales salen de la misma sentencia SQL en el
   * backend, asi que esto prueba que la pantalla no pierde ni duplica filas al
   * paginar.
   *
   * Pagina por LA UI (el boton "Siguiente"), no pidiendo paginas por API: lo
   * que se quiere probar es el recorrido del usuario.
   *
   * Devuelve `{ vistos, paginas, ids }`. `ids` sirve para afirmar que no se
   * repitio ninguna fila entre paginas, que es el otro modo de fallar: una
   * suma correcta con la misma fila contada dos veces.
   */
  async recorrerTodasLasPaginas(indicador, { paginacion }, paramsDePagina) {
    const ids = [];
    let paginas = 0;

    for (let pagina = 1; pagina <= paginacion.totalPaginas; pagina += 1) {
      if (pagina > 1) {
        await this.siguiente(indicador, paramsDePagina(pagina));
      }

      paginas += 1;
      ids.push(...(await this.idsDeLasFilas()));

      // El cartel se lee de la RESPUESTA, no del valor pedido: con `limite`
      // recortado por el backend, un contador armado con lo pedido mentiria.
      await expect(this.paginaActual).toHaveText(
        `Página ${pagina} de ${paginacion.totalPaginas}`,
      );
    }

    return { vistos: ids.length, paginas, ids };
  }

  /**
   * Inyecta `limite` en todos los pedidos del detalle, para poder ver mas de
   * una pagina.
   *
   * MITIGACION, NO ARREGLO, y conviene que quede dicho: el default del backend
   * es 50 y la pantalla NO MANDA `limite` NUNCA, a proposito (no hay control de
   * filas por pagina porque el tope de 200 recorta en silencio y el aviso seria
   * inalcanzable). Para ver dos paginas por la UI harian falta 51 filas creadas
   * por el flujo real, que son 51 altas por test.
   *
   * Lo que se cambia es el limite PEDIDO; el que pagina sigue siendo el backend
   * real, con su `LIMIT`/`OFFSET` y su `totalPaginas = ceil(total/limite)`. Y la
   * pantalla arma los carteles con `paginacion.limite` DE LA RESPUESTA
   * (`services/kpis.js:160-161`), no con su constante, asi que el camino que se
   * ejercita es el de verdad.
   *
   * Predicado de funcion y no glob, como el `page.route` de HU-23: un glob sobre
   * la query string es ilegible y matchea de mas.
   */
  async conLimite(limite, demoraMs = 0) {
    await this.page.route(
      (url) =>
        url.pathname.startsWith("/api/kpis/") && url.pathname.endsWith("/detalle"),
      async (ruta) => {
        const url = new URL(ruta.request().url());
        url.searchParams.set("limite", String(limite));

        // `demoraMs` ensancha a proposito la ventana EN VUELO. Sin eso, afirmar
        // lo que se ve MIENTRAS carga es una carrera: contra la base local la
        // respuesta vuelve en decenas de milisegundos y el test gana o pierde
        // por azar. Con la demora, el estado intermedio es observable y la
        // asercion es firme. No cambia ninguna respuesta, solo cuando llega.
        if (demoraMs > 0) {
          await new Promise((listo) => setTimeout(listo, demoraMs));
        }

        await ruta.continue({ url: url.toString() });
      },
    );

    this.paramsFijos.limite = String(limite);
  }

  /**
   * El numero de un contador del PANEL, ya parseado.
   *
   * es-AR separa los miles con PUNTO ("1.234"), asi que `Number()` sobre el
   * texto crudo da 1,234 y la comparacion falla con cualquier valor de cuatro
   * cifras. Con los escenarios chicos de hoy no se nota, y justamente por eso
   * conviene que no espere a que se note.
   */
  async numeroDelPanel(testId) {
    const texto = await this.page.getByTestId(`${testId}-valor`).textContent();
    return Number(texto.replace(/\./g, "").trim());
  }

  /**
   * El numero de un boton de la LEYENDA del donut (`kpi-abrir-normal` y
   * compania), leido de su texto.
   *
   * Hace falta porque esos tres NO TIENEN `<testid>-valor`: son botones cuyo
   * texto es «Bien: 1», con el numero en un `<span>` sin testid propio. Solo las
   * tarjetas `Indicador` llevan el `-valor` que usa `PanelDeKpis.valor()`.
   * Pedirselo a `numeroDelPanel` cuelga el test esperando un nodo que no existe.
   */
  async numeroDeLeyenda(testId) {
    const texto = await this.page.getByTestId(testId).textContent();
    const numero = texto.replace(/\./g, "").match(/(\d+)\s*$/);

    expect(numero, `«${testId}» no termina en un número: «${texto}»`).not.toBeNull();
    return Number(numero[1]);
  }

  /**
   * Cierra el detalle, para que el proximo disparador lo MONTE DE NUEVO.
   *
   * Hace falta mas de lo que parece. Varios de los 14 disparadores producen EL
   * MISMO pedido —`kpi-ventas` y `kpi-unidades-vendidas` son los dos
   * `rotacion` sin parametros, igual que `kpi-compras` y
   * `kpi-unidades-compradas`—, asi que tocar uno despues del otro NO dispara
   * nada: la `key` del consumidor (indicador + filtros) no cambia, la `clave`
   * derivada tampoco, y el componente solo se re-renderiza con otro `esperado`.
   * Un `waitForResponse` ahi no resuelve nunca.
   *
   * Cerrar y reabrir fuerza el montaje y con el el pedido.
   */
  async cerrar() {
    await this.volver.click();
    await expect(this.contenedor).toHaveCount(0);
  }

  /** Los ids de las filas de la pagina actual, en orden. */
  async idsDeLasFilas() {
    return this.filas.evaluateAll((filas) =>
      filas.map(
        (fila) =>
          fila.dataset.kpiProductoId ??
          fila.dataset.kpiProveedorId ??
          "sin-proveedor",
      ),
    );
  }
}

/**
 * Los 14 disparadores del panel, con el indicador y los parametros que pide
 * cada uno. Es la tabla del recorrido de los 14, y tambien la fuente de verdad
 * de los tests que tocan uno solo.
 *
 * El set de params es EXACTO (ver `esperarDetalle`): lo que no esta acá es una
 * afirmacion de que NO viaja.
 *
 * Los tres que dicen `(leyenda)` son los de la leyenda del donut, y
 * `kpi-abrir-rotacion` es el boton de abajo de «Los más vendidos».
 */
export const DISPARADORES = [
  { testId: "kpi-productos", indicador: "stock", params: {} },
  { testId: "kpi-unidades-stock", indicador: "stock", params: {} },
  { testId: "kpi-bajo-umbral", indicador: "stock", params: { estado: "bajoUmbral" } },
  { testId: "kpi-sin-stock", indicador: "stock", params: { estado: "sinStock" } },
  { testId: "kpi-abrir-normal", indicador: "stock", params: { estado: "normal" } },
  { testId: "kpi-abrir-bajo-umbral", indicador: "stock", params: { estado: "bajoUmbral" } },
  { testId: "kpi-abrir-sin-stock", indicador: "stock", params: { estado: "sinStock" } },

  // `kpi-sin-ventas` ESTA EN EL BLOQUE DE ROTACION y abre el detalle de STOCK.
  // No es un bug: `sinVentas` es el unico eje de stock que sigue al periodo, y
  // `rotacion.productosSinVentas` y `stock.productosSinVentas` son el mismo
  // numero con el mismo predicado.
  { testId: "kpi-sin-ventas", indicador: "stock", params: { sinVentas: "true" } },

  { testId: "kpi-ventas", indicador: "rotacion", params: {} },
  { testId: "kpi-unidades-vendidas", indicador: "rotacion", params: {} },
  { testId: "kpi-abrir-rotacion", indicador: "rotacion", params: {} },

  { testId: "kpi-compras", indicador: "comprasPorProveedor", params: {} },
  { testId: "kpi-unidades-compradas", indicador: "comprasPorProveedor", params: {} },
  { testId: "kpi-proveedores", indicador: "comprasPorProveedor", params: {} },
];

/**
 * Los CUATRO disparadores donde `paginacion.total` ES el numero que se toco.
 *
 * Son los tres cubos de stock y «sin ventas». Los otros diez son SUMAS
 * (unidades, ventas) o conteos que no dependen del recorte, asi que reconcilian
 * contra `total.*` y NO contra `paginacion.total`. Confundirlos es el error que
 * mas facil se cuela: el numero coincide por casualidad con pocos datos.
 */
export const RECONCILIAN_POR_FILAS = [
  { testId: "kpi-bajo-umbral", params: { estado: "bajoUmbral" }, campo: "bajoUmbral" },
  { testId: "kpi-sin-stock", params: { estado: "sinStock" }, campo: "sinStock" },
  { testId: "kpi-abrir-normal", params: { estado: "normal" }, campo: "normal" },
  {
    testId: "kpi-sin-ventas",
    params: { sinVentas: "true" },
    campo: "productosSinVentas",
  },
];
