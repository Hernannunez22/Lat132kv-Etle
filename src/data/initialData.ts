import { FrenteObra, Hito, Plano, Interferencia } from '../types';

// Total oficial de planos del Elenco Consolidado (Google Sheet: Seguimiento de Elencos)
export const TOTAL_PLANIFICADOS_CONTRATO_GLOBAL = 543;

export function matchPlanoFrente(
  proyecto: string,
  frenteId: string,
  codigo?: string
): boolean {
  if (!frenteId || frenteId === 'TODOS') return true;
  const p = (proyecto || '').toLowerCase();
  const c = (codigo || '').toUpperCase().replace(/_/g, '-').trim();

  if (frenteId === 'LAT') {
    if (p.includes('lat') || (p.includes('bracho') && p.includes('villa')) || p.includes('linea')) {
      return true;
    }
    return /^(?:L-EB-VQ|LAT-)/.test(c) || c.includes('L-EB-VQ');
  }
  if (frenteId === 'Leales') {
    if (p.includes('leales')) return true;
    return /^ET-LE\b/.test(c);
  }
  if (frenteId === 'Villa Quinteros') {
    if ((p.includes('quinteros') || /\bvq\b/.test(p)) && !p.includes('lat')) return true;
    return /^ET-VQ\b/.test(c);
  }
  if (frenteId === 'Bracho') {
    if ((p.includes('bracho') || /\beb\b/.test(p)) && !p.includes('lat') && !p.includes('villa')) {
      return true;
    }
    return /^ET-(?:BR|EB)\b/.test(c);
  }
  return p.includes(frenteId.toLowerCase());
}

export function resolveFrenteIdFromPlano(
  plano: Pick<Plano, 'codigo' | 'proyecto' | 'frenteId'>
): string {
  const explicit = String(plano.frenteId || '').trim();
  if (
    explicit === 'LAT' ||
    explicit === 'Leales' ||
    explicit === 'Villa Quinteros' ||
    explicit === 'Bracho'
  ) {
    return explicit;
  }
  const c = (plano.codigo || '').toUpperCase().replace(/_/g, '-').trim();
  if (/^(?:L-EB-VQ|LAT-)/.test(c) || c.includes('L-EB-VQ')) return 'LAT';
  if (/^ET-LE\b/.test(c)) return 'Leales';
  if (/^ET-VQ\b/.test(c)) return 'Villa Quinteros';
  if (/^ET-(?:BR|EB)\b/.test(c)) return 'Bracho';

  if (matchPlanoFrente(plano.proyecto || '', 'LAT', plano.codigo)) return 'LAT';
  if (matchPlanoFrente(plano.proyecto || '', 'Leales', plano.codigo)) return 'Leales';
  if (matchPlanoFrente(plano.proyecto || '', 'Villa Quinteros', plano.codigo)) return 'Villa Quinteros';
  if (matchPlanoFrente(plano.proyecto || '', 'Bracho', plano.codigo)) return 'Bracho';
  return explicit || 'GENERAL';
}

export const FRENTES_OBRA: FrenteObra[] = [
  {
    id: 'LAT',
    nombre: 'LAT El Bracho - Villa Quinteros',
    tension: '132 kV',
    tipo: 'Línea de Alta Tensión',
    icono: '⚡',
    totalPlanificados: 159
  },
  {
    id: 'Leales',
    nombre: 'ET Leales',
    tension: '132 / 33 / 13.2 kV',
    tipo: 'Estación Transformadora',
    icono: '🏢',
    totalPlanificados: 170
  },
  {
    id: 'Villa Quinteros',
    nombre: 'ET Villa Quinteros',
    tension: '132 / 33 / 13.2 kV',
    tipo: 'Ampliación y Adecuación ET',
    icono: '🔌',
    totalPlanificados: 114
  },
  {
    id: 'Bracho',
    nombre: 'ET El Bracho',
    tension: '132 kV',
    tipo: 'Salida de Campo & Conexión',
    icono: '🏭',
    totalPlanificados: 100
  }
];

