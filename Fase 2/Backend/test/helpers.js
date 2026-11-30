// ============================================================
// test/helpers.js
// ============================================================
// Apoyo para las pruebas automatizadas de la API (node:test, sin
// dependencias). Cada archivo de prueba levanta la app Express en un
// puerto libre, habla con ella por HTTP (fetch) igual que el front y,
// al terminar, borra los datos que creó.
//
// Por qué contra la base y no con mocks: las reglas que importan
// (alcance por compañía, estado del vehículo, bloqueo del login, CHECK
// de la base) viven en SQL. Un mock no las probaría.
//
// Requisitos: Supabase local corriendo (npx supabase start) con el seed
// cargado, y Backend/.env apuntando a esa base. Las pruebas se NIEGAN a
// correr contra otra base: crean y borran datos.
//
// Las claves de prueba se leen del README (tabla de usuarios de prueba),
// igual que los scripts de carga del plan de pruebas: no se repiten acá.

import fs from "node:fs";
import { pool } from "../src/db.js";
import app from "../src/app.js";
import { recalcularEstadoVehiculo } from "../src/estadoVehiculo.js";

// ---------- Solo contra la base local ----------
const HOSTS_LOCALES = ["localhost", "127.0.0.1", "::1", "host.docker.internal"];
if (!HOSTS_LOCALES.includes(process.env.PGHOST)) {
  throw new Error(
    `Las pruebas crean y borran datos: solo corren contra Supabase local (PGHOST=${process.env.PGHOST}).`
  );
}

export { pool };

// ---------- Cuentas del seed ----------
const README = fs.readFileSync(new URL("../../README.md", import.meta.url), "utf8");

// Clave de una cuenta de prueba según la tabla del README.
export function claveDe(email) {
  const fila = README.split("\n").find((l) => l.includes("`" + email + "`"));
  if (!fila) throw new Error(`La cuenta ${email} no está en la tabla del README`);
  return fila.split("|").map((x) => x.trim().replace(/`/g, "")).filter(Boolean).pop();
}

export const CUENTAS = {
  admin: "administrador@gmail.com",
  bomberoC1: "bombero.c1@sigmave.cl",
  tenienteC1: "teniente.c1@sigmave.cl",
  inspectorC1: "inspector.c1@sigmave.cl",
  tenienteC2: "teniente.c2@sigmave.cl",
};

// Datos fijos del seed (Backend/supabase/seed.sql).
export const SEED = {
  compania1: 1,
  compania2: 2,
  vehiculoC1: 1, // B-1, Primera Compañía
  vehiculoC2: 3, // B-2, Segunda Compañía
  rol: { bombero: 1, teniente: 2, inspector: 3, administrador: 4 },
  tipoMantencion: { preventiva: 1, reactiva: 2 },
};

// ---------- Servidor ----------
// Levanta la app en un puerto libre. Devuelve la URL base y cómo
// cerrarlo (también cierra el pool, si no el proceso no termina).
export async function iniciarServidor() {
  const server = await new Promise((ok) => {
    const s = app.listen(0, "127.0.0.1", () => ok(s));
  });
  const url = `http://127.0.0.1:${server.address().port}/api`;
  return {
    url,
    async cerrar() {
      server.closeAllConnections();
      await new Promise((ok) => server.close(ok));
      await pool.end();
    },
  };
}

// ---------- Cliente HTTP con cookie de sesión ----------
// Guarda la cookie sigmave_token como lo haría el navegador.
export class Cliente {
  constructor(url) {
    this.url = url;
    this.cookie = null;
  }

  async pedir(metodo, ruta, body) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.cookie) headers.Cookie = this.cookie;
    const res = await fetch(this.url + ruta, {
      method: metodo,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [par, ...atributos] = c.split(";");
      const borrada = atributos.some((a) => /expires=thu, 01 jan 1970/i.test(a.trim()));
      this.cookie = borrada || par.endsWith("=") ? null : par;
    }
    const texto = await res.text();
    let datos = null;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      datos = texto;
    }
    return { status: res.status, body: datos, headers: res.headers };
  }

  get(ruta) { return this.pedir("GET", ruta); }
  post(ruta, body) { return this.pedir("POST", ruta, body ?? {}); }
  put(ruta, body) { return this.pedir("PUT", ruta, body ?? {}); }
  patch(ruta, body) { return this.pedir("PATCH", ruta, body ?? {}); }

  // Inicia sesión; falla la prueba si no entra.
  async entrar(email, password = claveDe(email)) {
    const r = await this.post("/auth/login", { email, password });
    if (r.status !== 200) throw new Error(`No se pudo iniciar sesión con ${email}: HTTP ${r.status}`);
    return r.body;
  }
}

// Cliente con la sesión de una cuenta del seed ya abierta.
export async function sesion(url, email) {
  const c = new Cliente(url);
  await c.entrar(email);
  return c;
}

// ---------- Datos únicos para cada corrida ----------
const azar = (n) => Math.floor(Math.random() * n);
const LETRAS_PATENTE = "BCDFGHJKLPRSTVWXYZ";

// Patente chilena nueva (4 letras y 2 números) que no exista en la base.
export async function patenteNueva() {
  for (;;) {
    const p =
      Array.from({ length: 4 }, () => LETRAS_PATENTE[azar(LETRAS_PATENTE.length)]).join("") +
      String(azar(100)).padStart(2, "0");
    const { rowCount } = await pool.query("SELECT 1 FROM vehiculo WHERE patente = $1", [p]);
    if (rowCount === 0) return p;
  }
}

