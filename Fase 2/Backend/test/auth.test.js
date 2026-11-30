// ============================================================
// test/auth.test.js — Flujo crítico 1: inicio de sesión (HU17)
// ============================================================
// Sesión por cookie httpOnly, rechazo de credenciales, cierre de
// sesión, bloqueo tras 5 intentos fallidos, cuenta desactivada (HU16)
// y permisos por rol. Casos manuales relacionados del plan de pruebas:
// MTC_0390, MTC_0400, MTC_0410, MTC_0440, MTC_0460, MTC_0610, MTC_0620.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  CUENTAS,
  Cliente,
  SEED,
  claveDe,
  crearUsuario,
  iniciarServidor,
  pool,
  registroDeDatos,
  sesion,
} from "./helpers.js";

let servidor;
let admin;
const registro = registroDeDatos();

before(async () => {
  servidor = await iniciarServidor();
  admin = await sesion(servidor.url, CUENTAS.admin);
});

after(async () => {
  await registro.limpiar();
  await servidor.cerrar();
});

describe("inicio de sesión", () => {
  test("con credenciales válidas entra y deja una cookie httpOnly", async () => {
    const c = new Cliente(servidor.url);
    const r = await c.post("/auth/login", {
      email: CUENTAS.tenienteC1,
      password: claveDe(CUENTAS.tenienteC1),
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.email, CUENTAS.tenienteC1);
    assert.equal(r.body.nombre_rol, "teniente_tercero");

    const cookie = r.headers.getSetCookie().find((h) => h.startsWith("sigmave_token="));
    assert.ok(cookie, "debe enviar la cookie de sesión");
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);

    const me = await c.get("/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.email, CUENTAS.tenienteC1);
  });

  test("la sesión no expone el RUT ni la contraseña (MTC_0620)", async () => {
    const c = await sesion(servidor.url, CUENTAS.bomberoC1);
    const me = await c.get("/auth/me");
    assert.equal(me.status, 200);
    assert.equal("rut" in me.body, false);
    assert.equal("password" in me.body, false);
  });

  test("acepta el correo en mayúsculas o con espacios (MTC_0630)", async () => {
    const c = new Cliente(servidor.url);
    const r = await c.post("/auth/login", {
      email: `  ${CUENTAS.tenienteC1.toUpperCase()} `,
      password: claveDe(CUENTAS.tenienteC1),
    });
    assert.equal(r.status, 200);
  });

  test("con contraseña incorrecta o correo inexistente responde lo mismo (MTC_0400, MTC_0440)", async () => {
    const correoInexistente = `no.existe.${Date.now()}@sigmave.cl`;
    registro.creados.correos.push(correoInexistente, CUENTAS.bomberoC1);

    const malaClave = await new Cliente(servidor.url).post("/auth/login", {
      email: CUENTAS.bomberoC1,
      password: "ClaveIncorrecta123",
    });
    const sinCuenta = await new Cliente(servidor.url).post("/auth/login", {
      email: correoInexistente,
      password: "ClaveIncorrecta123",
    });
    assert.equal(malaClave.status, 401);
    assert.equal(sinCuenta.status, 401);
    assert.deepEqual(malaClave.body, sinCuenta.body, "no debe delatar qué correos existen");
    assert.equal(malaClave.headers.getSetCookie().length, 0, "no abre sesión");
    // Deja el contador de la cuenta del seed en cero para el resto.
    await pool.query("DELETE FROM intento_login WHERE email = $1", [CUENTAS.bomberoC1]);
  });

  test("sin sesión, la API protegida responde 401", async () => {
    const c = new Cliente(servidor.url);
    for (const ruta of ["/auth/me", "/vehiculos", "/fallas", "/mantenimientos", "/usuarios"]) {
      const r = await c.get(ruta);
      assert.equal(r.status, 401, `${ruta} debe exigir sesión`);
    }
  });

  test("al cerrar sesión ya no se puede usar la API (MTC_0410)", async () => {
    const c = await sesion(servidor.url, CUENTAS.bomberoC1);
    assert.equal((await c.get("/vehiculos")).status, 200);
    const salir = await c.post("/auth/logout");
    assert.equal(salir.status, 204);
    assert.equal(c.cookie, null, "la cookie de sesión se borra");
    assert.equal((await c.get("/vehiculos")).status, 401);
  });
});

describe("bloqueo tras 5 intentos fallidos (MTC_0610)", () => {
  test("el quinto fallo bloquea el correo y luego ni la clave correcta entra", async () => {
    const usuario = await crearUsuario(admin, registro);
    const c = new Cliente(servidor.url);

    for (let i = 1; i <= 4; i++) {
      const r = await c.post("/auth/login", { email: usuario.email, password: "ClaveIncorrecta123" });
      assert.equal(r.status, 401, `intento ${i}`);
    }
    const quinto = await c.post("/auth/login", { email: usuario.email, password: "ClaveIncorrecta123" });
    assert.equal(quinto.status, 429);
    assert.match(quinto.body.error, /15 minutos/);

    const correcta = await c.post("/auth/login", { email: usuario.email, password: usuario.password });
    assert.equal(correcta.status, 429, "durante el bloqueo tampoco entra con la clave correcta");
  });

  test("un login correcto antes del quinto fallo reinicia la cuenta", async () => {
    const usuario = await crearUsuario(admin, registro);
    const c = new Cliente(servidor.url);
    for (let i = 0; i < 4; i++) {
      await c.post("/auth/login", { email: usuario.email, password: "ClaveIncorrecta123" });
    }
    assert.equal((await c.post("/auth/login", { email: usuario.email, password: usuario.password })).status, 200);
    const { rowCount } = await pool.query("SELECT 1 FROM intento_login WHERE email = $1", [usuario.email]);
    assert.equal(rowCount, 0, "los fallos se olvidan al entrar");
  });
});

describe("cuenta desactivada (HU16, MTC_0460)", () => {
  test("no entra con la clave correcta, y con una incorrecta no se delata", async () => {
    const usuario = await crearUsuario(admin, registro);
    const des = await admin.patch(`/usuarios/${usuario.id_usuario}/desactivar`);
    assert.equal(des.status, 200);
    assert.equal(des.body.activo, false);

    const c = new Cliente(servidor.url);
    const correcta = await c.post("/auth/login", { email: usuario.email, password: usuario.password });
    assert.equal(correcta.status, 403);
    assert.match(correcta.body.error, /desactivada/);

    const incorrecta = await c.post("/auth/login", { email: usuario.email, password: "ClaveIncorrecta123" });
    assert.equal(incorrecta.status, 401, "con clave incorrecta, la respuesta de siempre");
  });

  test("desactivar corta la sesión que ya estaba abierta", async () => {
    const usuario = await crearUsuario(admin, registro);
    const c = new Cliente(servidor.url);
    await c.entrar(usuario.email, usuario.password);
    assert.equal((await c.get("/auth/me")).status, 200);

    await admin.patch(`/usuarios/${usuario.id_usuario}/desactivar`);
    assert.equal((await c.get("/auth/me")).status, 401);
  });

  test("desactivar dos veces responde 409 y el administrador no puede desactivarse", async () => {
    const usuario = await crearUsuario(admin, registro);
    assert.equal((await admin.patch(`/usuarios/${usuario.id_usuario}/desactivar`)).status, 200);
    assert.equal((await admin.patch(`/usuarios/${usuario.id_usuario}/desactivar`)).status, 409);

    const yo = (await admin.get("/auth/me")).body;
    assert.equal((await admin.patch(`/usuarios/${yo.id_usuario}/desactivar`)).status, 400);
  });
});

describe("permisos por rol", () => {
  test("un bombero no crea vehículos ni ve la gestión de usuarios (MTC_0410, MTC_0450)", async () => {
    const bombero = await sesion(servidor.url, CUENTAS.bomberoC1);
    const vehiculo = await bombero.post("/vehiculos", {});
    assert.equal(vehiculo.status, 403);
    assert.equal((await bombero.get("/usuarios")).status, 403);
  });

  test("un inspector tampoco gestiona usuarios (MTC_0450)", async () => {
    const inspector = await sesion(servidor.url, CUENTAS.inspectorC1);
    assert.equal((await inspector.get("/usuarios")).status, 403);
    assert.equal((await inspector.post("/usuarios", {})).status, 403);
  });

  test("un bombero no deriva fallas", async () => {
    const bombero = await sesion(servidor.url, CUENTAS.bomberoC1);
    assert.equal((await bombero.patch("/fallas/1/derivar")).status, 403);
  });

  test("solo el administrador ve todas las compañías", async () => {
    const vehiculos = (await admin.get("/vehiculos")).body;
    const companias = new Set(vehiculos.map((v) => v.id_compania));
    assert.ok(companias.has(SEED.compania1) && companias.has(SEED.compania2));
  });
});
