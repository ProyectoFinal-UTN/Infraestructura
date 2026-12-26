import { expect } from "@playwright/test";

/**
 * Page object de la operacion de varios productos (`/movimientos/varios`,
 * HU-34).
 *
 * Todo se ubica por rol y etiqueta, como en `movimientos.js`. Los `data-testid`
 * se usan solo donde el Frontend los puso para esto: el renglon, el total, la
 * confirmacion y los dos carteles de error. Las trampas propias de esta
 * pantalla:
 *
 * - Hay dos «Cantidad» y dos «Ubicación»: los de la barra para agregar y los de
 *   cada renglon. La barra es un `<fieldset>` con la leyenda «Agregar
 *   producto», asi que sus campos se buscan adentro de ese grupo. Los del
 *   renglon tienen un nombre accesible completo —«Cantidad, renglón 2,
 *   Fideos»—, que es el que se usa: un `nth()` apuntaria a otro renglon en
 *   cuanto se quita uno.
 * - El selector de ubicacion **no existe** con una sola ubicacion (igual que en
 *   HU-13), y el de proveedor solo en una compra y si el comercio tiene
 *   proveedores. No estan ocultos: no se renderizan.
 * - El boton de confirmar cambia de texto: «Confirmar operación» sin tipo,
 *   «Confirmar venta»/«Confirmar compra», «Registrando…» mientras envia. Se
 *   busca por el de cada momento.
 * - El tipo son dos radios, y ninguno viene marcado.
 */

export const RUTA_OPERACION = "/movimientos/varios";

/** El link de «Registrar movimiento» que lleva a esta pantalla. */
export const LINK_A_VARIOS = "¿Son varios productos? Cargalos juntos →";

const ETIQUETA_TIPO = {
  venta: "Venta — sale mercadería",
  compra: "Compra — entra mercadería",
};

const BOTON_CONFIRMAR = {
  venta: "Confirmar venta",
  compra: "Confirmar compra",
};

/** «1 unidad», «3 unidades»; mismo criterio que `cuenta` en el Frontend. */
function cuenta(cantidad, singular, plural) {
  return `${cantidad} ${cantidad === 1 ? singular : plural}`;
}

export class OperacionVarios {
  constructor(page) {
    this.page = page;

    this.titulo = page.getByRole("heading", {
      level: 1,
      name: "Vender o comprar varios productos",
    });
    this.formulario = page.getByRole("form", {
      name: "Operación de varios productos",
    });

    this.proveedor = this.formulario.getByLabel("Proveedor (opcional)");

    this.barra = this.formulario.getByRole("group", { name: "Agregar producto" });
    this.nuevoProducto = this.barra.getByLabel("Producto", { exact: true });
    this.nuevaCantidad = this.barra.getByLabel("Cantidad", { exact: true });
    this.nuevaUbicacion = this.barra.getByLabel("Ubicación", { exact: true });
    this.botonAgregar = this.barra.getByRole("button", { name: "+ Agregar" });

    this.renglones = this.formulario.getByTestId("operacion-renglon");
    this.total = this.formulario.getByTestId("operacion-total");

    this.confirmacion = this.formulario.getByTestId("operacion-confirmacion");
    this.errorRenglon = this.formulario.getByTestId("operacion-error-renglon");
  }

  /**
   * Entra a la pantalla y espera a que tenga datos.
   *
   * Se espera el selector de producto de la barra y no el titulo: el titulo
   * esta desde el primer render, y el selector recien cuando volvieron los GET
   * de productos y ubicaciones. Es lo que hay que tener para poder agregar.
   */
  async ir() {
    await this.page.goto(RUTA_OPERACION);
    await this.esperarCarga();
  }

  async esperarCarga() {
    await expect(this.titulo).toBeVisible();
    await expect(this.nuevoProducto).toBeVisible();
  }

  /** El radio del tipo de operacion. */
  radioTipo(tipo) {
    return this.formulario.getByRole("radio", { name: ETIQUETA_TIPO[tipo] });
  }

  elegirTipo(tipo) {
    return this.radioTipo(tipo).check();
  }

  /**
   * Agrega un producto por la barra.
   *
   * El producto y la ubicacion van por el texto visible de la `<option>` (el
   * nombre): el `value` es un UUID que el test no tiene por que conocer.
   * Despues de agregar se espera a que la cantidad de la barra quede vacia,
   * que es como la pantalla dice «listo, agrega el siguiente».
   */
  async agregar({ producto, cantidad, ubicacion }) {
    await this.nuevoProducto.selectOption({ label: producto });
    await this.nuevaCantidad.fill(String(cantidad));
    if (ubicacion !== undefined) {
      await this.nuevaUbicacion.selectOption({ label: ubicacion });
    }
    await this.botonAgregar.click();
    await expect(this.nuevaCantidad).toHaveValue("");
  }

