// ============================================================
// test/validaciones.test.js — Flujo crítico 4: validaciones de la API
// ============================================================
// Los datos inválidos se rechazan en la API aunque no se use el
// formulario: 400 con un mensaje por campo ("campos") y nada se guarda.
// Reglas en src/validaciones.js y en las rutas. Casos manuales
// relacionados: MTC_0490 a MTC_0600.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  CUENTAS,
  SEED,
  contar,
  crearVehiculo,
  iniciarServidor,
  patenteNueva,
  rutNuevo,
  correoNuevo,
  registroDeDatos,
  sesion,
} from "./helpers.js";

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
const manana = new Date(Date.parse(hoy) + 86400000).toISOString().slice(0, 10);

let servidor;
let admin;
let teniente;
const registro = registroDeDatos();

before(async () => {
  servidor = await iniciarServidor();
  admin = await sesion(servidor.url, CUENTAS.admin);
  teniente = await sesion(servidor.url, CUENTAS.tenienteC1);
});

after(async () => {
  await registro.limpiar();
  await servidor.cerrar();
});

// Si una regresión deja guardar algo que debía rechazarse, se anota para
// borrarlo al final (varias pruebas usan vehículos del seed).
function anotarCreado(tabla, fila) {
  const c = registro.creados;
  if (tabla === "vehiculo") c.vehiculos.push(fila.id_vehiculo);
  if (tabla === "usuario") c.usuarios.push(fila.id_usuario);
  if (tabla === "reporte_falla") c.fallas.push(fila.id_reporte_falla);
  if (tabla === "mantencion") c.mantenciones.push(fila.id_mantencion);
  if (fila.id_vehiculo && tabla !== "vehiculo") c.recalcular.push(fila.id_vehiculo);
}

// Envía el POST y comprueba 400, los campos con error y que la tabla
// no cambió.
async function rechaza(cliente, ruta, tabla, body, camposEsperados) {
  const antes = await contar(tabla);
  const r = await cliente.post(ruta, body);
  if (r.status === 201) anotarCreado(tabla, r.body);
  assert.equal(r.status, 400, `${ruta} debe responder 400: ${JSON.stringify(r.body)}`);
  for (const campo of camposEsperados) {
    assert.ok(r.body.campos?.[campo], `falta el error del campo "${campo}": ${JSON.stringify(r.body.campos)}`);
  }
  assert.equal(await contar(tabla), antes, `no se debe guardar nada en ${tabla}`);
  return r.body;
}

describe("vehículos (HU03)", () => {
  test("rechaza un vehículo inválido campo por campo (MTC_0520)", async () => {
    await rechaza(teniente, "/vehiculos", "vehiculo", {
      nomenclatura: "Bomba 1",
      tipo: "Tanque",
      patente: "ABCD12",
      marca: "Mercedez",
      ano_fabricacion: 1940,
      id_compania: SEED.compania1,
    }, ["nomenclatura", "tipo", "patente", "marca", "ano_fabricacion"]);
  });

  test("normaliza la patente y no permite repetirla (MTC_0490)", async () => {
    const patente = await patenteNueva();
    const conGuion = `${patente.slice(0, 4)}-${patente.slice(4)}`.toLowerCase();
    const creado = await crearVehiculo(teniente, registro, SEED.compania1, { patente: conGuion });
    assert.equal(creado.patente, patente, "KLHT-21 se guarda como KLHT21");

    const repetido = await teniente.post("/vehiculos", {
      nomenclatura: "PA-999",
      tipo: "Bomba",
      patente,
      marca: "Iveco",
      ano_fabricacion: 2020,
      id_compania: SEED.compania1,
    });
    if (repetido.status === 201) anotarCreado("vehiculo", repetido.body);
    assert.equal(repetido.status, 409);
  });

  test("la nomenclatura no se repite dentro de la compañía (MTC_0500)", async () => {
    const creado = await crearVehiculo(teniente, registro, SEED.compania1);
    const r = await teniente.post("/vehiculos", {
      nomenclatura: creado.nomenclatura.toLowerCase(),
      tipo: "Bomba",
      patente: await patenteNueva(),
      marca: "Iveco",
      ano_fabricacion: 2020,
      id_compania: SEED.compania1,
    });
    if (r.status === 201) anotarCreado("vehiculo", r.body);
    assert.equal(r.status, 409);
  });
});

