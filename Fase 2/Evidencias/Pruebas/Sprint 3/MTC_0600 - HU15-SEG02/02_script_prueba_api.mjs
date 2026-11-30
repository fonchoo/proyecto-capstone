// MTC_0600 - HU15-SEG02: la API rechaza datos de usuario inválidos aunque
// no se use el formulario. Se inicia sesión como administrador, se envía el
// POST a mano con la cookie y se cuenta el listado antes y después para
// comprobar que no se creó nada. Sin dependencias (Node 18+, fetch nativo).
// Uso (API local en el puerto 3000): node 02_script_prueba_api.mjs ../../../../README.md
// La clave de prueba se lee del README y no se imprime.
import fs from "node:fs";

const readme = fs.readFileSync(process.argv[2] ?? "../../../../README.md", "utf8");
const clave = (c) => readme.split("\n").find((l) => l.includes("`" + c + "`")).split("|").map((x) => x.trim().replace(/`/g, "")).filter(Boolean).pop();
const API = "http://localhost:3000/api";
const CUENTA = "admin@admin.cl";
const BODY = { rut: "12345678-0", nombre_completo: "J4", email: "x@y", password: "abc", id_rol: 99, id_compania: 1 };

const hora = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "medium" }).format(new Date());
const sangria = (o) => JSON.stringify(o, null, 2).split("\n").map((l) => "    " + l).join("\n");

console.log(`MTC_0600 - HU15-SEG02 · ${hora} (hora de Chile) · API ${API}\n`);

const login = await fetch(API + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: CUENTA, password: clave(CUENTA) }) });
const cookie = login.headers.get("set-cookie").split(";")[0];
console.log(`Sesión: ${CUENTA} -> HTTP ${login.status} (cookie de sesión enviada a mano)`);

const contar = async () => (await (await fetch(API + "/usuarios", { headers: { Cookie: cookie } })).json()).length;
const antes = await contar();
console.log(`GET /api/usuarios antes: ${antes} usuarios\n`);

console.log("POST /api/usuarios (la contraseña del body es el dato inválido de la prueba)");
console.log(sangria(BODY));
const r = await fetch(API + "/usuarios", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(BODY) });
const res = await r.json();
console.log(`\nRespuesta: HTTP ${r.status}`);
console.log(sangria(res.campos ?? res));

const despues = await contar();
console.log(`\nGET /api/usuarios después: ${despues} usuarios`);
const ok = r.status === 400 && despues === antes;
console.log(`\nResultado: ${ok ? "OK" : "FALLA"} · HTTP ${r.status}, ${Object.keys(res.campos ?? {}).length} campos rechazados, ${despues === antes ? "el usuario no se creó" : "SE CREÓ EL USUARIO"}`);
