// ============================================================
// test/flujoFalla.test.js — Flujo crítico 3: una falla de principio a fin
// ============================================================
// HU05 -> HU06 -> HU07 sobre un vehículo creado para la prueba:
//   bombero reporta (pendiente, vehículo "no_operativo")
//   -> teniente deriva (derivado, aviso al Inspector, HU11)
//   -> inspector registra la mantención (vehículo "en_mantencion")
//   -> inspector la finaliza (falla "resuelto", vehículo "operativo").
// El estado del vehículo nunca se pone a mano: lo recalcula la API
// (src/estadoVehiculo.js). Los pasos dependen del anterior, así que
// van en orden dentro de un mismo describe.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { CUENTAS, SEED, crearVehiculo, iniciarServidor, registroDeDatos, sesion } from "./helpers.js";

// "Hoy" en Chile, como lo calcula la API (nunca en UTC).
const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());

let servidor;
let bombero;
let teniente;
let inspector;
const registro = registroDeDatos();

before(async () => {
  servidor = await iniciarServidor();
  bombero = await sesion(servidor.url, CUENTAS.bomberoC1);
  teniente = await sesion(servidor.url, CUENTAS.tenienteC1);
  inspector = await sesion(servidor.url, CUENTAS.inspectorC1);
});

after(async () => {
  await registro.limpiar();
  await servidor.cerrar();
});

const estadoDe = async (idVehiculo) => (await teniente.get(`/vehiculos/${idVehiculo}`)).body.estado_vehiculo;

