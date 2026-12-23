import { expect, test } from "../soporte/fixtures.js";
import {
  crearProductoViaApi,
  crearProveedorViaApi,
  crearUbicacionViaApi,
  leerMovimientos,
  leerStock,
} from "../soporte/datos.js";
import { abrirComo, sumarMiembro } from "../soporte/equipo.js";
import { Accesos } from "./soporte/accesos.js";
import { HistorialCompras } from "./soporte/historialCompras.js";
import { UBICACION_POR_DEFECTO } from "./soporte/movimientos.js";
import {
  LINK_A_VARIOS,
  OperacionVarios,
  desbordeHorizontal,
  encabezadoConfirmacion,
  lineaConfirmacion,
  seVeSinTapar,
  totalEsperado,
} from "./soporte/operaciones.js";
import { contarPosteosDeOperacion } from "./soporte/red.js";

/**
 * E2E de HU-34 (SCRUM-159) — vender o comprar varios productos en una sola
 * operacion, por la pantalla `/movimientos/varios`. Subtarea de testing
 * SCRUM-167.
 *
 * Lo que se prueba aca es el recorrido de la persona: llegar por los links
 * reales, armar la lista, confirmar, ver el resultado, corregir un renglon que
 * fallo. El stock se verifica ademas por `GET /api/productos/:id`, que es lo
 * que separa «se mostro un cartel» de «se guardo».
 *
 * Que NO se prueba aca, y donde vive:
 *
 * - El todo o nada visto desde la base, las operaciones simultaneas, las
 *   alertas y el aislamiento entre comercios: `tests/api/operaciones.spec.js`.
 * - Las validaciones del body una por una: `Backend/tests/`.
 * - La precarga de renglones (la usan HU-35 y HU-36), Enter en un renglon, el
 *   corte de red, el 5xx, la sesion vencida, «Actualizar datos», las unidades
 *   en kg y el tope de 100 renglones: los unitarios del Frontend
 *   (`OperacionVariosProductos.test.jsx`), que pueden controlar esas
 *   respuestas sin mockear el stack.
 *
 * Los productos van con umbral 0 («sin umbral», HU-16) para que ninguna alerta
 * de reposicion aparezca en el medio de un recorrido que no la viene a probar.
 */

/** Un producto con `stock` unidades en «Principal» y sin umbral. */
function productoConStock(api, stock) {
  return crearProductoViaApi(api, {
    stockActual: String(stock),
    umbralMinimo: "0",
  });
}

/**
 * Que cada producto tenga exactamente una venta en el libro. Es el efecto que
 * importa en los dos tests de doble envio: si el segundo hubiera pasado, aca
 * habria dos.
 */
async function esperarUnaVentaPorProducto(api, productos) {
  for (const producto of productos) {
    const ventas = (await leerMovimientos(api, producto.id)).filter(
      (uno) => uno.tipo === "venta",
    );
    expect(ventas, `${producto.nombre}: una sola venta`).toHaveLength(1);
  }
}

