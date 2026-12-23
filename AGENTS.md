# Garmin Connect Stats — guía para agentes

Panel personal de estadísticas a partir de los datos de **Garmin Connect** (Personal API oficial).
Responde a dos preguntas: **Salud** (¿cómo estoy hoy y llevo una vida sana?) y **Rendimiento**
(¿mi entrenamiento me hace mejor, más eficiente y más rápido?; lo de hoy, incluido el estado de forma, va en Salud), más el detalle de **Actividades**,
**Competiciones**, un **Comparador** entre años y **Calidad de datos**.

Hoy es para un único usuario, pero está pensado para que cualquiera use su propia API key:
nada depende de un usuario concreto y todo se separa por el hash de la key.

Idioma: **toda la interfaz, los textos, los comentarios y los commits van en español**.

Licencia: **todos los derechos reservados** (`LICENSE`). El repositorio es público solo para consultarlo;
no cambies la licencia ni añadas una de código abierto.

Documentos de referencia en el repo:

- `DESIGN.md`: sistema de diseño ("cuaderno de laboratorio", tokens, tipografía por papel `.type-*`, reglas de color y estado).
- `PRODUCT.md`: público, propósito, principios de producto y restricciones.
- `docs/garmin-personal-api.json`: especificación OpenAPI de la API personal de Garmin (fuente de verdad de rutas y tipos).

---

## Stack

| Pieza                                                      | Uso                                                            |
| ---------------------------------------------------------- | -------------------------------------------------------------- |
| **Astro 7** (`output: 'server'`)                           | Páginas SSR: la key y el token nunca llegan al navegador       |
| **@astrojs/vercel**                                        | Despliegue en Vercel (funciones serverless)                    |
| **Tailwind CSS v4** (`@tailwindcss/vite`) + **Flowbite 4** | Estilos y componentes (desplegables, etc.)                     |
| **@fontsource** (Geist, Geist Mono, Orbitron, VT323)       | Tipografías autoalojadas con reservas métricas en `global.css` |
| **ApexCharts 8**                                           | Gráficas, siempre a través de `ChartSpec` (ver abajo)          |
| **Leaflet** + **OpenStreetMap / OpenTopoMap**              | Mapa del recorrido                                             |
| **openapi-fetch** + **openapi-typescript**                 | Cliente tipado generado desde la spec OpenAPI de Garmin        |
| **@garmin/fitsdk** + **fflate**                            | Descomprimir y decodificar el archivo `.FIT` de cada actividad |
| **@vercel/analytics** y **@vercel/speed-insights**         | Analítica web y métricas de rendimiento (en el layout)         |
| **TypeScript 6**, **Vitest 5**, **Biome 2**                | Tipos, tests, formato y lint                                   |

Sin base de datos: todo se pide en directo a la API, con cachés en memoria.
Requisitos de entorno: **Node.js `>=22.23.4`** (CI usa Node 24) y **pnpm** fijado en `packageManager`.

## Comandos

Gestor de paquetes: **pnpm** (versión fijada en `packageManager` de `package.json`; con Corepack se usa sola).
No uses npm ni yarn: el lockfile es `pnpm-lock.yaml`.

```bash
pnpm install         # instala exactamente lo del lockfile
pnpm dev             # servidor de desarrollo (ver "Servidor de desarrollo")
pnpm build           # build de producción (salida en .vercel/output)
pnpm check           # astro check: tipos de .astro y .ts
pnpm test            # vitest run
pnpm test:coverage   # vitest run --coverage (genera coverage/lcov.info para SonarCloud)
pnpm lint            # Biome lint (incluye frontmatter y plantilla de los .astro); pnpm lint:fix corrige lo automático
pnpm fmt             # Biome format: ts/js/json/css y .astro completos; pnpm fmt:check solo comprueba
pnpm fix             # biome check --write: formato + correcciones seguras de lint de una vez
pnpm verify          # biome check + astro check + vitest (lo que hay que pasar antes de subir)
pnpm mock:reset      # borra el mock local grabado (.data/mock) para volver a pedir los datos hoy
pnpm gen:api         # regenera src/lib/garmin/schema.d.ts desde docs/garmin-personal-api.json
```

**Versiones fijadas**: todas las dependencias van con versión exacta (sin `^` ni `~`). Para añadir o
actualizar una, usa `pnpm add <paquete>@<versión exacta>` (o `pnpm add -E`) y deja el `package.json` sin rangos.

`gen:api` usa `openapi-typescript@7.13.0` con TypeScript 5.9.3 vía `pnpm dlx`, porque su dependencia
choca con TypeScript 6 del proyecto. No lo instales como dependencia.

**Antes de dar algo por terminado:** `pnpm verify` en verde y `pnpm build` OK.

**CI** (`.github/workflows/ci.yml`): en cada PR y en cada push a `main`, GitHub Actions instala con
`pnpm install --frozen-lockfile` y ejecuta `biome ci`, `pnpm check`, `pnpm test:coverage`, `pnpm build` y
el escaneo de SonarCloud (con `sonar.qualitygate.wait=true`). Si algo falla —incluido el Quality Gate de
SonarCloud—, el PR queda en rojo: no se fusiona hasta que pase.
`main` está **protegida**: no se puede fusionar ningún PR (ni hacer push directo) si la comprobación
"Formato, lint, tipos, tests y build" no está en verde; tampoco se permiten force push ni borrar la rama,
y la regla aplica también a los administradores.

**Estilo de código**: lo marca **Biome** (`biome.json`): 2 espacios, comillas simples, punto y coma, comas
finales y 120 columnas.

- En `.astro` está activado el **modo completo de HTML** de Biome (`html.experimentalFullSupportEnabled`):
  formatea y revisa el frontmatter **y la plantilla** (incluidas reglas de accesibilidad), con
  `indentScriptAndStyle` para mantener la sangría de `<script>` y `<style>`. Al ser experimental, si un
  formateo cambia algo visible, compara el texto renderizado antes/después y repórtalo.
- Como Biome ve la plantilla, `noUnusedImports`/`noUnusedVariables` funcionan también en `.astro`.
- `noNonNullAssertion` está desactivada: el código usa `!` a propósito tras comprobaciones previas.
- Para saltarse una regla, `// biome-ignore lint/<grupo>/<regla>: motivo` con el motivo explicado.
- Excluidos: `schema.d.ts` (generado), la spec OpenAPI y el lockfile.

**SonarCloud** (calidad, seguridad y cobertura): se ejecuta desde la propia CI (`.github/workflows/ci.yml`
con `SonarSource/sonarqube-scan-action` y `sonar-project.properties`), subiendo `coverage/lcov.info` de
Vitest y esperando al Quality Gate (`sonar.qualitygate.wait=true`). Requiere el secreto `SONAR_TOKEN` en
GitHub y tener desactivado el _Automatic Analysis_ en SonarCloud. Si el Quality Gate falla, la CI se detiene.

- Panel: https://sonarcloud.io/dashboard?id=diegoberges_garmin-connect-stats (proyecto público).
- Consulta rápida por API (pública, sin token), por ejemplo los problemas abiertos de un tipo:

  ```bash
  curl -s "https://sonarcloud.io/api/issues/search?componentKeys=diegoberges_garmin-connect-stats&resolved=false&types=VULNERABILITY"
  curl -s "https://sonarcloud.io/api/measures/component?component=diegoberges_garmin-connect-stats&metricKeys=bugs,vulnerabilities,code_smells,coverage"
  ```

- **No introduzcas problemas nuevos** en un PR: revisa la comprobación de SonarCloud antes de fusionar.
- Reglas que más salen y conviene respetar en código nuevo:
  - complejidad cognitiva ≤ 15 por función (`S3776`): divide funciones largas en auxiliares;
  - nada de ternarios anidados (`S3358`): usa `if`/`else` o una función;
  - GitHub Actions fijadas por **SHA completo** del commit, no por etiqueta (`S7637`);
  - sin URLs `http://` (`S5332`), aunque sean de relleno;
  - no repitas uniones de tipos: dale nombre con un `type` (`S4621`).

### Servidor de desarrollo

Arráncalo en segundo plano:

```
pnpm astro dev --background
```