describe("flujo de una falla: reportar → derivar → mantención → operativo", () => {
  let vehiculo;
  let falla;
  let mantencion;

  test("el vehículo nuevo parte operativo", async () => {
    vehiculo = await crearVehiculo(teniente, registro, SEED.compania1);
    assert.equal(await estadoDe(vehiculo.id_vehiculo), "operativo");
  });

  test("HU05: el bombero reporta la falla y el vehículo queda no operativo", async () => {
    const r = await bombero.post("/fallas", {
      id_vehiculo: vehiculo.id_vehiculo,
      urgencia: "alta",
      descripcion: "Pérdida de presión en la bomba principal (prueba automatizada)",
    });
    assert.equal(r.status, 201);
    falla = r.body;
    assert.equal(falla.estado_reporte, "pendiente");
    assert.equal(falla.urgencia, "alta");
    assert.equal(await estadoDe(vehiculo.id_vehiculo), "no_operativo");
  });

  test("HU11: la compañía recibe el aviso, salvo quien reportó", async () => {
    const avisos = async (c) =>
      (await c.get("/notificaciones")).body.notificaciones.filter(
        (n) => n.id_reporte_falla === falla.id_reporte_falla
      );
    assert.ok((await avisos(teniente)).length >= 1, "el teniente recibe el aviso");
    assert.equal((await avisos(bombero)).length, 0, "quien reporta no se avisa a sí mismo");
  });

  test("una mantención no se puede asociar a una falla pendiente", async () => {
    const r = await inspector.post("/mantenimientos", {
      id_vehiculo: vehiculo.id_vehiculo,
      id_tipo_mantencion: SEED.tipoMantencion.reactiva,
      fecha_ingreso: hoy,
      proveedor: "Taller de prueba",
      detalle_trabajo: "No debería guardarse: la falla aún no está derivada",
      id_reporte_falla: falla.id_reporte_falla,
    });
    assert.equal(r.status, 409);
  });

  test("HU06: el teniente deriva la falla y el inspector recibe el aviso", async () => {
    const r = await teniente.patch(`/fallas/${falla.id_reporte_falla}/derivar`);
    assert.equal(r.status, 200);
    assert.equal(r.body.estado_reporte, "derivado");
    assert.ok(r.body.fecha_derivacion);

    const avisos = (await inspector.get("/notificaciones")).body.notificaciones;
    assert.ok(avisos.some((n) => n.id_reporte_falla === falla.id_reporte_falla && n.tipo === "falla_derivada"));
  });

  test("derivar dos veces la misma falla responde 409", async () => {
    assert.equal((await teniente.patch(`/fallas/${falla.id_reporte_falla}/derivar`)).status, 409);
  });

  test("HU07: el inspector registra la mantención y el vehículo queda en mantención", async () => {
    const r = await inspector.post("/mantenimientos", {
      id_vehiculo: vehiculo.id_vehiculo,
      id_tipo_mantencion: SEED.tipoMantencion.reactiva,
      fecha_ingreso: hoy,
      kilometraje_ingreso: 15000,
      proveedor: "Taller de prueba",
      detalle_trabajo: "Cambio de sellos de la bomba principal (prueba automatizada)",
      id_reporte_falla: falla.id_reporte_falla,
    });
    assert.equal(r.status, 201);
    mantencion = r.body;
    assert.equal(mantencion.estado_mantencion, "en_proceso");
    assert.equal(mantencion.estado_vehiculo, "en_mantencion");
    assert.equal(await estadoDe(vehiculo.id_vehiculo), "en_mantencion");
  });

  test("finalizar exige repuestos y mano de obra", async () => {
    const r = await inspector.patch(`/mantenimientos/${mantencion.id_mantencion}/finalizar`, {
      fecha_salida: hoy,
    });
    assert.equal(r.status, 400);
    assert.ok(r.body.campos.costo_repuestos);
    assert.ok(r.body.campos.mano_obra);
  });

  test("al finalizar, la falla queda resuelta y el vehículo vuelve a operativo", async () => {
    const r = await inspector.patch(`/mantenimientos/${mantencion.id_mantencion}/finalizar`, {
      fecha_salida: hoy,
      costo_repuestos: 120000,
      mano_obra: 80000,
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.estado_mantencion, "finalizada");
    assert.equal(Number(r.body.costo_total), 200000, "la API calcula el costo total");
    assert.equal(r.body.estado_vehiculo, "operativo");

    const resuelta = (await teniente.get(`/fallas/${falla.id_reporte_falla}`)).body;
    assert.equal(resuelta.estado_reporte, "resuelto");
    assert.equal(resuelta.id_mantencion, mantencion.id_mantencion);
    assert.equal(await estadoDe(vehiculo.id_vehiculo), "operativo");
  });

  test("una mantención finalizada no se vuelve a finalizar", async () => {
    const r = await inspector.patch(`/mantenimientos/${mantencion.id_mantencion}/finalizar`, {
      fecha_salida: hoy,
      costo_repuestos: 0,
      mano_obra: 0,
    });
    assert.equal(r.status, 409);
  });
});

describe("estado del vehículo con varias fallas", () => {
  test("sigue no operativo mientras quede una falla sin resolver", async () => {
    const vehiculo = await crearVehiculo(teniente, registro, SEED.compania1);
    for (const descripcion of ["Falla uno de la prueba automatizada", "Falla dos de la prueba automatizada"]) {
      const r = await bombero.post("/fallas", { id_vehiculo: vehiculo.id_vehiculo, urgencia: "baja", descripcion });
      assert.equal(r.status, 201);
    }
    const fallas = (await teniente.get(`/fallas?id_vehiculo=${vehiculo.id_vehiculo}`)).body;
    assert.equal(fallas.length, 2);

    const [primera] = fallas;
    await teniente.patch(`/fallas/${primera.id_reporte_falla}/derivar`);
    const m = await inspector.post("/mantenimientos", {
      id_vehiculo: vehiculo.id_vehiculo,
      id_tipo_mantencion: SEED.tipoMantencion.reactiva,
      fecha_ingreso: hoy,
      fecha_salida: hoy,
      costo_repuestos: 0,
      mano_obra: 50000,
      proveedor: "Taller de prueba",
      detalle_trabajo: "Resuelve solo una de las dos fallas (prueba automatizada)",
      id_reporte_falla: primera.id_reporte_falla,
    });
    assert.equal(m.status, 201);
    assert.equal(m.body.estado_mantencion, "finalizada");
    assert.equal(await estadoDe(vehiculo.id_vehiculo), "no_operativo", "la otra falla sigue pendiente");
  });
});
