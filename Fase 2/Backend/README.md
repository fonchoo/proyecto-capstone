# SIGMAVE — Backend

API REST de SIGMAVE (Node.js + Express + PostgreSQL/Supabase).

La instalación, la base de datos local (Supabase CLI), las variables de
entorno y la ejecución con Docker están documentadas en el
[README principal](../README.md) (sección "Instalación y ejecución").

Resumen rápido (desde esta carpeta):

```bash
npm ci
npx supabase start
cp .env.example .env    # y completar JWT_SECRET
npm run dev             # http://localhost:3000
```

## Pruebas automatizadas

```bash
npm test
```

Corren con el ejecutor de pruebas de Node (`node:test`), sin dependencias
extra, contra **Supabase local** con el seed cargado. Cada archivo levanta
la API en un puerto libre (no hace falta tener `npm run dev` corriendo),
crea sus propios datos (vehículos `PA-…`, cuentas `@prueba.sigmave.cl`) y
los borra al terminar, aunque una prueba falle. Si `.env` apunta a una
base que no es local, las pruebas no corren.

| Archivo | Flujo crítico |
|---|---|
| `test/auth.test.js` | Inicio de sesión (HU17): cookie, rechazo, cierre de sesión, bloqueo tras 5 intentos, cuenta desactivada (HU16) y permisos por rol |
| `test/alcance.test.js` | Alcance por compañía: un usuario no ve ni modifica datos de otra compañía (404) |
| `test/flujoFalla.test.js` | Falla de principio a fin (HU05 → HU06 → HU07): estado del vehículo y avisos (HU11) |
| `test/validaciones.test.js` | Validaciones de la API: datos inválidos responden 400 con un error por campo y no se guardan |