Gestiónalo con `pnpm astro dev stop`, `pnpm astro dev status` y `pnpm astro dev logs`. El usuario suele tener su
propio servidor en `localhost:4321` con su key real en la cookie: no lo pares.

Para probar sin key, usa las capturas locales en otro puerto:

```bash
GARMIN_FIXTURES=1 pnpm astro dev --port 4322 --ignore-lock
```

### Variables de entorno

| Variable          | Uso                                                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_SECRET`      | Secreto para cifrar la cookie `gcs_settings` (obligatorio en producción; en dev se autogenera en `.data/app-secret`). Ver `.env.example`. |
| `GARMIN_FIXTURES` | `1` activa el cliente de fixtures con `.data/raw/` (solo dev, sin llamadas a Garmin).                                                     |
| `GARMIN_MOCK`     | `0` desactiva la caché de respuestas en disco (`.data/mock/`) en desarrollo.                                                              |

---

## Estructura

```
public/
  favicon.svg                 # icono principal (pulso en banda de rango, 32×32)
  favicon.ico                 # respaldo multi-tamaño (16×16 y 32×32)
src/
  layouts/Base.astro          # barra superior (perfil a la izq., menú a la dcha.), alerta de sueño, indicador de carga, analítica
  middleware.ts               # lee ajustes (cookie cifrada), aviso flash, query limpia (gcs_vista) y cabeceras de seguridad
  pages/
    index.ts                  # / → redirige a /salud
    salud.astro               # Hoy, Recuperación, Vida sana, Contexto
    rendimiento.astro         # Estado de forma, ¿Estás mejorando?, eficiencia, constancia, carga, volumen y carrera
    actividades/index.astro   # listado por tipo (desplegable en el título), paginado
    actividades/[id].astro    # detalle: mapa, resumen, series sincronizadas, parciales, zonas
    competiciones.astro       # actividades con eventType=race
    comparador.astro          # comparación entre años
    calidad.astro             # calidad de datos de todo el historial
    404.astro                 # página de error 404 con NotFound
    api/ajustes.ts            # POST de los formularios del perfil (key, sexo, altura y umbrales de alerta)
    api/refrescar.ts          # POST «Volver a revisar»: caducar la caché de actividades (cookie gcs_refresco)
    dev/capture.ts            # SOLO DEV: guarda respuestas reales en .data/raw/
  components/                 # StatCard, ChartCard, DataTable, ActivityTable, Pagination, RangeSelector, FilterGroup,
                              # Collapsible, PageIndex, RelatedLink, YearCalendar, ProfileMenu, RouteMap,
                              # SleepAlertBanner, Trophy, TrophyTip, ConnectPrompt, ErrorState, NotFound, LoadingIndicator,
                              # FormStatusCard (estado de forma de hoy), Vo2Summary, DecouplingTable, Glossary, FoldCard
  lib/
    garmin/                   # todo lo que habla con Garmin
      index.ts                # clientFor(locals) y reexportaciones públicas del módulo
      auth.ts                 # API key → access token (24 h), caché por hash de key
      token-cookie.ts         # token en cookie cifrada (gcs_token) y ensureToken para el middleware
      refresh.ts              # «Volver a revisar»: qué caché de actividades caduca y cookie gcs_refresco
      client.ts               # cliente openapi-fetch: auth, caché TTL, reintento 401, memo
      disk-mock.ts            # SOLO DEV: caché diaria en .data/mock/ para no agotar la API al refrescar
      schema.d.ts             # GENERADO desde la spec, no editar a mano
      types.ts                # tipos de la API derivados de la spec + tipos de dominio
      running.ts              # actividades (lista, detalle, histórico, competiciones), zonas, VO2máx
      wellness.ts             # salud diaria (resúmenes, sueño, HRV) por bloques de 28 días
      track.ts                # descarga y procesado del FIT: ruta, series, parciales, GAP, desacoplamiento
      fitness-age.ts          # Edad física y sus palancas
      profile.ts              # datos del menú de perfil
      fixtures.ts             # cliente falso con las capturas de .data/raw (solo dev)
    baseline.ts               # Salud: rangos personales, estado de hoy, minutos de intensidad
    sleep-alert.ts            # alerta "Fatiga por sueño": regla, umbrales configurables e histórico
    drift.ts                  # deriva cardiaca de una tirada larga y tono del desacoplamiento
    load.ts                   # carga (TRIMP de Banister), forma física/fatiga/frescura, ACWR, rampa, monotonía
    form-status.ts            # estado de forma de hoy (zona, indicadores y avisos) para Salud y la disposición
    volume.ts                 # volumen por deporte frente al periodo anterior y filtro de la carga
    readiness.ts              # disposición 0–100 (z de VFC, FC reposo, sueño y TSB con pesos documentados)
    efficiency.ts             # Rendimiento: Minetti, EF, VDOT, velocidad crítica
    compare.ts                # Comparador: totales por mes y año
    races.ts                  # categorías de competición, tiempo de carrera (total) y mejores marcas
    progression.ts            # VO2máx estimado por sesión, pronósticos en el tiempo, VDOT de carrera vs forma
    consistency.ts            # número de Eddington, rachas y calendario anual
    progress.ts               # Rendimiento: "¿Estás mejorando?" (direcciones, marcas del año y veredicto)
    data-quality.ts           # avisos de calidad de datos (duplicadas, GPS, FC imposible)
    activity-analysis.ts      # zonas de ritmo de Daniels por fecha y actividades en la misma ruta
    rr.ts                     # VFC intra-sesión con los intervalos RR del FIT
    intervals.ts              # series e intervalos a partir de las vueltas del FIT
    night-profile.ts          # perfil de anoche: FC y VFC cada 15 min y nadir
    sedentary.ts              # sedentarismo frente a actividad moderada-vigorosa
    routes.ts                 # circuitos de control: rutas frecuentes a FC fija
    race-readiness.ts         # predicción ajustada por volumen y preparación por distancia
    race-block.ts             # las 12 semanas previas a una competición
    weight.ts                 # peso con media de 7 días
    long-term.ts              # regularidad del sueño, medias semanales a 12 meses e IMC
    vo2-norms.ts              # percentiles de VO2máx (FRIEND 2015)
    activity-kinds.ts         # familia de cada tipo (a pie, ciclismo, natación, otros) y color fijo por tipo
    chart-spec.ts             # definición declarativa ChartSpec de todas las gráficas
    chart-table.ts            # tablas accesibles "Ver datos" (specTable y bucketTable)
    security-headers.ts       # cabeceras de seguridad HTTP aplicadas en middleware.ts
    view-state.ts             # estado de filtros sin parámetros en la URL (cookie gcs_vista)
    ui.ts                     # clases compartidas de interfaz (p. ej. card)
    stats.ts, dates.ts, format.ts, settings.ts, flash.ts
  scripts/
    apex.ts                   # importación modular de ApexCharts (solo tipos y módulos usados)
    chart-options.ts          # traducción de ChartSpec a opciones de ApexCharts y ES_LOCALE
    charts.ts                 # carga diferida y pintado incremental de gráficas en el navegador
    dropdowns.ts              # comportamiento de los menús desplegables
    view-state.ts             # interceptación de filtros y navegación limpia (navigate())
  styles/global.css           # Tailwind, Flowbite, tokens (solo oscuro), tipografía por papel y --viz-*
docs/garmin-personal-api.json # spec OpenAPI (la fuente de verdad de rutas y tipos)
DESIGN.md                     # sistema de diseño y reglas visuales
PRODUCT.md                    # contexto y principios de producto
biome.json                    # formato y reglas de lint (incl. .astro completo)
.github/workflows/ci.yml      # CI obligatoria: Biome, astro check, Vitest y build
```

---

## Garmin Personal API: cómo funciona

- **Autenticación**: `POST https://personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token`
  con `Authorization: ApiKey <key>` y **sin** cabecera `Accept` (con ella responde 406).
  Devuelve un token de unas 24 h y no hay refresh token, así que se vuelve a pedir.
  **Garmin limita las peticiones de token** (unas 100 por ventana; responde 429 con `retryInSeconds`), así que:
  - el token se guarda en memoria por hash de la key y también en la cookie cifrada `gcs_token` (ligada a la key,
    hasta que caduca; `token-cookie.ts`), para que sobreviva a instancias nuevas de Vercel, despliegues y reinicios;
  - `middleware.ts` lo prepara antes de pintar la página (`ensureToken`): de la cookie o, si no vale, uno nuevo;
  - las peticiones simultáneas de token se agrupan en una, y tras un 429 no se pide otro hasta que pasa la espera;
  - en un 401 se descarta solo el token rechazado (si otra petición ya lo renovó, se usa el nuevo). Nunca fuerces
    un token nuevo para cada petición.