// Nomenclatura libre dentro de la compañía (sigla de prueba "PA").
export async function nomenclaturaNueva(idCompania) {
  for (;;) {
    const n = `PA-${1 + azar(999)}`;
    const { rowCount } = await pool.query(
      "SELECT 1 FROM vehiculo WHERE upper(nomenclatura) = $1 AND id_compania = $2",
      [n, idCompania]
    );
    if (rowCount === 0) return n;
  }
}

// RUT válido (con dígito verificador) que no exista en la base.
export async function rutNuevo() {
  for (;;) {
    const cuerpo = String(30000000 + azar(9000000));
    let suma = 0;
    let factor = 2;
    for (let i = cuerpo.length - 1; i >= 0; i--) {
      suma += Number(cuerpo[i]) * factor;
      factor = factor === 7 ? 2 : factor + 1;
    }
    const resto = 11 - (suma % 11);
    const dv = resto === 11 ? "0" : resto === 10 ? "K" : String(resto);
    const rut = `${cuerpo}-${dv}`;
    const { rowCount } = await pool.query(
      "SELECT 1 FROM usuario WHERE replace(rut, '-', '') = $1",
      [cuerpo + dv]
    );
    if (rowCount === 0) return rut;
  }
}

export const correoNuevo = (prefijo = "prueba") =>
  `${prefijo}.${Date.now().toString(36)}${azar(1e6).toString(36)}@prueba.sigmave.cl`;

// Clave para cuentas creadas por las pruebas (cumple la regla de 8 a 72
// caracteres con letra y número). Solo existe mientras dura la prueba.
export const CLAVE_TEMPORAL = `Prueba${Date.now().toString(36)}1`;

// ---------- Limpieza ----------
// Registra lo que crea cada prueba y lo borra al final, en el orden que
// exigen las FK (reporte_falla -> mantencion -> vehiculo; usuario al
// final). Las notificaciones y alertas se borran solas (ON DELETE CASCADE).
//
// "fallas", "mantenciones" y "recalcular" son para las pruebas que
// esperan un rechazo sobre vehículos del SEED: si una regresión deja
// pasar la escritura, la prueba falla, pero igual se borra lo creado y
// se recalcula el estado del vehículo para no ensuciar la base.
export function registroDeDatos() {
  const creados = { vehiculos: [], usuarios: [], correos: [], fallas: [], mantenciones: [], recalcular: [] };
  return {
    creados,
    async limpiar() {
      if (creados.fallas.length) {
        await pool.query("DELETE FROM reporte_falla WHERE id_reporte_falla = ANY($1)", [creados.fallas]);
      }
      if (creados.mantenciones.length) {
        await pool.query("UPDATE reporte_falla SET id_mantencion = NULL WHERE id_mantencion = ANY($1)", [creados.mantenciones]);
        await pool.query("DELETE FROM mantencion WHERE id_mantencion = ANY($1)", [creados.mantenciones]);
      }
      for (const id of creados.recalcular) await recalcularEstadoVehiculo(pool, id);

      const v = creados.vehiculos;
      const u = creados.usuarios;
      if (v.length) {
        await pool.query("DELETE FROM reporte_falla WHERE id_vehiculo = ANY($1)", [v]);
        await pool.query("DELETE FROM mantencion WHERE id_vehiculo = ANY($1)", [v]);
        await pool.query("DELETE FROM vehiculo WHERE id_vehiculo = ANY($1)", [v]);
      }
      if (u.length) {
        await pool.query("DELETE FROM reporte_falla WHERE id_usuario = ANY($1) OR id_usuario_deriva = ANY($1)", [u]);
        await pool.query("DELETE FROM usuario WHERE id_usuario = ANY($1)", [u]);
      }
      if (creados.correos.length) {
        await pool.query("DELETE FROM intento_login WHERE email = ANY($1)", [creados.correos]);
      }
    },
  };
}

// Crea un vehículo de prueba en la compañía indicada, con la sesión dada.
export async function crearVehiculo(cliente, registro, idCompania, extra = {}) {
  const r = await cliente.post("/vehiculos", {
    nomenclatura: await nomenclaturaNueva(idCompania),
    tipo: "Bomba",
    patente: await patenteNueva(),
    marca: "Mercedes-Benz",
    modelo: "Atego 1726",
    ano_fabricacion: 2020,
    id_compania: idCompania,
    ...extra,
  });
  if (r.status !== 201) throw new Error(`No se pudo crear el vehículo de prueba: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  registro.creados.vehiculos.push(r.body.id_vehiculo);
  return r.body;
}

// Crea una cuenta de prueba (como administrador) y devuelve sus datos.
export async function crearUsuario(admin, registro, { rol = SEED.rol.bombero, compania = SEED.compania1 } = {}) {
  const email = correoNuevo();
  const r = await admin.post("/usuarios", {
    rut: await rutNuevo(),
    nombre_completo: "Persona de Prueba",
    email,
    password: CLAVE_TEMPORAL,
    id_rol: rol,
    id_compania: compania,
  });
  if (r.status !== 201) throw new Error(`No se pudo crear el usuario de prueba: HTTP ${r.status} ${JSON.stringify(r.body)}`);
  registro.creados.usuarios.push(r.body.id_usuario);
  registro.creados.correos.push(email);
  return { ...r.body, password: CLAVE_TEMPORAL };
}

// Cuenta filas de una tabla (para comprobar que algo NO se creó).
export async function contar(tabla) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${tabla}`);
  return rows[0].n;
}
