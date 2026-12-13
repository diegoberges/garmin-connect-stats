# Estudio en profundidad: nuevas métricas y módulos de analítica (Salud y Rendimiento)

**Fecha:** 2026-12-13  
**Objetivo:** Evaluar los datos actualmente mostrados en la web, auditar los 28 endpoints de `docs/garmin-personal-api.json` y el decodificador `.FIT` (`src/lib/garmin/track.ts`), y proponer mejoras metodológicas, nuevas métricas basadas en evidencia científica y herramientas prácticas orientadas a un corredor amateur.

---

## 0. Punto de partida y hallazgo principal sobre los datos de origen

La base actual es sólida y más honesta que la mayoría de plataformas comerciales: compara cada señal contra el propio rango del usuario, evita cajas negras, transparenta fórmulas y respeta decisiones sensatas de producto (como no introducir deuda de sueño).

El hallazgo más relevante de la auditoría es que **ya se descargan muchos datos de alto valor fisiológico que hoy no se utilizan**, y hay capas clave del `.FIT` y de la API aún sin explotar:

- **API Personal de Garmin**: hoy se usan **11 de 28 endpoints** en producción.
- **Campos ya descargados (0 peticiones extra) y hoy ignorados**:
  - **Listado de actividades** (`src/lib/garmin/running.ts`): `avgGradeAdjustedSpeed` (GAP de Garmin sin descargar FIT), `lactateThresholdBpm`, `getlactateThresholdSpeed`, `vO2MaxValue`, `avgVerticalOscillation`, `avgVerticalRatio`, `avgGroundContactTime`, `avgStrideLength`, `minTemperature` / `maxTemperature`, `splitSummaries[]`, `summarizedExerciseSets[]` (series, repeticiones y peso en fuerza), `differenceBodyBattery`, `fastestSplit_{400,1500,...}`.
  - **Zonas de FC** (`/biometric-service/heartRateZones/v2`): `lactateThresholdHeartRateUsed` y `trainingMethod` (`HR_MAX` vs `LTHR` vs `HR_RESERVE`).
  - **Sueño** (`src/lib/garmin/wellness.ts`): `awakeCount`, `avgHeartRate` (FC media durmiendo), `napTimeSeconds`, `breathingDisruptionSeverity`, `sleepAlignment`, `sleepScores` desglosado.
  - **VFC** (`/hrv-service/hrv/daily/...`): `lastNight5MinHigh` y `baseline` de Garmin.
  - **Detalle de actividad** (`/activity-service/activity/{id}`): `recoveryHeartRate` (HRR post-esfuerzo), `sensors[]` (banda pectoral vs sensor óptico de muñeca), `splitSummaries[]` (intervalos, subidas y bajadas), `directWorkoutComplianceScore`.
  - **Peso** (`/weight-service/weight/range/...`): `bodyFat`, `muscleMass`, `bmi`, `boneMass`.
- **Endpoints no usados con valor real**:
  - `GET /hrv-service/hrv/{calendarDate}` → serie nocturna de VFC **cada 5 minutos** (`hrvReadings[]`).
  - `GET /usersummary-service/usersummary/daily` → `sedentarySeconds`, `activeSeconds`, `highlyActiveSeconds`, `bodyBatteryDuringSleep`, `bodyBatteryAtWakeTime` (campos ausentes en `v2/dailysummaries`).
  - `GET /wellness-service/wellness/dailyHeartRate` → curva intradía/nocturna de FC (`heartRateValues`) para calcular la **hora del nadir nocturno de FC**.
- **Decodificador `.FIT`** (`src/lib/garmin/track.ts`): hoy solo lee 3 tipos de mensaje (`recordMesgs` con 10 campos, `eventMesgs` solo pausas y `hrvMesgs`). Ignora completamente:
  - `lapMesgs` (vueltas reales/intervalos de series con tipo `active` / `rest` / `warmup`, ritmo, GAP, FC y potencia por vuelta),
  - `zonesTargetMesgs` / `timeInZoneMesgs` (zonas y umbrales **históricos** exactos del día de cada carrera),
  - `event === 'recoveryHr'` (recuperación de FC a 2 min),
  - `deviceInfoMesgs` (banda pectoral frente a sensor óptico de muñeca),
  - y en `recordMesgs`: `power`, `stepLength`, `verticalRatio`, `stanceTimeBalance`, `temperature`.