- **Datos**: base `https://personal.connectapi.garmin.com`, con `Authorization: Bearer <token>`.
- **Los tipos salen de la spec OpenAPI** (`docs/garmin-personal-api.json` → `schema.d.ts`).
  No escribas a mano tipos de respuesta: usa `ApiJson<'/ruta'>` y `Loose<T>` de `types.ts`.
- **Cachés** (todas en memoria y por usuario, así que en Vercel duran lo que viva cada instancia):
  - Respuestas JSON: 5 min (`client.ts`).
  - `client.memo(clave, ttl, fn)` para resultados procesados:
    - FIT procesado: 1 h.
    - Historial de carreras, de actividades y competiciones: 6 h.
  - Máximo 30 entradas en `memo`.
  - **Volver a revisar las actividades** (`lib/garmin/refresh.ts`): el botón de Calidad hace POST a `/api/refrescar`, que
    guarda la hora en la cookie `gcs_refresco` (como mucho una vez por minuto). Lo cacheado de actividades antes de esa
    hora (JSON de `/activitylist-service/` y `/activity-service/`, memos `all-activities`, `all-runs` y `races`, y el
    mock en disco) deja de valer. Va en cookie porque en Vercel hay varias instancias. La salud y los FIT no se tocan.
- **Rangos de fechas**: la salud diaria se pide en bloques de 28 días. El historial completo
  empieza en `2000-01-01` y se pagina de 100 en 100.
- **El GPS y las series por segundo solo están en el FIT**:
  `/download-service/files/activity/{id}` devuelve un ZIP con el `.fit`. No hay endpoint JSON de streams.
- **No expuesto por la API** (hay que calcularlo nosotros si se quiere):
  - Training Readiness, Training Status y la carga aguda/crónica diaria.
  - Recovery Time, Endurance/Hill Score y el predictor de carrera.
  - La lista de récords personales: solo hay una marca `pr` / `personalRecord` por actividad.
- **Desviaciones conocidas entre la spec y la realidad** (documentadas en `types.ts`, compruébalas siempre con datos reales):
  - Muchos campos llegan `null` aunque la spec no lo diga.
  - `sleep*Timestamp*` llega como epoch ms, no como string.
  - `bodyBatteryValuesArray` y `heartRateValues` llegan como tuplas `[epochMs, valor]`.
  - `/fitnessage-service/fitnessage/v2/{date}` devuelve **un objeto**, no una lista.
- **Filtros útiles de la búsqueda de actividades**:
  - `activityType` admite solo tipos padre (`running` incluye trail y cinta).
  - `eventType=race` devuelve las competiciones.

### Mock local (solo dev): no gastar peticiones al refrescar

Garmin bloquea si se le pide demasiado, así que en `astro dev` el cliente (`client.ts` → `disk-mock.ts`) graba
cada respuesta GET correcta (JSON y ZIP del FIT) en `.data/mock/<hash de la key>/<día>/`:

- la primera vez en el día que se pide una URL, va a Garmin y se guarda; después se sirve desde disco, aunque se
  refresque o se reinicie el servidor (cabecera `X-Garmin-Mock: disk`);
- al cambiar de día (Europe/Madrid) se vuelve a grabar y se borra lo del día anterior;
- los errores (429, 5xx…) no se graban; las peticiones simultáneas a la misma URL se agrupan en una;
- nunca se guardan la key ni el token; nunca se activa en producción ni en los tests;
- `GARMIN_MOCK=0` lo desactiva y `pnpm mock:reset` lo borra (p. ej. para ver una actividad recién sincronizada).

### Capturas reales para desarrollar

`/dev/capture` (solo en dev) llama a los endpoints con la key de la cookie y guarda las respuestas en
`.data/raw/`, incluido el FIT de la última carrera. Se usan para:

- modelar tipos y comprobar desviaciones de la spec;
- el modo `GARMIN_FIXTURES=1`, que repite las series diarias y las actividades (en bloques de semanas
  completas) para cubrir el rango pedido;
- los tests de `mappers.test.ts`, que se saltan si no hay capturas.

---

## Seguridad y privacidad (obligatorio)

- **La API key nunca se escribe en disco ni se registra en logs.** Vive solo en la cookie `gcs_settings` (y el
  access token, en `gcs_token`, con el mismo cifrado):
  - cifrada con AES-256-GCM, `httpOnly`, `sameSite=strict`;
  - con la clave derivada de `APP_SECRET`.
- **`APP_SECRET` es obligatorio en producción** (variable de entorno en Vercel). En dev, si falta,
  se genera uno en `.data/app-secret`.
- **`.data/` contiene datos personales reales** (capturas, FIT, secreto de dev). Está en `.gitignore`:
  no la subas, no la compartas y no envíes su contenido a servicios externos.
- `.vercelignore` excluye `.data/`, los informes locales y las variables de entorno: si alguna vez hay que desplegar a
  mano con la CLI (`vercel deploy`), no se suben. Los despliegues normales salen de GitHub.
- No pongas datos personales en URLs ni en servicios externos. Excepción: el enlace "Abrir en Garmin ↗" de Calidad lleva el id de
  la actividad a la propia web de Garmin Connect (donde ya está), en una pestaña nueva y sin referrer. Las teselas del mapa sí van a
  OpenStreetMap/OpenTopoMap, que ven la zona del mapa (aceptado).
- **Cabeceras de seguridad** (`lib/security-headers.ts`, aplicadas en `middleware.ts` a todas las respuestas):
  sin iframes (`frame-ancestors 'none'` + `X-Frame-Options`), `nosniff`, `Referrer-Policy`,
  `Permissions-Policy` y COOP. HSTS lo pone Vercel. Aún no hay CSP de scripts: haría falta un nonce por
  petición para los scripts en línea.
- Formularios: POST a `/api/ajustes`, redirección 303 a la página de origen (solo rutas internas,
  sin redirección abierta) y aviso de un solo uso en la cookie `gcs_flash`.

---

## Páginas y criterios de las métricas

Los criterios y su evidencia están en el informe `reports/Métricas de salud y rendimiento.md`
(generado en la investigación; ojo, `reports/` y `research_notes/` están excluidos de git en local).
**Los umbrales heurísticos están centralizados como constantes** en `baseline.ts`, `load.ts` y
`efficiency.ts`: cámbialos ahí, no en las páginas. La interfaz debe decir cuándo algo es orientativo.

### Alerta "Fatiga por sueño" (cabecera de todas las páginas)

- `SleepAlertBanner.astro`, isla de servidor (`server:defer` en `Base.astro`): no retrasa la página y, si
  falla, no se muestra. Regla en `lib/sleep-alert.ts`:
  - **aviso**: anoche < 6 h y al menos 2 noches < 6,5 h en 7 días, aunque la carga sea baja y la VFC y la
    FC en reposo estén normales;
  - **alto**: además, VFC de 7 días < línea base de 60 días − 1 DE (en ln) o FC en reposo de 7 días >
    mediana de los 30 días previos + 5 ppm.
- Una noche sin dato no cuenta como corta. Si la de hoy no se ha sincronizado, se evalúa la de ayer.
- Contexto: anoche (profundo y REM), noches cortas, ratio A:C y frescura (TSB, con el mismo modelo que el estado de forma: `todayModel` sobre todo
  el historial), que se ocultan mientras la carga está calibrando.
- Mientras llega, `Base.astro` pinta «Comprobando la alerta de fatiga por sueño…» (posición absoluta: no empuja ni
  salta) y la región viva anuncia la alerta al aparecer. Si falla, una línea discreta lo dice (no se confunde con
  «sin alerta»).
- Umbrales configurables en el menú de perfil (`settings.alert`, validados con `THRESHOLD_LIMITS`).
- Sin base de datos: el histórico ("Alertas de fatiga por sueño" en `/salud#alertas`) se calcula
  evaluando la regla día a día.