export const HITOS_CONTRATUALES_INICIALES_FIJOS: Hito[] = [
  {
    id: "HT-1",
    codigo: "ANT.1-1",
    nombre: "Esquema organizativo para desarrollo de ingeniería de detalle de todo el proyecto",
    frente: "LAT El Bracho - Villa Quinteros",
    fechaObjetivo: "2025-11-12",
    pesoContractual: "GENERAL",
    responsable: "UTE",
    requisitosCriticos: ["Cumplido 12/11/2025"],
    planosRequeridos: ["Documentación Administrativa / Contractual"]
  },
  {
    id: "HT-2",
    codigo: "ANT.1-1",
    nombre: "Acreditación haber dado inicio a la instalación de Obradores y Depósitos",
    frente: "LAT El Bracho - Villa Quinteros",
    fechaObjetivo: "2025-11-12",
    pesoContractual: "GENERAL",
    responsable: "Contratista Obra Civil",
    requisitosCriticos: ["Cumplido 12/11/2025"],
    planosRequeridos: ["L-EB-VQ-OC-MD-503 (Caminos de Acceso y Obrador)"]
  },
  {
    id: "HT-3",
    codigo: "ANT.2-2",
    nombre: "Acreditación relevamiento planialtimétrico, ubicación de caminos de acceso (SAE)",
    frente: "LAT El Bracho - Villa Quinteros",
    fechaObjetivo: "2026-06-15",
    pesoContractual: "SERVIDUMBRE",
    responsable: "UTE (Gestión Permisos)",
    requisitosCriticos: ["Relevamiento de obstáculos georreferenciados"],
    planosRequeridos: ["L-EB-VQ-OC-PL-500 (Planialtimetría Traza)", "L-EB-VQ-OC-MD-503 (Caminos de Acceso y Obrador)"]
  },
  {
    id: "HT-4",
    codigo: "ANT.2-2",
    nombre: "O.C.: Transformadores de Potencia, Reactores, Interruptores, Seccionadores",
    frente: "ET Leales",
    fechaObjetivo: "2026-06-15",
    pesoContractual: "COMPRAS",
    responsable: "UTE / Suministros",
    requisitosCriticos: ["Ensayos FAT en Fábrica y Aprobación de PTG"],
    planosRequeridos: ["ET-LE-OEM-ET-001 (Esp. Transformadores de Potencia)", "Planilla de Características Técnicas Garantizadas (PTG)"]
  },
  {
    id: "HT-5",
    codigo: "ANT.2-2",
    nombre: "Entrega de Estudios Eléctricos Etapa II",
    frente: "LAT El Bracho - Villa Quinteros",
    fechaObjetivo: "2026-06-15",
    pesoContractual: "INGENIERÍA",
    responsable: "Proyectista / UTE",
    requisitosCriticos: ["Modelación en PSS/E y DIgSILENT"],
    planosRequeridos: ["ET-LE-OE-MD-001 (Estudio Eléctrico Etapa I/II)", "L-EB-VQ-OE-MD-001 (Flujo de Cargas y Cortocircuito)"]
  },
  {
    id: "HT-6",
    codigo: "ET-56",
    nombre: "Finalización 100% de estudios de suelo ET VQ",
    frente: "ET Villa Quinteros",
    fechaObjetivo: "2026-07-15",
    pesoContractual: "INGENIERÍA",
    responsable: "Contratista Geotecnia",
    requisitosCriticos: ["Perfiles estratigráficos y protocolos de laboratorio"],
    planosRequeridos: ["ET-VQ-OC-MD-510 (Mecánica de Suelos ET VQ)", "Perfiles Estratigráficos"]
  },
  {
    id: "HT-7",
    codigo: "ET-3",
    nombre: "Finalización 100% de estudios de suelo ET EB",
    frente: "ET El Bracho",
    fechaObjetivo: "2026-08-15",
    pesoContractual: "INGENIERÍA",
    responsable: "Contratista Geotecnia",
    requisitosCriticos: ["Ensayos de penetración SPT y resistividad"],
    planosRequeridos: ["ET-BR-OC-MD-501 (Estudio de Suelos ET EB)"]
  },
  {
    id: "HT-8",
    codigo: "ET-57",
    nombre: "Finalización de proyecto de adecuación de ingresos de las LAT a la ET Villa Quinteros",
    frente: "ET Villa Quinteros",
    fechaObjetivo: "2026-09-15",
    pesoContractual: "INGENIERÍA",
    responsable: "Proyectista",
    requisitosCriticos: ["Adecuación geométrica de pórticos"],
    planosRequeridos: ["ET-VQ-OC-MD-510 (Adecuación Civil)", "ET-VQ-OC-PL-500 (Accesos)"]
  },
  {
    id: "HT-9",
    codigo: "ET-58",
    nombre: "Finalización 50% proyecto ejecutivo ET VQ",
    frente: "ET Villa Quinteros",
    fechaObjetivo: "2026-10-15",
    pesoContractual: "INGENIERÍA",
    responsable: "Proyectista",
    requisitosCriticos: ["50% de planos del elenco ET VQ aprobados"],
    planosRequeridos: ["50% Elenco ET VQ (141/282 Planos)", "ET-VQ-OC-MD-510 (Civil)", "ET-VQ-OEM-PL-313 (Malla PAT)"]
  },
  {
    id: "HT-10",
    codigo: "LAT-194",
    nombre: "Finalización 50% proyecto ejecutivo LAT",
    frente: "LAT El Bracho - Villa Quinteros",
    fechaObjetivo: "2026-10-15",
    pesoContractual: "INGENIERÍA",
    responsable: "Proyectista / TRANSNOA",
    requisitosCriticos: ["50% de planos del elenco LAT emitidos"],
    planosRequeridos: ["50% Elenco LAT (86/173 Planos)", "L-EB-VQ-OC-PL-500 (Traza)", "L-EB-VQ-OC-MD-501 (Suelos)"]
  },
  {
    id: "HT-11",
    codigo: "LAT-191",
    nombre: "Finalización 50% de estudios de suelo",
    frente: "LAT El Bracho - Villa Quinteros",
    fechaObjetivo: "2026-11-15",
    pesoContractual: "INGENIERÍA",
    responsable: "Contratista Geotecnia",
    requisitosCriticos: ["Avance sobre los primeros 28 km de traza"],
    planosRequeridos: ["L-EB-VQ-OC-MD-501 (Estudio Geotécnico Traza LAT)"]
  },
  {
    id: "HT-12",
    codigo: "LAT-222",
    nombre: "Finalización 25% de la longitud de la traza, desmonte, acceso, apertura y limpieza",
    frente: "LAT El Bracho - Villa Quinteros",
    fechaObjetivo: "2026-11-15",
    pesoContractual: "OBRA",
    responsable: "Contratista Obra",
    requisitosCriticos: ["Apertura de camino de servicio piquetes 01 al 35"],
    planosRequeridos: ["L-EB-VQ-OC-PL-500 (Progresivas y Vértices)", "L-EB-VQ-OC-MD-503 (Caminos de Acceso)"]
  }
];