> **Nota de verificación previa:** antes de activar cualquier campo nuevo de la API o del `.FIT`, conviene comprobar con capturas reales de desarrollo qué rellena exactamente el modelo de reloj y sensores del usuario.

---

## 1. Mejoras de rigor científico sobre lo que ya existe

Antes de añadir módulos nuevos, hay **5 mejoras metodológicas** y **5 fallos sutiles detectados en el código** que aumentan de inmediato la fiabilidad de lo que ya se muestra cada día:

### A. Refinamientos científicos de alto impacto

1. **Corregir el sesgo de VO2máx estimado cambiando Swain (1994) por Swain & Leutholtz (1997) + GAP** (`src/lib/progression.ts`)
   - **Problema actual:** `vo2FromRun` usa `%FCmáx = 0,64 × %VO2máx + 37` (Swain 1994), ignorando la FC en reposo (`restingHr`). En corredores entrenados con FC en reposo baja (42–50 ppm), `%FCmáx` subestima el esfuerzo relativo y **sobrestima el VO2máx sistemáticamente** —motivo por el cual hizo falta `calibrateRaces` en Competiciones (12 de 16 carreras salían «por debajo» sin calibrar), mientras el pronóstico de Rendimiento sigue siendo optimista. Además usa ritmo bruto (sin pendiente) y no filtra sesiones de series.
   - **Mejora basada en evidencia:** usar **Swain & Leutholtz (1997)** (`%VO2R ≈ %HRR`, usando `restingHr` + `maxHr`), calcular la velocidad sobre `avgGradeAdjustedSpeed` (ya disponible en la lista de actividades) y excluir sesiones con alta variabilidad o intervalos (p. ej. `anaerobicTrainingEffect` alto o `trainingEffectLabel` de intervalos/velocidad).

2. **Corregir la escala de la rampa (`RAMP_WATCH` / `RAMP_ALERT`) y mejorar el TRIMP de sesiones de calidad** (`src/lib/load.ts`)
   - **Desajuste de unidades:** `RAMP_WATCH = 5` y `RAMP_ALERT = 8` son umbrales de TrainingPeaks en escala **TSS** (1 h a umbral = 100 TSS), pero aquí se aplican a **TRIMP de Banister** (donde 1 h al 85 % de HRR ≈ 167–181 TRIMP, ~1,7× mayor). Una progresión normal en TSS (+3–4 pts/sem) dispara avisos de rampa en TRIMP. Conviene expresar la rampa en **% relativo de CTL** o reescalar los umbrales a escala TRIMP.
   - **Infraconteo de series:** calcular Banister con la _FC media de toda la sesión_ infravalora las sesiones de intervalos/umbral por la convexidad exponencial de $e^{b \cdot \text{HRr}}$ (un 6×1000 con calentamiento y recuperaciones promedia una FC de rodaje). Como cada actividad ya incluye `hrZonesS` (tiempo en Z1..Z5), integrar Banister por tramos de zona (o TRIMP por zonas tipo Stagno/Lucía) captura mucho mejor el coste real de las sesiones de calidad sin descargar el `.FIT`.

3. **Pulir la fórmula de Disposición (`src/lib/readiness.ts`) para evitar 3 distorsiones**
   - **Castigo a la regularidad del sueño:** hoy `z = (dormido - objetivo) / sleepBase.sd`. Un durmiente muy regular (6 h 30 ± 15 min frente a objetivo 7 h 30) obtiene `z = -3,0` todos los días, mientras que alguien errático (6 h 30 ± 90 min) obtiene `z = -0,67`. Solución: aplicar un suelo mínimo razonable a la desviación típica (p. ej. `max(sd, 45 min)`).
   - **Normalización crónica y premio al parón en TSB:** tipificar `form` contra la media de 60 días hace que 2 meses de sobrecarga parezcan «normales» (`z ≈ 0`) y que un parón de 2 semanas por lesión/enfermedad dé `z = +3` («excelente disposición»). Es más realista mapear `formPct` con una curva acotada que penalice tanto sobrecarga severa (`< -30 %`) como desentrenamiento extremo (`> +20 %`).
   - **Linealidad de VFC:** dar puntuación máxima a `+3 DE` en VFC de una sola noche contradice `src/lib/baseline.ts` (donde una VFC inusualmente alta no suma como positivo, siguiendo a Plews/Altini/Vesterinen) y añade ruido diario frente a combinar la VFC de anoche con la tendencia de 7 d.

