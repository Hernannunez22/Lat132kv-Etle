import type {
  AudienciaInforme,
  CadenciaInforme,
  CompromisoMinuta,
  FotoCampo,
  Hito,
  Interferencia,
  MinutaReunion,
  NotaAudio,
  NotaLibro,
  NotaPedidoIngenieria,
  Plano,
  RegistroDocumentalInforme,
  SeccionInformeId,
  TipoDocumentoInforme,
} from '../types';
import { matchPlanoFrente } from '../data/initialData';
import {
  consolidarCatalogoPlanos,
  esArchivoDePlanoNota,
  evaluarAprobacionPlano,
  extraerEquipamientoAprobado,
  normalizarTextoPlano,
  obtenerCodigoDisplayOS,
} from './planoAprobacion';

const MESES_ES_MAP: Record<string, string> = {
  enero: '01',
  febrero: '02',
  marzo: '03',
  abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  setiembre: '09',
  octubre: '10',
  noviembre: '11',
  diciembre: '12',
};

const MESES_NOMBRE = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const MESES_CORTO = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

export function parseFechaIso(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';

  // ISO YYYY-MM-DD (incluyendo timestamps ISO)
  const mIso = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (mIso) {
    const y = Number(mIso[1]);
    const m = Number(mIso[2]);
    const d = Number(mIso[3]);
    if (y >= 2020 && y <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
    }
  }

  // Formato DD/MM/YYYY o DD-MM-YYYY
  const mSlash = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  if (mSlash) {
    const d = Number(mSlash[1]);
    const m = Number(mSlash[2]);
    const y = Number(mSlash[3]);
    if (y >= 2020 && y <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Español largo: "15 de noviembre de 2026"
  const norm = normalizarTextoPlano(s);
  const mEs = norm.match(/\b(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})\b/);
  if (mEs) {
    const mes = MESES_ES_MAP[mEs[2]];
    const d = Number(mEs[1]);
    const y = Number(mEs[3]);
    if (mes && y >= 2020 && y <= 2035 && d >= 1 && d <= 31) {
      return `${y}-${mes}-${String(d).padStart(2, '0')}`;
    }
  }

  return '';
}

function parseFechaNotaIso(nota: NotaLibro): string {
  const header = String(nota.contenidoTexto || '').slice(0, 500);
  const fromHeader = parseFechaIso(header);
  if (fromHeader) return fromHeader;
  return (
    parseFechaIso(nota.fecha) ||
    parseFechaIso(nota.driveModifiedTime) ||
    parseFechaIso(nota.fechaCarga) ||
    ''
  );
}

export function formatFechaEs(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '-';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function formatFechaCortaEs(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '-';
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

export function getIsoWeekKey(fechaIso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaIso)) return '';
  const [y, m, d] = fechaIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getWeekBounds(weekKey: string): {
  startIso: string;
  endIso: string;
  label: string;
  shortLabel: string;
} | null {
  const m = weekKey.match(/^(\d{4})-W(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const week = Number(m[2]);

  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const mondayWeek1 = new Date(jan4.getTime() - (jan4Day - 1) * 86400000);
  const start = new Date(mondayWeek1.getTime() + (week - 1) * 7 * 86400000);
  const end = new Date(start.getTime() + 6 * 86400000);

  const startIso = start.toISOString().slice(0, 10);
  const endIso = end.toISOString().slice(0, 10);
  const label = `Sem ${String(week).padStart(2, '0')} · ${formatFechaCortaEs(startIso)} – ${formatFechaEs(endIso)}`;
  const shortLabel = `S${String(week).padStart(2, '0')} (${formatFechaCortaEs(startIso)})`;

  return { startIso, endIso, label, shortLabel };
}

export function getMonthKey(fechaIso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaIso)) return '';
  return fechaIso.slice(0, 7);
}

export function getMonthInfo(monthKey: string): {
  startIso: string;
  endIso: string;
  label: string;
  shortLabel: string;
} | null {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return null;

  const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const startIso = `${monthKey}-01`;
  const endIso = `${monthKey}-${String(lastDay).padStart(2, '0')}`;
  return {
    startIso,
    endIso,
    label: `${MESES_NOMBRE[monthIdx]} ${year}`,
    shortLabel: `${MESES_CORTO[monthIdx]} ${String(year).slice(-2)}`,
  };
}

export function shiftWeekKey(weekKey: string, deltaWeeks: number): string {
  const bounds = getWeekBounds(weekKey);
  if (!bounds) return weekKey;
  const [y, m, d] = bounds.startIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaWeeks * 7));
  return getIsoWeekKey(dt.toISOString().slice(0, 10));
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + deltaMonths, 1));
  return dt.toISOString().slice(0, 7);
}

export function normalizarFrenteCanonico(raw?: string): string {
  const txt = normalizarTextoPlano(raw || '');
  if (!txt) return 'General / Transversal';
  if (txt.includes('lat') || (txt.includes('bracho') && txt.includes('villa'))) {
    return 'LAT El Bracho - Villa Quinteros';
  }
  if (txt.includes('leales')) return 'ET Leales';
  if (txt.includes('quinteros') || txt.includes('vq')) return 'ET Villa Quinteros';
  if (txt.includes('bracho')) return 'ET El Bracho';
  return raw?.trim() || 'General / Transversal';
}

