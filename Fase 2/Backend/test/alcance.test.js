// ============================================================
// test/alcance.test.js — Flujo crítico 2: alcance por compañía
// ============================================================
// Un usuario solo ve y modifica datos de su compañía. Un recurso de
// otra compañía se responde como 404 (no 403) para no revelar que
// existe (src/alcance.js). El administrador ve todas.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  CUENTAS,
  SEED,
  contar,
  iniciarServidor,
  nomenclaturaNueva,
  patenteNueva,
  registroDeDatos,
  sesion,
} from "./helpers.js";

let servidor;
let teniente; // Primera Compañía
const registro = registroDeDatos();

before(async () => {
  servidor = await iniciarServidor();
  teniente = await sesion(servidor.url, CUENTAS.tenienteC1);
});

after(async () => {
  await registro.limpiar();
  await servidor.cerrar();
});

describe("alcance por compañía", () => {
  test("los listados traen solo datos de la compañía del usuario", async () => {
    const vehiculos = (await teniente.get("/vehiculos")).body;
    assert.ok(vehiculos.length > 0);
    assert.ok(vehiculos.every((v) => v.id_compania === SEED.compania1));
    assert.ok(!vehiculos.some((v) => v.id_vehiculo === SEED.vehiculoC2));

    for (const ruta of ["/fallas", "/mantenimientos"]) {
      const filas = (await teniente.get(ruta)).body;
      assert.ok(filas.every((f) => f.id_compania === SEED.compania1), `${ruta} filtra por compañía`);
    }
  });

  test("pedir la compañía ajena con ?id_compania= devuelve la lista vacía", async () => {
    for (const ruta of ["/vehiculos", "/fallas", "/mantenimientos"]) {
      const r = await teniente.get(`${ruta}?id_compania=${SEED.compania2}`);
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, [], `${ruta} no muestra la compañía ajena`);
    }
  });

  test("un vehículo de otra compañía responde 404 al verlo o editarlo", async () => {
    assert.equal((await teniente.get(`/vehiculos/${SEED.vehiculoC2}`)).status, 404);
    const editar = await teniente.put(`/vehiculos/${SEED.vehiculoC2}`, {
      nomenclatura: "B-2",
      tipo: "Bomba",
      patente: "LBRC73",
      marca: "Iveco",
      modelo: "Eurocargo 150",
      ano_fabricacion: 2021,
      id_compania: SEED.compania2,
    });
    assert.equal(editar.status, 404);
  });

  test("no se puede reportar una falla ni registrar una mantención en otra compañía", async () => {
    const fallasAntes = await contar("reporte_falla");
    const mantencionesAntes = await contar("mantencion");

    const falla = await teniente.post("/fallas", {
      id_vehiculo: SEED.vehiculoC2,
      urgencia: "media",
      descripcion: "Prueba de alcance: no debería guardarse",
    });
    const mantencion = await teniente.post("/mantenimientos", {
      id_vehiculo: SEED.vehiculoC2,
      id_tipo_mantencion: SEED.tipoMantencion.reactiva,
      fecha_ingreso: "2026-01-10",
      proveedor: "Taller de prueba",
      detalle_trabajo: "Prueba de alcance: no debería guardarse",
    });
    // Si una regresión dejó guardar algo, se borra al final (B-2 es del seed).
    if (falla.status === 201) registro.creados.fallas.push(falla.body.id_reporte_falla);
    if (mantencion.status === 201) registro.creados.mantenciones.push(mantencion.body.id_mantencion);
    registro.creados.recalcular.push(SEED.vehiculoC2);

    assert.equal(falla.status, 404);
    assert.equal(mantencion.status, 404);

    assert.equal(await contar("reporte_falla"), fallasAntes);
    assert.equal(await contar("mantencion"), mantencionesAntes);
  });

  test("no se puede crear un vehículo en otra compañía", async () => {
    const antes = await contar("vehiculo");
    const r = await teniente.post("/vehiculos", {
      nomenclatura: await nomenclaturaNueva(SEED.compania2),
      tipo: "Bomba",
      patente: await patenteNueva(),
      marca: "Iveco",
      ano_fabricacion: 2020,
      id_compania: SEED.compania2,
    });
    if (r.status === 201) registro.creados.vehiculos.push(r.body.id_vehiculo);
    assert.equal(r.status, 403);
    assert.equal(await contar("vehiculo"), antes);
  });

  test("el teniente de la Segunda no ve los vehículos de la Primera", async () => {
    const tenienteC2 = await sesion(servidor.url, CUENTAS.tenienteC2);
    assert.equal((await tenienteC2.get(`/vehiculos/${SEED.vehiculoC1}`)).status, 404);
    const vehiculos = (await tenienteC2.get("/vehiculos")).body;
    assert.ok(vehiculos.every((v) => v.id_compania === SEED.compania2));
  });
});
