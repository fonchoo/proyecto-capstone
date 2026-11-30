// MTC_0520 - HU03-SEG03: la API rechaza un vehículo inválido aunque no se
// use el formulario. Se inicia sesión, se envía el POST a mano con la
// cookie y se cuenta el listado antes y después para comprobar que no se
// creó nada. Sin dependencias (Node 18+, fetch nativo).
// Uso (API local en el puerto 3000): node 02_script_prueba_api.mjs ../../../../README.md
// La clave de prueba se lee del README y no se imprime.
import fs from "node:fs";

const readme = fs.readFileSync(process.argv[2] ?? "../../../../README.md", "utf8");
const clave = (c) => readme.split("\n").find((l) => l.includes("`" + c + "`")).split("|").map((x) => x.trim().replace(/`/g, "")).filter(Boolean).pop();
const API = "http://localhost:3000/api";
const CUENTA = "inspector.c1@sigmave.cl";
const BODY = { nomenclatura: "Bomba 1", tipo: "Tanque", patente: "ABCD12", marca: "Mercedez", ano_fabricacion: 1940, id_compania: 1 };

const hora = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "medium" }).format(new Date());
const sangria = (o) => JSON.stringify(o, null, 2).split("\n").map((l) => "    " + l).join("\n");

console.log(`MTC_0520 - HU03-SEG03 · ${hora} (hora de Chile) · API ${API}\n`);

const login = await fetch(API + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: CUENTA, password: clave(CUENTA) }) });
const cookie = login.headers.get("set-cookie").split(";")[0];
console.log(`Sesión: ${CUENTA} -> HTTP ${login.status} (cookie de sesión enviada a mano)`);

const contar = async () => (await (await fetch(API + "/vehiculos", { headers: { Cookie: cookie } })).json()).length;
const antes = await contar();
console.log(`GET /api/vehiculos antes: ${antes} vehículos\n`);

console.log("POST /api/vehiculos");
console.log(sangria(BODY));
const r = await fetch(API + "/vehiculos", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(BODY) });
const res = await r.json();
console.log(`\nRespuesta: HTTP ${r.status}`);
console.log(sangria(res.campos ?? res));

const despues = await contar();
console.log(`\nGET /api/vehiculos después: ${despues} vehículos`);
const ok = r.status === 400 && despues === antes;
console.log(`\nResultado: ${ok ? "OK" : "FALLA"} · HTTP ${r.status}, ${Object.keys(res.campos ?? {}).length} campos rechazados, ${despues === antes ? "el vehículo no se creó" : "SE CREÓ EL VEHÍCULO"}`);
