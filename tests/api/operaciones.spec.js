import { expect, test } from "./soporte/base.js";
import { BASE_URL } from "../soporte/entorno.js";
import {
  crearProductoViaApi,
  crearProveedorViaApi,
  crearUbicacionViaApi,
  enviarMovimiento,
  enviarOperacion,
  leerStock,
  leerUbicaciones,
  registrarMovimientoViaApi,
  registrarOperacionViaApi,
  stockEn,
  ubicacionPorNombre,
} from "../soporte/datos.js";
import { leerAlertasViaApi } from "../soporte/alertas.js";
import { crearOtroComercio } from "../soporte/equipo.js";

/**
 * HU-34 (SCRUM-159) — Venta o compra de varios productos en una sola
 * operacion, vista desde afuera del proceso. Subtarea de testing SCRUM-167.
 *
 * Va contra la API y no por la interfaz por lo mismo que
 * `atomicidad-movimientos.spec.js` y `transferencias.spec.js`: lo que hay que
 * observar —que un rechazo no dejo ningun renglon grabado, que el saldo
 * cacheado sigue siendo la suma del libro, que dos operaciones que se cruzan no
 * terminan en un 500— no se ve en ninguna pantalla, y dos operaciones
 * simultaneas no se disparan de forma confiable desde un navegador.
 *
 * ALCANCE, escrito para que nadie lo lea de mas:
 *
 * `Backend/tests/movimientosOperacion.test.js` ya prueba la logica con
 * supertest en proceso: las validaciones del body una por una, el producto y el
 * proveedor dados de baja, el producto repetido, los ids en mayusculas. Nada de
 * eso se repite aca. Lo que agrega este archivo es que las propiedades que
 * importan sobreviven al stack real —Nginx, el contenedor, el pool de
 * conexiones—, que es la condicion de la promocion `dev → main`.
 *
 * LOS TRES TESTS DE SIMULTANEAS SON PROBABILISTICOS. `Promise.all` no garantiza
 * que las dos transacciones se crucen: pueden serializarse limpio y el test
 * pasa sin haber ejercitado el cruce. Por eso cada uno da VUELTAS vueltas con
 * productos nuevos, y cada vuelta es un `test.step` para que la falla diga en
 * cual fue. Aun asi, pueden fallar si hay un problema pero no demostrar que no
 * lo hay. Si caen con un 500, no es un test fragil: es el hallazgo, y el
 * sintoma a buscar en los logs del backend es un `40P01` (deadlock).
 *
 * Lo que sostiene esos casos del lado del backend: `registrarOperacion` aplica
 * los renglones ordenados por producto y ubicacion —el mismo orden global para
 * cualquier operacion, asi que dos que traen los productos al reves piden los
 * `FOR UPDATE` de `stock` en el mismo orden— y `leerSituacion` bloquea la fila
 * de `producto` con `FOR NO KEY UPDATE`, que no choca con el bloqueo que toma la
 * clave foranea al insertar el movimiento, y recien despues lee el total.
 *
 * Los productos se crean con `stockActual: 0` y se cargan con una compra suelta
 * (HU-13), igual que en `atomicidad-movimientos.spec.js`: el alta con stock
 * genera su propio movimiento de ajuste, y ademas asi el escenario no depende
 * del endpoint que se esta probando. El umbral va en 0 («sin umbral», HU-16)
 * salvo donde el test mira las alertas.
 */

const PRINCIPAL = "Principal";
const DEPOSITO = "Depósito";

/** Cuantas veces se repite cada escenario de operaciones simultaneas. */
const VUELTAS = 5;

/**
 * Un producto con `cantidad` unidades, cargadas con una compra suelta.
 *
 * Con varias ubicaciones el alta deja el producto en la primera («Principal»)
 * con una fila de stock en 0; la compra va a la que se pida.
 */
async function productoConStock(api, cantidad, { ubicacionId, umbral = 0 } = {}) {
  const producto = await crearProductoViaApi(api, {
    stockActual: "0",
    umbralMinimo: String(umbral),
  });

  if (cantidad > 0) {
    await registrarMovimientoViaApi(api, {
      productoId: producto.id,
      tipo: "compra",
      cantidad,
      ...(ubicacionId ? { ubicacionId } : {}),
    });
  }

  return producto;
}

/**
 * El invariante del modelo hibrido, contra la base, para un producto:
 * `STOCK.cantidad = SUM(MOVIMIENTO.cantidad)` en cada ubicacion, y ningun
 * saldo negativo.
 *
 * No es el `toEqual` directo de `atomicidad-movimientos.spec.js` porque aca hay
 * ubicaciones con fila de stock y sin movimientos: el alta con stock 0 crea la
 * fila en «Principal» aunque toda la mercaderia entre por «Depósito». Para esa
 * fila la suma del libro es 0, que es lo que se compara.
 */