4. **Arreglar la lectura de distribución de intensidad (80/20)** (`src/lib/load.ts`)
   - Si las zonas de Garmin están en el modo por defecto (`%FCmáx`), Z2 termina en el **70 % FCmáx** (por debajo del primer umbral aeróbico LT1 ≈ 78–82 % FCmáx), clasificando rodajes suaves reales como «zona gris» Z3. Leer `trainingMethod` y `lactateThresholdHeartRateUsed` de `heartRateZones/v2` permite avisar si las zonas no reflejan LT1/LT2 o recalcular la división de 3 zonas fisiológicas.
   - Con el filtro «todas», las caminatas y sesiones de fuerza inflan artificialmente el `% baja intensidad` al lado del objetivo 80 %. La distribución de intensidad tiene sentido fisiológico sobre **resistencia (carrera / aeróbico)**, sin sumar paseos.

5. **Limpiar dos sesgos de «¿Estás mejorando?»** (`src/lib/progress.ts`)
   - `recordsThisYear` solo puede devolver `better` o `same` (nunca `worse`): un récord de 1 km de hace 11 meses empuja el veredicto hacia arriba todo el año aunque exista estancamiento reciente.
   - `fitness` (CTL) mide **carga de entrenamiento (input)**, no **rendimiento (output)**: subir un +10 % de carga mientras empeora el ritmo a misma FC es fatiga o sobrecarga, no mejora. Conviene separar _Carga_ de _Rendimiento real_ (EF en GAP, VO2máx `%HRR`, durabilidad, marcas).

### B. Fallos técnicos y metodológicos concretos detectados en la auditoría

- **`src/pages/rendimiento.astro` (`refHr` dependiente del periodo):** `refHr` se calcula sobre las carreras del periodo seleccionado (`?semanas=`), de modo que cambiar de 12 a 52 semanas modifica la FC de referencia y muta la cifra de «¿Estás mejorando?».
- **`src/lib/load.ts` (`monotonyStrain` incluye el día incompleto de hoy):** toma los últimos 7 días incluyendo hoy (`load = 0` por la mañana antes de entrenar), inflando la desviación típica y subestimando la monotonía matinal. Conviene usar los últimos 7 días cerrados (hasta ayer) o incluir hoy solo si ya registra carga.
- **`src/lib/progression.ts` (`analyzeRace` con look-ahead y sin caducidad):** `vo2At(trend, race.date)` usa `p.date <= date`, por lo que puede incluir la propia carrera en su forma previa del mismo día, y no descarta estimaciones obsoletas tras meses sin correr.
- **`src/pages/rendimiento.astro` (hueco inicial en `vo2At`):** pasa `vo2Est` ya recortado a `vo2At`, generando huecos al inicio de la ventana en la línea de media de 28 días.
- **`src/lib/activity-analysis.ts` (`sameRoute` sin desnivel):** solo comprueba punto de salida (≤ 250 m) y distancia (±5 %), mezclando rutas distintas que parten del mismo sitio (p. ej. una llana y otra de cuestas).

---

## 2. Pata 1 · Cómo mejorar «Salud» (cómo estoy hoy y salud a largo plazo)

Respetando explícitamente la decisión de **no reintroducir deuda de sueño** (acertada en contexto familiar con hijos pequeños), estas son las **5 incorporaciones con mayor respaldo científico**:

### 1. Estabilidad autonómica: `lnRMSSD_CV` (7 días) junto a la media de VFC — **Prioridad 1**

- **Evidencia:** **Alta** (Plews et al. 2012/2013; Flatt & Esco 2016; Altini). La media de 7 días de `ln(RMSSD)` sola no distingue bien entre _adaptación estable_ y _estrés acumulado con rebotes_. El coeficiente de variación semanal ($\text{CV} = \text{DE}_{7\text{d}} / \text{media}_{7\text{d}} \times 100$) completa la lectura:
  - **Media estable/al alza + CV bajo** → absorción positiva de la carga (resiliencia autonómica).
  - **Media a la baja + CV alto o errático** → mala asimilación, fatiga acumulada o estrés sistémico.
  - **Media por encima de la banda + CV anómalo** → alerta de posible _overreaching_ funcional / saturación parasimpática (resuelve cómo interpretar una VFC «alta»).