// Descripciones exactas de los 48 registros estáticos heredados que no tenían respaldo real en Drive
const LEGACY_PLACEHOLDER_PLANOS = new Map<string, string>([
  ['L-EB-VQ-OC-PL-500', 'Planimetría y Altimetría General de la Traza LAT 132 kV (Progresivas 00k+000 a 56k+400)'],
  ['L-EB-VQ-OC-PL-501', 'Cálculo y Tipologías de Fundaciones Monobloque y Pilotes para Postes de H°A°'],
  ['L-EB-VQ-OC-PL-502', 'Detalles Constructivos de Fundaciones Especiales para Vértices y Retenciones'],
  ['L-EB-VQ-OC-MD-501', 'Memoria Técnica de Estudio Geotécnico y Ensayos de Suelo SPT a lo largo de Traza'],
  ['L-EB-VQ-OC-MD-503', 'Memoria Descriptiva de Caminos de Acceso, Instalación de Obrador y Plan Logístico'],
  ['L-EB-VQ-OC-PL-011', 'Perfil Longitudinal y Detalle de Cruce Especial sobre Gasoducto Troncal Norte TGN'],
  ['L-EB-VQ-OC-PL-012', 'Perfil Longitudinal y Gálibo Vertical en Cruce con Ruta Nacional N° 38 (DNV)'],
  ['L-EB-VQ-OC-PN-002', 'Plano Catastral de Parcelario Afectado por Servidumbre Administrativa de Electroducto'],
  ['L-EB-VQ-OEM-PL-200', 'Arboladura y Siluetas de Estructuras de Hormigón Armado para 132 kV Simple Terna'],
  ['L-EB-VQ-OEM-PL-300', 'Conjunto General de Morsetería y Herrajes de Suspensión y Retención 132 kV'],
  ['L-EB-VQ-OEM-PL-301', 'Cadenas de Aisladores de Vidrio Templado Tipo Fog / Estándar para 132 kV'],
  ['L-EB-VQ-OEM-PL-302', 'Distribución de Amortiguadores Tipo Stockbridge para Conductor Al/Ac 300/50 mm²'],
  ['L-EB-VQ-OEM-PL-510', 'Tabla de Tensado y Flechado de Conductores Al/Ac y Cable de Guardia OPGW'],
  ['L-EB-VQ-OEM-ET-001', 'Especificación Técnica de Provisión de Conductor de Aluminio con Alma de Acero'],
  ['L-EB-VQ-OEM-ET-002', 'Especificación Técnica para Cable Guardia con Fibras Ópticas Incorporadas (OPGW)'],
  ['L-EB-VQ-OEM-MD-300', 'Memoria de Cálculo de Puesta a Tierra (PAT) de Estructuras y Dispersores Contrapeso'],
  ['L-EB-VQ-OE-MD-001', 'Estudio de Coordinación de Aislamiento y Sobretensiones Atmosféricas LAT 132 kV'],
  ['L-EB-VQ-TCYP-PL-100', 'Diagrama de Empalmes y Cajas de Conexión de Fibra Óptica OPGW en Estructuras'],
  ['ET-LE-OC-PL-500', 'Plano de Movimiento de Suelos, Plataforma y Nivelación General ET Leales'],
  ['ET-LE-OC-PL-501', 'Replanteo General y Coordenadas de Pórticos y Bases de Equipos 132 kV'],
  ['ET-LE-OC-PL-505', 'Fundaciones de Hormigón Armado para Transformadores de Potencia 132/33/13.2 kV'],
  ['ET-LE-OC-MD-513', 'Estudio Geotécnico, Perfiles Estratigráficos y Capacidad Portante Predio ET Leales'],
  ['ET-LE-OC-PL-520', 'Red de Desagües Pluviales, Fosas de Retención de Aceite y Separador de Hidrocarburos'],
  ['ET-LE-OEM-PL-300', 'Disposición Electromecánica General en Planta - Campo de 132 kV y Transformación'],
  ['ET-LE-OEM-PL-301', 'Cortes Electromecánicos Transversales y Longitudinales - Campo 132 kV'],
  ['ET-LE-OEM-PL-310', 'Detalle de Conexiones de Alta Tensión a Interruptores y Seccionadores de 132 kV'],
  ['ET-LE-OEM-PL-313', 'Malla de Puesta a Tierra (PAT) Principal en Cobre y Cálculo de Tensiones Paso/Contacto'],
  ['ET-LE-OEM-ET-001', 'Especificación Técnica y Planilla Garantizada (PTG) Transformador 30/30/30 MVA'],
  ['ET-LE-OEM-ET-002', 'Especificación Técnica de Interruptores Tripolares en SF6 132 kV 2000 A 31.5 kA'],
  ['ET-LE-OEM-ET-003', 'Especificación Técnica de Seccionadores de Barra y Línea con Cuchilla de PAT'],
  ['ET-LE-OE-MD-001', 'Estudio Eléctrico de Flujo de Potencia, Cortocircuito y Regulación de Tensión Etapa I/II'],
  ['ET-LE-TCYP-PL-100', 'Diagrama Unifilar General de Medición, Protección y Comando 132 / 33 / 13.2 kV'],
  ['ET-LE-TCYP-PL-105', 'Esquema Funcional de Disparo, Bloqueo y Recierre Automático Campo 132 kV'],
  ['ET-LE-TCYP-DG-001', 'Arquitectura del Sistema de Telecontrol y Comunicaciones SCADA bajo Protocolo IEC 61850'],
  ['ET-VQ-OC-MD-510', 'Memoria Técnica y Geotécnica de Adecuación Civil y Ampliación de Pórticos ET VQ'],
  ['ET-VQ-OC-PL-500', 'Planimetría de Nuevos Accesos y Adecuación de Calzadas Internas ET Villa Quinteros'],
  ['ET-VQ-OC-PL-501', 'Bases de Hormigón Armado para Nuevos Transformadores de Medición (TI / TV) 132 kV'],
  ['ET-VQ-OEM-PL-300', 'Disposición Electromecánica de Ampliación de Campo de Entrada LAT 132 kV'],
  ['ET-VQ-OEM-PL-313', 'Vinculación de Malla de Puesta a Tierra Existente con Nuevo Sector de Ampliación'],
  ['ET-VQ-OEM-ET-001', 'Especificación Técnica para Transformadores de Corriente y Tensión 132 kV'],
  ['ET-VQ-OEM-PL-320', 'Disposición de Descargadores de Sobretensión de Óxido de Zinc (ZnO) en Llegada LAT'],
  ['ET-VQ-TCYP-PL-100', 'Esquema Unifilar y de Protecciones Diferencial de Barras y Distancia de Línea (21)'],
  ['ET-VQ-TCYP-DG-001', 'Integración de Señales de Telecontrol a Unidad Terminal Remota (RTU) Existente'],
  ['ET-VQ-TCYP-PL-200', 'Listado de Cables de Comando, Señalización y Alimentación Auxiliar de CC y CA'],
  ['ET-BR-OC-MD-501', 'Estudio Geotécnico y Verificación de Estabilidad para Campo de Salida ET El Bracho'],
  ['ET-BR-OC-PL-500', 'Plano de Replanteo y Fundaciones de Pórtico Terminal de Salida 132 kV'],
  ['ET-BR-OEM-PL-300', 'Disposición Electromecánica y Vano Flojo de Salida de Línea hacia Villa Quinteros'],
  ['ET-BR-TCYP-PL-101', 'Adecuación de Paneles de Protección y Acople Óptico de Teleprotección ET El Bracho'],
]);

export function esPlanoPlaceholderFijo(p: Partial<Plano> | null | undefined): boolean {
  if (!p) return true;
  if (p.conciliadoDrive === true) return false;
  if ((p.urlDrive || '').trim() || (p.urlR2 || '').trim() || (p.ordenServicioCodigo || '').trim()) {
    return false;
  }
  const cod = String(p.codigo || '').trim().toUpperCase().replace(/_/g, '-');
  const legacyDesc = LEGACY_PLACEHOLDER_PLANOS.get(cod);
  if (!legacyDesc) return false;
  const desc = String(p.descripcion || '').trim();
  return !desc || desc === legacyDesc;
}

// Sin registros estáticos simulados: los planos emitidos se sincronizan desde Google Drive / Elenco oficial.
export const PLANOS_INICIALES_FIJOS: Plano[] = [];

// Sin datos inventados: los cruces reales se sincronizan desde las subcarpetas de "interferencias" en Google Drive.
export const INTERFERENCIAS_INICIALES: Interferencia[] = [];
