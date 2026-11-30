import { expect } from "@playwright/test";
import {
  crearProductoViaApi,
  crearUbicacionViaApi,
  enviarTransferencia,
  leerUbicaciones,
  ubicacionPorNombre,
} from "./datos.js";
import { venderViaApi } from "./alertas.js";
import { crearOtroComercio } from "./equipo.js";
import { escenarioDeKpis } from "./kpis.js";

/**
 * Andamiaje de HU-24 — detalle (drill-down) de un indicador.
 *
 * Se apoya en `escenarioDeKpis` de HU-22 en vez de sembrar otro comercio: los
 * numeros del panel ya estan calculados a mano ahi, y la HU es justamente que
 * el detalle COINCIDA con esos numeros. Reusarlo hace que un cambio en el
 * escenario no pueda desincronizar las dos capas.
 *
 * Todo por los caminos reales: altas de HU-9, movimientos de HU-13, ubicaciones
 * de HU-8, transferencias de HU-12, proveedores de HU-19. Ninguna fila
 * insertada a mano.
 */

/** Como se llama la ubicacion que crea este escenario. */
export const DEPOSITO = "Depósito HU24";

/** Cuantas unidades de yerba se mueven al deposito. */
export const EN_EL_DEPOSITO = 5;

/**
 * El escenario del panel, mas lo que el drill-down necesita y el panel no.
 *
 * Lo unico que se agrega es UNA SEGUNDA UBICACION CON SALDO. El eje de
 * ubicacion del detalle no existe en el panel, y con una sola ubicacion
 * —"Principal", que crea sola el alta del primer producto— el `<select>` no
 * prueba nada: cualquier filtro da el total.
 *
 * ## Por que una TRANSFERENCIA y no una compra
 *
 * Porque una transferencia REPARTE el saldo sin cambiar ningun numero del
 * panel. Una compra al deposito habria sumado unidades y, con el producto
 * equivocado, movido un producto de cubo: `kpi-bajo-umbral` habria pasado a 0 y
 * la reconciliacion de ese cubo se habria vuelto un `0 === 0`, que pasa por
 * casualidad y no prueba nada.
 *
 * Con la transferencia, los seis numeros de `esperado.stock`, los de rotacion y
 * los de compras quedan EXACTAMENTE como los dejo HU-22, y lo unico nuevo es
 * como se reparte el stock entre los dos estantes. Se mueve yerba, que esta
 * holgada (saldo 33, umbral 5): sacarle 5 no la mueve de `normal`.
 *
 * El resto ya esta en `escenarioDeKpis` y se reusa tal cual:
 *
 * - los tres cubos de stock con un producto cada uno (sinStock, bajoUmbral,
 *   normal), para la reconciliacion de los cuatro disparadores por filas;
 * - una compra SIN proveedor, que es la que hace que `kpi-proveedores` de
 *   `proveedoresConCompras + 1` filas;
 * - tres productos, que con `limite=2` son dos paginas.
 *
 * ## `productosSinVentas` NO SE PUEDE SEMBRAR EN MAS DE 0
 *
 * El predicado del backend exige `sa.created_at <= desde` ademas de que no haya
 * ventas (`kpisDetalle.service.js:605-611`, el mismo que el panel): un producto
 * dado de alta DENTRO de la ventana no cuenta, porque no tuvo toda la ventana
 * para venderse. Como `producto.created_at` es `defaultNow()` y el POST no lo
 * acepta —igual que `movimiento.fecha`—, todo lo que siembra un test es de hoy
 * y queda siempre dentro de cualquier ventana que incluya hoy, que son las
 * unicas que se pueden mirar.
 *
 * O sea que `total.productosSinVentas` es 0 en todos los escenarios posibles de
 * esta capa. El test de «sin ventas» afirma el MECANISMO (que cruza de bloque,
 * que manda `sinVentas=true`, que reconcilia exacto y que cae en el vacio sin
 * alert) y NO pretende que el 0 pruebe la cuenta: con un solo valor alcanzable,
 * la igualdad pasaria por casualidad. Esta anotado en el documento de deuda.
 */
export async function escenarioDeDetalle(api) {
  const escenario = await escenarioDeKpis(api);

  const deposito = await crearUbicacionViaApi(api, DEPOSITO);

  const ubicaciones = await leerUbicaciones(api);
  const principal = ubicacionPorNombre(ubicaciones, "Principal");

  const transferencia = await enviarTransferencia(api, {
    productoId: escenario.yerba.id,
    ubicacionOrigenId: principal.id,
    ubicacionDestinoId: deposito.id,
    cantidad: EN_EL_DEPOSITO,
  });

  expect(
    transferencia.status(),
    `No se pudo repartir el stock entre ubicaciones: ${await transferencia.text()}`,
  ).toBe(201);

  return {
    ...escenario,
    deposito,
    principal,
    esperado: {
      ...escenario.esperado,
      // `esperado.stock`, `esperado.rotacion` y `esperado.compras` quedan
      // INTACTOS: una transferencia no crea ni destruye unidades, solo las
      // mueve de estante. Es la razon de elegirla.
      deposito: { unidades: EN_EL_DEPOSITO, productos: 1 },
    },
  };
}

/**
 * Un comercio vecino con su propio stock, para las dos pruebas de aislamiento.
 *
 * Devuelve tambien UNA DE SUS UBICACIONES, que es el dato que hace falta para
 * el caso de `kpi-detalle-ubicacion-ajena`: pedir el detalle filtrando por una
 * ubicacion de otro comercio da 200 CON LA LISTA VACIA y
 * `total.ubicacion === null`, NO un 403. Es a proposito: un 403 confirmaria que
 * esa ubicacion existe.
 *
 * El nombre del producto del vecino es distinguible a proposito: los tests
 * afirman que ese texto NO aparece en ninguna fila, y un nombre generico podria
 * coincidir con uno propio y dar un falso verde.
 *
 * El `api` del comercio vecino lo cierra quien lo pide, en un `finally`.
 */
export async function vecinoConStock(playwright) {
  const vecino = await crearOtroComercio(playwright);

  const producto = await crearProductoViaApi(vecino.api, {
    nombre: `Mercaderia del vecino ${vecino.etiqueta}`,
    umbralMinimo: "1",
    stockActual: "77",
  });
  await venderViaApi(vecino.api, { productoId: producto.id, cantidad: 7 });

  const ubicaciones = await leerUbicaciones(vecino.api);

  expect(
    ubicaciones.length,
    "el alta del primer producto tendria que haber creado la «Principal» del vecino",
  ).toBeGreaterThan(0);

  return { ...vecino, producto, ubicacion: ubicaciones[0] };
}

/**
 * Da de baja un producto (HU-9). Es una baja LOGICA: pone `activo = false` y lo
 * deja en el libro.
 *
 * Lo usa el test de la pagina pasada del final, que necesita que la cantidad de
 * filas BAJE mientras la pantalla ya esta abierta. Y de paso es la asimetria de
 * la trampa 10: el CTE `saldos` del detalle de stock filtra
 * `where p.comercio_id = $1 and p.activo`, asi que un producto dado de baja
 * DESAPARECE de ahi; `rotacion` y `comprasPorProveedor` NO filtran `activo` a
 * proposito —si se vendio, se vendio— y lo siguen mostrando.
 */
export async function darDeBajaViaApi(api, productoId) {
  const respuesta = await api.delete(`/api/productos/${productoId}`);

  expect(
    respuesta.status(),
    `No se pudo dar de baja el producto ${productoId}: ${await respuesta.text()}`,
  ).toBeLessThan(300);
}