- **Coste de datos:** **0 peticiones extra** (usa la VFC diaria ya descargada).
- **Encaje en `/salud`:** lectura secundaria en la tarjeta de VFC («Estabilidad 7 d: CV X % frente a tu rango habitual de 60 d») + indicador contextual en `Hoy` cuando el CV se dispara.

### 2. Calidad real del sueño (sin deuda): Eficiencia del sueño, WASO, despertares y `SJLsc` — **Prioridad 1**

- **Evidencia:** **Alta** (medicina del sueño y recuperación atlética; Jankowski 2017 para _sleep-corrected social jetlag_). Dormir 7 h continuas y dormir 7 h fragmentadas con 50 min despierto tienen efectos hormonales, autonómicos y cognitivos muy distintos. Explica _por qué_ aparece fatiga aunque las horas totales parezcan correctas, sin la frustración de la deuda de sueño.
- **Métricas concretas (todas ya descargadas en `DailySleepDTO`, 0 peticiones extra):**
  - **Eficiencia del sueño** = `sleepS / (sleepS + awakeS)` (referencia atlética ≥ 85–90 %, comparada contra el rango propio de 60 d).
  - **Fragmentación / WASO:** minutos despierto tras conciliar el sueño (`awakeSleepSeconds`) y número de despertares (`awakeCount`).
  - **Jet lag social corregido por sueño (`SJLsc`, Jankowski 2017):** `src/lib/long-term.ts` usa hoy el punto medio bruto entre fin de semana y laborables, que confunde _retraso circadiano_ con _recuperar sueño el fin de semana_. `SJLsc` corrige el sueño compensatorio comparando inicio de sueño cuando `sleep_free > sleep_work` y conserva el signo (retraso vs adelanto).
  - **FC media nocturna (`avgHeartRate`)** y **siestas (`napTimeSeconds`)** como contexto real de recuperación.

### 3. Curva cardiovascular intra-noche: perfil de VFC 5-min y hora del nadir de FC — **Prioridad 2**

- **Evidencia:** **Moderada-Alta** (fisiología autonómica nocturna; marcadores de hiperactivación simpática, sobreentrenamiento, alcohol y cenas tardías). En una noche reparadora, la FC baja pronto tras dormirse y alcanza su **nadir** en la primera mitad o tercio medio de la noche, subiendo suavemente hacia el despertar. Un nadir tardío (hacia la madrugada final) o una VFC aplastada en la primera mitad señalan cena pesada, alcohol, entrenamiento vespertino tardío o estrés simpático agudo, incluso con media nocturna normal.
- **Coste de datos:** **1–2 peticiones solo para la noche de hoy** (`/hrv-service/hrv/{date}` para `hrvReadings[]` cada 5 min y `/wellness-service/wellness/dailyHeartRate` para `heartRateValues`).
- **Visualización:** tarjeta plegable o vista «Anoche por dentro» en Recuperación mostrando la curva de anoche y en qué tramo de la noche se alcanzó el mínimo de FC (temprano / medio / tardío).

### 4. Sedentarismo cruzado con actividad física (matriz Ekelund 2016 / 2020) — **Prioridad 2**

- **Evidencia:** **Muy alta** (Ekelund et al., _The Lancet_ 2016, >1 millón de personas; _BJSM_ 2020, >44.000 personas con acelerómetro). Superar ~9,5 h/día sedentario se asocia a mayor mortalidad, pero **30–40 min/día de actividad moderada-vigorosa (AFMV)** atenúan drásticamente ese riesgo. Para un corredor amateur que entrena 45–60 min y trabaja sentado 8–10 h, cruzar **horas sedentarias vs AFMV** en `Vida sana` responde mucho mejor a «¿llevo una vida sana?» que los pasos aislados.
- **Coste de datos:** requiere verificar si el reloj rellena `sedentarySeconds` / `activeSeconds` / `highlyActiveSeconds` en `/usersummary-service/usersummary/daily` (endpoint diario; conviene para 7–14 días recientes o resumido con caché; además `v2/dailysummaries` ya trae `floorsAscended` y `stress.restProportion` sin peticiones extra).

### 5. Afinar la detección temprana de enfermedad/fatiga y ampliar el largo plazo en Salud — **Prioridad 2**

