/**
 * ApexCharts por partes, con solo lo que usa la web (charts.ts lo importa bajo demanda).
 */
// Solo los tipos y funciones que usa la web (no el paquete completo): líneas y áreas (también la banda de rango,
// rangeArea), barras (también rangeBar), leyenda, zoom con su barra de herramientas y anotaciones (referencias, "hoy")
import ApexCharts from 'apexcharts/core';
import 'apexcharts/line';
import 'apexcharts/area';
import 'apexcharts/rangeArea';
import 'apexcharts/bar';
import 'apexcharts/rangeBar';
import 'apexcharts/features/legend';
import 'apexcharts/features/toolbar';
import 'apexcharts/features/annotations';

export default ApexCharts;