test.describe("HU-34 — Operación de varios productos", () => {
  test("una venta de tres productos, quitando uno, deja el stock de los dos que quedaron", async ({
    page,
    api,
  }) => {
    const fideos = await productoConStock(api, 20);
    const arroz = await productoConStock(api, 20);
    const yerba = await productoConStock(api, 20);

    // Por los links reales: el acceso del menu y el link de «Registrar
    // movimiento». Es el camino que la HU le da a la persona.
    await page.goto("/");
    const accesos = new Accesos(page);
    await accesos.inicio.registrarMovimiento.click();
    await expect(page).toHaveURL(/\/movimientos\/nuevo$/);

    await page.getByRole("link", { name: LINK_A_VARIOS }).click();
    await expect(page).toHaveURL(/\/movimientos\/varios$/);

    const pantalla = new OperacionVarios(page);
    await pantalla.esperarCarga();

    // La pantalla nueva no tiene acceso propio: el menu la marca como
    // «Registrar movimiento».
    await expect(accesos.inicio.registrarMovimiento).toHaveAttribute(
      "aria-current",
      "page",
    );

    await pantalla.elegirTipo("venta");
    await pantalla.agregar({ producto: fideos.nombre, cantidad: 2 });
    await pantalla.agregar({ producto: arroz.nombre, cantidad: 5 });
    await pantalla.agregar({ producto: yerba.nombre, cantidad: 3 });

    await expect(pantalla.renglones).toHaveCount(3);
    await expect(pantalla.total).toHaveText(totalEsperado(3, 10));

    // Se quita el del medio: el que era el renglon 3 pasa a ser el 2 y
    // conserva su cantidad.
    await pantalla.quitar(2, arroz.nombre);

    await expect(pantalla.renglones).toHaveCount(2);
    await expect(pantalla.total).toHaveText(totalEsperado(2, 5));
    await expect(pantalla.cantidadDe(1, fideos.nombre)).toHaveValue("2");
    await expect(pantalla.cantidadDe(2, yerba.nombre)).toHaveValue("3");

    await pantalla.confirmar("venta");

    await expect(pantalla.confirmacion).toContainText(
      encabezadoConfirmacion("venta", 2, 5),
    );
    await expect(pantalla.confirmacion.getByRole("listitem")).toHaveText([
      lineaConfirmacion({
        producto: fideos.nombre,
        saldo: 18,
        ubicacion: UBICACION_POR_DEFECTO,
      }),
      lineaConfirmacion({
        producto: yerba.nombre,
        saldo: 17,
        ubicacion: UBICACION_POR_DEFECTO,
      }),
    ]);
    await expect(pantalla.renglones).toHaveCount(0);

    // Y la base dice lo mismo: el que se quito no se toco.
    expect((await leerStock(api, fideos.id)).total).toBe(18);
    expect((await leerStock(api, arroz.id)).total).toBe(20);
    expect((await leerStock(api, yerba.id)).total).toBe(17);
  });

  test("una compra con proveedor se ve en el historial de compras de ese proveedor", async ({
    page,
    api,
  }) => {
    const fideos = await productoConStock(api, 0);
    const arroz = await productoConStock(api, 0);
    // Antes de entrar: la pantalla trae los proveedores al cargar.
    const proveedor = await crearProveedorViaApi(api);

    const pantalla = new OperacionVarios(page);
    await pantalla.ir();

    await pantalla.elegirTipo("compra");
    await pantalla.proveedor.selectOption({ label: proveedor.nombre });
    await pantalla.agregar({ producto: fideos.nombre, cantidad: 12 });
    await pantalla.agregar({ producto: arroz.nombre, cantidad: 6 });

    await pantalla.confirmar("compra");

    await expect(pantalla.confirmacion).toContainText(
      encabezadoConfirmacion("compra", 2, 18),
    );
    // El proveedor se vacia para la proxima operacion; el tipo queda.
    await expect(pantalla.proveedor).toHaveValue("");
    await expect(pantalla.radioTipo("compra")).toBeChecked();

    expect((await leerStock(api, fideos.id)).total).toBe(12);
    expect((await leerStock(api, arroz.id)).total).toBe(6);

    // El historial general (HU-14) no muestra el nombre del proveedor, solo un
    // link: donde se lee «a quien se le compro» es el historial de compras del
    // proveedor (HU-21). Las dos compras tienen que estar ahi, cada una con su
    // producto.
    const [compraFideos] = await leerMovimientos(api, fideos.id);
    const [compraArroz] = await leerMovimientos(api, arroz.id);

    const historial = new HistorialCompras(page);
    await historial.ir(proveedor.id);

    await expect(historial.titulo).toHaveText(proveedor.nombre);
    await expect(historial.filas).toHaveCount(2);
    await expect(historial.fila(compraFideos.id)).toContainText(fideos.nombre);
    await expect(historial.fila(compraArroz.id)).toContainText(arroz.nombre);
  });

  test("si un renglón no tiene stock se marca ese, no se pierde lo cargado y se puede corregir", async ({
    page,
    api,
  }) => {
    const fideos = await productoConStock(api, 10);
    const arroz = await productoConStock(api, 2);

    const pantalla = new OperacionVarios(page);
    await pantalla.ir();

    await pantalla.elegirTipo("venta");
    await pantalla.agregar({ producto: fideos.nombre, cantidad: 3 });
    await pantalla.agregar({ producto: arroz.nombre, cantidad: 5 });

    await pantalla.confirmar("venta");

    // El cartel dice que no se registro nada y nombra el renglon.
    await expect(pantalla.errorRenglon).toContainText("No se registró nada.");
    await expect(pantalla.errorRenglon).toContainText(
      `Revisá el renglón 2 (${arroz.nombre}), corregilo o quitalo, y confirmá de nuevo.`,
    );

    // El mensaje del backend va en ese renglon y no en el otro.
    const mensaje =
      "Stock insuficiente: hay 2 unidades disponibles y se intentan descontar 5";
    await expect(pantalla.renglon(2)).toContainText(mensaje);
    await expect(pantalla.renglon(1)).not.toContainText(mensaje);

    // Lo cargado sigue ahi, tal cual.
    await expect(pantalla.renglones).toHaveCount(2);
    await expect(pantalla.cantidadDe(1, fideos.nombre)).toHaveValue("3");
    await expect(pantalla.cantidadDe(2, arroz.nombre)).toHaveValue("5");

    // Y no se registro nada: tampoco el renglon que si tenia stock.
    expect((await leerStock(api, fideos.id)).total).toBe(10);
    expect((await leerStock(api, arroz.id)).total).toBe(2);

    // «Ir al renglón 2» lleva a la cantidad que hay que corregir.
    await pantalla.irAlRenglon(2).click();
    await expect(pantalla.cantidadDe(2, arroz.nombre)).toBeFocused();

    await pantalla.cantidadDe(2, arroz.nombre).fill("2");
    await expect(pantalla.errorRenglon).toHaveCount(0);

    await pantalla.confirmar("venta");

    await expect(pantalla.confirmacion).toContainText(
      encabezadoConfirmacion("venta", 2, 5),
    );
    expect((await leerStock(api, fideos.id)).total).toBe(7);
    expect((await leerStock(api, arroz.id)).total).toBe(0);
  });

  test("un doble clic en confirmar registra la operación una sola vez", async ({
    page,
    api,
  }) => {
    // El endpoint no es idempotente: dos envios aceptados serian la venta
    // registrada dos veces sin que nadie lo pida.
    //
    // Es el gesto literal del usuario, y por eso esta. Pero lo mas probable es
    // que el segundo clic caiga sobre el boton ya deshabilitado y no llegue a
    // la pantalla, asi que no prueba el candado: de eso se encarga el test
    // siguiente.
    const fideos = await productoConStock(api, 10);
    const arroz = await productoConStock(api, 10);

    const pantalla = new OperacionVarios(page);
    const posteos = contarPosteosDeOperacion(page);

    await pantalla.ir();
    await pantalla.elegirTipo("venta");
    await pantalla.agregar({ producto: fideos.nombre, cantidad: 2 });
    await pantalla.agregar({ producto: arroz.nombre, cantidad: 3 });

    await pantalla.botonConfirmar("venta").dblclick();

    await expect(pantalla.confirmacion).toContainText(
      encabezadoConfirmacion("venta", 2, 5),
    );
    expect(posteos, "tiene que salir un solo POST").toHaveLength(1);

    // Y el efecto, que es lo que importa: una venta por producto en el libro y
    // el saldo movido una sola vez.
    await esperarUnaVentaPorProducto(api, [fideos, arroz]);
    expect((await leerStock(api, fideos.id)).total).toBe(8);
    expect((await leerStock(api, arroz.id)).total).toBe(7);
  });

  test("dos envíos del formulario en el mismo instante registran la operación una sola vez", async ({
    page,
    api,
  }) => {
    // El test critico del doble envio, igual que «dos envíos en el mismo tick»
    // de `transferencias.spec.js`: los dos `requestSubmit()` salen antes de que
    // React vuelva a dibujar, asi que el boton deshabilitado no protege nada y
    // lo unico que puede frenar el segundo es el candado de la pantalla.
    const fideos = await productoConStock(api, 10);
    const arroz = await productoConStock(api, 10);

    const pantalla = new OperacionVarios(page);
    const posteos = contarPosteosDeOperacion(page);

    await pantalla.ir();
    await pantalla.elegirTipo("venta");
    await pantalla.agregar({ producto: fideos.nombre, cantidad: 2 });
    await pantalla.agregar({ producto: arroz.nombre, cantidad: 3 });

    await pantalla.dobleEnvio();

    await expect(pantalla.confirmacion).toContainText(
      encabezadoConfirmacion("venta", 2, 5),
    );
    expect(posteos, "el candado tiene que dejar pasar un solo envío").toHaveLength(1);

    await esperarUnaVentaPorProducto(api, [fideos, arroz]);
    expect((await leerStock(api, fideos.id)).total).toBe(8);
    expect((await leerStock(api, arroz.id)).total).toBe(7);
  });

  test("un empleado registra una venta de varios productos", async ({
    api,
    playwright,
    browser,
  }) => {
    const fideos = await productoConStock(api, 10);
    const arroz = await productoConStock(api, 10);

    const empleado = await sumarMiembro(playwright, api, { rol: "empleado" });
    const { context, page } = await abrirComo(browser, empleado.storageState);

    try {
      const pantalla = new OperacionVarios(page);
      await pantalla.ir();

      await pantalla.elegirTipo("venta");
      await pantalla.agregar({ producto: fideos.nombre, cantidad: 1 });
      await pantalla.agregar({ producto: arroz.nombre, cantidad: 2 });
      await pantalla.confirmar("venta");

      await expect(pantalla.confirmacion).toContainText(
        encabezadoConfirmacion("venta", 2, 3),
      );
    } finally {
      await context.close();
    }

    expect((await leerStock(api, fideos.id)).total).toBe(9);
    expect((await leerStock(api, arroz.id)).total).toBe(8);

    // Y quedo a su nombre, no al del propietario: el usuario sale de la sesion.
    const [venta] = (await leerMovimientos(api, fideos.id)).filter(
      (uno) => uno.tipo === "venta",
    );
    expect(venta.usuario.nombre).toMatch(/^E2E empleado-/);
  });

  test.describe("En el ancho de un celular", () => {
    // 360 px es el Android angosto mas comun: si entra aca, entra en los mas
    // anchos. El proyecto es para comerciantes que lo usan desde el celular
    // (DoD: «operable desde dispositivo móvil»).
    //
    // `isMobile` y `hasTouch` y no solo el ancho: sin ellos seria un Chrome de
    // escritorio angostado, que ignora la etiqueta `<meta name="viewport">` y
    // no tiene pantalla tactil.
    test.use({
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
    });

    test("se completa y se confirma sin que nada quede tapado ni se salga de la pantalla", async ({
      page,
      api,
    }) => {
      const fideos = await productoConStock(api, 10);
      const arroz = await productoConStock(api, 10);
      // Con dos ubicaciones aparece el selector en la barra y en cada renglon:
      // es la version mas larga del formulario.
      await crearUbicacionViaApi(api, "Depósito");

      const pantalla = new OperacionVarios(page);
      await pantalla.ir();

      await pantalla.elegirTipo("venta");
      await pantalla.agregar({
        producto: fideos.nombre,
        cantidad: 2,
        ubicacion: UBICACION_POR_DEFECTO,
      });
      await pantalla.agregar({
        producto: arroz.nombre,
        cantidad: 3,
        ubicacion: UBICACION_POR_DEFECTO,
      });

      // `expect.poll` y no un `expect` directo: las dos mediciones son una foto
      // y no esperan nada, asi que se repiten hasta que la pantalla se quede
      // quieta (o vence el timeout del `expect`).
      await expect
        .poll(() => desbordeHorizontal(page), {
          message: "no tiene que haber scroll horizontal",
        })
        .toBe(0);

      const botonConfirmar = pantalla.botonConfirmar("venta");
      await expect
        .poll(() => seVeSinTapar(botonConfirmar), {
          message: "el botón de confirmar no puede quedar debajo de otra cosa",
        })
        .toBe(true);
      await expect
        .poll(() => seVeSinTapar(pantalla.cantidadDe(2, arroz.nombre)), {
          message: "la cantidad del último renglón no puede quedar debajo de otra cosa",
        })
        .toBe(true);

      await botonConfirmar.click();

      await expect(pantalla.confirmacion).toContainText(
        encabezadoConfirmacion("venta", 2, 5),
      );
      await expect(pantalla.confirmacion).toBeInViewport();
      await expect
        .poll(() => desbordeHorizontal(page), {
          message: "la confirmación tampoco puede generar scroll horizontal",
        })
        .toBe(0);

      expect((await leerStock(api, fideos.id)).total).toBe(8);
      expect((await leerStock(api, arroz.id)).total).toBe(7);
    });
  });
});