- **FC en reposo relativa (`z` / `+3 ppm` persistente):** la alerta fija de `+5 ppm` (`src/lib/baseline.ts`) es alta para un corredor con FC en reposo de ~45 ppm (DE ~1,5–2 ppm; `+5 ppm` son casi +3 DE y llega tarde). Un criterio híbrido (`max(3 ppm, 2 × MAD)` o media móvil de 3 días sobre banda) detecta incubación de infecciones y fatiga 24–48 h antes sin falsos positivos.
- **Vista de 12 meses en más pilares de Salud:** extender el selector «30 días | 12 meses» (hoy solo en VFC y FC en reposo) a **duración/eficiencia del sueño**, **minutos de intensidad OMS**, **pasos** y **composición corporal** (`bodyFat` y `muscleMass` de `weight/range`, si hay báscula).

---

## 3. Pata 2 · Evolución en el tiempo y Rendimiento («¿voy mejorando con los meses?»)

Aquí reside el **mayor salto de valor para un corredor amateur**. Hoy `Rendimiento` se corta en 52 semanas y «¿Estás mejorando?» solo mira 6 semanas (demasiado corto ante vacaciones, catarros o calor estival), mientras `Comparador` solo compara volumen (km, tiempo, sesiones).

Estas son las **6 piezas analíticas basadas en evidencia** para responder si realmente se mejora a 3, 6 y 12+ meses:

### 1. Evolución longitudinal de calidad (12–36 meses) + Comparación estacional (mismo mes año contra año) — **Prioridad 1**

- **El problema real:** en verano el calor y la humedad empeoran el ritmo a igual FC entre un **3 % y un 8 %**, y en otoño se «mejora» de golpe por temperatura. Las tendencias de 6–12 semanas engañan sin contexto estacional.
- **Solución (sin APIs meteorológicas externas ni pérdida de privacidad):**
  - Graficar **mes a mes (12–24–36 meses)** los 4 pilares de calidad: **Ritmo a FC fija (en GAP)**, **VO2máx estimado (`%HRR`)**, **Durabilidad en tiradas largas** y **VDOT en competición**, superpuestos opcionalmente al volumen mensual.
  - Añadir **comparación interanual del mismo trimestre o mes** (p. ej. _oct–dic 2026 vs oct–dic 2025 vs oct–dic 2024_): a igual estación, correr 15 s/km más rápido a la misma FC es una mejora aeróbica inequívoca.
  - Mostrar como contexto térmico la temperatura registrada por el reloj (`minTemperature` / `maxTemperature`), advirtiendo del sesgo de piel en muñeca pero útil para detectar días de calor extremo (>25 °C).

### 2. Durabilidad aeróbica (la «4ª dimensión» del rendimiento) — **Prioridad 1**

- **Evidencia:** **Muy alta** (Andrew Jones, Euan Maunder, Barry Smyth & Daniel Muniz-Pumares, 2022–2024). En 82.303 maratonianos (Smyth 2022), la durabilidad —cuánto tarda en aparecer el desacoplamiento ritmo/FC y su magnitud— diferenció mejor a los corredores rápidos que los valores «en fresco» y redujo el error de predicción de maratón del 6,45 % al 5,16 %.
- **Mejora sobre `DecouplingTable` actual:**
  1. Filtrar tiradas aeróbicas realmente estables (asfalto/pista/cinta o trail suave, CV de GAP acotado, sin pausas largas ni series) y ponderar por tiempo en grabación inteligente (`Smart Recording`).
  2. **Gráfica longitudinal de durabilidad** (desacoplamiento % en tiradas largas a lo largo de los meses junto a la duración de la tirada).
  3. **Punto de inicio del drift (_drift onset_):** usando el `.FIT`, calcular en qué minuto/km empieza el desacoplamiento sostenido por encima del 5 % respecto al tramo de referencia (min 10–30). Ver pasar el _onset_ de 55 min a 85 min en un bloque de 4 meses es una señal directa de adaptación.

### 3. «Circuitos de control» automáticos (Test submáximo continuo) — **Prioridad 1**

