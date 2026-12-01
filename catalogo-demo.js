'use strict';

const OBRAS = [
  { id: 'obra-norte', name: 'Ampliación Parque Norte', location: 'Lima Norte' },
  { id: 'obra-sur', name: 'Adecuación Local Sur', location: 'Lima Sur' },
];

const SUPERVISOR = 'Mateo Rojas';
const UNIDADES = ['UND', 'M', 'KG', 'L', 'JGO', 'CAJA', 'ROLLO'];

// CONTROL DE MATERIALES Y HERRAMIENTAS (1).xlsx · CATALOGO, columnas A:F.
// Las medidas se toman de la descripción o especificación de cada fila.
const CATALOGO = [
  { code: 'CAN-001', name: 'Tubería Conduit EMT ¾″', spec: 'Galvanizada / accesorio compatible ¾″', measure: '¾″', unit: 'UND', row: 6 },
  { code: 'CAN-002', name: 'Tubería Conduit EMT 1″', spec: 'Galvanizada / accesorio compatible 1″', measure: '1″', unit: 'UND', row: 7 },
  { code: 'CAN-003', name: 'Tubería Conduit flexible ¾″', spec: 'Flexible metálico / Liquidtight según proyecto', measure: '¾″', unit: 'M', row: 8 },
  { code: 'CAN-004', name: 'Tubería Conduit flexible 1″', spec: 'Flexible metálico / Liquidtight según proyecto', measure: '1″', unit: 'M', row: 9 },
  { code: 'CAN-005', name: 'Tubo corrugado ¾″', spec: 'Para canalización complementaria', measure: '¾″', unit: 'M', row: 10 },
  { code: 'CAN-006', name: 'Unión EMT ¾″', spec: 'Para tubería EMT ¾″', measure: '¾″', unit: 'UND', row: 11 },
  { code: 'CAN-007', name: 'Unión EMT 1″', spec: 'Para tubería EMT 1″', measure: '1″', unit: 'UND', row: 12 },
  { code: 'FIJ-025', name: 'Tornillo SPAX 4 × 50 mm', spec: 'Fijación madera / refuerzo', measure: '4 × 50 mm', unit: 'UND', row: 102 },
  { code: 'FIJ-026', name: 'Tornillo SPAX 4 × 70 mm', spec: 'Fijación madera / refuerzo', measure: '4 × 70 mm', unit: 'UND', row: 103 },
  { code: 'CON-079', name: 'Grasa Vistony mecánica', spec: 'Engrase o cebado', measure: '', unit: 'UND', row: 254 },
];

const WHATSAPP = {
  completo: {
    text: 'Para la obra: 10 tubos Conduit EMT de ¾″ y 20,5 m de Conduit flexible de ¾″.',
    lines: [{ code: 'CAN-001', quantity: '10' }, { code: 'CAN-003', quantity: '20,5' }],
  },
  ambiguo: {
    text: '10 tubos EMT y Conduit flexible de ¾″',
    lines: [
      { name: 'Tubería Conduit EMT', quantity: '10', unit: 'UND', candidates: ['CAN-001', 'CAN-002'] },
      { code: 'CAN-003' },
    ],
  },
};
