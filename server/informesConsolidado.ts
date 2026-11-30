import type {
  CompromisoMinuta,
  Hito,
  Interferencia,
  MinutaReunion,
  NotaLibro,
  NotaPedidoIngenieria,
  Plano,
} from '../src/types';
import type { DriveDocumentoIndexado, DriveNovedadPeriodo } from './driveDocumentos';
import { DEFAULT_POR_FRENTE_ELENCO, DEFAULT_TOTAL_PLANIFICADOS_ELENCO } from './driveElencos';

export type PeriodicidadInforme = 'semanal' | 'mensual';

export interface ConsolidadoDocumentalInput {
  periodicidad: PeriodicidadInforme;
  fechaInicio: string; // YYYY-MM-DD
  fechaFin: string; // YYYY-MM-DD
  periodoLabel?: string;
  solicitud?: string;
  planos: Plano[];
  totalPlanificados?: number;
  planificadosPorFrente?: Record<string, number>;
  elencosMeta?: {
    totalEmitidosElenco?: number;
    emitidosPorFrente?: Record<string, number>;
    fuente?: string;
    ultimaSincronizacion?: string | null;
  };
  hitos: Hito[];
  interferencias: Interferencia[];
  minutas: MinutaReunion[];
  compromisos: CompromisoMinuta[];
  notasPedido: NotaPedidoIngenieria[];
  notasLibro: NotaLibro[];
  driveDocs: Array<Partial<DriveDocumentoIndexado>>;
  novedadesDrive: DriveNovedadPeriodo[];
  driveConectado: boolean;
  driveCarpetasExploradas: number;
  driveArchivosRevisados?: number;
  driveAdvertencia?: string;
  fotosDetalle?: Array<{ nombre: string; frente?: string; fecha?: string; analisisIA?: string }>;
  notasCampo?: string;
  audiosCount?: number;
}

export interface ResumenConsolidadoPeriodo {
  periodicidad: PeriodicidadInforme;
  fechaInicio: string;
  fechaFin: string;
  periodoLabel: string;
  totalPlanificados: number;
  totalEmitidosAcumulados: number;
  totalPendientesAcumulados: number;
  totalApcAcumulados: number;
  planosEnPeriodo: number;
  planosApcEnPeriodo: number;
  minutasEnPeriodo: number;
  compromisosEnPeriodo: number;
  compromisosVencidosOIncumplidos: number;
  notasLibroEnPeriodo: number;
  notasPedidoEnPeriodo: number;
  notasSinRespuestaActivas: number;
  novedadesDriveEnPeriodo: number;
  interferenciasEnPeriodo: number;
  hitosEnPeriodo: number;
  fotosEnPeriodo: number;
}

export interface ConsolidadoDocumentalOutput {
  markdownCuerpo: string;
  resumenEjecutivoLocal: string;
  contextoParaIA: string;
  resumenConteos: ResumenConsolidadoPeriodo;
}

const FRENTES_META: Array<{ id: 'LAT' | 'Leales' | 'Villa Quinteros' | 'Bracho'; label: string }> = [
  { id: 'LAT', label: 'LAT El Bracho – Villa Quinteros' },
  { id: 'Leales', label: 'ET Leales' },
  { id: 'Villa Quinteros', label: 'ET Villa Quinteros' },
  { id: 'Bracho', label: 'ET El Bracho' },
];