- **Evidencia:** **Muy alta** (Martin Buchheit; Rob Lamberts & Bianca Capostagno). La **FC de ejercicio (`HR_ex`) a carga externa fija** tiene una fiabilidad día a día superior (`CV ≈ 3 %`) a la VFC o la HRR y rastrea cambios de velocidad aeróbica máxima sin generar fatiga.
- **Cómo implementarlo con los datos actuales (0 esfuerzo del usuario):**
  - Refinar `sameRoute` (`src/lib/activity-analysis.ts`) comprobando inicio + fin + distancia ±5 % + desnivel ±15 % y excluir sesiones de series.
  - Promover los **2–4 recorridos más frecuentes** a un módulo propio en Rendimiento mostrando, para cada circuito habitual, la evolución mes a mes de **ritmo a FC fija / FC a ritmo fijo**.

### 4. Predicción realista por distancia y «Preparación específica» (Vickers & Vertosick 2016 + Emig & Peltonen 2020) — **Prioridad 2**

- **Evidencia:** **Muy alta en corredores amateurs** (Vickers & Vertosick 2016, n = 2.303; Emig & Peltonen 2020, ~14.000 corredores y 1,6 M sesiones; Smyth & Muniz-Pumares 2020, >25.000 maratonianos).
- **Problema actual:** el VDOT predice bien hasta 10K, pero en media maratón y sobre todo en maratón la mitad de los amateurs corre ≥10 min más lento por falta de resistencia muscular/metabólica específica.
- **Módulo propuesto:**
  - Mostrar **dos referencias claras**: _potencial aeróbico (VDOT)_ frente a _predicción ajustada a tu entrenamiento actual_ (Vickers & Vertosick con kilometraje medio de 8–12 semanas y/o factor de decaimiento tipo Emig & Peltonen).
  - Indicador transparente de **Preparación específica para 10K / Media / Maratón** combinando volumen semanal sostenido (8–12 semanas) + las 4–6 tiradas más largas del ciclo (con su desacoplamiento si hay `.FIT`).

### 5. Evolución del Umbral de Lactato + Índice de Polarización (Treff 2019) — **Prioridad 2**

- **Evidencia:** **Alta** (Casado et al. 2022; Seiler; Treff et al. 2019, _Frontiers in Physiology_).
- **Cómo implementarlo (0 peticiones extra):**
  - Extraer `lactateThresholdBpm` y `getlactateThresholdSpeed` de la lista de actividades + `lactateThresholdHeartRateUsed` (`heartRateZones/v2`) + `zonesTargetMesgs` del `.FIT` para graficar la **evolución histórica de ritmo y FC umbral**.
  - Calcular el **Índice de Polarización de Treff (2019)** sobre las 3 zonas fisiológicas de carrera (sin mezclar caminatas):
    $$\text{PI} = \log_{10}\left(\frac{Z_1}{Z_2 \times Z_3} \times 100\right)$$
    mostrando su evolución por bloques de 4 semanas para clasificar objetivamente el entrenamiento como **piramidal**, **polarizado** ($\text{PI} > 2{,}0$) o **de umbral / zona gris**.

### 6. Recuperación de la FC post-ejercicio (`HRR 1 min / 2 min`) — **Prioridad 3**

- **Evidencia:** **Moderada-Alta** (Daanen 2012; Buchheit 2014). La caída en 1 min refleja reactivación vagal; en 2 min combina reactivación vagal y retirada simpática. Tiene más ruido diario que `HR_ex`, por lo que sirve como tendencia de varias semanas, no como dato aislado.
- **Disponibilidad:** `recoveryHeartRate` en `activity-service/activity/{id}`, `event === 'recoveryHr'` en `.FIT` y descansos entre repeticiones en `lapMesgs`.

---

## 4. Nuevas secciones y herramientas prácticas propuestas

Trabajando con los mismos datos de origen hay **4 herramientas/secciones nuevas** de alto impacto:

### Herramienta 1 · «Bloques y Temporadas» (ampliación de Comparador o nueva vista)

- **Autopsia de bloques pre-competición:** seleccionar cualquier carrera de `/competiciones` (o comparar dos medias maratones entre sí) y ver automáticamente las 12–16 semanas previas: volumen semanal, pico de CTL, % en Z1–Z2, número de tiradas largas, días de fuerza y evolución de EF, sueño y VFC durante el bloque y el _tapering_ final.
- **Comparador de calidad año contra año:** añadir a `src/pages/comparador.astro` métricas de calidad (EF / ritmo a FC fija, VO2máx `%HRR`, desnivel, carga TRIMP, distribución de intensidad) además de km, tiempo y sesiones.