export function coincideFrenteInforme(frenteItem: string, filtroFrente: string): boolean {
  if (!filtroFrente || filtroFrente === 'TODOS') return true;
  return matchPlanoFrente(frenteItem, filtroFrente);
}

export interface ConstruirRegistrosInput {
  planos: Plano[];
  notasLibro: NotaLibro[];
  minutas: MinutaReunion[];
  compromisosMinutas: CompromisoMinuta[];
  interferencias: Interferencia[];
  fotosCampo: FotoCampo[];
  audiosCampo: NotaAudio[];
}

export function construirRegistrosDocumentales(
  input: ConstruirRegistrosInput
): RegistroDocumentalInforme[] {
  const { planos, notasLibro, minutas, interferencias, fotosCampo, audiosCampo } = input;
  const registros: RegistroDocumentalInforme[] = [];

  // 1. Planos consolidados (excluye equipamiento gracias a consolidarCatalogoPlanos)
  const planosConsolidados = consolidarCatalogoPlanos(planos, notasLibro);
  for (const p of planosConsolidados) {
    const ev = evaluarAprobacionPlano(p, notasLibro);
    const fechaIso =
      (ev.ordenServicioAprobacion ? parseFechaNotaIso(ev.ordenServicioAprobacion) : '') ||
      parseFechaIso(p.fechaDocumento) ||
      parseFechaIso(p.fechaSubida) ||
      parseFechaIso(p.fecha);

    const estadoLabel = ev.esAprobadoDirecto
      ? 'Aprobado (APC)'
      : ev.esAprobadoConObs
        ? 'Aprobado c/ Obs.'
        : ev.estado === 'observado'
          ? 'Observado / Rechazado'
          : 'En Revisión';

    const revDisplay = ev.revisionAprobada || p.revision || '-';
    const subtipo = ev.esAprobadoDirecto
      ? 'Plano APC'
      : ev.esAprobadoConObs
        ? 'Plano Aprobado c/ Obs.'
        : 'Plano Emitido';

    registros.push({
      id: `plano-${p.codigo}`,
      tipo: 'plano',
      subtipo,
      codigo: p.codigo,
      titulo: p.descripcion,
      frente: normalizarFrenteCanonico(p.proyecto),
      disciplinaOArea: `${p.disciplina} · Rev ${revDisplay}`,
      estado: estadoLabel,
      esAprobado: ev.esAprobadoOCondicional,
      fechaIso,
      semanaKey: getIsoWeekKey(fechaIso),
      mesKey: getMonthKey(fechaIso),
      urlDrive: ev.archivoPlanoDrive?.driveUrl || p.urlDrive || ev.ordenServicioAprobacion?.driveUrl,
      detalle: [
        ev.ordenServicioCodigo ? `Nota: ${ev.ordenServicioCodigo}` : null,
        ev.notaOriginanteCodigo ? `Orig.: ${ev.notaOriginanteCodigo}` : null,
        ev.archivoPlanoDrive?.nombreArchivo ? `PDF: ${ev.archivoPlanoDrive.nombreArchivo}` : null,
        ev.observacionTexto ? `Obs.: ${ev.observacionTexto.slice(0, 140)}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    });
  }

  // 2. Equipamiento Aprobado / Evaluado
  const equipos = extraerEquipamientoAprobado(notasLibro);
  for (const eq of equipos) {
    const fechaIso = parseFechaIso(eq.fecha) || parseFechaNotaIso(eq.ordenServicio);
    const estadoLabel =
      eq.estado === 'aprobado'
        ? 'Aprobado'
        : eq.estado === 'aprobado_con_observaciones'
          ? 'Aprobado c/ Obs.'
          : 'Rechazado / Observado';
    registros.push({
      id: `eq-${eq.id}`,
      tipo: 'equipamiento',
      subtipo: eq.categoria,
      codigo: eq.codigo,
      titulo: eq.descripcion,
      frente: normalizarFrenteCanonico(eq.frente),
      disciplinaOArea: `${eq.categoria}${eq.marca ? ` · ${eq.marca}` : ''} · Rev ${eq.revision}`,
      estado: estadoLabel,
      esAprobado: eq.estado === 'aprobado' || eq.estado === 'aprobado_con_observaciones',
      fechaIso,
      semanaKey: getIsoWeekKey(fechaIso),
      mesKey: getMonthKey(fechaIso),
      urlDrive: eq.driveCarpetaUrl || eq.ordenServicio.driveUrl,
      detalle: `${eq.ordenServicioCodigo}${eq.observacionTexto ? ` · ${eq.observacionTexto.slice(0, 140)}` : ''}`,
    });
  }

  // 3. Notas del Libro (excluye PDFs individuales de planos)
  const seenNoteIds = new Set<string>();
  for (const n of notasLibro) {
    if (esArchivoDePlanoNota(n)) continue;
    if (seenNoteIds.has(n.id)) continue;
    seenNoteIds.add(n.id);

    const fechaIso = parseFechaNotaIso(n);
    const codDisplay = obtenerCodigoDisplayOS(n) || n.codigo;
    const estadoMap: Record<string, string> = {
      CONTESTADA: 'Contestada',
      PARCIALMENTE_CONTESTADA: 'Parcialmente Contestada',
      SIN_RESPUESTA: 'Sin Respuesta',
      CON_DISCREPANCIA: 'Con Discrepancia',
      INFORMATIVA: 'Informativa',
    };
    registros.push({
      id: `nota-${n.id}`,
      tipo: 'nota_libro',
      subtipo: n.tipoNota || 'Comunicación',
      codigo: codDisplay,
      titulo: n.titulo || n.nombreArchivo || codDisplay,
      frente: normalizarFrenteCanonico(n.frente),
      disciplinaOArea: `${n.actorEmisor} → ${n.actorReceptor}`,
      estado: estadoMap[n.estadoRespuesta] || n.estadoRespuesta,
      esAprobado: n.estadoRespuesta === 'CONTESTADA' || n.estadoRespuesta === 'INFORMATIVA',
      fechaIso,
      semanaKey: getIsoWeekKey(fechaIso),
      mesKey: getMonthKey(fechaIso),
      urlDrive: n.driveUrl,
      detalle: n.resumen ? n.resumen.slice(0, 180) : undefined,
    });
  }

  // 4. Minutas de Reunión
  for (const m of minutas) {
    const fechaIso = parseFechaIso(m.fechaReunion) || parseFechaIso(m.fechaCarga);
    registros.push({
      id: `minuta-${m.id}`,
      tipo: 'minuta',
      subtipo: 'Minuta de Reunión',
      codigo: m.codigo || 'MINUTA',
      titulo: m.titulo,
      frente: normalizarFrenteCanonico(m.frente),
      disciplinaOArea: m.participantes ? `Participantes: ${m.participantes.slice(0, 70)}` : 'Reunión Técnica',
      estado: m.origen === 'drive' ? 'Sincronizada Drive' : 'Registrada',
      esAprobado: true,
      fechaIso,
      semanaKey: getIsoWeekKey(fechaIso),
      mesKey: getMonthKey(fechaIso),
      urlDrive: m.driveUrl,
      detalle: m.resumen ? m.resumen.slice(0, 160) : undefined,
    });
  }

  // 5. Interferencias / Cruces
  for (const it of interferencias) {
    const fechaIso = parseFechaIso(it.fechaDocumento);
    const estLower = normalizarTextoPlano(it.estadoTramite || '');
    const habilitado = estLower.includes('aprobad') || estLower.includes('habilitad');
    registros.push({
      id: `interf-${it.id || it.empresa}`,
      tipo: 'interferencia',
      subtipo: 'Expediente de Cruce',
      codigo: it.empresa,
      titulo: it.resumenSolicitud || `${it.empresa} (${it.carpetaNombre || it.tipoInterferencia || 'Cruce'})`,
      frente: 'LAT El Bracho - Villa Quinteros',
      disciplinaOArea: it.vanosAfectados ? `Vanos: ${it.vanosAfectados}` : it.normativa || 'Interferencias',
      estado: it.estadoTramite || 'En Trámite',
      esAprobado: habilitado,
      fechaIso,
      semanaKey: getIsoWeekKey(fechaIso),
      mesKey: getMonthKey(fechaIso),
      urlDrive: it.archivoSolicitudUrl,
      detalle:
        (it.faltantes || []).length > 0
          ? `Faltantes: ${(it.faltantes || []).slice(0, 3).join('; ')}`
          : `${(it.documentosLeidos || []).length} doc(s) leído(s)`,
    });
  }

  // 6. Evidencia de Campo (Fotos + Audios)
  for (const f of fotosCampo) {
    const fechaIso = parseFechaIso(f.fecha);
    registros.push({
      id: `foto-${f.id}`,
      tipo: 'campo',
      subtipo: 'Foto de Campo',
      codigo: f.nombre,
      titulo: f.analisisIA ? f.analisisIA.slice(0, 120) : `Registro fotográfico ${f.nombre}`,
      frente: normalizarFrenteCanonico(f.frente),
      disciplinaOArea: f.interferenciaId ? `Cruce ${f.interferenciaId}` : 'Inspección Visual',
      estado: f.analisisIA ? 'Auditada IA' : 'Registrada',
      esAprobado: Boolean(f.analisisIA),
      fechaIso,
      semanaKey: getIsoWeekKey(fechaIso),
      mesKey: getMonthKey(fechaIso),
      detalle: f.analisisIA ? f.analisisIA.slice(0, 180) : undefined,
    });
  }

  for (const a of audiosCampo) {
    const fechaIso = parseFechaIso(a.fecha);
    registros.push({
      id: `audio-${a.id}`,
      tipo: 'campo',
      subtipo: 'Audio de Campo',
      codigo: `Audio (${a.duracion})`,
      titulo: a.transcripcion ? a.transcripcion.slice(0, 120) : `Nota de voz de inspección (${a.duracion})`,
      frente: 'General / Transversal',
      disciplinaOArea: 'Relevamiento de Voz',
      estado: a.transcripcion ? 'Transcrito' : 'Registrado',
      esAprobado: Boolean(a.transcripcion),
      fechaIso,
      semanaKey: getIsoWeekKey(fechaIso),
      mesKey: getMonthKey(fechaIso),
      detalle: a.transcripcion ? a.transcripcion.slice(0, 180) : undefined,
    });
  }

  return registros.sort((a, b) => {
    const cmp = (b.fechaIso || '').localeCompare(a.fechaIso || '');
    if (cmp !== 0) return cmp;
    return a.codigo.localeCompare(b.codigo);
  });
}

export interface BucketTemporalInforme {
  key: string;
  label: string;
  shortLabel: string;
  startIso: string;
  endIso: string;
  total: number;
  aprobados: number;
  porTipo: Record<TipoDocumentoInforme, number>;
}

export function construirSeriesTemporales(
  registros: RegistroDocumentalInforme[],
  cadencia: 'semanal' | 'mensual'
): BucketTemporalInforme[] {
  const map = new Map<string, BucketTemporalInforme>();

  for (const r of registros) {
    if (!r.fechaIso) continue;
    const key = cadencia === 'semanal' ? r.semanaKey : r.mesKey;
    if (!key) continue;

    let bucket = map.get(key);
    if (!bucket) {
      const info = cadencia === 'semanal' ? getWeekBounds(key) : getMonthInfo(key);
      if (!info) continue;
      bucket = {
        key,
        label: info.label,
        shortLabel: info.shortLabel,
        startIso: info.startIso,
        endIso: info.endIso,
        total: 0,
        aprobados: 0,
        porTipo: {
          plano: 0,
          equipamiento: 0,
          nota_libro: 0,
          minuta: 0,
          interferencia: 0,
          campo: 0,
        },
      };
      map.set(key, bucket);
    }

    bucket.total += 1;
    if (r.esAprobado) bucket.aprobados += 1;
    bucket.porTipo[r.tipo] += 1;
  }

  // Orden cronológico ascendente para gráfico de línea temporal
  return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
}

export interface ResumenMetricasPeriodo {
  total: number;
  planos: number;
  planosAprobados: number;
  equipamiento: number;
  equipamientoAprobado: number;
  notasLibro: number;
  notasPendientes: number;
  minutas: number;
  interferencias: number;
  campo: number;
}

export function calcularMetricasPeriodo(
  lista: RegistroDocumentalInforme[]
): ResumenMetricasPeriodo {
  let planos = 0;
  let planosAprobados = 0;
  let equipamiento = 0;
  let equipamientoAprobado = 0;
  let notasLibro = 0;
  let notasPendientes = 0;
  let minutas = 0;
  let interferencias = 0;
  let campo = 0;

  for (const r of lista) {
    if (r.tipo === 'plano') {
      planos++;
      if (r.esAprobado) planosAprobados++;
    } else if (r.tipo === 'equipamiento') {
      equipamiento++;
      if (r.esAprobado) equipamientoAprobado++;
    } else if (r.tipo === 'nota_libro') {
      notasLibro++;
      if (
        r.estado === 'Sin Respuesta' ||
        r.estado === 'Con Discrepancia' ||
        r.estado === 'Parcialmente Contestada'
      ) {
        notasPendientes++;
      }
    } else if (r.tipo === 'minuta') {
      minutas++;
    } else if (r.tipo === 'interferencia') {
      interferencias++;
    } else if (r.tipo === 'campo') {
      campo++;
    }
  }

  return {
    total: lista.length,
    planos,
    planosAprobados,
    equipamiento,
    equipamientoAprobado,
    notasLibro,
    notasPendientes,
    minutas,
    interferencias,
    campo,
  };
}

export interface ResultadoFiltroPeriodo {
  actual: RegistroDocumentalInforme[];
  anterior: RegistroDocumentalInforme[];
  metricasActual: ResumenMetricasPeriodo;
  metricasAnterior: ResumenMetricasPeriodo;
  periodoLabel: string;
  anteriorLabel: string;
  rangoInicio: string;
  rangoFin: string;
  sinFechaCount: number;
}

export function filtrarPorPeriodoYComparar(params: {
  registros: RegistroDocumentalInforme[];
  cadencia: CadenciaInforme;
  semanaSeleccionada: string;
  mesSeleccionado: string;
  rangoDesde: string;
  rangoHasta: string;
  incluirSinFechaEnAcumulado?: boolean;
}): ResultadoFiltroPeriodo {
  const {
    registros,
    cadencia,
    semanaSeleccionada,
    mesSeleccionado,
    rangoDesde,
    rangoHasta,
  } = params;

  const sinFechaCount = registros.filter(r => !r.fechaIso).length;

  if (cadencia === 'semanal') {
    const bounds = getWeekBounds(semanaSeleccionada);
    const prevKey = shiftWeekKey(semanaSeleccionada, -1);
    const prevBounds = getWeekBounds(prevKey);

    const actual = registros.filter(r => r.semanaKey === semanaSeleccionada);
    const anterior = registros.filter(r => r.semanaKey === prevKey);

    return {
      actual,
      anterior,
      metricasActual: calcularMetricasPeriodo(actual),
      metricasAnterior: calcularMetricasPeriodo(anterior),
      periodoLabel: bounds?.label || semanaSeleccionada || 'Semana actual',
      anteriorLabel: prevBounds?.label || prevKey,
      rangoInicio: bounds?.startIso || '',
      rangoFin: bounds?.endIso || '',
      sinFechaCount,
    };
  }

  if (cadencia === 'mensual') {
    const info = getMonthInfo(mesSeleccionado);
    const prevKey = shiftMonthKey(mesSeleccionado, -1);
    const prevInfo = getMonthInfo(prevKey);

    const actual = registros.filter(r => r.mesKey === mesSeleccionado);
    const anterior = registros.filter(r => r.mesKey === prevKey);

    return {
      actual,
      anterior,
      metricasActual: calcularMetricasPeriodo(actual),
      metricasAnterior: calcularMetricasPeriodo(anterior),
      periodoLabel: info?.label || mesSeleccionado || 'Mes actual',
      anteriorLabel: prevInfo?.label || prevKey,
      rangoInicio: info?.startIso || '',
      rangoFin: info?.endIso || '',
      sinFechaCount,
    };
  }

  if (cadencia === 'personalizado') {
    const desde = rangoDesde || '2020-01-01';
    const hasta = rangoHasta || '2035-12-31';
    const actual = registros.filter(r => r.fechaIso && r.fechaIso >= desde && r.fechaIso <= hasta);

    // Período anterior equivalente en días
    let prevDesde = '';
    let prevHasta = '';
    if (rangoDesde && rangoHasta && rangoDesde <= rangoHasta) {
      const msInicio = Date.parse(`${rangoDesde}T00:00:00Z`);
      const msFin = Date.parse(`${rangoHasta}T00:00:00Z`);
      const dias = Math.max(1, Math.round((msFin - msInicio) / 86400000) + 1);
      prevHasta = new Date(msInicio - 86400000).toISOString().slice(0, 10);
      prevDesde = new Date(msInicio - dias * 86400000).toISOString().slice(0, 10);
    }
    const anterior =
      prevDesde && prevHasta
        ? registros.filter(r => r.fechaIso && r.fechaIso >= prevDesde && r.fechaIso <= prevHasta)
        : [];

    return {
      actual,
      anterior,
      metricasActual: calcularMetricasPeriodo(actual),
      metricasAnterior: calcularMetricasPeriodo(anterior),
      periodoLabel: `${formatFechaEs(desde)} al ${formatFechaEs(hasta)}`,
      anteriorLabel: prevDesde && prevHasta ? `${formatFechaEs(prevDesde)} al ${formatFechaEs(prevHasta)}` : 'Sin período previo',
      rangoInicio: desde,
      rangoFin: hasta,
      sinFechaCount,
    };
  }

  // Acumulado total
  const fechas = registros.map(r => r.fechaIso).filter(Boolean).sort();
  return {
    actual: registros,
    anterior: [],
    metricasActual: calcularMetricasPeriodo(registros),
    metricasAnterior: calcularMetricasPeriodo([]),
    periodoLabel: 'Acumulado Integral del Proyecto',
    anteriorLabel: 'N/A',
    rangoInicio: fechas[0] || '',
    rangoFin: fechas[fechas.length - 1] || '',
    sinFechaCount,
  };
}

export const LABELS_TIPO_DOC: Record<TipoDocumentoInforme, string> = {
  plano: 'Planos de Ingeniería',
  equipamiento: 'Equipamiento',
  nota_libro: 'Notas de Libro / OS',
  minuta: 'Minutas de Reunión',
  interferencia: 'Cruces e Interferencias',
  campo: 'Evidencia de Campo',
};

export const LABELS_AUDIENCIA: Record<AudienciaInforme, string> = {
  ejecutivo_comitente: 'Ejecutivo Comitente / Gerencia',
  inspeccion_transnoa: 'Inspección / TRANSNOA',
  interno_obra: 'Interno Ingeniería y Obra',
  auditoria_sla: 'Auditoría Contractual y Plazos',
};

export const LABELS_SECCION_INFORME: Record<SeccionInformeId, string> = {
  kpis_comparativa: 'KPIs y Variación del Período',
  flujo_temporal: 'Evolución Semanal / Mensual',
  planos: 'Planos Emitidos y Aprobados',
  equipamiento: 'Equipamiento Evaluado',
  notas_libro: 'Libro de Comunicaciones y OS',
  minutas: 'Minutas y Compromisos',
  interferencias: 'Cruces e Interferencias',
  hitos_accion: 'Hitos Críticos y Plan de Acción',
};

function fmtDelta(actual: number, prev: number, comparar: boolean): string {
  if (!comparar) return '-';
  const diff = actual - prev;
  if (diff > 0) return `+${diff}`;
  return String(diff);
}

export interface GenerarMarkdownDinamicoParams {
  tituloSolicitud: string;
  cadencia: CadenciaInforme;
  audiencia: AudienciaInforme;
  frenteFiltro: string;
  compararAnterior: boolean;
  secciones: SeccionInformeId[];
  filtroResultado: ResultadoFiltroPeriodo;
  seriesTemporales: BucketTemporalInforme[];
  totalPlanificados: number;
  hitos: Hito[];
  compromisosMinutas: CompromisoMinuta[];
  notasPedido: NotaPedidoIngenieria[];
  interferencias: Interferencia[];
  notasCampo: string;
  planosCatalogoTotal: number;
  planosAprobadosTotal: number;
}

export function generarMarkdownLocalDinamico(p: GenerarMarkdownDinamicoParams): string {
  const {
    tituloSolicitud,
    cadencia,
    audiencia,
    frenteFiltro,
    compararAnterior,
    secciones,
    filtroResultado,
    seriesTemporales,
    totalPlanificados,
    hitos,
    compromisosMinutas,
    notasPedido,
    interferencias,
    notasCampo,
    planosCatalogoTotal,
    planosAprobadosTotal,
  } = p;

  const { actual, metricasActual, metricasAnterior, periodoLabel, anteriorLabel, rangoInicio, rangoFin } =
    filtroResultado;

  const cadenciaTxt =
    cadencia === 'semanal'
      ? 'INFORME SEMANAL DE DOCUMENTACIÓN'
      : cadencia === 'mensual'
        ? 'INFORME MENSUAL DE DOCUMENTACIÓN'
        : cadencia === 'personalizado'
          ? 'INFORME DE CORTE PERSONALIZADO'
          : 'INFORME INTEGRAL ACUMULADO';

  const frenteTxt = frenteFiltro === 'TODOS' ? 'Todos los frentes (Corredor 132 kV)' : frenteFiltro;
  const hoyStr = new Date().toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const sectionsOut: string[] = [];

  sectionsOut.push(
    `# ${cadenciaTxt} — ${periodoLabel}\n` +
      `**Emisión:** ${hoyStr} | **Audiencia:** ${LABELS_AUDIENCIA[audiencia]} | **Frente:** ${frenteTxt}` +
      (rangoInicio && rangoFin ? ` | **Ventana:** ${formatFechaEs(rangoInicio)} – ${formatFechaEs(rangoFin)}` : '') +
      `\n\n> **Alcance solicitado:** ${tituloSolicitud.trim().split('\n')[0] || 'Seguimiento documental y de ingeniería'}`
  );

  // 1. KPIs & Comparativa
  if (secciones.includes('kpis_comparativa')) {
    const avanceElencoPct =
      totalPlanificados > 0 ? ((planosCatalogoTotal / totalPlanificados) * 100).toFixed(1) : '0.0';
    const pctApcGlobal =
      totalPlanificados > 0 ? ((planosAprobadosTotal / totalPlanificados) * 100).toFixed(1) : '0.0';

    let tablaKpis =
      `## 1. Resumen Ejecutivo del Período\n\n` +
      (compararAnterior && cadencia !== 'acumulado'
        ? `Comparativa directa entre **${periodoLabel}** y **${anteriorLabel}**.\n\n` +
          `| Indicador Documental | Período Actual | Período Anterior | Variación |\n|---|---:|---:|---:|\n` +
          `| Documentación Total Obtenida | ${metricasActual.total} | ${metricasAnterior.total} | ${fmtDelta(metricasActual.total, metricasAnterior.total, true)} |\n` +
          `| Planos de Ingeniería Registrados | ${metricasActual.planos} | ${metricasAnterior.planos} | ${fmtDelta(metricasActual.planos, metricasAnterior.planos, true)} |\n` +
          `| Planos Aprobados (APC / c/ Obs.) | ${metricasActual.planosAprobados} | ${metricasAnterior.planosAprobados} | ${fmtDelta(metricasActual.planosAprobados, metricasAnterior.planosAprobados, true)} |\n` +
          `| Equipamiento Evaluado | ${metricasActual.equipamiento} | ${metricasAnterior.equipamiento} | ${fmtDelta(metricasActual.equipamiento, metricasAnterior.equipamiento, true)} |\n` +
          `| Notas del Libro / Órdenes de Servicio | ${metricasActual.notasLibro} | ${metricasAnterior.notasLibro} | ${fmtDelta(metricasActual.notasLibro, metricasAnterior.notasLibro, true)} |\n` +
          `| Minutas de Reunión | ${metricasActual.minutas} | ${metricasAnterior.minutas} | ${fmtDelta(metricasActual.minutas, metricasAnterior.minutas, true)} |\n` +
          `| Relevamiento de Campo (Fotos/Audios) | ${metricasActual.campo} | ${metricasAnterior.campo} | ${fmtDelta(metricasActual.campo, metricasAnterior.campo, true)} |\n`
        : `| Indicador Documental del Corte | Cantidad |\n|---|---:|\n` +
          `| Documentación Total en el Período | ${metricasActual.total} |\n` +
          `| Planos de Ingeniería | ${metricasActual.planos} (${metricasActual.planosAprobados} aprobados/c. obs.) |\n` +
          `| Equipamiento Evaluado | ${metricasActual.equipamiento} (${metricasActual.equipamientoAprobado} aprobados) |\n` +
          `| Notas de Libro y Órdenes de Servicio | ${metricasActual.notasLibro} (${metricasActual.notasPendientes} pendientes/discrepancias) |\n` +
          `| Minutas de Reunión | ${metricasActual.minutas} |\n` +
          `| Evidencia de Campo | ${metricasActual.campo} |\n`);

    tablaKpis +=
      `\n**Contexto Acumulado del Elenco:** ${planosCatalogoTotal} planos registrados sobre ${totalPlanificados} planificados (${avanceElencoPct}%), ` +
      `con ${planosAprobadosTotal} aprobados / aprobados con observaciones (${pctApcGlobal}% del contrato).`;

    sectionsOut.push(tablaKpis);
  }

  // 2. Evolución Temporal
  if (secciones.includes('flujo_temporal') && seriesTemporales.length > 0) {
    const ultimosBuckets = seriesTemporales.slice(-8);
    const filas = ultimosBuckets
      .map(
        b =>
          `| ${b.label} | ${b.total} | ${b.porTipo.plano} | ${b.porTipo.nota_libro} | ${b.porTipo.equipamiento} | ${b.porTipo.minuta + b.porTipo.interferencia + b.porTipo.campo} |`
      )
      .join('\n');
    sectionsOut.push(
      `## 2. Cadencia de Ingreso Documental (${cadencia === 'mensual' ? 'Mensual' : 'Semanal'})\n\n` +
        `| Período | Total Docs | Planos | Notas / OS | Equipamiento | Minutas / Campo |\n|---|---:|---:|---:|---:|---:|\n` +
        filas
    );
  }

  // 3. Planos
  if (secciones.includes('planos')) {
    const planosPeriodo = actual.filter(r => r.tipo === 'plano');
    if (planosPeriodo.length > 0) {
      const filas = planosPeriodo
        .slice(0, 60)
        .map(
          (p, i) =>
            `| ${i + 1} | \`${p.codigo}\` | ${p.titulo.slice(0, 65)} | ${p.frente} | ${p.disciplinaOArea} | ${formatFechaEs(p.fechaIso)} | ${p.estado} |`
        )
        .join('\n');
      sectionsOut.push(
        `## 3. Planos de Ingeniería del Período (${planosPeriodo.length})\n\n` +
          `| N° | Código | Descripción | Frente | Disciplina / Rev | Fecha | Estado |\n|---:|---|---|---|---|---|---|\n` +
          filas
      );
    } else {
      sectionsOut.push(
        `## 3. Planos de Ingeniería del Período (0)\n\n- No se registran emisiones o aprobaciones de planos fechadas dentro de **${periodoLabel}**.`
      );
    }
  }

  // 4. Equipamiento
  if (secciones.includes('equipamiento')) {
    const eqPeriodo = actual.filter(r => r.tipo === 'equipamiento');
    if (eqPeriodo.length > 0) {
      const filas = eqPeriodo
        .map(
          (e, i) =>
            `| ${i + 1} | \`${e.codigo}\` | ${e.subtipo} | ${e.titulo.slice(0, 60)} | ${e.frente} | ${e.estado} |`
        )
        .join('\n');
      sectionsOut.push(
        `## 4. Equipamiento Evaluado en el Período (${eqPeriodo.length})\n\n` +
          `| N° | Código | Categoría | Descripción | Frente | Dictamen |\n|---:|---|---|---|---|---|\n` +
          filas
      );
    }
  }

  // 5. Notas del Libro / OS
  if (secciones.includes('notas_libro')) {
    const notasPeriodo = actual.filter(r => r.tipo === 'nota_libro');
    if (notasPeriodo.length > 0) {
      const filas = notasPeriodo
        .slice(0, 40)
        .map(
          n =>
            `| \`${n.codigo}\` | ${n.subtipo} | ${formatFechaEs(n.fechaIso)} | ${n.disciplinaOArea} | ${n.estado} | ${(n.detalle || n.titulo).slice(0, 90)} |`
        )
        .join('\n');
      sectionsOut.push(
        `## 5. Libro de Comunicaciones y Órdenes de Servicio (${notasPeriodo.length})\n\n` +
          `| Código | Tipo | Fecha | Emisor → Receptor | Estado | Síntesis |\n|---|---|---|---|---|---|\n` +
          filas
      );
    } else {
      sectionsOut.push(
        `## 5. Libro de Comunicaciones y Órdenes de Servicio (0)\n\n- Sin notas u órdenes de servicio registradas en **${periodoLabel}**.`
      );
    }
  }

  // 6. Minutas y Compromisos
  if (secciones.includes('minutas')) {
    const minutasPeriodo = actual.filter(r => r.tipo === 'minuta');
    const compFiltrados = compromisosMinutas.filter(c => coincideFrenteInforme(c.frente, frenteFiltro));
    const incumplidos = compFiltrados.filter(c => c.estado === 'INCUMPLIDO');
    const pendientes = compFiltrados.filter(c => c.estado === 'PENDIENTE' || c.estado === 'EN_CURSO');

    let bloque = `## 6. Minutas de Reunión y Seguimiento de Compromisos\n\n`;
    if (minutasPeriodo.length > 0) {
      bloque += minutasPeriodo
        .map(m => `- **${m.codigo}** (${formatFechaEs(m.fechaIso)} · ${m.frente}): ${m.titulo}`)
        .join('\n');
    } else {
      bloque += `- Sin minutas de reunión fechadas en **${periodoLabel}**.`;
    }
    bloque += `\n\n- **Compromisos activos en frente seleccionado:** ${compFiltrados.length} totales · **${incumplidos.length} incumplidos** · ${pendientes.length} pendientes/en curso · ${notasPedido.length} Notas de Pedido emitidas.`;
    if (incumplidos.length > 0) {
      bloque +=
        `\n\n**Compromisos con desvío / incumplimiento:**\n` +
        incumplidos
          .slice(0, 10)
          .map(c => `- [${c.minutaCodigo} #${c.numeroItem}] ${c.descripcion} (Resp.: ${c.responsable} · Venc.: ${formatFechaEs(c.fechaLimite)})`)
          .join('\n');
    }
    sectionsOut.push(bloque);
  }

  // 7. Interferencias
  if (secciones.includes('interferencias')) {
    const interfMostrar = interferencias;
    if (interfMostrar.length > 0) {
      const filas = interfMostrar
        .map(
          c =>
            `| ${c.empresa} | ${c.estadoTramite} | ${c.vanosAfectados || '-'} | ${(c.faltantes || []).join('; ') || 'Sin faltantes declarados'} |`
        )
        .join('\n');
      sectionsOut.push(
        `## 7. Gestión de Cruces e Interferencias (${interfMostrar.length})\n\n` +
          `| Entidad / Organismo | Estado Trámite | Vanos | Faltantes / Observaciones |\n|---|---|---|---|\n` +
          filas
      );
    }
  }

  // 8. Hitos y Plan de Acción
  if (secciones.includes('hitos_accion')) {
    const hitosFiltrados = hitos.filter(h => coincideFrenteInforme(h.frente, frenteFiltro));
    const hitosTxt =
      hitosFiltrados.length > 0
        ? hitosFiltrados
            .slice(0, 10)
            .map(h => `- **${h.codigo}** (${formatFechaEs(h.fechaObjetivo)} · ${h.frente}): ${h.nombre}`)
            .join('\n')
        : '- Sin hitos filtrados.';
    const campoPeriodo = actual.filter(r => r.tipo === 'campo');
    const campoTxt =
      campoPeriodo.length > 0
        ? `\n\n**Relevamiento de campo del período (${campoPeriodo.length}):**\n` +
          campoPeriodo
            .slice(0, 8)
            .map(c => `- ${c.subtipo} **${c.codigo}** (${formatFechaEs(c.fechaIso)}): ${c.titulo}`)
            .join('\n')
        : '';
    const notasCampoTxt = notasCampo?.trim()
      ? `\n\n**Notas recientes de inspección:** ${notasCampo.trim().slice(0, 450)}`
      : '';

    sectionsOut.push(`## 8. Hitos Críticos y Relevamiento de Campo\n\n${hitosTxt}${campoTxt}${notasCampoTxt}`);
  }

  return sectionsOut.join('\n\n---\n\n');
}

export function construirContextoDinamicoParaIA(params: {
  cadencia: CadenciaInforme;
  audiencia: AudienciaInforme;
  frenteFiltro: string;
  compararAnterior: boolean;
  secciones: SeccionInformeId[];
  filtroResultado: ResultadoFiltroPeriodo;
  seriesTemporales: BucketTemporalInforme[];
}) {
  const { cadencia, audiencia, frenteFiltro, compararAnterior, secciones, filtroResultado, seriesTemporales } = params;
  return {
    cadencia,
    audiencia: LABELS_AUDIENCIA[audiencia],
    frenteFiltro: frenteFiltro === 'TODOS' ? 'Todos los frentes' : frenteFiltro,
    compararAnterior,
    seccionesSolicitadas: secciones.map(s => LABELS_SECCION_INFORME[s]),
    periodoLabel: filtroResultado.periodoLabel,
    anteriorLabel: filtroResultado.anteriorLabel,
    rangoInicio: filtroResultado.rangoInicio,
    rangoFin: filtroResultado.rangoFin,
    metricasActual: filtroResultado.metricasActual,
    metricasAnterior: filtroResultado.metricasAnterior,
    evolucionReciente: seriesTemporales.slice(-8).map(b => ({
      periodo: b.label,
      total: b.total,
      planos: b.porTipo.plano,
      notasLibro: b.porTipo.nota_libro,
      equipamiento: b.porTipo.equipamiento,
      otros: b.porTipo.minuta + b.porTipo.interferencia + b.porTipo.campo,
    })),
    documentosPeriodo: filtroResultado.actual.slice(0, 85).map(d => ({
      tipo: LABELS_TIPO_DOC[d.tipo],
      subtipo: d.subtipo,
      codigo: d.codigo,
      titulo: d.titulo.slice(0, 120),
      frente: d.frente,
      fecha: d.fechaIso || 'Sin fecha',
      estado: d.estado,
      detalle: d.detalle?.slice(0, 140) || '',
    })),
  };
}