describe("usuarios (HU15)", () => {
  test("rechaza RUT, nombre, correo, contraseña y rol inválidos (MTC_0600)", async () => {
    await rechaza(admin, "/usuarios", "usuario", {
      rut: "12345678-0",
      nombre_completo: "J4",
      email: "x@y",
      password: "abc",
      id_rol: 99,
      id_compania: SEED.compania1,
    }, ["rut", "nombre_completo", "email", "password", "id_rol"]);
  });

  test("no repite el RUT ni el correo aunque cambie el formato (MTC_0590)", async () => {
    const rut = await rutNuevo();
    const email = correoNuevo();
    const datos = {
      rut,
      nombre_completo: "Persona de Prueba",
      email,
      password: "ClaveDePrueba1",
      id_rol: SEED.rol.bombero,
      id_compania: SEED.compania1,
    };
    const creado = await admin.post("/usuarios", datos);
    assert.equal(creado.status, 201);
    registro.creados.usuarios.push(creado.body.id_usuario);
    assert.equal("password" in creado.body, false, "la respuesta no trae la contraseña");

    const [cuerpo, dv] = rut.split("-");
    const rutConPuntos = `${cuerpo.slice(0, -6)}.${cuerpo.slice(-6, -3)}.${cuerpo.slice(-3)}-${dv}`;
    const mismoRut = await admin.post("/usuarios", { ...datos, rut: rutConPuntos, email: correoNuevo() });
    const mismoCorreo = await admin.post("/usuarios", { ...datos, rut: await rutNuevo(), email: email.toUpperCase() });
    for (const r of [mismoRut, mismoCorreo]) if (r.status === 201) anotarCreado("usuario", r.body);
    assert.equal(mismoRut.status, 409);
    assert.equal(mismoCorreo.status, 409);
  });
});

describe("fallas (HU05)", () => {
  test("exige urgencia y una descripción de al menos 10 caracteres (MTC_0530)", async () => {
    await rechaza(teniente, "/fallas", "reporte_falla", {
      id_vehiculo: SEED.vehiculoC1,
      descripcion: "corta",
    }, ["urgencia", "descripcion"]);

    await rechaza(teniente, "/fallas", "reporte_falla", {
      id_vehiculo: SEED.vehiculoC1,
      urgencia: "urgentisima",
      descripcion: "Descripción suficientemente larga",
    }, ["urgencia"]);
  });
});

describe("mantenciones (HU07)", () => {
  const base = {
    id_vehiculo: SEED.vehiculoC1,
    id_tipo_mantencion: SEED.tipoMantencion.preventiva,
    fecha_ingreso: hoy,
    proveedor: "Taller de prueba",
    detalle_trabajo: "Detalle válido de la mantención de prueba",
  };

  test("exige tipo, fecha de ingreso, taller y detalle", async () => {
    await rechaza(teniente, "/mantenimientos", "mantencion", {
      id_vehiculo: SEED.vehiculoC1,
    }, ["id_tipo_mantencion", "fecha_ingreso", "proveedor", "detalle_trabajo"]);
  });

  test("la fecha de ingreso no puede ser futura ni anterior al año del vehículo (MTC_0540)", async () => {
    await rechaza(teniente, "/mantenimientos", "mantencion", { ...base, fecha_ingreso: manana }, ["fecha_ingreso"]);
    await rechaza(teniente, "/mantenimientos", "mantencion", { ...base, fecha_ingreso: "2018-06-01" }, ["fecha_ingreso"]);
  });

  test("el kilometraje es entero y dentro del rango (MTC_0550)", async () => {
    await rechaza(teniente, "/mantenimientos", "mantencion", { ...base, kilometraje_ingreso: 12.5 }, ["kilometraje_ingreso"]);
    await rechaza(teniente, "/mantenimientos", "mantencion", { ...base, kilometraje_ingreso: 3000000 }, ["kilometraje_ingreso"]);
  });

  test("los montos son pesos enteros y obligatorios al finalizar (MTC_0560)", async () => {
    await rechaza(teniente, "/mantenimientos", "mantencion", { ...base, costo_repuestos: 1000.5 }, ["costo_repuestos"]);
    await rechaza(teniente, "/mantenimientos", "mantencion", { ...base, fecha_salida: hoy }, ["costo_repuestos", "mano_obra"]);
  });

  test("el taller y el detalle tienen un largo mínimo (MTC_0570)", async () => {
    await rechaza(teniente, "/mantenimientos", "mantencion", {
      ...base,
      proveedor: "TC",
      detalle_trabajo: "aceite",
    }, ["proveedor", "detalle_trabajo"]);
  });
});