  /** El renglon N (empezando en 1, como se ve en pantalla). */
  renglon(numero) {
    return this.renglones.nth(numero - 1);
  }

  /** La cantidad del renglon N, por su nombre accesible completo. */
  cantidadDe(numero, producto) {
    return this.formulario.getByLabel(
      `Cantidad, renglón ${numero}, ${producto}`,
      { exact: true },
    );
  }

  quitar(numero, producto) {
    return this.formulario
      .getByRole("button", { name: `Quitar ${producto} (renglón ${numero})` })
      .click();
  }

  /** El boton de confirmar, con el texto que tiene para ese tipo. */
  botonConfirmar(tipo) {
    return this.formulario.getByRole("button", { name: BOTON_CONFIRMAR[tipo] });
  }

  confirmar(tipo) {
    return this.botonConfirmar(tipo).click();
  }

  /**
   * Dos envios del formulario en el mismo tick, sin darle a React la
   * oportunidad de volver a dibujar entre uno y otro.
   *
   * Es lo que el doble clic no alcanza a probar: despues del primer clic React
   * deshabilita el boton, asi que el segundo clic cae sobre un boton
   * deshabilitado y el navegador lo descarta antes de que llegue a la
   * pantalla. Con `requestSubmit()` dos veces seguidas el boton no interviene,
   * y lo unico que puede frenar el segundo envio es el candado de la propia
   * pantalla (`enVuelo`). Mismo recurso que `dobleEnvio` en
   * `transferencias.js` (HU-12).
   */
  dobleEnvio() {
    return this.page.evaluate(() => {
      const formulario = document.querySelector(
        'form[aria-label="Operación de varios productos"]',
      );
      formulario.requestSubmit();
      formulario.requestSubmit();
    });
  }

  /** El «Ir al renglón N» del cartel de error. */
  irAlRenglon(numero) {
    return this.errorRenglon.getByRole("button", {
      name: `Ir al renglón ${numero}`,
    });
  }
}

/** El texto del total: «2 productos · 5 unidades». */
export function totalEsperado(productos, unidades) {
  return `${cuenta(productos, "producto", "productos")} · ${cuenta(unidades, "unidad", "unidades")}`;
}

/**
 * El encabezado de la confirmacion, tal como lo arma la pantalla: «Listo.
 * Registramos la venta: 2 productos, 5 unidades.».
 */
export function encabezadoConfirmacion(tipo, productos, unidades) {
  return (
    `Listo. Registramos la ${tipo}: ` +
    `${cuenta(productos, "producto", "productos")}, ` +
    `${cuenta(unidades, "unidad", "unidades")}.`
  );
}

/**
 * Una linea de la confirmacion: «Fideos: quedó con 18 unidades en Principal.».
 *
 * La frase completa y no un `toContainText(String(saldo))`, por lo mismo que
 * `confirmacionEsperada` en `movimientos.js`: un numero suelto matchea de mas
 * (el nombre del producto lleva digitos).
 */
export function lineaConfirmacion({ producto, saldo, ubicacion }) {
  return `${producto}: quedó con ${cuenta(saldo, "unidad", "unidades")} en ${ubicacion}.`;
}

/**
 * Si el elemento se ve y nada lo tapa, despues de bajar hasta el fondo de la
 * pagina.
 *
 * Es el chequeo de «nada queda tapado» en el celular, donde la navegacion es
 * una barra fija abajo (`fixed bottom-0` en `Navegacion.jsx`). El clic de
 * Playwright ya se niega a hacer clic sobre algo cubierto, pero si lo esta
 * prueba otras posiciones de scroll hasta encontrar una libre, asi que un clic
 * exitoso no alcanza para afirmarlo. Aca se mira en la posicion en que lo
 * veria quien llega al final del formulario: con todo el scroll hecho, el
 * punto central del elemento tiene que ser el elemento (o algo adentro suyo),
 * no la barra.
 *
 * Mide una sola vez y no espera nada, a diferencia de un `expect` de
 * Playwright: se usa dentro de `expect.poll`, para que un aviso que aparece o
 * un scroll de foco que todavia se esta acomodando no lo hagan fallar de a
 * ratos. Lo mismo vale para `desbordeHorizontal`.
 */
export async function seVeSinTapar(locator) {
  await locator.page().evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });

  return locator.evaluate((elemento) => {
    const caja = elemento.getBoundingClientRect();
    const x = caja.left + caja.width / 2;
    const y = caja.top + caja.height / 2;

    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) {
      return false;
    }

    const encima = document.elementFromPoint(x, y);
    return elemento === encima || elemento.contains(encima);
  });
}

/** Cuantos pixeles se sale la pagina a lo ancho (0 = no hay scroll horizontal). */
export function desbordeHorizontal(page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}