function norm(txt: string): string {
  return String(txt || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function limpiarCeldaTabla(txt: unknown, maxLen = 110): string {
  const s = String(txt ?? '')
    .replace(/\|/g, '/')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '-';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export function extraerFechaIsoSegura(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';

  const isoMatch = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const latamMatch = s.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (latamMatch) {
    const d = Number(latamMatch[1]);
    const m = Number(latamMatch[2]);
    let y = Number(latamMatch[3]);
    if (y < 100) y += 2000;
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const parsedMs = Date.parse(s);
  if (Number.isFinite(parsedMs)) {
    const dt = new Date(parsedMs);
    const y = dt.getUTCFullYear();
    if (y >= 2000 && y <= 2100) {
      return dt.toISOString().slice(0, 10);
    }
  }
  return '';
}

function formatearFechaAr(iso: string): string {
  const clean = extraerFechaIsoSegura(iso);
  if (!clean) return iso || '-';
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}

function estaEnPeriodo(fechaIso: string, fechaInicio: string, fechaFin: string): boolean {
  if (!fechaIso || !/^\d{4}-\d{2}-\d{2}$/.test(fechaIso)) return false;
  return fechaIso >= fechaInicio && fechaIso <= fechaFin;
}

function canonicalCodigoPlano(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/_/g, '-')
    .replace(/\bET\s+(LE|VQ|BR|EB)\b/g, 'ET-$1')
    .replace(/\bL\s+EB\s+VQ\b/g, 'L-EB-VQ')
    .replace(/\s*-\s*/g, '-')
    .replace(/(?<=\d{2,})[-_\s]+(?:REV\.?|R)[-_\s.]*(?:EO|E0|APC|[A-Z0-9]{1,3})$/i, '')
    .replace(/(?<=\d{2,})[-_\s]+(?:EO|E0|APC|[A-Z]|0)$/i, '')
    .replace(/[^A-Z0-9-]/g, '')
    .trim();
}

function clasificarFrentePlano(plano: Plano): 'LAT' | 'Leales' | 'Villa Quinteros' | 'Bracho' | 'Otros' {
  const p = norm(`${plano.proyecto || ''} ${plano.codigo || ''}`);
  if (p.includes('lat') || p.includes('l-eb-vq') || p.includes('l eb vq') || (p.includes('bracho') && p.includes('villa'))) {
    return 'LAT';
  }
  if (p.includes('leales') || /^et[-\s]?le\b/.test(p)) return 'Leales';
  if (p.includes('quinteros') || /\bvq\b/.test(p) || /^et[-\s]?vq\b/.test(p)) return 'Villa Quinteros';
  if (p.includes('bracho') || /\beb\b/.test(p) || /^et[-\s]?(?:br|eb)\b/.test(p)) return 'Bracho';
  return 'Otros';
}

function esPlanoEmitidoValido(p: Plano): boolean {
  if (!p) return false;
  if (p.emitido === false) return false;
  const est = norm(p.estado || '');
  if (/pendiente\s+de\s+emisi|sin\s+emitir|no\s+emitido|a\s+emitir|por\s+emitir|en\s+elaboracion|sin\s+presentar|anulado|cancelado/.test(est)) {
    return false;
  }
  if (p.emitido === true || p.selloApc) return true;
  if (p.urlDrive || p.urlR2 || p.ordenServicioCodigo) return true;
  if (p.revision && !/^(-|s\/d|pendiente)$/i.test(p.revision.trim())) return true;
  return false;
}

function esPlanoAprobado(p: Plano): { apcDirecto: boolean; conObs: boolean; observado: boolean } {
  const est = norm(p.estado || '');
  if (p.selloApc || /\bapc\b|apto\s+para\s+construc/.test(est)) {
    if (est.includes('observ')) return { apcDirecto: false, conObs: true, observado: false };
    return { apcDirecto: true, conObs: false, observado: false };
  }
  if (/aprob.*observ|observ.*aprob/.test(est)) {
    return { apcDirecto: false, conObs: true, observado: false };
  }
  if (/^aprobado$/.test(est)) {
    return { apcDirecto: true, conObs: false, observado: false };
  }
  if (/observad|rechaz/.test(est)) {
    return { apcDirecto: false, conObs: false, observado: true };
  }
  return { apcDirecto: false, conObs: false, observado: false };
}

function deduplicarMinutas(lista: MinutaReunion[]): MinutaReunion[] {
  const map = new Map<string, MinutaReunion>();
  for (const m of lista) {
    if (!m) continue;
    const key =
      (m.driveFileId && `df:${m.driveFileId}`) ||
      (m.id && `id:${m.id}`) ||
      `cod:${norm(m.codigo || m.titulo)}|${extraerFechaIsoSegura(m.fechaReunion)}`;
    if (!map.has(key)) map.set(key, m);
  }
  return Array.from(map.values());
}

function deduplicarNotasLibro(lista: NotaLibro[]): NotaLibro[] {
  const map = new Map<string, NotaLibro>();
  for (const n of lista) {
    if (!n) continue;
    const key =
      (n.driveFileId && `df:${n.driveFileId}`) ||
      `cod:${norm(n.codigo || n.id)}|${extraerFechaIsoSegura(n.fecha)}`;
    const prev = map.get(key);
    if (!prev || (!prev.resumen && n.resumen)) {
      map.set(key, n);
    }
  }
  return Array.from(map.values());
}

export function generarConsolidadoDocumentalPeriodo(
  input: ConsolidadoDocumentalInput
): ConsolidadoDocumentalOutput {
  const fechaInicio = extraerFechaIsoSegura(input.fechaInicio) || new Date().toISOString().slice(0, 10);
  const fechaFinRaw = extraerFechaIsoSegura(input.fechaFin) || fechaInicio;
  const [fStart, fEnd] = fechaInicio <= fechaFinRaw ? [fechaInicio, fechaFinRaw] : [fechaFinRaw, fechaInicio];

  const periodicidad: PeriodicidadInforme = input.periodicidad === 'semanal' ? 'semanal' : 'mensual';
  const periodoLabel =
    (input.periodoLabel || '').trim() ||
    (periodicidad === 'mensual'
      ? `Mensual (${formatearFechaAr(fStart)} al ${formatearFechaAr(fEnd)})`
      : `Semanal (${formatearFechaAr(fStart)} al ${formatearFechaAr(fEnd)})`);

  // Indexar novedades de Drive por código de plano y fecha para enriquecer fechas de planos
  const novedadesList = Array.isArray(input.novedadesDrive) ? input.novedadesDrive : [];
  const driveDocFechaPorCodigo = new Map<string, string>();
  for (const nov of novedadesList) {
    const m = String(nov.nombre || '').match(
      /\b(?:ET[-_\s](?:LE|VQ|BR|EB)|L[-_\s]EB[-_\s]VQ|LAT)[-_][A-Z0-9]+(?:[-_][A-Z0-9]+){1,4}/i
    );
    if (m?.[0] && nov.fechaIso) {
      const k = canonicalCodigoPlano(m[0]);
      if (k && !driveDocFechaPorCodigo.has(k)) {
        driveDocFechaPorCodigo.set(k, nov.fechaIso);
      }
    }
  }
  for (const doc of input.driveDocs || []) {
    const fechaDoc = extraerFechaIsoSegura(doc.driveModifiedTime || doc.fechaSubida);
    if (!fechaDoc || !estaEnPeriodo(fechaDoc, fStart, fEnd)) continue;
    const m = String(doc.nombre || '').match(
      /\b(?:ET[-_\s](?:LE|VQ|BR|EB)|L[-_\s]EB[-_\s]VQ|LAT)[-_][A-Z0-9]+(?:[-_][A-Z0-9]+){1,4}/i
    );
    if (m?.[0]) {
      const k = canonicalCodigoPlano(m[0]);
      if (k && !driveDocFechaPorCodigo.has(k)) {
        driveDocFechaPorCodigo.set(k, fechaDoc);
      }
    }
  }

  // Deduplicar y mapear fechas de Notas de Libro (por si una OS aprueba un plano dentro del período)
  const notasLibroAll = deduplicarNotasLibro(input.notasLibro || []);
  const osFechaPorCodigo = new Map<string, string>();
  for (const n of notasLibroAll) {
    const fNota = extraerFechaIsoSegura(n.fecha || n.driveModifiedTime);
    if (n.codigo && fNota) {
      osFechaPorCodigo.set(norm(n.codigo), fNota);
    }
  }

  // =========================================================================
  // SECCIÓN 1: PLANOS CARGADOS / EMITIDOS EN EL PERÍODO + AVANCE POR FRENTE
  // =========================================================================
  const planosAll = Array.isArray(input.planos) ? input.planos : [];
  const emitidosPorFrenteAcum: Record<string, number> = {
    LAT: 0,
    Leales: 0,
    'Villa Quinteros': 0,
    Bracho: 0,
  };
  const emitidosEnPeriodoPorFrente: Record<string, number> = {
    LAT: 0,
    Leales: 0,
    'Villa Quinteros': 0,
    Bracho: 0,
    Otros: 0,
  };

  interface PlanoPeriodoItem {
    plano: Plano;
    frenteKey: string;
    fechaPeriodo: string;
    origenFecha: string;
    estadoTexto: string;
    esApc: boolean;
  }

  const planosEnPeriodo: PlanoPeriodoItem[] = [];
  let totalEmitidosAcum = 0;
  let totalApcAcum = 0;

  for (const p of planosAll) {
    if (!esPlanoEmitidoValido(p)) continue;
    totalEmitidosAcum++;
    const fKey = clasificarFrentePlano(p);
    if (fKey !== 'Otros') {
      emitidosPorFrenteAcum[fKey] = (emitidosPorFrenteAcum[fKey] || 0) + 1;
    }

    const aprob = esPlanoAprobado(p);
    if (aprob.apcDirecto || aprob.conObs) totalApcAcum++;

    const codCanon = canonicalCodigoPlano(p.codigo);
    const fechaDirecta = extraerFechaIsoSegura(
      p.fechaDocumento || p.fecha || p.driveModifiedTime || p.fechaSubida
    );
    const fechaDriveMatch = codCanon ? driveDocFechaPorCodigo.get(codCanon) || '' : '';
    const fechaOsMatch = p.ordenServicioCodigo ? osFechaPorCodigo.get(norm(p.ordenServicioCodigo)) || '' : '';

    let fechaPeriodo = '';
    let origenFecha = '';
    if (estaEnPeriodo(fechaDirecta, fStart, fEnd)) {
      fechaPeriodo = fechaDirecta;
      origenFecha = p.driveModifiedTime ? 'Drive / Elenco' : 'Fecha emisión';
    } else if (estaEnPeriodo(fechaDriveMatch, fStart, fEnd)) {
      fechaPeriodo = fechaDriveMatch;
      origenFecha = 'Archivo en Drive';
    } else if (estaEnPeriodo(fechaOsMatch, fStart, fEnd)) {
      fechaPeriodo = fechaOsMatch;
      origenFecha = `Vía ${p.ordenServicioCodigo}`;
    }

    if (fechaPeriodo) {
      emitidosEnPeriodoPorFrente[fKey] = (emitidosEnPeriodoPorFrente[fKey] || 0) + 1;
      const estadoTexto = aprob.apcDirecto
        ? 'Aprobado APC'
        : aprob.conObs
          ? 'Aprobado c/ Obs.'
          : aprob.observado
            ? 'Observado'
            : p.estado || 'En Revisión';
      planosEnPeriodo.push({
        plano: p,
        frenteKey: fKey,
        fechaPeriodo,
        origenFecha,
        estadoTexto,
        esApc: aprob.apcDirecto || aprob.conObs,
      });
    }
  }

  planosEnPeriodo.sort((a, b) => b.fechaPeriodo.localeCompare(a.fechaPeriodo) || a.plano.codigo.localeCompare(b.plano.codigo));

  const planificadosPorFrenteFinal: Record<string, number> = { ...DEFAULT_POR_FRENTE_ELENCO };
  for (const fm of FRENTES_META) {
    const val = Number(input.planificadosPorFrente?.[fm.id]);
    if (Number.isFinite(val) && val > 0) {
      planificadosPorFrenteFinal[fm.id] = Math.round(val);
    }
  }

  const sumaPlanFrentes = FRENTES_META.reduce((acc, f) => acc + (planificadosPorFrenteFinal[f.id] || 0), 0);
  const totalPlanificadosFinal =
    Number.isFinite(Number(input.totalPlanificados)) && Number(input.totalPlanificados) > 0
      ? Math.round(Number(input.totalPlanificados))
      : sumaPlanFrentes || DEFAULT_TOTAL_PLANIFICADOS_ELENCO;

  const totalEmitidosFinal = Math.min(totalPlanificadosFinal, totalEmitidosAcum);
  const totalPendientesFinal = Math.max(0, totalPlanificadosFinal - totalEmitidosFinal);
  const pctEmisionGlobal =
    totalPlanificadosFinal > 0 ? Math.min(100, Math.round((totalEmitidosFinal / totalPlanificadosFinal) * 1000) / 10) : 0;

  const tablaFrentesMd =
    `| Frente de Obra (132 kV) | Planificados (Elenco) | Emitidos Acum. | Pendientes | Avance % | Emitidos en Período |\n` +
    `|---|---:|---:|---:|---:|---:|\n` +
    FRENTES_META.map(fm => {
      const planF = planificadosPorFrenteFinal[fm.id] || 0;
      const emitF = Math.min(planF, emitidosPorFrenteAcum[fm.id] || 0);
      const pendF = Math.max(0, planF - emitF);
      const pctF = planF > 0 ? Math.min(100, Math.round((emitF / planF) * 100)) : 0;
      const perF = emitidosEnPeriodoPorFrente[fm.id] || 0;
      return `| ${fm.label} | ${planF} | ${emitF} | ${pendF} | ${pctF}% | ${perF} |`;
    }).join('\n') +
    `\n| **TOTAL OBRA** | **${totalPlanificadosFinal}** | **${totalEmitidosFinal}** | **${totalPendientesFinal}** | **${pctEmisionGlobal}%** | **${planosEnPeriodo.length}** |`;

  const maxPlanosTabla = 80;
  const planosListadoMd =
    planosEnPeriodo.length > 0
      ? `| Fecha | Código | Frente | Disciplina | Rev. | Estado | Referencia |\n` +
        `|---|---|---|---|---|---|---|\n` +
        planosEnPeriodo
          .slice(0, maxPlanosTabla)
          .map(
            it =>
              `| ${formatearFechaAr(it.fechaPeriodo)} | \`${limpiarCeldaTabla(it.plano.codigo, 40)}\` | ${limpiarCeldaTabla(it.plano.proyecto || it.frenteKey, 34)} | ${limpiarCeldaTabla(it.plano.disciplina, 24)} | ${limpiarCeldaTabla(it.plano.revision || 'EO', 12)} | ${limpiarCeldaTabla(it.estadoTexto, 28)} | ${limpiarCeldaTabla(it.plano.ordenServicioCodigo || it.origenFecha, 26)} |`
          )
          .join('\n') +
        (planosEnPeriodo.length > maxPlanosTabla
          ? `\n\n> *Se muestran los ${maxPlanosTabla} planos más recientes del período sobre un total de ${planosEnPeriodo.length} planos registrados en el rango.*`
          : '')
      : `> No se registraron planos individuales con fecha de emisión o modificación en Google Drive dentro del período **${formatearFechaAr(fStart)} – ${formatearFechaAr(fEnd)}**. El avance acumulado del elenco permanece en **${totalEmitidosFinal} / ${totalPlanificadosFinal} (${pctEmisionGlobal}%)**.`;

  // =========================================================================
  // SECCIÓN 2: MINUTAS DE REUNIÓN Y COMPROMISOS
  // =========================================================================
  const minutasAll = deduplicarMinutas(input.minutas || []);
  const minutasEnPeriodo = minutasAll
    .filter(m => {
      const f = extraerFechaIsoSegura(m.fechaReunion || m.driveModifiedTime || m.fechaCarga);
      return estaEnPeriodo(f, fStart, fEnd);
    })
    .sort((a, b) =>
      extraerFechaIsoSegura(b.fechaReunion || b.driveModifiedTime).localeCompare(
        extraerFechaIsoSegura(a.fechaReunion || a.driveModifiedTime)
      )
    );

  const compromisosAll = Array.isArray(input.compromisos) ? input.compromisos : [];
  const compromisosEnPeriodo = compromisosAll.filter(c => {
    const fMin = extraerFechaIsoSegura(c.minutaFecha);
    const fLim = extraerFechaIsoSegura(c.fechaLimite);
    return estaEnPeriodo(fMin, fStart, fEnd) || estaEnPeriodo(fLim, fStart, fEnd);
  });

  const compromisosCriticos = compromisosAll.filter(c => {
    if (c.estado === 'INCUMPLIDO') return true;
    const fLim = extraerFechaIsoSegura(c.fechaLimite);
    return (c.estado === 'PENDIENTE' || c.estado === 'EN_CURSO') && Boolean(fLim) && fLim <= fEnd;
  });

  const minutasTablaMd =
    minutasEnPeriodo.length > 0
      ? `| Fecha | Código | Título / Tema | Frente | Participantes | Síntesis |\n` +
        `|---|---|---|---|---|---|\n` +
        minutasEnPeriodo
          .slice(0, 30)
          .map(
            m =>
              `| ${formatearFechaAr(m.fechaReunion || m.driveModifiedTime || m.fechaCarga)} | \`${limpiarCeldaTabla(m.codigo, 22)}\` | ${limpiarCeldaTabla(m.titulo, 45)} | ${limpiarCeldaTabla(m.frente, 26)} | ${limpiarCeldaTabla(m.participantes, 32)} | ${limpiarCeldaTabla(m.resumen || m.contenidoTexto, 90)} |`
          )
          .join('\n')
      : `> No se registraron nuevas minutas de reunión fechadas entre el **${formatearFechaAr(fStart)}** y el **${formatearFechaAr(fEnd)}** (total histórico indexado: ${minutasAll.length} minutas).`;

  const compromisosCombinados = Array.from(
    new Map([...compromisosEnPeriodo, ...compromisosCriticos].map(c => [c.id, c])).values()
  ).slice(0, 40);

  const compromisosTablaMd =
    compromisosCombinados.length > 0
      ? `| Minuta | Ítem / Descripción | Responsable | Área | Vencimiento | Estado |\n` +
        `|---|---|---|---|---|---|\n` +
        compromisosCombinados
          .map(
            c =>
              `| \`${limpiarCeldaTabla(c.minutaCodigo, 18)}\` | ${limpiarCeldaTabla(c.descripcion, 85)} | ${limpiarCeldaTabla(c.responsable, 26)} | ${limpiarCeldaTabla(c.area, 20)} | ${formatearFechaAr(c.fechaLimite)} | **${c.estado}** |`
          )
          .join('\n')
      : `> Sin compromisos con vencimiento o incumplimiento activo al corte del **${formatearFechaAr(fEnd)}**.`;

  // =========================================================================
  // SECCIÓN 3: NOTAS DE PEDIDO, ÓRDENES DE SERVICIO Y LIBRO DE OBRA
  // =========================================================================
  const notasLibroEnPeriodo = notasLibroAll
    .filter(n => {
      const f = extraerFechaIsoSegura(n.fecha || n.driveModifiedTime);
      return estaEnPeriodo(f, fStart, fEnd);
    })
    .sort((a, b) =>
      extraerFechaIsoSegura(b.fecha || b.driveModifiedTime).localeCompare(
        extraerFechaIsoSegura(a.fecha || a.driveModifiedTime)
      )
    );

  const notasPedidoAll = Array.isArray(input.notasPedido) ? input.notasPedido : [];
  const notasPedidoEnPeriodo = notasPedidoAll.filter(np =>
    estaEnPeriodo(extraerFechaIsoSegura(np.fechaEmision), fStart, fEnd)
  );

  const notasSinRespuestaActivas = notasLibroAll.filter(n => {
    const f = extraerFechaIsoSegura(n.fecha || n.driveModifiedTime);
    const dentroHastaCorte = !f || f <= fEnd;
    return dentroHastaCorte && (n.estadoRespuesta === 'SIN_RESPUESTA' || n.estadoRespuesta === 'CON_DISCREPANCIA');
  });

  const notasConteoTipo = {
    np: notasLibroEnPeriodo.filter(n => /nota de pedido|\bnp\b/i.test(`${n.tipoNota} ${n.codigo}`)).length + notasPedidoEnPeriodo.length,
    os: notasLibroEnPeriodo.filter(n => /orden de servicio|\bos\b/i.test(`${n.tipoNota} ${n.codigo}`)).length,
    ns: notasLibroEnPeriodo.filter(n => /nota de servicio|\bns\b/i.test(`${n.tipoNota} ${n.codigo}`)).length,
    otras: 0,
  };
  notasConteoTipo.otras = Math.max(
    0,
    notasLibroEnPeriodo.length + notasPedidoEnPeriodo.length - (notasConteoTipo.np + notasConteoTipo.os + notasConteoTipo.ns)
  );

  const notasTablaMd =
    notasLibroEnPeriodo.length > 0 || notasPedidoEnPeriodo.length > 0
      ? `| Fecha | Código | Tipo | Emisor ➔ Receptor | Estado | Síntesis |\n` +
        `|---|---|---|---|---|---|\n` +
        [
          ...notasLibroEnPeriodo.map(n => ({
            fecha: extraerFechaIsoSegura(n.fecha || n.driveModifiedTime),
            codigo: n.codigo,
            tipo: n.tipoNota,
            actores: `${n.actorEmisor} ➔ ${n.actorReceptor}`,
            estado: n.estadoRespuesta,
            sintesis: n.resumen || n.titulo,
          })),
          ...notasPedidoEnPeriodo.map(np => ({
            fecha: extraerFechaIsoSegura(np.fechaEmision),
            codigo: np.numeroNota,
            tipo: 'Nota de Pedido (Generada)',
            actores: `${np.emisor} ➔ ${np.destinatario}`,
            estado: `Plazo ${np.plazoDescargoDias}d`,
            sintesis: np.asunto,
          })),
        ]
          .sort((a, b) => b.fecha.localeCompare(a.fecha))
          .slice(0, 60)
          .map(
            it =>
              `| ${formatearFechaAr(it.fecha)} | \`${limpiarCeldaTabla(it.codigo, 24)}\` | ${limpiarCeldaTabla(it.tipo, 24)} | ${limpiarCeldaTabla(it.actores, 38)} | ${limpiarCeldaTabla(it.estado, 22)} | ${limpiarCeldaTabla(it.sintesis, 90)} |`
          )
          .join('\n')
      : `> No se emitieron Notas de Pedido, Órdenes de Servicio ni comunicaciones en Libro de Obra durante el período **${formatearFechaAr(fStart)} – ${formatearFechaAr(fEnd)}** (histórico indexado: ${notasLibroAll.length} notas).`;

  const notasPendientesMd =
    notasSinRespuestaActivas.length > 0
      ? `\n\n### Comunicaciones Pendientes de Respuesta o con Discrepancia al ${formatearFechaAr(fEnd)} (${notasSinRespuestaActivas.length})\n` +
        notasSinRespuestaActivas
          .slice(0, 15)
          .map(
            n =>
              `- **\`${n.codigo}\`** (${formatearFechaAr(n.fecha)}) · ${n.actorEmisor} ➔ ${n.actorReceptor} · **${n.estadoRespuesta}**: ${limpiarCeldaTabla(n.resumen || n.titulo, 130)}`
          )
          .join('\n')
      : '';

  // =========================================================================
  // SECCIÓN 4: OTROS MOVIMIENTOS Y NOVEDADES EN GOOGLE DRIVE / OBRA
  // =========================================================================
  const novedadesCombinadasMap = new Map<
    string,
    {
      fecha: string;
      nombre: string;
      categoria: string;
      rutaCarpeta: string;
      movimiento: string;
    }
  >();

  for (const nov of novedadesList) {
    const f = extraerFechaIsoSegura(nov.fechaIso || nov.modifiedTime || nov.createdTime);
    if (!estaEnPeriodo(f, fStart, fEnd)) continue;
    novedadesCombinadasMap.set(nov.id || `${nov.nombre}|${f}`, {
      fecha: f,
      nombre: nov.nombre,
      categoria: nov.categoria,
      rutaCarpeta: nov.rutaCarpeta,
      movimiento: nov.esCreacionEnPeriodo ? 'Nuevo en Drive' : 'Actualizado en Drive',
    });
  }

  for (const doc of input.driveDocs || []) {
    const f = extraerFechaIsoSegura(doc.driveModifiedTime || doc.fechaSubida);
    if (!estaEnPeriodo(f, fStart, fEnd)) continue;
    const key = doc.driveFileId || doc.id || `${doc.nombre}|${f}`;
    if (!key || novedadesCombinadasMap.has(String(key))) continue;
    novedadesCombinadasMap.set(String(key), {
      fecha: f,
      nombre: String(doc.nombre || 'Documento Técnico'),
      categoria: 'Documentos Técnicos (Caché)',
      rutaCarpeta: String(doc.rutaCarpeta || 'Google Drive'),
      movimiento: 'Indexado en Drive',
    });
  }

  const novedadesDriveOrdenadas = Array.from(novedadesCombinadasMap.values()).sort((a, b) =>
    b.fecha.localeCompare(a.fecha) || a.nombre.localeCompare(b.nombre)
  );

  const driveTablaMd =
    novedadesDriveOrdenadas.length > 0
      ? `| Fecha | Archivo / Documento | Categoría | Carpeta en Google Drive | Movimiento |\n` +
        `|---|---|---|---|---|\n` +
        novedadesDriveOrdenadas
          .slice(0, 70)
          .map(
            n =>
              `| ${formatearFechaAr(n.fecha)} | ${limpiarCeldaTabla(n.nombre, 58)} | ${limpiarCeldaTabla(n.categoria, 26)} | ${limpiarCeldaTabla(n.rutaCarpeta, 44)} | ${n.movimiento} |`
          )
          .join('\n') +
        (novedadesDriveOrdenadas.length > 70
          ? `\n\n> *Se listan los 70 archivos más recientes de ${novedadesDriveOrdenadas.length} movimientos detectados en Google Drive en el período.*`
          : '')
      : input.driveConectado
        ? `> Se exploraron **${input.driveCarpetasExploradas}** carpetas en Google Drive (${input.driveArchivosRevisados ?? 0} archivos auditados) y no se registraron archivos creados o modificados entre el **${formatearFechaAr(fStart)}** y el **${formatearFechaAr(fEnd)}**.`
        : `> Google Drive no tenía token de lectura activo al generar este informe; se consolidaron exclusivamente registros previamente sincronizados en el servidor y navegador.`;

  // Interferencias e Hitos vinculados al período
  const interfAll = Array.isArray(input.interferencias) ? input.interferencias : [];
  const interfEnPeriodo = interfAll.filter(c =>
    estaEnPeriodo(extraerFechaIsoSegura(c.fechaDocumento), fStart, fEnd)
  );

  const hitosAll = Array.isArray(input.hitos) ? input.hitos : [];
  const hitosEnPeriodo = hitosAll.filter(h =>
    estaEnPeriodo(extraerFechaIsoSegura(h.fechaObjetivo), fStart, fEnd)
  );

  const fotosAll = Array.isArray(input.fotosDetalle) ? input.fotosDetalle : [];
  const fotosEnPeriodo = fotosAll.filter(ft => {
    const f = extraerFechaIsoSegura(ft.fecha);
    return f ? estaEnPeriodo(f, fStart, fEnd) : false;
  });

  const extrasObraLines: string[] = [];
  if (interfEnPeriodo.length > 0) {
    extrasObraLines.push(
      `### Interferencias con Novedades Documentales en el Período (${interfEnPeriodo.length})\n` +
        interfEnPeriodo
          .map(
            c =>
              `- **${c.empresa}** (${formatearFechaAr(c.fechaDocumento || '')}): Estado **${c.estadoTramite}** | Vanos: ${c.vanosAfectados || '-'} | Faltantes: ${(c.faltantes || []).join('; ') || 'Ninguno'}`
          )
          .join('\n')
    );
  } else if (interfAll.length > 0) {
    extrasObraLines.push(
      `### Resumen de Expedientes de Interferencias Vigentes (${interfAll.length})\n` +
        interfAll
          .slice(0, 12)
          .map(
            c =>
              `- **${c.empresa}**: Estado **${c.estadoTramite}** | Vanos: ${c.vanosAfectados || '-'} | Faltantes: ${(c.faltantes || []).join('; ') || 'Ninguno'}`
          )
          .join('\n')
    );
  }

  if (hitosEnPeriodo.length > 0) {
    extrasObraLines.push(
      `### Hitos Contractuales Comprendidos en el Período (${hitosEnPeriodo.length})\n` +
        hitosEnPeriodo
          .map(
            h =>
              `- **${h.codigo}** — ${h.nombre} | Frente: ${h.frente} | Fecha Objetivo: **${formatearFechaAr(h.fechaObjetivo)}**`
          )
          .join('\n')
    );
  }

  if (fotosEnPeriodo.length > 0 || (input.notasCampo || '').trim()) {
    const bloqueCampo: string[] = [];
    if (fotosEnPeriodo.length > 0) {
      bloqueCampo.push(
        `- **Evidencia fotográfica del período:** ${fotosEnPeriodo.length} registros (${fotosEnPeriodo
          .slice(0, 5)
          .map(ft => `${ft.nombre}${ft.frente ? ` [${ft.frente}]` : ''}`)
          .join(', ')})`
      );
    }
    if ((input.notasCampo || '').trim()) {
      bloqueCampo.push(`- **Notas de inspección de campo:** ${limpiarCeldaTabla(input.notasCampo, 400)}`);
    }
    extrasObraLines.push(`### Relevamiento de Campo\n${bloqueCampo.join('\n')}`);
  }

  const planosApcEnPeriodo = planosEnPeriodo.filter(p => p.esApc).length;

  const resumenConteos: ResumenConsolidadoPeriodo = {
    periodicidad,
    fechaInicio: fStart,
    fechaFin: fEnd,
    periodoLabel,
    totalPlanificados: totalPlanificadosFinal,
    totalEmitidosAcumulados: totalEmitidosFinal,
    totalPendientesAcumulados: totalPendientesFinal,
    totalApcAcumulados: Math.min(totalEmitidosFinal, totalApcAcum),
    planosEnPeriodo: planosEnPeriodo.length,
    planosApcEnPeriodo,
    minutasEnPeriodo: minutasEnPeriodo.length,
    compromisosEnPeriodo: compromisosEnPeriodo.length,
    compromisosVencidosOIncumplidos: compromisosCriticos.length,
    notasLibroEnPeriodo: notasLibroEnPeriodo.length,
    notasPedidoEnPeriodo: notasPedidoEnPeriodo.length,
    notasSinRespuestaActivas: notasSinRespuestaActivas.length,
    novedadesDriveEnPeriodo: novedadesDriveOrdenadas.length,
    interferenciasEnPeriodo: interfEnPeriodo.length,
    hitosEnPeriodo: hitosEnPeriodo.length,
    fotosEnPeriodo: fotosEnPeriodo.length,
  };

  const resumenEjecutivoLocal =
    `## Resumen Ejecutivo del Período\n\n` +
    `| Indicador Documental | Período (${formatearFechaAr(fStart)} – ${formatearFechaAr(fEnd)}) | Acumulado / Corte |\n` +
    `|---|---:|---:|\n` +
    `| Planos Emitidos / Actualizados | **${planosEnPeriodo.length}** (${planosApcEnPeriodo} APC) | ${totalEmitidosFinal} / ${totalPlanificadosFinal} (${pctEmisionGlobal}%) |\n` +
    `| Minutas de Reunión | **${minutasEnPeriodo.length}** | ${minutasAll.length} indexadas |\n` +
    `| Compromisos en Seguimiento | **${compromisosEnPeriodo.length}** del período | ${compromisosCriticos.length} vencidos/incumplidos |\n` +
    `| Notas de Pedido / OS / Libro de Obra | **${notasLibroEnPeriodo.length + notasPedidoEnPeriodo.length}** (NP: ${notasConteoTipo.np}, OS: ${notasConteoTipo.os}, NS: ${notasConteoTipo.ns}) | ${notasSinRespuestaActivas.length} sin respuesta |\n` +
    `| Movimientos en Google Drive | **${novedadesDriveOrdenadas.length}** archivos | ${input.driveConectado ? `${input.driveCarpetasExploradas} carpetas auditadas` : 'Modo caché local'} |\n` +
    `| Hitos e Interferencias | ${hitosEnPeriodo.length} hitos · ${interfEnPeriodo.length} cruces c/ novedad | ${interfAll.length} cruces activos |`;

  const seccion1 =
    `## 1. Planos Cargados y Emitidos en el Período (${planosEnPeriodo.length})\n\n` +
    `### Estado Acumulado por Frente de Obra (Elenco Maestro)\n` +
    tablaFrentesMd +
    `\n\n### Detalle de Planos con Emisión o Actualización en el Período\n` +
    planosListadoMd;

  const seccion2 =
    `## 2. Minutas de Reunión y Compromisos (${minutasEnPeriodo.length} minutas · ${compromisosCombinados.length} compromisos en foco)\n\n` +
    `### Reuniones Registradas en el Período\n` +
    minutasTablaMd +
    `\n\n### Compromisos del Período y Vencimientos Activos\n` +
    compromisosTablaMd;

  const seccion3 =
    `## 3. Notas de Pedido, Órdenes de Servicio y Libro de Obra (${notasLibroEnPeriodo.length + notasPedidoEnPeriodo.length})\n\n` +
    `- **Desglose del período:** Notas de Pedido: **${notasConteoTipo.np}** | Órdenes de Servicio: **${notasConteoTipo.os}** | Notas de Servicio: **${notasConteoTipo.ns}** | Otras comunicaciones: **${notasConteoTipo.otras}**\n\n` +
    notasTablaMd +
    notasPendientesMd;

  const seccion4 =
    `## 4. Otros Movimientos y Novedades en Google Drive y Obra (${novedadesDriveOrdenadas.length})\n\n` +
    (input.driveAdvertencia ? `> ℹ️ ${input.driveAdvertencia}\n\n` : '') +
    driveTablaMd +
    (extrasObraLines.length > 0 ? `\n\n${extrasObraLines.join('\n\n')}` : '');

  const markdownCuerpo = [seccion1, seccion2, seccion3, seccion4].join('\n\n---\n\n');

  const contextoParaIA =
    `INFORME DOCUMENTAL ${periodicidad.toUpperCase()} - OBRA 132 kV\n` +
    `Período: ${periodoLabel} (Del ${formatearFechaAr(fStart)} al ${formatearFechaAr(fEnd)})\n` +
    `Solicitud del usuario: ${input.solicitud || 'Consolidación documental integral desde Google Drive'}\n\n` +
    `CONTEOS VERIFICADOS:\n` +
    `- Planos del elenco: ${totalEmitidosFinal}/${totalPlanificadosFinal} (${pctEmisionGlobal}%), pendientes=${totalPendientesFinal}, aprobados APC acumulados=${resumenConteos.totalApcAcumulados}\n` +
    `- Planos cargados/emitidos en el período: ${planosEnPeriodo.length} (APC en período: ${planosApcEnPeriodo})\n` +
    `- Desglose por frente (emitidos periodo / acumulados / elenco): ` +
    FRENTES_META.map(
      f =>
        `${f.label}: ${emitidosEnPeriodoPorFrente[f.id] || 0} periodo, ${Math.min(
          planificadosPorFrenteFinal[f.id] || 0,
          emitidosPorFrenteAcum[f.id] || 0
        )}/${planificadosPorFrenteFinal[f.id] || 0}`
    ).join(' | ') +
    `\n- Minutas en período: ${minutasEnPeriodo.length} | Compromisos del período: ${compromisosEnPeriodo.length} | Compromisos vencidos o incumplidos: ${compromisosCriticos.length}\n` +
    `- Libro de Obra en período: ${notasLibroEnPeriodo.length} notas + ${notasPedidoEnPeriodo.length} NP generadas (NP=${notasConteoTipo.np}, OS=${notasConteoTipo.os}, NS=${notasConteoTipo.ns}) | Sin respuesta al corte: ${notasSinRespuestaActivas.length}\n` +
    `- Archivos creados/modificados en Drive en el período: ${novedadesDriveOrdenadas.length} (${novedadesDriveOrdenadas
      .slice(0, 12)
      .map(n => `${n.nombre} [${n.categoria}]`)
      .join('; ')})\n` +
    `- Interferencias con novedad en período: ${interfEnPeriodo.length} (activas totales: ${interfAll.length}) | Hitos del período: ${hitosEnPeriodo.length}\n`;

  return {
    markdownCuerpo,
    resumenEjecutivoLocal,
    contextoParaIA,
    resumenConteos,
  };
}