### Herramienta 2 · Análisis real de Series e Intervalos en `/actividades/[id]` (usando `lapMesgs` del `.FIT`)

- Hoy `src/lib/garmin/track.ts` trocea toda carrera en parciales de 1 km e ignora las vueltas reales y sesiones programadas.
- Leer `lapMesgs` + `splitSummaries` permite:
  - Detectar calentamiento, repeticiones activas, descansos y enfriamiento.
  - Tabla de series reales con **ritmo/GAP, FC media y pico, deriva de ritmo y de FC de la 1ª a la última serie**, y **caída de FC en la recuperación (`HRR` entre series)**.
  - Indicador de **estrategia de ritmo (_pacing_)** en carreras y tiradas largas (_negative split_ vs _positive split_ y variabilidad del GAP).

### Herramienta 3 · «Planificador de Carrera y Tapering» (conectado a datos reales, sin BD)

- **Ritmos de entrenamiento y estrategia de carrera:** tabla de zonas Daniels (E, M, T, I, R) desde la forma actual calibrada + plan de parciales por km (uniforme o _negative split_ conservador), con ajuste opcional por pendiente (Minetti).
- **Simulador de Tapering (Bosquet et al. 2007):** el metaanálisis de Bosquet (27 estudios) muestra que un _taper_ exponencial de **2 semanas reduciendo el volumen un 41–60 % manteniendo intensidad y frecuencia** logra mejoras medias del ~2–3 %. Proyectar los próximos 14–21 días sobre el modelo CTL/ATL/TSB diario permite visualizar qué recorte de carga (40 %, 50 %, 60 %) sitúa la frescura en `+5 %` a `+15 %` el día D sin desplomar la CTL.

### Herramienta 4 · Mejora de «Calidad de datos» + Auditoría de sensores y biomecánica honesta

- **Detección de _cadence lock_ y fuente de FC:** leyendo `sensors[]` / `deviceInfoMesgs` se distingue qué sesiones usaron **banda pectoral** y cuáles **sensor óptico de muñeca**. En `src/pages/calidad.astro` se pueden detectar sesiones con probable _cadence lock_ (`|FC - cadencia| ≤ 3` durante >25 % del tiempo en óptico) para excluirlas de EF y VO2máx.
- **Economía mecánica condicionada al ritmo:** según el metaanálisis de 2024 (Rodriguez-Perez / Van Hooren, 51 estudios, n = 1.115), el tiempo de contacto aislado tiene relación casi nula con la economía ($r = -0{,}02$), pero una **menor oscilación vertical** ($r = 0{,}35$) y **mayor cadencia / rigidez** ($r = -0{,}20$ / $-0{,}31$) sí muestran asociación moderada-pequeña. Con `avgVerticalOscillation`, `avgVerticalRatio`, `averageRunningCadenceInStepsPerMinute` y `avgStrideLength` (ya descargados) se puede mostrar su tendencia a 12 meses **siempre agrupada por franja de ritmo** y etiquetada como descriptiva.
- **Fuerza orientada a corredor:** metaanálisis en corredores (Blagrove 2018; Llanos-Lagos 2024) muestran mejoras del **2–8 % en economía de carrera** con fuerza pesada y pliométrica ≥2 d/sem. Usando `summarizedExerciseSets[]` se puede distinguir fuerza de tren inferior / core / tren superior junto a la evolución de eficiencia.

### Bonus: qué desbloquearía una capa ligera de persistencia (si en el futuro se añade BD)

Todo lo anterior funciona **100 % sin base de datos**. Solo 3 piezas de alta evidencia **sí** requerirían persistencia propia:

1. **Bienestar subjetivo matinal (1–5) + sRPE (Foster 2001):** Saw et al. (2016, _BJSM_, 56 estudios) concluyen que las medidas subjetivas breves son más sensibles y consistentes ante cambios de carga que los marcadores fisiológicos por sí solos.
2. **Etiquetas de factores de confusión** (alcohol, enfermedad, viaje, mala noche): Pietilä (2018) y _PLOS Digital Health_ (2026) demuestran el fuerte impacto del alcohol en VFC y FC nocturna; etiquetarlo evita contaminar la línea base de 60 días.
3. **Curva completa de mejores esfuerzos del `.FIT`** (400 m → Maratón precalculada sin re-descargar cientos de archivos) y **kilometraje por zapatilla**.