async function verificarInvariante(base, productoId) {
  const saldos = await base.saldosDe(productoId);
  const libro = new Map(
    (await base.sumasDelLibro(productoId)).map((fila) => [
      fila.ubicacion_id,
      fila.cantidad,
    ]),
  );

  for (const fila of saldos) {
    expect(
      fila.cantidad,
      `stock negativo en la ubicación ${fila.ubicacion_id}`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      fila.cantidad,
      `STOCK no coincide con SUM(MOVIMIENTO) en la ubicación ${fila.ubicacion_id}`,
    ).toBe(libro.get(fila.ubicacion_id) ?? 0);

    libro.delete(fila.ubicacion_id);
  }

  expect(
    [...libro.keys()],
    "hay movimientos en una ubicación que no tiene fila de stock",
  ).toEqual([]);
}

/** Los cuerpos de dos respuestas, para el mensaje de una asercion. */
async function detalle(...respuestas) {
  const textos = await Promise.all(respuestas.map((una) => una.text()));
  return textos.join(" · ");
}

test.describe("HU-34 — Operación de varios productos (API)", () => {
  test("si falla el último renglón no queda ninguno y se informa cuál", async ({
    api,
    base,
  }) => {
    const productos = [
      await productoConStock(api, 10),
      await productoConStock(api, 10),
      await productoConStock(api, 10),
    ];

    // Ordenados por id, y el que se queda sin stock al final de ese orden: el
    // backend aplica los renglones ordenados por producto, asi que de esta
    // forma los dos primeros YA SE GRABARON dentro de la transaccion cuando el
    // tercero falla. Es el caso que de verdad prueba el «todo o nada»: si el
    // que falla se aplicara primero, no habria nada que deshacer.
    productos.sort((a, b) => (a.id < b.id ? -1 : 1));
    const sinStock = productos[2];
    await registrarMovimientoViaApi(api, {
      productoId: sinStock.id,
      tipo: "venta",
      cantidad: 8,
    });

    const antes = await Promise.all(
      productos.map(async (producto) => ({
        movimientos: await base.movimientosDe(producto.id),
        saldos: await base.saldosDe(producto.id),
      })),
    );

    const respuesta = await enviarOperacion(api, {
      tipo: "venta",
      renglones: [
        { productoId: productos[0].id, cantidad: 3 },
        { productoId: productos[1].id, cantidad: 3 },
        { productoId: sinStock.id, cantidad: 5 },
      ],
    });

    expect(respuesta.status(), await respuesta.text()).toBe(409);
    expect(await respuesta.json()).toEqual({
      error: "Stock insuficiente: hay 2 unidades disponibles y se intentan descontar 5",
      // La posicion en la lista enviada, empezando en 0.
      renglon: 2,
    });

    // Ni un renglon: el libro y los saldos de los tres quedaron como estaban.
    for (const [indice, producto] of productos.entries()) {
      expect(
        await base.movimientosDe(producto.id),
        `el renglón ${indice} dejó un movimiento`,
      ).toEqual(antes[indice].movimientos);
      expect(
        await base.saldosDe(producto.id),
        `el renglón ${indice} tocó el saldo`,
      ).toEqual(antes[indice].saldos);
      await verificarInvariante(base, producto.id);
    }
  });

  test("una compra con proveedor lo guarda en todos sus movimientos", async ({
    api,
    base,
  }) => {
    const productos = [
      await productoConStock(api, 0),
      await productoConStock(api, 0),
      await productoConStock(api, 0),
    ];
    const deposito = await crearUbicacionViaApi(api, DEPOSITO);
    const principal = ubicacionPorNombre(await leerUbicaciones(api), PRINCIPAL);
    const proveedor = await crearProveedorViaApi(api);

    const renglones = [
      { productoId: productos[0].id, cantidad: 12, ubicacionId: principal.id },
      { productoId: productos[1].id, cantidad: 6, ubicacionId: deposito.id },
      { productoId: productos[2].id, cantidad: 4, ubicacionId: principal.id },
    ];

    const { renglones: resultado } = await registrarOperacionViaApi(api, {
      tipo: "compra",
      proveedorId: proveedor.id,
      renglones,
    });

    // Un resultado por renglon, en el orden en que se mandaron (el backend los
    // aplica en otro), con la cantidad ya con signo y el proveedor puesto.
    expect(resultado).toHaveLength(3);
    for (const [indice, enviado] of renglones.entries()) {
      expect(resultado[indice].movimiento).toMatchObject({
        productoId: enviado.productoId,
        ubicacionId: enviado.ubicacionId,
        tipo: "compra",
        cantidad: enviado.cantidad,
        proveedorId: proveedor.id,
      });
    }

    // Y el libro lo dice igual: los tres movimientos del proveedor son estos.
    const porProveedor = await api.get(
      `/api/movimientos?proveedorId=${proveedor.id}`,
    );
    expect(porProveedor.status()).toBe(200);
    const { movimientos } = await porProveedor.json();
    expect(movimientos.map((uno) => uno.id).sort()).toEqual(
      resultado.map((uno) => uno.movimiento.id).sort(),
    );

    // Cada saldo en su ubicacion, no solo el total: un renglon aplicado al
    // estante equivocado daria el mismo total.
    const delSegundo = await leerStock(api, productos[1].id);
    expect(stockEn(await leerStock(api, productos[0].id), PRINCIPAL)).toBe(12);
    expect(stockEn(delSegundo, DEPOSITO)).toBe(6);
    expect(stockEn(delSegundo, PRINCIPAL)).toBe(0);
    expect(stockEn(await leerStock(api, productos[2].id), PRINCIPAL)).toBe(4);

    for (const producto of productos) {
      await verificarInvariante(base, producto.id);
    }
  });

  test("dos operaciones simultáneas con los productos en orden inverso no terminan en un 500", async ({
    api,
    base,
  }) => {
    for (let vuelta = 1; vuelta <= VUELTAS; vuelta += 1) {
      await test.step(`vuelta ${vuelta} de ${VUELTAS}`, async () => {
        const p = await productoConStock(api, 20);
        const q = await productoConStock(api, 20);

        // Hay de sobra para las dos: lo unico que puede hacerlas caer es que se
        // bloqueen entre ellas.
        const [una, otra] = await Promise.all([
          enviarOperacion(api, {
            tipo: "venta",
            renglones: [
              { productoId: p.id, cantidad: 3 },
              { productoId: q.id, cantidad: 3 },
            ],
          }),
          enviarOperacion(api, {
            tipo: "venta",
            renglones: [
              { productoId: q.id, cantidad: 4 },
              { productoId: p.id, cantidad: 4 },
            ],
          }),
        ]);

        expect(
          [una.status(), otra.status()],
          await detalle(una, otra),
        ).toEqual([201, 201]);

        expect((await leerStock(api, p.id)).total).toBe(13);
        expect((await leerStock(api, q.id)).total).toBe(13);
        await verificarInvariante(base, p.id);
        await verificarInvariante(base, q.id);
      });
    }
  });

  test("dos operaciones simultáneas de los mismos productos desde ubicaciones distintas no terminan en un 500", async ({
    api,
    base,
  }) => {
    // Es el caso del bloqueo cruzado (deadlock): las dos tocan filas de
    // `stock` DISTINTAS, asi que no se ordenan ahi, y se encuentran recien en
    // la fila de `producto` al evaluar la alerta. Lo que lo evita del lado del
    // backend es que `leerSituacion` (alertas.service.js) toma ese candado con
    // `FOR NO KEY UPDATE`, que no choca con el que toma la clave foranea al
    // insertar el movimiento; con un `FOR UPDATE` las dos transacciones se
    // esperarian entre si y Postgres cortaria una con 40P01.
    //
    // El umbral de 16 esta elegido para que la alerta dependa de LAS DOS
    // ventas: las compras dejan 20 (por encima), cada venta sola deja 18 o 17
    // (todavia por encima) y recien las dos juntas dejan 15. O sea que la
    // alerta solo aparece si la evaluacion que corre segunda ve el saldo que
    // dejo la primera; si leyera un total desactualizado, no aparece ninguna.
    // Eso lo sostiene que `leerSituacion` lee el total en una consulta APARTE,
    // despues de tener el candado, y no en la misma que lo pide.
    //
    // El primer alta crea «Principal», que hace falta antes de leerla; con un
    // comercio sin productos todavia no existe.
    await productoConStock(api, 0);
    const principal = ubicacionPorNombre(await leerUbicaciones(api), PRINCIPAL);
    const deposito = await crearUbicacionViaApi(api, DEPOSITO);

    for (let vuelta = 1; vuelta <= VUELTAS; vuelta += 1) {
      await test.step(`vuelta ${vuelta} de ${VUELTAS}`, async () => {
        const productos = [];
        for (let i = 0; i < 2; i += 1) {
          const producto = await productoConStock(api, 10, {
            ubicacionId: principal.id,
            umbral: 16,
          });
          await registrarMovimientoViaApi(api, {
            productoId: producto.id,
            ubicacionId: deposito.id,
            tipo: "compra",
            cantidad: 10,
          });
          productos.push(producto);
        }
        const [p, q] = productos;

        const [desdePrincipal, desdeDeposito] = await Promise.all([
          enviarOperacion(api, {
            tipo: "venta",
            renglones: [
              { productoId: p.id, cantidad: 2, ubicacionId: principal.id },
              { productoId: q.id, cantidad: 2, ubicacionId: principal.id },
            ],
          }),
          enviarOperacion(api, {
            tipo: "venta",
            renglones: [
              { productoId: q.id, cantidad: 3, ubicacionId: deposito.id },
              { productoId: p.id, cantidad: 3, ubicacionId: deposito.id },
            ],
          }),
        ]);

        expect(
          [desdePrincipal.status(), desdeDeposito.status()],
          await detalle(desdePrincipal, desdeDeposito),
        ).toEqual([201, 201]);

        for (const producto of [p, q]) {
          const stock = await leerStock(api, producto.id);
          expect(stockEn(stock, PRINCIPAL)).toBe(8);
          expect(stockEn(stock, DEPOSITO)).toBe(7);
          await verificarInvariante(base, producto.id);
        }

        // Entre las dos dejaron a cada producto en falta (15 <= 16): una sola
        // alerta activa por producto, no dos ni ninguna. La que abrio la
        // primera compra (10 <= 16) ya la cerro la segunda (20 > 16).
        const { alertas } = await leerAlertasViaApi(api);
        for (const producto of [p, q]) {
          expect(
            alertas.filter((una) => una.producto.id === producto.id),
            "una alerta activa por producto",
          ).toHaveLength(1);
        }
      });
    }
  });

  test("una operación y una venta suelta que compiten por las mismas unidades: una entra y la otra no", async ({
    api,
    base,
  }) => {
    for (let vuelta = 1; vuelta <= VUELTAS; vuelta += 1) {
      await test.step(`vuelta ${vuelta} de ${VUELTAS}`, async () => {
        const p = await productoConStock(api, 10);
        const q = await productoConStock(api, 10);

        // Las dos quieren 6 de las 10 de P: entra exactamente una.
        const [operacion, suelta] = await Promise.all([
          enviarOperacion(api, {
            tipo: "venta",
            renglones: [
              { productoId: q.id, cantidad: 1 },
              { productoId: p.id, cantidad: 6 },
            ],
          }),
          enviarMovimiento(api, { productoId: p.id, tipo: "venta", cantidad: 6 }),
        ]);

        const estados = [operacion.status(), suelta.status()];
        expect(
          [...estados].sort(),
          `una tiene que entrar y la otra quedar en 409: ${await detalle(operacion, suelta)}`,
        ).toEqual([201, 409]);

        // Si gano la operacion, Q tambien bajo; si gano la venta suelta, la
        // operacion no dejo nada —tampoco el renglon de Q, que si tenia stock.
        const ganoLaOperacion = operacion.status() === 201;
        expect((await leerStock(api, p.id)).total).toBe(4);
        expect((await leerStock(api, q.id)).total).toBe(ganoLaOperacion ? 9 : 10);

        if (!ganoLaOperacion) {
          expect((await operacion.json()).renglon).toBe(1);
        }

        await verificarInvariante(base, p.id);
        await verificarInvariante(base, q.id);
      });
    }
  });

  test("las alertas: una por producto que cruza el umbral, ninguna si la operación se rechaza y se cierran con una compra", async ({
    api,
  }) => {
    const cruzaA = await productoConStock(api, 10, { umbral: 5 });
    const cruzaB = await productoConStock(api, 10, { umbral: 5 });
    const noCruza = await productoConStock(api, 10, { umbral: 5 });

    // 10 - 6 = 4 <= 5, y 10 - 5 = 5 <= 5 (alcanzar el umbral ya es estar en
    // falta); 10 - 2 = 8 no.
    await registrarOperacionViaApi(api, {
      tipo: "venta",
      renglones: [
        { productoId: cruzaA.id, cantidad: 6 },
        { productoId: cruzaB.id, cantidad: 5 },
        { productoId: noCruza.id, cantidad: 2 },
      ],
    });

    const idsConAlerta = async () =>
      (await leerAlertasViaApi(api)).alertas.map((una) => una.producto.id).sort();

    expect(await idsConAlerta()).toEqual([cruzaA.id, cruzaB.id].sort());

    // Una operacion que habria dejado en falta a `rechazado`, pero que se cae
    // por el otro renglon: no puede quedar una alerta de algo que no paso.
    const rechazado = await productoConStock(api, 10, { umbral: 5 });
    const sinStock = await productoConStock(api, 1);

    const rechazada = await enviarOperacion(api, {
      tipo: "venta",
      renglones: [
        { productoId: rechazado.id, cantidad: 6 },
        { productoId: sinStock.id, cantidad: 5 },
      ],
    });
    expect(rechazada.status(), await rechazada.text()).toBe(409);
    expect(await idsConAlerta()).toEqual([cruzaA.id, cruzaB.id].sort());

    // Una compra de los dos los saca de la falta y cierra sus alertas.
    await registrarOperacionViaApi(api, {
      tipo: "compra",
      renglones: [
        { productoId: cruzaA.id, cantidad: 10 },
        { productoId: cruzaB.id, cantidad: 10 },
      ],
    });
    expect(await idsConAlerta()).toEqual([]);
  });

  test("no se puede operar con productos, ubicaciones ni proveedores de otro comercio", async ({
    api,
    base,
    playwright,
  }) => {
    const propio = await productoConStock(api, 10);
    const otro = await crearOtroComercio(playwright);

    try {
      const ajeno = await crearProductoViaApi(otro.api, { stockActual: "10" });
      const ubicacionAjena = await crearUbicacionViaApi(otro.api, "Depósito ajeno");
      const proveedorAjeno = await crearProveedorViaApi(otro.api);

      const antes = {
        propio: await base.movimientosDe(propio.id),
        ajeno: await base.movimientosDe(ajeno.id),
      };

      const casos = [
        {
          caso: "producto de otro comercio",
          body: {
            tipo: "venta",
            renglones: [
              { productoId: propio.id, cantidad: 1 },
              { productoId: ajeno.id, cantidad: 1 },
            ],
          },
          esperado: { error: "El producto no existe", renglon: 1 },
        },
        {
          caso: "ubicación de otro comercio",
          body: {
            tipo: "venta",
            renglones: [
              { productoId: propio.id, cantidad: 1 },
              { productoId: propio.id, cantidad: 1, ubicacionId: ubicacionAjena.id },
            ],
          },
          esperado: { error: "La ubicación no existe", renglon: 1 },
        },
        {
          // Sin `renglon`: el proveedor es de la operacion entera, no de un
          // renglon.
          caso: "proveedor de otro comercio",
          body: {
            tipo: "compra",
            proveedorId: proveedorAjeno.id,
            renglones: [{ productoId: propio.id, cantidad: 1 }],
          },
          esperado: { error: "El proveedor no existe" },
        },
      ];

      for (const { caso, body, esperado } of casos) {
        const respuesta = await enviarOperacion(api, body);

        // 404 y no 403: decir «existe pero no es tuyo» filtraria informacion
        // del otro comercio.
        expect(respuesta.status(), `${caso}: ${await respuesta.text()}`).toBe(404);
        expect(await respuesta.json(), caso).toEqual(esperado);
      }

      // Nada escrito en ninguno de los dos comercios.
      expect(await base.movimientosDe(propio.id)).toEqual(antes.propio);
      expect(await base.movimientosDe(ajeno.id)).toEqual(antes.ajeno);
      expect((await leerStock(otro.api, ajeno.id)).total).toBe(10);
    } finally {
      await otro.api.dispose();
    }
  });

  test("sin sesión responde 401 y no registra nada", async ({
    api,
    base,
    playwright,
  }) => {
    const producto = await productoConStock(api, 10);
    const antes = await base.movimientosDe(producto.id);

    // `storageState` vacio y no omitido: `newContext()` hereda el del test, y
    // el pedido «sin sesion» saldria con la cookie del comercio (ver
    // `tests/api/alertas.spec.js`).
    const anonimo = await playwright.request.newContext({
      baseURL: BASE_URL,
      storageState: { cookies: [], origins: [] },
    });

    try {
      const respuesta = await enviarOperacion(anonimo, {
        tipo: "venta",
        renglones: [{ productoId: producto.id, cantidad: 1 }],
      });

      expect(respuesta.status()).toBe(401);
      expect(await respuesta.json()).toEqual({ error: "No hay sesion activa" });
    } finally {
      await anonimo.dispose();
    }

    expect(await base.movimientosDe(producto.id)).toEqual(antes);
  });
});
