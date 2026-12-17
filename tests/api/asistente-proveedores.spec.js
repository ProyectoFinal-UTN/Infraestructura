import { expect, test } from "../soporte/fixtures.js";
import { BASE_URL } from "../soporte/entorno.js";
import {
  asociarProveedorViaApi,
  crearProductoViaApi,
  crearProveedorViaApi,
  registrarMovimientoViaApi,
} from "../soporte/datos.js";
import { crearCompraViaApi } from "../soporte/comprasProveedor.js";
import { crearOtroComercio, sumarMiembro } from "../soporte/equipo.js";

/**
 * El asistente contesta sobre proveedores, compras e indicadores (HU-33),
 * contra el stack real y sin navegador.
 *
 * El stack corre sin key del AI Gateway, así que todo pasa por el modo
 * degradado (HU-28): lo que se verifica es que esas reglas responden con los
 * datos del comercio que pregunta, y que los indicadores respetan el rol igual
 * que el dashboard. Ningún test llama al modelo de lenguaje.
 */
const RUTA = "/api/asistente/consultas";

/**
 * Un nombre único y solo con letras. Con números, "los últimos 15 días" y
 * "Distribuidora 123" se confundirían al sacar la ventana de la pregunta, y el
 * test estaría probando la casualidad de los nombres y no la regla.
 */
function nombreUnico(base) {
  const letras = Math.random()
    .toString(36)
    .replace(/[^a-z]/g, "")
    .slice(0, 6);
  return `${base} ${letras}`;
}

async function preguntar(api, pregunta) {
  const respuesta = await api.post(RUTA, { data: { pregunta } });

  expect(respuesta.status()).toBe(200);

  const cuerpo = await respuesta.json();
  expect(cuerpo.modo).toBe("limitado");

  return cuerpo.respuesta;
}

/** Un proveedor con contacto, asociado a un producto, con dos compras. */
async function escenario(api) {
  const proveedor = await crearProveedorViaApi(api, {
    nombre: nombreUnico("Mayorista"),
    contacto: "Juan Pérez",
    telefono: "11 4444-5555",
    correo: "ventas@mayorista.test",
  });
  const producto = await crearProductoViaApi(api, {
    nombre: nombreUnico("Yerba"),
    stockActual: "20",
  });

  await asociarProveedorViaApi(api, producto.id, proveedor.id);
  await crearCompraViaApi(api, {
    productoId: producto.id,
    proveedorId: proveedor.id,
    cantidad: 7,
  });
  await crearCompraViaApi(api, {
    productoId: producto.id,
    proveedorId: proveedor.id,
    cantidad: 5,
  });

  return { proveedor, producto };
}

test.describe("Asistente — proveedores y compras (HU-33)", () => {
  test("a quién le compro un producto: nombra al proveedor con su teléfono", async ({
    api,
  }) => {
    const { proveedor, producto } = await escenario(api);

    const respuesta = await preguntar(api, `¿A quién le compro ${producto.nombre}?`);

    expect(respuesta).toBe(
      `El proveedor de ${producto.nombre} es ${proveedor.nombre} (contacto Juan Pérez, tel. 11 4444-5555, ventas@mayorista.test).`,
    );
  });

  test("los datos de contacto de un proveedor", async ({ api }) => {
    const { proveedor, producto } = await escenario(api);

    const respuesta = await preguntar(
      api,
      `¿Cuál es el teléfono de ${proveedor.nombre}?`,
    );

    expect(respuesta).toContain("tel. 11 4444-5555");
    expect(respuesta).toContain(`Te provee ${producto.nombre}`);
  });

  test("qué le compré a un proveedor este mes, agrupado por producto", async ({
    api,
  }) => {
    const { proveedor, producto } = await escenario(api);

    const respuesta = await preguntar(
      api,
      `¿Qué le compré a ${proveedor.nombre} este mes?`,
    );

    expect(respuesta).toBe(
      `A ${proveedor.nombre} le hiciste 2 compras en los últimos 30 días:\n• ${producto.nombre}: 12 unidades (2 compras)`,
    );
  });

  test("no le cuenta a un comercio los proveedores de otro", async ({
    api,
    playwright,
  }) => {
    const { proveedor } = await escenario(api);
    const otro = await crearOtroComercio(playwright);

    try {
      const respuesta = await otro.api.post(RUTA, {
        data: { pregunta: `¿Cuál es el teléfono de ${proveedor.nombre}?` },
      });
      const cuerpo = await respuesta.json();

      expect(cuerpo.respuesta).not.toContain("11 4444-5555");
      expect(cuerpo.respuesta).toMatch(/^No encontré ningún proveedor ni producto/);
    } finally {
      await otro.api.dispose();
    }
  });

  test("los precios siguen sin datos, aunque la pregunta nombre a un proveedor", async ({
    api,
  }) => {
    const respuesta = await preguntar(api, "¿Cuánto me cobra mi proveedor?");

    expect(respuesta).toMatch(/^Todavía no hay precios ni montos cargados/);
  });
});

test.describe("Asistente — indicadores según el rol (HU-33)", () => {
  test("el propietario recibe lo más vendido", async ({ api }) => {
    const producto = await crearProductoViaApi(api, {
      nombre: nombreUnico("Alfajor"),
      stockActual: "30",
    });
    await registrarMovimientoViaApi(api, {
      productoId: producto.id,
      tipo: "venta",
      cantidad: 4,
    });

    const respuesta = await preguntar(api, "¿Qué es lo que más vendo?");

    expect(respuesta).toMatch(/^Lo más vendido en los últimos 30 días:/);
    expect(respuesta).toContain(`${producto.nombre}: 4 unidades en 1 venta`);
  });

  test("el empleado no recibe los indicadores, igual que en el dashboard", async ({
    api,
    playwright,
  }) => {
    const producto = await crearProductoViaApi(api, {
      nombre: nombreUnico("Alfajor"),
      stockActual: "30",
    });
    await registrarMovimientoViaApi(api, {
      productoId: producto.id,
      tipo: "venta",
      cantidad: 4,
    });

    const empleado = await sumarMiembro(playwright, api, { rol: "empleado" });
    const contexto = await playwright.request.newContext({
      baseURL: BASE_URL,
      storageState: empleado.storageState,
    });

    try {
      const respuesta = await preguntar(contexto, "¿Qué es lo que más vendo?");

      expect(respuesta).toMatch(/los ven el propietario y el gerente/);
      expect(respuesta).not.toContain(producto.nombre);

      // Lo que sí ve: los proveedores, como en su pantalla.
      const proveedores = await preguntar(contexto, "¿Quiénes son mis proveedores?");
      expect(proveedores).not.toMatch(/no tenés acceso/);
    } finally {
      await contexto.dispose();
    }
  });
});