---

## 5. Qué NO añadir (filtro anti-ruido sin evidencia sólida)

- **Deuda de sueño acumulada:** ya descartada acertadamente por contexto familiar; mejor eficiencia y fragmentación.
- **Alertas de lesión por asimetría leve de contacto con el suelo (`groundContactBalance`):** la evidencia prospectiva 2024–2025 muestra que pequeñas asimetrías son normales/adaptativas y no predicen lesión salvo dolor o asimetrías extremas tras trauma.
- **ACWR como «riesgo de lesión»:** refutado metodológicamente por Impellizzeri et al. (2020/2021) por acoplamiento matemático y falta de causalidad en corredores; mantenerlo plegado y reetiquetarlo como _«Detector de picos de carga»_.
- **Fases de sueño (profundo/REM) como input de fórmulas:** baja concordancia con polisomnografía en muñeca; mantenerlas solo en `#contexto`.
- **SpO2 nocturno como indicador principal:** ruidoso en muñeca a nivel del mar; útil solo en altitud o como cribado secundario (`breathingDisruptionSeverity` es más informativo si viene poblado).
- **`Stamina`, `impactLoad`, `stepSpeedLoss` de Garmin:** métricas propietarias sin validación independiente revisada por pares; en todo caso curiosidad secundaria, nunca en veredictos.
- **Estrés diurno como estrés mental:** correlación casi nula con estrés psicológico percibido (Fried 2025); mantenerlo en contexto como «activación fisiológica».

---

## 6. Hoja de ruta priorizada

| Oleada                                       | Qué incluye                                                                                                                                                                                                                                                                                                                                                                                               | Evidencia    | Coste API / técnico                                          |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------ |
| **1 · Rigor y correcciones**                 | Swain & Leutholtz (`%HRR`) + GAP en VO2máx; arreglar escala de `RAMP_*` y TRIMP integrado por zonas; pulir `readiness.ts` (suelo DE sueño, TSB y VFC alta); revisar zonas 80/20 con `trainingMethod` / `LTHR`; arreglar los 5 bugs detectados (`refHr`, monotonía matinal, `analyzeRace`, huecos VO2, `sameRoute` con desnivel)                                                                           | **Muy alta** | **0 peticiones extra** · Bajo                                |
| **2 · Salud avanzada**                       | `lnRMSSD_CV` (estabilidad autonómica 7 d + matriz Media×CV); eficiencia del sueño + WASO + `awakeCount` + `SJLsc` (Jankowski); sensibilidad mejorada de RHR; vista 12 meses en sueño/pasos/intensidad; (opcional) curva intra-noche de VFC/nadir FC y sedentarismo Ekelund tras comprobar campos reales                                                                                                   | **Alta**     | **0–2 peticiones extra** · Medio                             |
| **3 · Evolución longitudinal y durabilidad** | Gráficas multi-mes/multi-año (12–36 m) de calidad + comparación estacional mismo mes año tras año; durabilidad aeróbica (tendencia de desacoplamiento filtrada + _drift onset_); «Circuitos de control» automáticos (Buchheit/Lamberts); evolución de umbral LTHR + Índice de Polarización (Treff 2019); predicción ajustada por volumen + Preparación específica (Vickers & Vertosick / Emig & Peltonen) | **Muy alta** | **0 peticiones extra** (salvo FIT para _onset_) · Medio-Alto |
| **4 · Nuevas herramientas prácticas**        | Análisis real de series/intervalos desde `lapMesgs` del FIT + `HRR`; «Bloques pre-competición» (12–16 semanas antes de cada carrera); «Planificador de Carrera y Tapering» (Daniels + Minetti + Bosquet 2007); detección de _cadence lock_ y banda vs óptico en Calidad                                                                                                                                   | **Alta**     | Reutiliza FIT y caché existente · Medio-Alto                 |

> **Próximo paso sugerido:** comprobar primero con las capturas locales de desarrollo (`.data/raw/`, sin exponer datos fuera) qué campos nuevos vienen poblados en la cuenta real (`sedentarySeconds`, `awakeCount`, `lactateThresholdBpm`, `avgGradeAdjustedSpeed`, `recoveryHeartRate`, `lapMesgs`, `zonesTargetMesgs`) antes de implementar la Oleada 1.