### Salud (`/salud`)

- **Hoy**: cada señal se compara con el **propio rango del usuario**, no con valores absolutos.
  - HRV: media de 7 días de ln(HRV) frente a una banda de 60 días (μ ± 0,75σ). Hacen falta 21 noches.
  - FC en reposo: frente a la mediana de 60 días; alerta con un umbral adaptativo de +3 a +5 ppm según tu
    variabilidad (`rhrAlertThreshold`).
  - Respiración nocturna: frente a la mediana de 30 días; alerta a partir de +1,5 rpm.
  - Sueño de anoche: frente a lo que sueles dormir (media ± 1 DE de 60 días, DE mínima de 45 min, 21 noches;
    `sleepRange`). Ámbar solo si la noche es corta **para ti**; el objetivo o la necesidad de Garmin van en gris, como
    referencia. (Medida contra el objetivo, salía en ámbar una de cada cinco noches y dejaba de avisar.)
  - Sin deuda de sueño, a propósito: con hijos pequeños es una cifra que solo desespera y no se puede corregir. El
    sueño ya entra en la alerta de fatiga, en la disposición y en Recuperación. No la vuelvas a añadir.
  - Estado según las señales fuera de rango: 0–1 normal, 2 atención, 3 posible enfermedad o mala recuperación.
    Sin datos suficientes, "calibrando".
  - Con una sola señal fuera, el estado sigue siendo normal pero el veredicto la nombra ("En tu rango, salvo …") y el
    borde de la tarjeta va en ámbar, como la señal (verde junto a "Fuera de rango" se leía contradictorio).
    Una señal fuera va en ámbar con la etiqueta "Fuera de rango" en texto; la VFC por encima del rango, con un
    punto verde hueco ("no suma"). En la interfaz se dice siempre VFC (no HRV) y "Frescura" (no "Forma (TSB)").
  - Si ninguna otra señal se sale pero el sueño de anoche fue corto para ti, el veredicto lo nombra ("En tu
    rango, pero dormiste poco") y el borde va en ámbar. Usa la misma regla que
    su señal, no la de la disposición (que sí se mide contra el objetivo). Lo que resta a la disposición va en gris salvo
    por debajo de 40, para no repetir la misma noticia en ámbar en cada línea.
  - Bajo "Hoy" se dice de qué noche son los datos ("Noche del mié 25 al jue 26 · te levantaste a las 06:33"); si la
    última noche con datos no es la de hoy, aviso en ámbar de que el reloj no ha sincronizado.
  - Las señales son la lectura principal (`.type-readout`, LED); la disposición va después, también en `.type-readout`, con el
    desglose plegado y un solo mensaje: "Como tu día normal: sueño de anoche (6 h 24 min) resta, pero lo compensa el
    resto" (fuera de 40–64, "…; le resta …"). La frescura del desglose y del aviso de sueño va en % (como en la tarjeta).
  - En móvil: veredicto, señales y, al final, la explicación; en escritorio, veredicto y explicación a la izquierda.
- **Estado de forma · hoy** (`FormStatusCard`, `#forma`), justo debajo de Hoy: zona según la frescura, frescura,
  forma física y fatiga; los indicadores de carga plegados y, si alguno pide atención, dicho fuera. La forma física
  lleva la misma lectura a 6 semanas que "¿Estás mejorando?" y la de esta semana ("+153 % en 6 semanas; bajando esta
  semana (−2,4)", `fitnessChangeText` y `fitnessWeekText`), para que un ↑ en Rendimiento y un ↓ en Salud no se
  contradigan; "Muy descansado" solo dice "puedes estar perdiendo forma" si la forma física baja esta semana
  (`zoneWithTrend`); en móvil va en su línea bajo las tres cifras. "Cómo se calcula", al final (en móvil, las cifras primero).
  Si falla la salud diaria, Salud muestra el error ("No se ha podido cargar tu salud diaria") y debajo esta tarjeta. Sale de `formStatus` (`lib/form-status.ts`) con todo el historial (`getAllActivities`, memo de 6 h).
- **Recuperación**, en este orden: horas de sueño y alertas de fatiga (30 días), regularidad del sueño, y VFC y FC
  en reposo con banda de rango normal. Sueño, VFC y FC en reposo (y, en Vida sana, intensidad y pasos) llevan un selector
  "30 días | 12 meses" (`FilterGroup`, por enlace `?sueno=`, `?vfc=`, `?fc=`, `?intensidad=` o `?pasos=12m` con ancla a la tarjeta); el de 12 meses solo aparece con
  8 semanas de datos o más.
  En la vista de 12 meses la referencia es "tu rango del año" (media ± 1 DE de las medias semanales, `yearRange` en
  `long-term.ts`) y las semanas llevan año ("1 dic 2025").
  - Regularidad del sueño: hora media de acostarse y de levantarse ± su desviación típica (< 30 min regular,
    30–60 algo irregular, > 60 irregular) y jet lag social corregido por sueño (SJLsc, `long-term.ts`): noches que
    acaban en sábado o domingo frente a las laborables; si el fin de semana duermes más, compara la hora de acostarse en
    vez del punto medio (> 1 h, a vigilar). Gráfica `rangeBar` con formato `clock`.
- **Vida sana**:
  - Edad física con sus palancas (la cifra a la izquierda y las palancas a la derecha, "19,8 · meta 75") y enlace al
    VO2máx, que está en Rendimiento. Debajo se aclara que son los valores de Garmin, no los de hoy (la FC en reposo
    puede no coincidir con la de Hoy).
  - Minutos de intensidad semanales (moderados + vigorosos ×2) frente a los 150 de la OMS. La API suele dar 0 en
    el resumen diario: cada día se toma lo mayor entre Garmin y las zonas de FC de las actividades (Z2–Z3
    moderados, Z4–Z5 vigorosos; `INTENSITY_ZONES` en `baseline.ts`).
  - Pasos frente a una meta por edad.
  - Peso con la media de 7 días (si hay pesajes en Garmin; sin captura real para comprobar unidades) e IMC
    con la altura del perfil (Garmin no la da) o, sin ella, el IMC que usa Garmin para la edad física.
  - FC en reposo y VFC a 12 meses van en Recuperación, en la vista "12 meses" de su tarjeta: medias semanales
    (la VFC, geométrica) y cambio del primer al último trimestre; se piden solo resúmenes y VFC (`getHeartHistory`,
    memo de 6 h).
- **Contexto** (evidencia limitada): Body Battery, estrés (se muestra como "activación fisiológica") y fases del sueño.

- **Disposición** (en la tarjeta Hoy): 0–100, 50 = tu día normal. z de VFC (35 %), FC en reposo (25 %),
  sueño de anoche frente al objetivo del perfil o, sin él, la necesidad de Garmin (25 %) y frescura TSB (15 %, la del estado de forma; puntúa por zonas, `tsbScore`).
  Las z se limitan a ±3 y la de VFC suma como mucho +1 (`HRV_Z_POS_CAP`); orientativa.

### Rendimiento (`/rendimiento`)

- Responde solo "¿estoy mejorando?": el estado de forma de hoy está en Salud (`/salud#forma`), enlazado desde Carga.
- Orden: **¿Estás mejorando?**, Eficiencia y progreso, Constancia y volumen, Carga y Carrera.
- Un solo periodo (`?semanas=`) para las gráficas de Eficiencia, Carga y Carrera, con su selector en cada una de esas
  secciones: al cambiarlo se vuelve a la sección donde estabas. Carga conserva su filtro de actividades. "¿Estás
  mejorando?" lleva borde de estado, siempre con el tono de su veredicto (una sola señal: gris).
- A la vista, Ritmo a tu FC y Predicción; Circuitos, Durabilidad y VO2máx van en `FoldCard` (título y veredicto en una
  línea, detalle al abrir; un enlace a su `id` la abre).
- **Nombres**: "Frescura" es forma física − fatiga (TSB, en % de la forma física); "Forma física" es la carga de 42
  días; "Estado de forma" es la tarjeta de hoy. No uses "Forma" a secas para la métrica.
- **¿Estás mejorando?** (`lib/progress.ts`): cuatro lecturas con enlace a su detalle. Dos cuentan para el veredicto, con
  flecha y palabra frente a hace 6 semanas: ritmo a la FC habitual de rodaje (±1 % estable) y VO2máx estimado (±0,5). Las
  otras dos son contexto y no cuentan: marcas de los últimos 12 meses que igualan o mejoran el histórico, y forma física
  (±5 %). Veredicto: las dos a favor, "Sí, estás mejorando"; las dos en contra, "Vas a menos"; si no, tendencia de una
  señal, estable o mixto. Los cambios se redondean como se muestran
  antes de clasificarlos.
  - Una señal solo cuenta con 4 rodajes o más en cada ventana de 6 semanas y el último de hace 28 días o menos
    (`runEvidence`); si no, "Pocos rodajes" o "Sin rodajes recientes", en gris. Siempre se dice cuántos rodajes y de
    cuándo es el último. Las ventanas acaban en el último rodaje, como la media de 6 semanas de la gráfica: misma cifra.

- **Cifras de hoy** (el estado de forma de Salud, sus indicadores de carga y la forma física de "¿Estás mejorando?"): siempre con
  todas las actividades del historial y una ventana fija de 365 días más el calentamiento (`todayModel` en `load.ts`).
  No cambian con el periodo ni con el filtro de carga, que solo afectan a las gráficas. Si el historial completo falla,
  se usa lo del periodo. (Con `GARMIN_FIXTURES=1` el historial completo es escaso, así que esas cifras salen más bajas.)
- **Carga**:
  - **Una sola métrica**: TRIMP de Banister por sesión, `min × HRr × 0,64 × e^(1,92 × HRr)` (mujeres:
    0,86 y 1,67), integrado por zonas de FC si cubren al menos la mitad del tiempo y, si no, con la FC media, con la FC en reposo y máxima de las zonas generales de Garmin (si faltan, estimadas y
    se avisa). No se mezcla con la carga de Garmin ni con otras escalas. Sin FC, la sesión no suma.
  - Filtro `?carga=` (todas, sin caminatas, solo carrera) para la carga; los días de fuerza se cuentan siempre.
  - Ratio agudo:crónico (fatiga / forma física; < 0,8 baja, 0,8–1,3 óptima, > 1,5 riesgo), rampa de la
    forma física en 7 días (`RAMP_WATCH`: > 8 vigilar; `RAMP_ALERT`: > 13 alerta; en escala TRIMP) y monotonía y strain de Foster de 7 días. En la tarjeta de
    estado (en Salud) solo se ven frescura, forma física y fatiga; el resto va en "Más indicadores de carga" y, si alguno pide
    atención, se avisa fuera del plegable. El ratio en el tiempo va plegado en la tarjeta de forma física.
  - Forma física (media exponencial de 42 días), fatiga (7 días) y frescura en % de la forma física, con zonas
    orientativas.
  - Estado "calibrando" con menos de 42 días desde la primera carga.
- Carga semanal por tipo con aviso si sube más de un 25 % sobre la media de 4 semanas; días de fuerza.
- Volumen (todos los deportes), dentro de Constancia: una línea con sesiones y tiempo de esta semana frente a la pasada a
  estas alturas; el detalle por deporte (sesiones, km, tiempo y desnivel, semana y mes en curso) va plegado.
- **Distribución de intensidad**: Z1–Z2 baja, Z3 moderada, Z4–Z5 alta, con la referencia del 80 % suave.
- **Carrera**: una tarjeta con esta semana (la pasada a estas alturas entre paréntesis, en gris: a mitad de semana
  siempre "falta", así que no se pinta en rojo) y los totales del periodo, junto a los km por semana. Racha a 0: "En pausa".
- **Mejores marcas**: últimos 12 meses frente al histórico, a partir de `fastestSplit_*` de cada actividad. Si la de 12
  meses es la histórica, la columna Histórica dice "La misma" y la diferencia, "Récord".
- **Eficiencia** (fase 3):
  - Factor de eficiencia (m/min ÷ FC) solo en rodajes comparables: asfalto/cinta, 30–120 min,
    ≤ 15 m/km de desnivel y efecto base/recuperación.
  - Ritmo a la FC mediana de rodaje: una sola gráfica (cada rodaje y media de 6 semanas) que expresa el factor de
    eficiencia en min/km; la tabla de "Ver datos" incluye el EF.
  - Desacoplamiento de las últimas 12 tiradas de 60 minutos o más (FIT, ritmo ajustado por pendiente de Minetti, sobre el
    tiempo en movimiento): las 4 más recientes a la vista y el resto plegado (`DecouplingTable`).
  - Predicción con VDOT de Daniels, velocidad crítica y curva de marcas. A la vista, la predicción de tus
    marcas y la ajustada por volumen semanal (`race-readiness.ts`); la del VO2máx estimado va plegada en "Contraste por
    VO2máx, metodología y curva de marcas".
  - El cambio de eficiencia de la tarjeta de ritmo usa el mismo código que "¿Estás mejorando?": peor en ámbar, no rojo.
- **Carga semanal por tipo y Distribución de intensidad** van plegadas, con una línea visible (cambio de la semana
  pasada frente a la media de 4 y % en baja intensidad); con subida brusca, la línea dice "Pide atención" y el
  plegable se abre. Los dos selectores de Carga (periodo y actividades) van juntos a la derecha del título.
- **Carrera**: sin carreras esta semana, una frase ("Sin carreras esta semana. La pasada a estas alturas: …") en vez
  de cuatro cifras a cero. Si todas las marcas de 12 meses son también las históricas, la tabla de Mejores marcas
  quita Histórica y Diferencia y lo dice en una línea ("Todas son récord").
- **Glosario** al final de la página ("Siglas y términos de esta página"): componente `Glossary`, que también usan Salud,
  Competiciones y el detalle de actividad; los términos se definen en `TERMS`.
- **Progresión**:
  - Una sola tarjeta de VO2máx (`#vo2`): arriba el de Garmin con su cambio en el periodo y el percentil por sexo y
    edad (`Vo2Summary`, FRIEND 2015; el sexo se guarda en el perfil y la edad sale de la Edad física), y en la gráfica
    el de Garmin con su margen de ±5 % y el estimado por carrera (coste de Daniels del ritmo / %VO2 de reserva según
    Swain y Leutholtz), solo asfalto o cinta, 20–150 min, ≤ 15 m/km, sin sesiones anaeróbicas y con la FC entre el 55 y el
    92 % de la reserva (sin FC en reposo, entre el 65 y el 95 % de la máxima), con su media de 28
    días. El estimado es el que usan "¿Estás mejorando?", el pronóstico y la forma de Competiciones, así que es la
    cifra grande de la tarjeta ("Estimado por carrera · tu cifra", con su percentil); el de Garmin va debajo como
    referencia. La predicción dice por qué el VDOT de tus marcas sale más bajo que el estimado.
    Cada carrera va como punto suelto (`line: false`) y el eje se centra en Garmin, su margen, la media y el 80 % central
    de las carreras (`vo2AxisRange`): las muy alejadas quedan fuera de la escala, pero están en "Ver datos".
  - Pronóstico de 10K y media semana a semana: el VO2máx estimado de cada semana (media de 28 días) tomado como
    VDOT; sin estimación en los 28 días previos, sin pronóstico. (Con la mejor marca de 90 días salía plano.)
- **Constancia**: número de Eddington de carrera, racha de días con actividad y de semanas corriendo (a 0, "En pausa";
  la unidad pequeña para que la cifra no se parta; en móvil la tercera tarjeta ocupa la fila), y el
  calendario anual (`YearCalendar`, `?anio=`): minutos de actividad por día, competiciones con borde ámbar (al pasar por
  encima, su nombre; al pulsar, la carrera) y enlazadas debajo.

### Actividades

- `/actividades`: el título es un desplegable con los tipos del periodo (y "Correr" = carrera + trail + cinta si hay
  más de un tipo de carrera, `?tipo=correr`). Bajo el título, atajos (`FilterGroup`) a Todas, Correr y los tipos más
  usados; la fila entera de la tabla lleva al detalle. Indicadores, gráficas y tabla
  se adaptan a la familia (`activity-kinds.ts`):
  - a pie: ritmo en min/km;
  - ciclismo: km/h;
  - natación: ritmo por 100 m;
  - resto: tiempo, FC y calorías.

  La tabla se pagina de 20 en 20 (`?pagina=`). En móvil (por debajo de `lg`) las sesiones van primero, con una línea
  de totales, y los KPI y gráficas después; en las filas, la fecha y el tiempo van bajo el nombre, y la etiqueta del
  tipo (en Todas y Correr) va siempre, en todas las filas. En "Todas" no hay FC media ni calorías (sumar deportes distintos no significa
  nada).

- `/actividades/[id]`:
  - contexto de la lista: los enlaces de Actividades pasan `?tipo=&semanas=&pagina=` y los de Competiciones
    `?desde=competiciones`. Con él, "← Actividades" (o "← Competiciones") vuelve a esa lista tal cual y "‹ Carrera ·
    18 nov / … ›" recorren solo sus sesiones; sin contexto (desde otras páginas), la vuelta usa el referer. Si la
    actividad no existe, página 404 con el diseño de la web;
  - en móvil, el panel de cifras (con el veredicto) va antes que el mapa, y el mapa no se arrastra hasta tocarlo;
  - mapa (topográfico en trail y montaña, callejero en el resto) junto a las cifras clave, con la carga
    TRIMP de la sesión, el RPE y la sensación (si se anotaron) y la potencia (solo con sensor);
  - ritmo (y GAP), FC, altitud, cadencia, contacto con el suelo y oscilación vertical (dinámica de carrera, solo con banda o
    sensor compatible) y respiración con el cursor y el **zoom** sincronizados; su "Ver datos" es una tabla por km (o cada 5 min) con la
    media de cada serie (`bucketTable` en `chart-table.ts`)
    (arrastrar en una amplía todas; los botones solo en la primera); al pasar el cursor, el mapa marca ese punto del
    recorrido (las gráficas con `group` emiten `chart-cursor` con el índice, y `RouteMap` lo sigue con su prop `cursor`);
  - parciales por km con GAP (si hay desnivel) y diferencia con la media de los km completos;
  - zonas de FC (las de Garmin en esa fecha) y **zonas de ritmo** con el GAP y los ritmos de Daniels del
    VDOT de los 180 días previos a la actividad (así quedan versionadas por fecha);
  - **deriva cardiaca** (solo carreras de 60 min o más con FIT, `lib/drift.ts`): FC media y ritmo ajustado por
    pendiente de cada mitad (en movimiento, sin paradas ni los 10 primeros minutos) y el desacoplamiento con su palabra.
    Si el ritmo se mantiene (±5 %), "En la 2.ª mitad, la FC subió 11 ppm con un ritmo parecido"; si no, dice que no es
    comparable. Plegado, que el calor, la hidratación y el sueño la cambian mucho; enlaza al desacoplamiento de
    Rendimiento (`#desacoplamiento`). No hay columna de deriva en Rendimiento a propósito: sería otra cifra para lo
    mismo que el desacoplamiento;
  - VFC intra-sesión (RMSSD, SDNN, pNN50) si el FIT trae intervalos RR;
  - actividades en la misma ruta (salida a < 250 m y distancia ±5 %) con su ritmo y eficiencia, en una gráfica con eje
    de fechas reales (`timeAxis`) solo con 5 veces o más, y arriba del resumen el veredicto "En esta ruta" en dos
    partes: frente a la vez anterior y frente a lo habitual (mediana de las 5 anteriores, con desde cuándo;
    `routeComparison`; igual si cambia menos de 3 s/km, 0,3 km/h o 2 ppm). Sin veces anteriores: "Primera vez en esta
    ruta". La VFC de la sesión va plegada (sin referencia con la que compararla).
- `/competiciones`: `eventType=race` de todo el historial, por años (con una sola distancia, su tarjeta de marca va a
  todo el ancho y en horizontal) (la API puede ignorar el filtro: también se
  filtra por `eventTypeKey === 'race'` en `getRaces`); mejor marca de 5K, 10K, media y
  maratón con trofeo; etiquetas por distancia (maratón > media > 10K > 5K; maratón en blanco pleno, no en el rojo de
  alerta). El aviso del trofeo se cierra con Escape y, al final de una fila, se abre hacia la izquierda (`align="end"`).
  - Marcas por distancia (`categoryProgress`): la mejor, cuánto bajaste respecto a la mejor que tenías antes ("↑ 1:12
    menos que tu marca anterior (oct 2024)") o "Tu primera marca en esta distancia", y enlace a sus competiciones.
    Filtro de la tabla por distancia (`?distancia=5k|10k|media|maraton`).
  - Tiempos y ritmos sobre el **tiempo total** (`elapsedDuration`, con pausas), como Strava. La nota del pie avisa de
    que por eso el mejor 10K puede ser más lento que en Mejores marcas (mejor tramo dentro de cualquier carrera).
  - Cada carrera frente a tu forma, en palabras (`formVerdict`): "↑ por encima", "≈ en línea" (±1 de VDOT) o
    "↓ por debajo de tu forma", con el VDOT de la marca frente al VO2máx estimado de las 4 semanas previas debajo
    (no en trail ni ultra). El método va plegado en "Cómo se compara con tu forma". Se descuenta la diferencia habitual
    entre tus marcas y tu estimado (`calibrateRaces`, mediana con 3 carreras o más): el estimado por FC sale más alto
    que lo que das en carrera y, sin calibrar, casi todas salían "por debajo" (con datos reales, 12 de 16).
  - En móvil, cada fila lleva nombre, tiempo y trofeo, y en una segunda línea la fecha, la distancia y la forma.
  - Con `GARMIN_FIXTURES=1`, las carreras de 9,5 km o más cuentan como competición (las capturas no traen ninguna).
- `/calidad`: avisos de todo el historial (posibles duplicadas, errores de GPS y FC imposible; las carreras sin FC no
  se avisan porque no tienen arreglo en Garmin), filtrables por tipo y paginados de 50 en 50. Son heurísticas: un aviso no es un error seguro.
  - Cada aviso dice la medida frente a su umbral ("0 km en 10,1 min (umbral: 10 min)"), qué hacer en Garmin Connect
    (`ISSUE_ACTIONS`) y enlaza a la actividad en Garmin ("Abrir en Garmin ↗"; en las duplicadas, a las dos). Duplicadas: mismo
    deporte (familia; en "otros", el mismo tipo), < 5 min entre inicios y distancia ±5 % o, sin distancia (fuerza), duración ±10 %. Los umbrales, en "Cómo se detecta"
    (exportados desde `data-quality.ts`). Resumen "N avisos en M actividades de T".
  - Un tipo en la URL sin avisos se mantiene con "· 0" y dice "está todo revisado".
  - Botón «Volver a revisar» arriba: tras borrar o corregir actividades en Garmin Connect, las pide de nuevo (ver
    "Volver a revisar las actividades" en Cachés), con la hora de la última revisión y el aviso del resultado.
- `/comparador`:
  - tipo de actividad (incluido "Correr" = carrera + trail + cinta) y hasta 4 años;
  - del 1 de enero a hoy: por mes, acumulado día a día con una línea en "hoy" (`dailyCumulative`, `xMarker`) y
    resumen por año. Qué se compara: km, tiempo o sesiones (`?metrica=`; sin distancia, solo tiempo y sesiones).
  - Color fijo por año (el en curso siempre azul, el anterior naranja…). Los años son casillas (`FilterGroup multiple`)
    porque se eligen varios. Con 4 años elegidos se avisa debajo: el que pulsas entra y sale el más antiguo de los
    demás; cambiar de tipo conserva los años. En móvil el tipo del título baja a su línea. En "Todas" no hay FC media.
  - Veredicto arriba: el año en curso frente a cada año elegido en el mismo tramo ("↑ 18 % más que en 2025"), sin
    verde ni rojo (más o menos volumen no es bueno ni malo por sí solo; `pctVs`, `volumeDir` en `compare.ts`). La
    tabla compara el año en curso con el mismo tramo del anterior ("hasta el 29 de noviembre"), no con el año completo.

---

## Convenciones de interfaz

- **Web moderna**: antes de tocar HTML, CSS o JS del navegador, consulta la skill **Modern Web Guidance**
  (plugin `modern-web-guidance@googlechrome`), con `search`/`retrieve`, y sigue la guía que aplique.
  Para buscar patrones antiguos en todo el código: `pnpx modern-web-guidance@latest legacy-scan src`.
- **Navegadores soportados**: lo que sea **Baseline ampliamente disponible** se usa sin alternativas. Lo
  **recién disponible** o con soporte limitado solo con detección y degradación elegante: la página tiene
  que seguir funcionando sin ello. Nada de polyfills pesados; si hace falta una alternativa, que sea
  corta (unas 20 líneas) y sin dependencias nuevas.

- **Formato es-ES** (`format.ts`): coma decimal, unidades métricas, zona horaria Europe/Madrid y semanas de lunes a domingo.
- **Navegación**:
  - menú de perfil a la izquierda, con foto, nombre, key, sexo y estado de la conexión;
  - Salud, Rendimiento y Actividades a la derecha. Actividades es un desplegable con Actividades,
    Competiciones, Comparador y Calidad de datos; dice siempre "Actividades" (la subpágina activa se marca en el panel)
    para que la barra no cambie de ancho.
- **Solo modo oscuro**: no hay modo claro ni botón de tema. Los tokens de `global.css` son los oscuros, sin clase
  `.dark` ni variante `dark:` (las clases llevan directamente el tono para fondo oscuro, p. ej. `text-green-400`,
  `text-amber-300`), y `<meta name="color-scheme" content="dark">` pone en oscuro los controles nativos y las barras
  de desplazamiento. Las gráficas usan el tema oscuro de ApexCharts y el mapa, las teselas invertidas.
- **Gráficas**:
  - Color fijo por tipo de actividad en las gráficas por tipo (`typeSlots` en `activity-kinds.ts`): carrera azul,
    caminar naranja, fuerza aqua y trail amarillo; el resto y "Otras", los libres.
  - Siempre con un `ChartSpec` serializado en `data-chart`. Nunca uses ApexCharts directamente en una página.
  - Colores desde los tokens `--viz-*` (paleta validada sobre fondo oscuro), máximo 4 series de color.
  - **Nunca doble eje Y**: si hacen falta dos magnitudes, usa dos gráficas sincronizadas (`group`).
  - El ritmo va con el eje invertido (más rápido arriba) y escalas redondas.
  - El contenedor de cada gráfica es un `<figure>` con `aria-label` (ApexCharts lo usa como descripción) y sin la
    navegación por teclado de ApexCharts (`accessibility.keyboard` desactivado): los datos van en "Ver datos".
  - Toda gráfica ofrece "Ver datos" (tabla accesible, `DataTable`): `ChartCard` la genera desde el spec si no se
    le pasa `table` (`specTable` en `lib/chart-table.ts`), y las gráficas hechas a mano usan `<DataTable>` igual.
  - Títulos: `ChartCard` usa `h3` (dentro de una sección con `h2`); `headingLevel={2}` si cuelga del `h1`.
  - Las bandas de rango normal se hacen con `band` (rangeArea) y siempre llevan leyenda.
  - Series tenues (`faint`, p. ej. el valor de cada noche detrás de la media): discontinuas y con marcador de línea en
    la leyenda (banda: cuadrado; resto: círculo), para no depender solo de un tono más claro.
  - `xMarker`: línea vertical en una categoría del eje x (p. ej. "hoy").
  - `timeAxis`: eje x de fechas reales (categorías ISO), para que la distancia entre puntos respete el tiempo.
  - `points` en una serie: puntos donde está el dato medido (cada rodaje o carrera) y no en la media que lo suaviza.
  - **Estilo "cuaderno de laboratorio"** (opcional por serie): `highlightLast` en barras pinta la historia en gris y
    solo la última categoría (hoy, anoche) en su color (sueño y pasos de Salud); `endLabel` en líneas añade el
    último valor a la leyenda (VFC y FC en reposo; encima de la línea tapaba los últimos puntos). Se prueba ahí antes de
    extenderlo. Con `highlightLabels`
    la leyenda explica los dos tonos ("Anoche" / "Noches anteriores"; "Hoy" / "Días anteriores") y deja de alternar
    series (ya no casa una a una).
  - La regularidad del sueño también resalta anoche ("Anoche" / "Noches anteriores").
  - Las leyendas y tooltips de ApexCharts toman `--color-body` de Flowbite (con !important): en `global.css` va
    fijado a `--muted-foreground` (su tema por defecto es el claro y quedaban a ~2,3:1).
  - Los puntos sueltos tenues (`faint` + `line: false`, p. ej. cada carrera del VO2máx) van mucho más claros que su
    media, para no confundirse con ella.
  - `line: false` en una serie: solo puntos, sin unirlos (medidas sueltas y ruidosas); se ven aunque el eje tenga más
    de 31 categorías (con más, las demás series no llevan puntos).
  - Con dedo, la leyenda no alterna series y `charts.ts` le quita el papel de botón (role, tabindex y etiqueta); con
    ratón, sí alterna. Los textos de ApexCharts (leyenda, zoom) van en español con `ES_LOCALE` en `chart-options.ts`.
  - Las bandas van con opacidad 0,32 para leerse sobre la tarjeta oscura.
  - `minSpan`: amplitud mínima del eje Y (múltiplos de 5) para que datos estables no parezcan grandes cambios
    (12 meses: 20 ms de VFC, 10 ppm de FC en reposo).
  - Eje X: si las etiquetas no caben (ancho según la más larga, mínimo ~70 px; también a media anchura), se muestran menos.
  - La etiqueta de una línea de referencia (`reference`) va sobre el fondo de la tarjeta, para leerse encima de las barras.
  - Formato `clock`: hora del día en minutos desde las 12:00, para que una noche no se parta en la medianoche.
  - `zoom: true` activa el zoom por selección en x (se sincroniza en el `group`); `zoomControls: false`
    oculta los botones en las demás gráficas del grupo.
  - Las barras de ritmo no tienen sentido (no empiezan en cero): para parciales, usa línea con puntos.
  - Carga diferida y modular: ApexCharts se importa por partes (`scripts/apex.ts`: líneas, áreas, rangeArea, barras,
    rangeBar, leyenda, zoom y anotaciones; si usas otro tipo o función, añádelo ahí) y solo se descarga cuando la
    primera gráfica se acerca a la pantalla. `scripts/charts.ts` pinta cada una al acercarse a la pantalla y cede el
    hilo entre una y otra (`scheduler.yield`), para no bloquear la página con una tarea larga.
- **Tarjetas de estado**: borde izquierdo de color con estado en texto (nunca solo color) y
  variaciones con flecha + texto.
- **Móvil** (se comprueba a 390 px; a 320 px aún se permite algún desplazamiento lateral dentro de una tabla):
  - Tablas: oculta las columnas secundarias por debajo de `sm` y pasa lo accesorio (fecha, tipo, variación,
    tiempo) a una segunda línea bajo la cifra principal, para no obligar a desplazarse de lado.
  - Barra superior en una sola fila, como en escritorio: perfil a la izquierda y secciones a la derecha (el
    desplegable dice siempre "Actividades"). `scroll-padding-top` en `html` evita que tape los títulos al saltar a un ancla.
  - Páginas largas (Salud, Rendimiento): índice "Ir a" bajo el título (`PageIndex`), en móvil en una sola línea que se
    desplaza de lado y se desvanece en el borde derecho (pista de que sigue).
  - `StatCard` pinta pequeñas las unidades que van dentro del valor ("68 h 45 min").
  - Calendario anual: ocupa todo el ancho de la tarjeta (una columna fluida por semana, celdas cuadradas); si no cabe
    en una fila, se parte en dos medias filas (container query).
  - Textos que dependen del cursor tienen variante táctil (`pointer-coarse:`).
  - Con dedo (`pointer-coarse:`), los plegables ("Ver datos", "Cómo se calcula") y los selectores `FilterGroup` miden
    unos 40 px de alto.
- **Colores críticos** (trofeo, etiquetas de competición): van fijados en el propio componente con
  `<style>`, no con clases que dependan de que Tailwind las genere.
- **URLs limpias** (`lib/view-state.ts` + `scripts/view-state.ts`): los filtros no se ven en la barra. Los enlaces
  siguen llevando sus parámetros (`?semanas=12`, lo que funciona sin JS); al pulsarlos se guardan en la cookie
  `gcs_vista` (ruta → parámetros; todas las fichas comparten `/actividades/:id`) y se navega a la ruta limpia. El
  servidor lee `Astro.locals.query` (la URL si trae parámetros; si no, la cookie): **nunca `Astro.url.searchParams`**.
  - Un enlace sin parámetros deja la página por defecto, salvo `data-vista="keep"` (la vuelta del detalle).
  - Cambiar un filtro de la misma página reemplaza la entrada del historial; el ancla se recuerda en sessionStorage y
    tampoco va en la URL (los "Ir a" bajan sin escribir el `#`).
  - Para navegar desde código (filas pulsables), `navigate()` de `scripts/view-state.ts`.
- **Fuentes**: las de la primera pantalla se precargan (`Base.astro`) y cada una tiene una reserva del sistema con sus
  medidas (`Geist Mono Fallback`, `Orbitron Fallback`, `VT323 Fallback` en `global.css`: `size-adjust` y
  `ascent/descent-override` medidos en los woff2), para que el texto no salte al llegar la definitiva. Si cambias
  una fuente, vuelve a medirlas.
- **Errores** (`ErrorState`): qué ha fallado y qué hacer según el código (401, 429, 5xx), con "Reintentar" (la misma
  página con sus filtros, `data-vista="keep"`) salvo si la key no vale. Un fallo parcial no tapa la página: lo
  secundario va con `.catch` y su ausencia se dice en su sitio; si falla el periodo de Rendimiento, se recorta del
  historial completo; si falla la salud diaria, Salud muestra el error con `what` y el estado de forma debajo.
- **Foco de teclado**: `:focus-visible` con contorno en `--viz-1` para enlaces, botones y plegables (`global.css`, capa
  base); los botones y selectores con `focus-visible:ring-*` propio lo mantienen.
- **404**: `pages/404.astro` y la actividad no encontrada usan `NotFound` (código en LED y enlaces a las secciones).
- **NoPetes** (planificador externo del autor): solo en el menú de Actividades y en el pie, no dentro de las páginas.
- **Enlaces entre páginas** (`RelatedLink`, texto pequeño con "→"): disposición → estado de forma (en la misma
  página), estado de forma → Carga en Rendimiento y vuelta, Edad física → VO2máx en Rendimiento, minutos de intensidad →
  Actividades, Volumen → Comparador,
  Mejores marcas ↔ Competiciones y Actividades ↔ Comparador con el mismo tipo.
- **Menú de perfil sin key**: solo se pide la key; el perfil y los umbrales de la alerta aparecen al conectar.
  "Eliminar key" se despliega y pide confirmar ("Sí, eliminar la key"); la foto de perfil, si no carga, se quita y
  quedan las iniciales.
- `RelatedLink`: la flecha va pegada a la última palabra con un espacio de no separación (nunca sola en otra línea).
- Sin esquinas redondeadas (`rounded-lg`, `rounded-md`): el sistema es de 0 px; solo los puntos y avatares son
  círculos (`rounded-full`).
- **Navegación entre páginas**:
  - Fundido con `@view-transition` (desactivado con movimiento reducido).
  - Precarga con Speculation Rules en `Base.astro`: la navegación principal al pasar el ratón y el resto
    al empezar el clic; nunca `/api`, `/dev`, enlaces con parámetros (navegan a la URL limpia)
    ni la página actual (al cambiar un filtro se serviría la copia precargada con el filtro anterior). Por eso **ninguna petición GET puede cambiar nada**
    (guardar, borrar…): todo lo que modifica va por POST. La única excepción es el aviso de un solo uso
    (`gcs_flash`), que no se pierde porque ya lo gasta la página que se está viendo antes de precargar otra.
- **Indicador de carga**: `LoadingIndicator` se muestra al navegar y al enviar formularios. El texto se
  anuncia desde una región de estado que siempre está en la página; el aviso visual va oculto al lector.
  - Para un mensaje propio, usa `data-loading="…"` en el enlace o formulario.
  - Para desactivarlo, `data-no-loading`.
  - Si una página nueva carga datos lentos, añade su mensaje en `messageFor()`.
- **Plegables** (`Collapsible`, mismo aspecto que "Ver datos"): una línea visible dice qué se compara; la fórmula,
  los pesos y la evidencia van en "Cómo se calcula" (en `ChartCard`, prop `how`). Lo secundario va en "Más …"
  (indicadores de carga, dinámica de carrera). Un aviso nunca se pliega: se muestra fuera en texto
  ("Pide atención: …") o abre el plegable.
- **Medida de línea**: los textos introductorios de página y de sección (y los subtítulos de gráfica) no pasan de 80
  caracteres por línea aunque la tarjeta ocupe todo el ancho.
- **Textos**: explica en la propia tarjeta qué se compara y cuánta confianza merece
  ("orientativo", "evidencia limitada"). Nada de puntuaciones opacas inventadas.

---

## Cómo trabajar en este repo

1. **Rama nueva desde `main`** para cada cambio (`feat/…`, `fix/…`).
2. Implementa, con tests en `src/lib/*.test.ts` para toda lógica de cálculo nueva.
3. Verifica: `pnpm verify` y `pnpm build` (ejecuta antes `pnpm fix` si has tocado código).
4. **Revisa la interfaz** con el servidor de fixtures (puerto 4322) y capturas con Chrome headless,
   en escritorio y móvil:

   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
     --hide-scrollbars --window-size=1280,1600 --virtual-time-budget=8000 \
     --screenshot=.data/captura.png http://localhost:4322/ruta
   ```

   - `--window-size` no baja de 500 px: para 390 px de verdad, emula el dispositivo por CDP
     (`Emulation.setDeviceMetricsOverride`).
   - Guarda las capturas en `.data/` y bórralas al terminar.

5. **Subir y desplegar solo cuando el usuario lo pida**:
   - commit en español describiendo el cambio;
   - PR con `gh`, con resumen y pruebas en español;
   - espera a la CI (`gh pr checks <n>`); GitHub no deja fusionar hasta que esté en verde;
   - `gh pr merge --merge --delete-branch`;
   - Vercel despliega `main` solo: espera al estado del commit con
     `gh api repos/<owner>/<repo>/commits/<sha>/status`.
6. Si algo no se ha podido verificar con datos reales, dilo explícitamente.

## Pendiente (hoja de ruta)

- **Salud**:
  - etiquetas manuales (alcohol, viaje, enfermo, lesión) que excluyan esos días de las líneas base y tendencias.
- **Rendimiento**:
  - curva de mejores marcas desde las series del FIT (400 m … 21K; 90 días, año e histórico): hoy sale de los
    `fastestSplit_*` de Garmin (1 km a maratón, 12 meses frente al histórico);
  - forma de maratón (índice de Runalyze);
  - dinámicas de carrera según el ritmo (en la ficha ya hay series y el equilibrio izq./dcha.; falta la evolución);
  - indicador de subidas.
- **Comparador**: pulir estadísticas con el usuario.
- **Seguridad**: CSP de scripts (necesita un nonce por petición para los scripts en línea).
- **Sin verificar con datos reales** (no hay capturas): peso (se asume en gramos), RPE y sensación, y potencia.
- **No disponible en la API personal de Garmin**: equipo (km por zapatilla) y altura (para el IMC se pide en el perfil).
- **Descartado**: clima por API meteorológica (no enviar ubicaciones a terceros).
- **Posible**: base de datos para el histórico y modo multiusuario. Desbloquearía las etiquetas manuales, notas
  subjetivas propias (RPE y sensación en el dashboard), equipo y la curva de marcas completa.

---

## Documentación de Astro

Documentación completa: https://docs.astro.build

Consulta estas guías antes de trabajar en tareas relacionadas:

- [Páginas, rutas dinámicas o middleware](https://docs.astro.build/en/guides/routing/)
- [Componentes de Astro](https://docs.astro.build/en/basics/astro-components/)
- [Islas de servidor (`server:defer`)](https://docs.astro.build/en/guides/server-islands/)
- [Estilos y Tailwind](https://docs.astro.build/en/guides/styling/)
- [Despliegue en Vercel](https://docs.astro.build/en/guides/deploy/vercel/)
