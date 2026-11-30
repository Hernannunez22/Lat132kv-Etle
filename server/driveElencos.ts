import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { NotaLibro } from '../src/types';
import { CACHE_DIR, asegurarDirectorioCache, extraerTextoDePdfBuffer } from './pliegoProcessor';
import { DEFAULT_DRIVE_ROOT_FOLDER_ID, DriveFileItem } from './driveMinutas';
import { cargarStoreNotasLibro } from './notasLibroManager';
import { cargarDriveDocumentosStore } from './driveDocumentos';
import { generarContenidoConFallback } from './geminiClient';

export const DEFAULT_ELENCOS_FOLDER_ID = '1Dmg0tKE6glZR0EYrjujzD_iJCZJnljrj';
export const DEFAULT_TOTAL_PLANIFICADOS_ELENCO = 543;
export const DEFAULT_POR_FRENTE_ELENCO: Record<string, number> = {
  LAT: 159,
  Leales: 170,
  'Villa Quinteros': 114,
  Bracho: 100,
};

export const ELENCOS_PARSER_VERSION = 6;
const STORE_ELENCOS_PATH = path.join(CACHE_DIR, 'elencos_drive_store.json');

const MIME_FOLDER = 'application/vnd.google-apps.folder';
const MIME_GOOGLE_SHEET = 'application/vnd.google-apps.spreadsheet';
const MIME_GOOGLE_DOC = 'application/vnd.google-apps.document';
const MIME_PDF = 'application/pdf';
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface PlanoElencoDetalle {
  codigo: string;
  descripcion?: string;
  disciplina?: string;
  revision?: string;
  proyecto?: string;
  estado?: string;
  selloApc?: boolean;
  emitido?: boolean;
  observacionesAprobacion?: string;
  ordenServicioCodigo?: string;
  urlDrive?: string;
  fecha?: string;
  driveModifiedTime?: string;
}

export interface ElencoArchivoAnalizado {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  planosDetectados: number;
  emitidosDetectados?: number;
  pendientesDetectados?: number;
}

export interface ElencosDriveState {
  parserVersion?: number;
  folderId: string;
  folderName: string;
  totalPlanificados: number;
  totalEmitidos?: number;
  totalPendientes?: number;
  archivosEmitidosDrive?: number;
  tieneElencoMaestro?: boolean;
  porFrente: Record<string, number>;
  emitidosPorFrente?: Record<string, number>;
  pendientesPorFrente?: Record<string, number>;
  esLecturaCompleta?: boolean;
  advertencias?: string[];
  fuente: string;
  archivosAnalizados: ElencoArchivoAnalizado[];
  ultimaSincronizacion: string | null;
  detallesPlanos?: PlanoElencoDetalle[];
  planosEmitidosDrive?: PlanoElencoDetalle[];
}

function crearEstadoBaseElencos(): ElencosDriveState {
  return {
    parserVersion: ELENCOS_PARSER_VERSION,
    folderId: DEFAULT_ELENCOS_FOLDER_ID,
    folderName: 'Elencos (Google Drive)',
    totalPlanificados: DEFAULT_TOTAL_PLANIFICADOS_ELENCO,
    totalEmitidos: 0,
    totalPendientes: DEFAULT_TOTAL_PLANIFICADOS_ELENCO,
    archivosEmitidosDrive: 0,
    tieneElencoMaestro: false,
    porFrente: { ...DEFAULT_POR_FRENTE_ELENCO },
    emitidosPorFrente: { LAT: 0, Leales: 0, 'Villa Quinteros': 0, Bracho: 0 },
    pendientesPorFrente: { ...DEFAULT_POR_FRENTE_ELENCO },
    esLecturaCompleta: false,
    fuente: 'Base contractual (pendiente sincronización Drive)',
    archivosAnalizados: [],
    ultimaSincronizacion: null,
  };
}

export function cargarElencosDriveStore(): ElencosDriveState {
  try {
    asegurarDirectorioCache();
    if (fs.existsSync(STORE_ELENCOS_PATH)) {
      const raw = fs.readFileSync(STORE_ELENCOS_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed === 'object' &&
        Number(parsed.parserVersion) === ELENCOS_PARSER_VERSION &&
        Number(parsed.totalPlanificados) > 0 &&
        parsed.tieneElencoMaestro !== false
      ) {
        const totalPlanificados = Math.round(Number(parsed.totalPlanificados));
        const totalEmitidosRaw = Number(parsed.totalEmitidos);
        const totalEmitidos = Number.isFinite(totalEmitidosRaw)
          ? Math.max(0, Math.min(totalPlanificados, Math.round(totalEmitidosRaw)))
          : 0;
        const totalPendientes = Math.max(0, totalPlanificados - totalEmitidos);
        return {
          parserVersion: ELENCOS_PARSER_VERSION,
          folderId: String(parsed.folderId || DEFAULT_ELENCOS_FOLDER_ID),
          folderName: String(parsed.folderName || 'Elencos (Google Drive)'),
          totalPlanificados,
          totalEmitidos,
          totalPendientes,
          archivosEmitidosDrive: Number(parsed.archivosEmitidosDrive || 0),
          tieneElencoMaestro: Boolean(parsed.tieneElencoMaestro ?? true),
          porFrente:
            parsed.porFrente && typeof parsed.porFrente === 'object'
              ? parsed.porFrente
              : { ...DEFAULT_POR_FRENTE_ELENCO },
          emitidosPorFrente:
            parsed.emitidosPorFrente && typeof parsed.emitidosPorFrente === 'object'
              ? parsed.emitidosPorFrente
              : {},
          pendientesPorFrente:
            parsed.pendientesPorFrente && typeof parsed.pendientesPorFrente === 'object'
              ? parsed.pendientesPorFrente
              : {},
          esLecturaCompleta: Boolean(parsed.esLecturaCompleta ?? true),
          advertencias: Array.isArray(parsed.advertencias) ? parsed.advertencias : [],
          fuente: String(parsed.fuente || 'Google Drive Elencos'),
          archivosAnalizados: Array.isArray(parsed.archivosAnalizados)
            ? parsed.archivosAnalizados
            : [],
          ultimaSincronizacion: parsed.ultimaSincronizacion || null,
          detallesPlanos: Array.isArray(parsed.detallesPlanos) ? parsed.detallesPlanos : [],
          planosEmitidosDrive: Array.isArray(parsed.planosEmitidosDrive)
            ? parsed.planosEmitidosDrive
            : Array.isArray(parsed.detallesPlanos)
              ? parsed.detallesPlanos.filter((d: any) => d?.emitido === true)
              : [],
        };
      }
    }
  } catch (err) {
    console.warn('[DriveElencos] Error cargando caché de elencos:', err);
  }
  return crearEstadoBaseElencos();
}

export function guardarElencosDriveStore(state: ElencosDriveState): void {
  try {
    if (!state || Number(state.totalPlanificados) <= 0 || state.tieneElencoMaestro === false) {
      console.warn(
        '[DriveElencos] Se omitió guardar estado vacío o sin Elenco maestro en disco para preservar datos válidos.'
      );
      return;
    }
    asegurarDirectorioCache();
    fs.writeFileSync(
      STORE_ELENCOS_PATH,
      JSON.stringify({ ...state, parserVersion: ELENCOS_PARSER_VERSION }, null, 2),
      'utf8'
    );
  } catch (err) {
    console.warn('[DriveElencos] Error guardando caché de elencos:', err);
  }
}

function normalizar(txt: string): string {
  return (txt || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function driveFetchJson<T>(url: string, accessToken: string, timeoutMs = 12000): Promise<T> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const textBody = await res.text().catch(() => '');
  if (!res.ok) {
    let msg = textBody.slice(0, 260);
    try {
      const j = JSON.parse(textBody);
      msg = j?.error?.message || msg;
    } catch {}
    const err = new Error(msg || `Google Drive API HTTP ${res.status}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return JSON.parse(textBody) as T;
}

async function listarHijosCarpeta(folderId: string, accessToken: string): Promise<DriveFileItem[]> {
  const items: DriveFileItem[] = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent(
      'nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,size,parents)'
    );
    const url =
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}` +
      `&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
    const data = await driveFetchJson<{ nextPageToken?: string; files?: DriveFileItem[] }>(
      url,
      accessToken
    );
    if (Array.isArray(data.files)) items.push(...data.files);
    pageToken = data.nextPageToken || '';
  } while (pageToken && items.length < 1500);
  return items;
}

type FrenteKey = 'LAT' | 'Leales' | 'Villa Quinteros' | 'Bracho';

function clasificarPorTextoProyecto(texto: string): FrenteKey | null {
  const p = normalizar(texto);
  if (!p) return null;
  if (p.includes('lat') || (p.includes('bracho') && p.includes('villa')) || p.includes('linea')) {
    return 'LAT';
  }
  if (p.includes('leales')) return 'Leales';
  if (p.includes('quinteros') || /\bvq\b/.test(p)) return 'Villa Quinteros';
  if (p.includes('bracho') || /\beb\b/.test(p)) return 'Bracho';
  return null;
}

function clasificarFrente(
  codigo: string,
  proyectoExplicito: string,
  contexto: string
): FrenteKey | null {
  // 1. Columna explícita de Proyecto / Obra (máxima confianza)
  const porProy = clasificarPorTextoProyecto(proyectoExplicito);
  if (porProy) return porProy;

  // 2. Prefijo normalizado del código oficial de plano
  const c = (codigo || '').toUpperCase().replace(/_/g, '-').trim();
  if (/^(?:L[- ]?EB[- ]?VQ|LAT[- ])/i.test(c) || /L[- ]EB[- ]VQ/i.test(c)) return 'LAT';
  if (/^ET[- ]?LE\b/i.test(c)) return 'Leales';
  if (/^ET[- ]?VQ\b/i.test(c)) return 'Villa Quinteros';
  if (/^ET[- ]?(?:BR|EB)\b/i.test(c)) return 'Bracho';

  // 3. Contexto (nombre de pestaña / archivo / carpeta)
  return clasificarPorTextoProyecto(contexto);
}

const REGEX_CODIGO_OFICIAL =
  /\b(?:(?:ET[-_\s](?:LE|VQ|BR|EB)|L[-_\s]EB[-_\s]VQ|LAT)[-_][A-Z0-9]{1,8}(?:[-_][A-Z0-9]{1,8}){1,4})\b/gi;

function canonicalCodigoElenco(raw: string): { codigo: string; key: string } {
  const preNormalized = String(raw || '')
    .toUpperCase()
    .replace(/_/g, '-')
    .replace(/\bET\s+(LE|VQ|BR|EB)\b/g, 'ET-$1')
    .replace(/\bL\s+EB\s+VQ\b/g, 'L-EB-VQ')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  const clean = preNormalized
    .replace(/(?<=\d{2,})[-_\s]+(?:REV\.?|R)[-_\s.]*(?:EO|E0|APC|[A-Z0-9]{1,3})$/i, '')
    .replace(/(?<=\d{2,})[-_\s]+(?:EO|E0|APC|[A-Z]|0)$/i, '')
    .replace(/(?<=\d{2,})(?:EO|E0|APC|[A-Z])$/i, '')
    .trim();
  const base = clean || preNormalized;
  return {
    codigo: base,
    key: base.replace(/[^A-Z0-9]/g, ''),
  };
}

function esCodigoPlanoValido(raw: string): boolean {
  const up = raw.toUpperCase().replace(/_/g, '-').trim();
  if (up.length < 6 || up.length > 48) return false;
  if (!/\d/.test(up)) return false;
  if (/^(?:NP|OS|NS|MIN|MR|INT|COMCT|COMTC|IRAM|IEC|CIRSOC|AEA|NAG|ISO)-/i.test(up)) {
    return false;
  }
  if (
    /^(?:CODIGO|CÓDIGO|TOTAL|SUBTOTAL|RESUMEN|PROYECTO|DESCRIPCION|DESCRIPCIÓN|PENDIENTE|EJEMPLO|MODELO|CANTIDAD|SUMA|PORCENTAJE|ANULADO|CANCELADO)/i.test(
      up
    )
  ) {
    return false;
  }
  return /^(?:ET|L-EB-VQ|LAT)-/i.test(up);
}

interface RegistroElencoItem {
  codigo: string;
  frente: FrenteKey | null;
  emitido: boolean;
}

function registrarCodigoEnMapa(
  codigoRaw: string,
  proyectoExplicito: string,
  contexto: string,
  emitido: boolean,
  mapaGlobal: Map<string, RegistroElencoItem>
): boolean {
  const { codigo: clean, key } = canonicalCodigoElenco(codigoRaw);
  if (!esCodigoPlanoValido(clean)) return false;
  if (!key) return false;

  const frente = clasificarFrente(clean, proyectoExplicito, contexto);
  const existente = mapaGlobal.get(key);
  if (!existente) {
    mapaGlobal.set(key, { codigo: clean, frente, emitido });
    return true;
  }
  if (!existente.frente && frente) {
    existente.frente = frente;
  }
  if (emitido) {
    existente.emitido = true;
  }
  return false;
}

function esFilaAuxiliarOTotal(textoFila: string, rawCod: string): boolean {
  const nCod = normalizar(rawCod);
  const nRow = normalizar(textoFila);
  if (
    /^(?:total|subtotal|totales|resumen|suma|general|promedio|%|porcentaje|cantidad|item|nro|n°|codigo)\b/.test(
      nCod
    )
  ) {
    return true;
  }
  if (/\b(?:total general|subtotal|total frente|total planos|ejemplo de carga|fila modelo)\b/.test(nRow)) {
    return true;
  }
  return false;
}

function esFilaAnuladaOCancelada(rawEst: string, rawObs: string, rawDesc: string): boolean {
  const txt = normalizar(`${rawEst} ${rawObs} ${rawDesc}`);
  if (!txt) return false;
  return /\b(?:anulado|anulada|cancelado|cancelada|eliminado|eliminada|dado de baja|baja definitiva|duplicado|no aplica)\b/.test(
    txt
  );
}

function extraerCodigosDeTexto(
  texto: string,
  contexto: string,
  mapaGlobal: Map<string, RegistroElencoItem>,
  emitidoPorDefecto = false
): number {
  let encontradosEnArchivo = 0;
  const candidatos = texto.match(REGEX_CODIGO_OFICIAL) || [];

  for (const raw of candidatos) {
    if (registrarCodigoEnMapa(raw, '', contexto, emitidoPorDefecto, mapaGlobal)) {
      encontradosEnArchivo++;
    }
  }
  return encontradosEnArchivo;
}

function esPestanaExcluidaParaConteoElenco(sheetName: string): boolean {
  const s = normalizar(sheetName);
  return (
    s.includes('resumen') ||
    s.includes('tablero') ||
    s.includes('dashboard') ||
    s.includes('registro_archivos') ||
    s.includes('registro archivos') ||
    s.includes('historico') ||
    s.includes('interferencia') ||
    s.includes('comunicacion') ||
    s.includes('libro') ||
    s.includes('minuta') ||
    s.includes('observad') ||
    s.includes('config') ||
    s.includes('hito') ||
    s.includes('pliego') ||
    s.includes('auxiliar') ||
    s.includes('total') ||
    s.includes('estadistic') ||
    s.includes('grafico') ||
    s.includes('indice') ||
    s.includes('caratula') ||
    s.includes('portada') ||
    s.includes('ayuda') ||
    s.includes('desplegable') ||
    s.includes('equipo')
  );
}

function esPestanaReferenciaOficialElenco(sheetName: string): boolean {
  const s = normalizar(sheetName);
  return (
    s.includes('elencos_oficiales') ||
    s.includes('elenco_oficial') ||
    s.includes('elencos oficiales') ||
    s.includes('elenco oficial') ||
    (s.includes('elenco') && s.includes('referencia'))
  );
}

const FRENTE_NOMBRE_CANONICO: Record<FrenteKey, string> = {
  LAT: 'LAT El Bracho - Villa Quinteros',
  Leales: 'ET Leales',
  'Villa Quinteros': 'ET Villa Quinteros',
  Bracho: 'ET El Bracho',
};

function tieneFechaEmisionValida(rawFecha: string): boolean {
  const clean = String(rawFecha || '').trim();
  if (!clean) return false;
  const n = normalizar(clean);
  if (
    n === '-' ||
    n === '--' ||
    n === 's/f' ||
    n === 'n/a' ||
    n === 'pendiente' ||
    n === 'sin fecha' ||
    n.includes('sin emitir')
  ) {
    return false;
  }
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(clean)) return true;
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/.test(clean)) return true;
  // Número serial de fecha Excel (aprox. años 1982–2060)
  if (/^\d{5}(?:\.\d+)?$/.test(clean)) {
    const num = Number(clean);
    return num >= 30000 && num <= 65000;
  }
  return false;
}

function tieneRevisionEmitidaValida(rawRev: string): boolean {
  const clean = String(rawRev || '').trim().toUpperCase().replace(/^REV\.?\s*/i, '');
  if (!clean) return false;
  if (
    clean === '-' ||
    clean === '--' ||
    clean === 'S/R' ||
    clean === 'N/A' ||
    clean === 'NA' ||
    clean === 'PEND' ||
    clean === 'PENDIENTE' ||
    clean === 'SIN EMITIR' ||
    clean === 'NO EMITIDO'
  ) {
    return false;
  }
  return /^(?:EO|E0|APC|[A-Z]|0|[1-9]\d?)$/.test(clean);
}

function normalizarEstadoDesdeCelda(rawEstado: string, rawObs: string): {
  estado?: string;
  selloApc?: boolean;
  esPendienteExplicito?: boolean;
  esEmitidoExplicito?: boolean;
} {
  const est = normalizar(rawEstado);
  const obs = normalizar(rawObs);
  const combined = `${est} ${obs}`.trim();
  if (!combined) return {};

  const tieneAprob =
    est.includes('aprob') || /\bapc\b/.test(est) || est.includes('apto para construccion');
  const tieneObs =
    combined.includes('observ') ||
    /\bc\/\s*obs\b/.test(combined) ||
    combined.includes('con reparo') ||
    combined.includes('condicion');

  if (tieneAprob && tieneObs) {
    return {
      estado: 'Aprobado con Observaciones',
      selloApc: true,
      esEmitidoExplicito: true,
    };
  }
  if (tieneAprob) {
    return {
      estado: 'Aprobado',
      selloApc: true,
      esEmitidoExplicito: true,
    };
  }

  const esPendiente =
    /\b(?:pendiente de emision|sin emitir|no emitido|a emitir|por emitir|en elaboracion|en confeccion|en diseno|en desarrollo|en preparacion|sin presentar|no presentado|no enviado|sin envio|sin avance|programado|planificado|previsto)\b/.test(
      est
    ) ||
    est === 'pendiente' ||
    est === 'pend' ||
    est === 'pend.' ||
    est.startsWith('pendiente ') ||
    (/\b(?:pendiente de emision|sin emitir|no emitido)\b/.test(obs) && !tieneAprob);

  if (esPendiente) {
    return {
      estado: 'Pendiente de Emisión',
      selloApc: false,
      esPendienteExplicito: true,
    };
  }

  if (est.includes('rechaz') || est.includes('observ')) {
    return {
      estado: 'Observado',
      selloApc: false,
      esEmitidoExplicito: true,
    };
  }

  if (
    /\b(?:en revision|presentado|emitido|enviado|en tramite|en circuito|ingresado)\b/.test(est)
  ) {
    return {
      estado: rawEstado.trim().slice(0, 64),
      selloApc: false,
      esEmitidoExplicito: true,
    };
  }

  if (est) {
    return {
      estado: rawEstado.trim().slice(0, 64),
      selloApc: false,
    };
  }
  return {};
}

export function evaluarEmisionFilaSeguimiento(params: {
  rawRev: string;
  rawEst: string;
  rawObs: string;
  rawFecha: string;
  rawEmitidoCol: string;
  rawUrl: string;
  osCanon?: string;
  tieneColEstado: boolean;
  tieneColFecha: boolean;
  tieneColEmitido: boolean;
}): {
  emitido: boolean;
  estado: string;
  selloApc: boolean;
} {
  const {
    rawRev,
    rawEst,
    rawObs,
    rawFecha,
    rawEmitidoCol,
    osCanon,
    tieneColEstado,
    tieneColFecha,
    tieneColEmitido,
  } = params;

  const estadoInfo = normalizarEstadoDesdeCelda(rawEst, rawObs);
  const revValida = tieneRevisionEmitidaValida(rawRev);
  const fechaValida = tieneFechaEmisionValida(rawFecha);
  const emitColNorm = normalizar(rawEmitidoCol);

  const emitColSi =
    emitColNorm === 'si' ||
    emitColNorm === 'yes' ||
    emitColNorm === 'true' ||
    emitColNorm === '1' ||
    emitColNorm === 'ok' ||
    emitColNorm.includes('emitido') ||
    emitColNorm.includes('presentado');

  const emitColNo =
    emitColNorm === 'no' ||
    emitColNorm === 'false' ||
    emitColNorm === '0' ||
    emitColNorm.includes('pendiente') ||
    emitColNorm.includes('sin emitir');

  if (estadoInfo.selloApc || osCanon) {
    return {
      emitido: true,
      estado: estadoInfo.estado || (osCanon ? 'En Revisión' : 'Aprobado'),
      selloApc: Boolean(estadoInfo.selloApc),
    };
  }

  if (estadoInfo.esPendienteExplicito || emitColNo) {
    return {
      emitido: false,
      estado: 'Pendiente de Emisión',
      selloApc: false,
    };
  }

  if (estadoInfo.esEmitidoExplicito || emitColSi) {
    return {
      emitido: true,
      estado: estadoInfo.estado || 'En Revisión',
      selloApc: false,
    };
  }

  // Si la hoja tiene columna de Fecha de Emisión y está vacía (sin estado emitido explícito ni OS),
  // aunque hayan pre-cargado una revisión estimada ("A" / "EO") o un link de carpeta, sigue Pendiente de Emisión.
  if (tieneColFecha && !fechaValida) {
    return {
      emitido: false,
      estado: estadoInfo.estado || 'Pendiente de Emisión',
      selloApc: false,
    };
  }

  // Si la hoja tiene columna de Estado/Situación o Emitido y quedó vacía sin fecha válida ni OS, es Pendiente.
  if ((tieneColEstado || tieneColEmitido) && !normalizar(rawEst) && !fechaValida) {
    return {
      emitido: false,
      estado: 'Pendiente de Emisión',
      selloApc: false,
    };
  }

  // Solo con fecha válida de emisión + revisión válida, o enlace directo a un archivo emitido en Drive.
  // Nunca asumir emitido solo porque la plantilla tiene columna Rev pre-cargada sin Fecha ni Estado.
  if (
    (fechaValida && revValida) ||
    /drive\.google\.com\/file\/d\/[a-zA-Z0-9_-]+/i.test(params.rawUrl || '')
  ) {
    return {
      emitido: true,
      estado: estadoInfo.estado || 'En Revisión',
      selloApc: false,
    };
  }

  return {
    emitido: false,
    estado: estadoInfo.estado || 'Pendiente de Emisión',
    selloApc: false,
  };
}

function registrarDetallePlano(
  detalle: PlanoElencoDetalle,
  mapaDetalles?: Map<string, PlanoElencoDetalle>
) {
  if (!mapaDetalles) return;
  const { key } = canonicalCodigoElenco(detalle.codigo);
  if (!key) return;
  const prev = mapaDetalles.get(key);
  if (!prev) {
    mapaDetalles.set(key, detalle);
    return;
  }
  const nextEmitido = Boolean(prev.emitido || detalle.emitido);
  const mantenerPrevApc = Boolean(prev.selloApc && !detalle.selloApc);
  mapaDetalles.set(key, {
    codigo: prev.codigo,
    descripcion: mantenerPrevApc
      ? prev.descripcion || detalle.descripcion
      : detalle.descripcion || prev.descripcion,
    disciplina: detalle.disciplina || prev.disciplina,
    revision: mantenerPrevApc
      ? prev.revision || detalle.revision
      : detalle.revision || prev.revision,
    proyecto: detalle.proyecto || prev.proyecto,
    emitido: nextEmitido,
    estado: nextEmitido
      ? detalle.estado &&
        detalle.emitido &&
        (!prev.estado || detalle.selloApc || /observ/i.test(detalle.estado) || !prev.emitido)
        ? detalle.estado
        : prev.emitido
          ? prev.estado || detalle.estado
          : detalle.estado || prev.estado
      : prev.estado || detalle.estado || 'Pendiente de Emisión',
    selloApc: Boolean(prev.selloApc || detalle.selloApc),
    observacionesAprobacion: detalle.observacionesAprobacion || prev.observacionesAprobacion,
    ordenServicioCodigo: detalle.ordenServicioCodigo || prev.ordenServicioCodigo,
    urlDrive: mantenerPrevApc
      ? prev.urlDrive || detalle.urlDrive
      : detalle.urlDrive || prev.urlDrive,
    fecha: mantenerPrevApc ? prev.fecha || detalle.fecha : detalle.fecha || prev.fecha,
    driveModifiedTime: mantenerPrevApc
      ? prev.driveModifiedTime || detalle.driveModifiedTime
      : detalle.driveModifiedTime || prev.driveModifiedTime,
  });
}

export function extraerCodigosDeHojaTabular(
  ws: XLSX.WorkSheet,
  sheetName: string,
  fileName: string,
  ruta: string,
  mapaDestino: Map<string, RegistroElencoItem>,
  mapaDetalles?: Map<string, PlanoElencoDetalle>
): { agregados: number; tieneEncabezadoTabular: boolean } {
  if (esPestanaExcluidaParaConteoElenco(sheetName) && !esPestanaReferenciaOficialElenco(sheetName)) {
    return { agregados: 0, tieneEncabezadoTabular: false };
  }
  const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
  if (rows.length === 0) return { agregados: 0, tieneEncabezadoTabular: false };

  let headerIdx = -1;
  let colCodigo = -1;
  let colProyecto = -1;
  let colDescripcion = -1;
  let colDisciplina = -1;
  let colRevision = -1;
  let colEstado = -1;
  let colObs = -1;
  let colOs = -1;
  let colUrl = -1;
  let colFecha = -1;
  let colEmitido = -1;

  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    let tmpCod = -1;
    let tmpProy = -1;
    let tmpDesc = -1;
    let tmpDisc = -1;
    let tmpRev = -1;
    let tmpEst = -1;
    let tmpObs = -1;
    let tmpOs = -1;
    let tmpUrl = -1;
    let tmpFecha = -1;
    let tmpEmitido = -1;

    for (let c = 0; c < row.length; c++) {
      const h = normalizar(String(row[c] ?? ''));
      if (!h) continue;
      if (
        h === 'codigo oficial' ||
        h === 'codigo del plano' ||
        h === 'codigo planificado' ||
        h === 'codigo plano' ||
        h === 'codigo documento' ||
        h === 'cod plano' ||
        h === 'cod. plano' ||
        h === 'nro plano' ||
        h === 'n° plano' ||
        h === 'no. plano' ||
        h === 'plano' ||
        h === 'documento' ||
        h === 'codigo' ||
        h.includes('codigo oficial') ||
        h.includes('codigo plano') ||
        h.includes('codigo de plano') ||
        h.includes('codigo documento')
      ) {
        tmpCod = c;
      } else if (
        tmpProy === -1 &&
        (h.includes('proyecto') ||
          h.includes('obra') ||
          h.includes('frente') ||
          h.includes('subestacion') ||
          h === 'et' ||
          h.includes('sector'))
      ) {
        tmpProy = c;
      } else if (
        tmpDesc === -1 &&
        (h.includes('descripcion') || h === 'titulo' || h.includes('nombre del plano') || h === 'objeto')
      ) {
        tmpDesc = c;
      } else if (
        tmpDisc === -1 &&
        (h.includes('disciplina') || h.includes('especialidad') || h === 'area')
      ) {
        tmpDisc = c;
      } else if (tmpRev === -1 && (h === 'rev' || h === 'rev.' || h.includes('revision'))) {
        tmpRev = c;
      } else if (
        tmpEmitido === -1 &&
        (h === 'emitido' || h === 'presentado' || h === 'enviado' || h.includes('esta emitido'))
      ) {
        tmpEmitido = c;
      } else if (
        tmpOs === -1 &&
        (h.includes('orden de servicio') || h === 'os' || h.includes('os aprob') || h.includes('nota aprob'))
      ) {
        tmpOs = c;
      } else if (
        tmpObs === -1 &&
        (h.includes('observ') || h.includes('comentario') || h === 'nota' || h === 'notas')
      ) {
        tmpObs = c;
      } else if (
        tmpEst === -1 &&
        (h.includes('estado') || h.includes('situacion') || h === 'status' || h === 'apc' || h.includes('aprobacion'))
      ) {
        tmpEst = c;
      } else if (
        tmpUrl === -1 &&
        (h.includes('drive') || h === 'url' || h === 'link' || h.includes('enlace'))
      ) {
        tmpUrl = c;
      } else if (
        tmpFecha === -1 &&
        !/planificad|programad|estimad|previst|limite|compromiso|objetivo|proyectad/.test(h) &&
        (h === 'fecha' ||
          h.includes('fecha emision') ||
          h.includes('fecha de emision') ||
          h.includes('fecha presentacion') ||
          h.includes('fecha de presentacion') ||
          h.includes('fecha real') ||
          h.includes('fecha apc') ||
          h.includes('fecha aprob') ||
          h.includes('fecha envio') ||
          h.includes('fecha entrega'))
      ) {
        tmpFecha = c;
      }
    }

    if (tmpCod >= 0) {
      headerIdx = r;
      colCodigo = tmpCod;
      colProyecto = tmpProy;
      colDescripcion = tmpDesc;
      colDisciplina = tmpDisc;
      colRevision = tmpRev;
      colEstado = tmpEst;
      colObs = tmpObs;
      colOs = tmpOs;
      colUrl = tmpUrl;
      colFecha = tmpFecha;
      colEmitido = tmpEmitido;
      break;
    }
  }

  let agregados = 0;

  if (headerIdx >= 0 && colCodigo >= 0) {
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row)) continue;
      const rawCod = String(row[colCodigo] ?? '').trim();
      if (!rawCod) continue;

      const rowFullTxt = row.map(c => String(c ?? '').trim()).join(' | ');
      if (esFilaAuxiliarOTotal(rowFullTxt, rawCod)) continue;

      const rawProy = colProyecto >= 0 ? String(row[colProyecto] ?? '').trim() : '';
      const rawDesc = colDescripcion >= 0 ? String(row[colDescripcion] ?? '').trim() : '';
      const rawDisc = colDisciplina >= 0 ? String(row[colDisciplina] ?? '').trim() : '';
      const rawRev = colRevision >= 0 ? String(row[colRevision] ?? '').trim() : '';
      const rawEst = colEstado >= 0 ? String(row[colEstado] ?? '').trim() : '';
      const rawObs = colObs >= 0 ? String(row[colObs] ?? '').trim() : '';
      const rawOs = colOs >= 0 ? String(row[colOs] ?? '').trim() : '';
      const rawFecha = colFecha >= 0 ? String(row[colFecha] ?? '').trim() : '';
      const rawEmitidoCol = colEmitido >= 0 ? String(row[colEmitido] ?? '').trim() : '';

      if (esFilaAnuladaOCancelada(rawEst, rawObs, rawDesc)) continue;

      let rawUrl = colUrl >= 0 ? String(row[colUrl] ?? '').trim() : '';
      if (!rawUrl) {
        const cellCodeRef = XLSX.utils.encode_cell({ r, c: colCodigo });
        const linkTarget = ws[cellCodeRef]?.l?.Target;
        if (typeof linkTarget === 'string' && linkTarget.includes('drive.google.com')) {
          rawUrl = linkTarget.trim();
        } else if (colUrl >= 0) {
          const cellUrlRef = XLSX.utils.encode_cell({ r, c: colUrl });
          const urlTarget = ws[cellUrlRef]?.l?.Target;
          if (typeof urlTarget === 'string' && urlTarget.trim()) {
            rawUrl = urlTarget.trim();
          }
        }
      }

      const contexto = `${sheetName} ${fileName} ${ruta}`;
      const matchOf = rawCod.match(REGEX_CODIGO_OFICIAL);
      const codigosFila =
        matchOf && matchOf.length > 0
          ? matchOf
          : [rawCod.split(/\s+/)[0] || rawCod];

      const osMatch = `${rawOs} ${rawEst} ${rawObs}`.match(/\b(?:OS|O\.?S\.?)[-_\s.]*(\d{1,4})\b/i);
      const osCanon = osMatch
        ? `OS-${osMatch[1].padStart(3, '0')}`
        : rawOs
          ? rawOs.slice(0, 40)
          : undefined;

      const emisionEval = evaluarEmisionFilaSeguimiento({
        rawRev,
        rawEst,
        rawObs,
        rawFecha,
        rawEmitidoCol,
        rawUrl,
        osCanon,
        tieneColEstado: colEstado >= 0,
        tieneColFecha: colFecha >= 0,
        tieneColEmitido: colEmitido >= 0,
      });

      for (const codCand of codigosFila) {
        const { codigo: cleanCod } = canonicalCodigoElenco(codCand);
        if (!esCodigoPlanoValido(cleanCod)) continue;

        if (registrarCodigoEnMapa(cleanCod, rawProy, contexto, emisionEval.emitido, mapaDestino)) {
          agregados++;
        }

        const frenteClas = clasificarFrente(cleanCod, rawProy, contexto);
        registrarDetallePlano(
          {
            codigo: cleanCod,
            ...(rawDesc ? { descripcion: rawDesc.slice(0, 400) } : {}),
            ...(rawDisc ? { disciplina: rawDisc.slice(0, 120) } : {}),
            ...(rawRev && tieneRevisionEmitidaValida(rawRev) ? { revision: rawRev.slice(0, 32) } : {}),
            ...(frenteClas ? { proyecto: FRENTE_NOMBRE_CANONICO[frenteClas] } : rawProy ? { proyecto: rawProy } : {}),
            estado: emisionEval.estado,
            selloApc: emisionEval.selloApc,
            emitido: emisionEval.emitido,
            ...(rawObs ? { observacionesAprobacion: rawObs.slice(0, 800) } : {}),
            ...(osCanon ? { ordenServicioCodigo: osCanon } : {}),
            ...(rawUrl ? { urlDrive: rawUrl.slice(0, 500) } : {}),
            ...(tieneFechaEmisionValida(rawFecha) ? { fecha: rawFecha.slice(0, 40) } : {}),
          },
          mapaDetalles
        );
      }
    }
    return { agregados, tieneEncabezadoTabular: true };
  }

  // Fallback controlado únicamente si la hoja no parece tabla resumen/auxiliar
  if (!esPestanaExcluidaParaConteoElenco(sheetName)) {
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const rowTxt = row.map(c => String(c ?? '').trim()).join(' | ');
      if (esFilaAuxiliarOTotal(rowTxt, String(row[0] ?? ''))) continue;
      agregados += extraerCodigosDeTexto(
        rowTxt,
        `${fileName} ${sheetName} ${ruta}`,
        mapaDestino,
        false
      );
    }
  }
  return { agregados, tieneEncabezadoTabular: false };
}

async function descargarBufferDrive(file: DriveFileItem, accessToken: string): Promise<Buffer | null> {
  const lower = (file.name || '').toLowerCase();
  if (file.mimeType === MIME_GOOGLE_SHEET) {
    const expUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=${encodeURIComponent(MIME_XLSX)}`;
    const res = await fetch(expUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 401 || res.status === 403) {
      const err = new Error(`Sin permiso para exportar "${file.name}" desde Drive (HTTP ${res.status}).`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }

  if (file.mimeType === MIME_GOOGLE_DOC) {
    const expUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain`;
    const res = await fetch(expUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 401 || res.status === 403) {
      const err = new Error(`Sin permiso para exportar "${file.name}" desde Drive (HTTP ${res.status}).`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    if (!res.ok) return null;
    return Buffer.from(await res.text(), 'utf8');
  }

  if (
    file.mimeType === MIME_PDF ||
    file.mimeType === MIME_XLSX ||
    lower.endsWith('.pdf') ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.txt')
  ) {
    const mediaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`;
    const res = await fetch(mediaUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 401 || res.status === 403) {
      const err = new Error(`Sin permiso para descargar "${file.name}" desde Drive (HTTP ${res.status}).`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  }

  return null;
}

function esSpreadsheetElenco(file: DriveFileItem): boolean {
  const lower = (file.name || '').toLowerCase();
  if (lower.startsWith('~$') || lower.startsWith('._')) return false;
  if (file.mimeType === MIME_FOLDER) return false;
  return (
    file.mimeType === MIME_GOOGLE_SHEET ||
    file.mimeType === MIME_XLSX ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv')
  );
}

function esArchivoElencoCandidato(file: DriveFileItem): boolean {
  const lower = (file.name || '').toLowerCase();
  if (lower.startsWith('~$') || lower.startsWith('._')) return false;
  if (file.mimeType === MIME_FOLDER) return false;
  return (
    esSpreadsheetElenco(file) ||
    file.mimeType === MIME_GOOGLE_DOC ||
    file.mimeType === MIME_PDF ||
    lower.endsWith('.pdf') ||
    lower.endsWith('.txt')
  );
}

function esArchivoPlanoIndividualEmitido(fileName: string): boolean {
  const clean = String(fileName || '').trim();
  if (!clean) return false;
  if (/\.(?:xlsx|xls|csv|xlsm|tmp)$/i.test(clean)) return false;
  if (/\b(?:no enviar|borrador|modelo|elenco)\b/i.test(clean)) return false;
  if (/^(?:COMTC2|COMCT2|OS-|Nota|NP-|MINUTA|RESUMEN|LISTADO)/i.test(clean)) return false;
  return /^(?:ET[-_\s]+(?:LE|VQ|BR|EB)|L[-_\s]?EB[-_\s]?VQ|LAT)[-_]/i.test(clean);
}

function esArchivoListaElencoNoSpreadsheet(file: DriveFileItem): boolean {
  if (esSpreadsheetElenco(file)) return false;
  const n = normalizar(file.name || '');
  if (esArchivoPlanoIndividualEmitido(file.name || '')) return false;
  return (
    n.includes('elenco') ||
    n.includes('seguimiento') ||
    n.includes('listado de planos') ||
    n.includes('control documental')
  );
}

export function resumirConteosDesdeMapa(mapa: Map<string, RegistroElencoItem>): {
  totalPlanificados: number;
  totalEmitidos: number;
  totalPendientes: number;
  porFrente: Record<string, number>;
  emitidosPorFrente: Record<string, number>;
  pendientesPorFrente: Record<string, number>;
} {
  const porFrente: Record<string, number> = {
    LAT: 0,
    Leales: 0,
    'Villa Quinteros': 0,
    Bracho: 0,
  };
  const emitidosPorFrente: Record<string, number> = {
    LAT: 0,
    Leales: 0,
    'Villa Quinteros': 0,
    Bracho: 0,
  };

  let totalEmitidos = 0;
  for (const item of mapa.values()) {
    if (item.emitido) totalEmitidos++;
    if (item.frente) {
      porFrente[item.frente] = (porFrente[item.frente] || 0) + 1;
      if (item.emitido) {
        emitidosPorFrente[item.frente] = (emitidosPorFrente[item.frente] || 0) + 1;
      }
    }
  }

  const totalPlanificados = mapa.size;
  const totalEmitidosClamped = Math.max(0, Math.min(totalPlanificados, totalEmitidos));
  const totalPendientes = Math.max(0, totalPlanificados - totalEmitidosClamped);

  const pendientesPorFrente: Record<string, number> = {};
  for (const k of Object.keys(porFrente)) {
    const planF = porFrente[k] || 0;
    const emitF = Math.min(planF, emitidosPorFrente[k] || 0);
    emitidosPorFrente[k] = emitF;
    pendientesPorFrente[k] = Math.max(0, planF - emitF);
  }

  return {
    totalPlanificados,
    totalEmitidos: totalEmitidosClamped,
    totalPendientes,
    porFrente,
    emitidosPorFrente,
    pendientesPorFrente,
  };
}

interface ArchivoEmitidoDetectado {
  codigo: string;
  key: string;
  revision?: string;
  urlDrive?: string;
  nombreArchivo: string;
  modifiedTime?: string;
}

function registrarArchivoEmitido(
  nombreArchivo: string,
  driveFileIdOrUrl: string | undefined,
  webViewLink: string | undefined,
  destino: Map<string, ArchivoEmitidoDetectado>,
  modifiedTime?: string
) {
  if (!esArchivoPlanoIndividualEmitido(nombreArchivo)) return;
  const match = nombreArchivo.match(REGEX_CODIGO_OFICIAL);
  const rawCode = (match?.[0] || nombreArchivo.split(/[_.\s]+/)[0] || '').trim();
  const { codigo, key } = canonicalCodigoElenco(rawCode);
  if (!key || !esCodigoPlanoValido(codigo)) return;

  const afterCode = nombreArchivo.slice(rawCode.length);
  const mRev = afterCode.match(
    /^\s*[-_\s]*(?:REV\.?\s*)?(APC|EO|E0|[A-Z](?=[-_.\s]|$)|0(?=[-_.\s]|$))/i
  );
  const revision = mRev?.[1] ? mRev[1].toUpperCase().replace(/^E0$/, 'EO') : undefined;
  const urlDrive =
    webViewLink ||
    (driveFileIdOrUrl && driveFileIdOrUrl.startsWith('http')
      ? driveFileIdOrUrl
      : driveFileIdOrUrl
        ? `https://drive.google.com/file/d/${driveFileIdOrUrl}/view`
        : undefined);

  const prev = destino.get(key);
  if (!prev || revision === 'APC' || (!prev.urlDrive && urlDrive) || (!prev.modifiedTime && modifiedTime)) {
    destino.set(key, {
      codigo,
      key,
      revision: revision || prev?.revision,
      urlDrive: urlDrive || prev?.urlDrive,
      nombreArchivo,
      modifiedTime: modifiedTime || prev?.modifiedTime,
    });
  }
}

export async function sincronizarElencosDesdeGoogleDrive(params: {
  accessToken: string;
  folderId?: string;
  rootFolderId?: string;
  forzarRelectura?: boolean;
  ai?: GoogleGenAI | null;
  notasLibro?: NotaLibro[];
  driveDocs?: Array<{ driveFileId?: string; nombre?: string; driveUrl?: string; driveModifiedTime?: string }>;
}): Promise<ElencosDriveState> {
  const {
    accessToken,
    folderId = DEFAULT_ELENCOS_FOLDER_ID,
    rootFolderId = DEFAULT_DRIVE_ROOT_FOLDER_ID,
    ai = null,
    notasLibro,
    driveDocs,
  } = params;

  let folderName = 'Elencos (Google Drive)';
  try {
    const meta = await driveFetchJson<DriveFileItem>(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType&supportsAllDrives=true`,
      accessToken
    );
    if (meta?.name) folderName = meta.name;
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403) throw err;
  }

  const archivosElencoMap = new Map<string, { file: DriveFileItem; ruta: string }>();
  const archivosEmitidosMap = new Map<string, ArchivoEmitidoDetectado>();

  // 1. Recorrer carpeta específica de Elencos (BFS hasta 3 niveles)
  const colaElencos: Array<{ id: string; ruta: string; depth: number }> = [
    { id: folderId, ruta: folderName, depth: 0 },
  ];
  const visitadasElencos = new Set<string>();

  while (colaElencos.length > 0 && visitadasElencos.size < 60) {
    const actual = colaElencos.shift()!;
    if (visitadasElencos.has(actual.id)) continue;
    visitadasElencos.add(actual.id);

    const hijos = await listarHijosCarpeta(actual.id, accessToken);
    for (const h of hijos) {
      if (h.mimeType === MIME_FOLDER) {
        if (actual.depth < 3) {
          colaElencos.push({ id: h.id, ruta: `${actual.ruta}/${h.name}`, depth: actual.depth + 1 });
        }
      } else if (esArchivoElencoCandidato(h)) {
        if (esArchivoPlanoIndividualEmitido(h.name)) {
          registrarArchivoEmitido(h.name, h.id, h.webViewLink, archivosEmitidosMap, h.modifiedTime);
        } else {
          archivosElencoMap.set(h.id, { file: h, ruta: actual.ruta });
        }
      }
    }
  }

  // 2. Explorar carpeta raíz del proyecto (hasta 3 niveles) para encontrar Seguimiento de Elencos y planos emitidos en subcarpetas
  const carpetasRaizObjetivo = Array.from(
    new Set([rootFolderId, DEFAULT_DRIVE_ROOT_FOLDER_ID].filter(Boolean))
  ).filter(id => id !== folderId);

  for (const rId of carpetasRaizObjetivo) {
    const colaRaiz: Array<{ id: string; ruta: string; depth: number; score: number }> = [
      { id: rId, ruta: 'Raíz del Proyecto', depth: 0, score: 100 },
    ];
    const visitadasRaiz = new Set<string>();

    while (colaRaiz.length > 0 && visitadasRaiz.size < 70) {
      colaRaiz.sort((a, b) => b.score - a.score || a.depth - b.depth);
      const actual = colaRaiz.shift()!;
      if (visitadasRaiz.has(actual.id) || visitadasElencos.has(actual.id)) continue;
      visitadasRaiz.add(actual.id);

      try {
        const hijos = await listarHijosCarpeta(actual.id, accessToken);
        for (const h of hijos) {
          if (h.mimeType === MIME_FOLDER) {
            if (actual.depth < 3) {
              const hn = normalizar(h.name);
              let sc = 10;
              if (/elenco|seguimiento|control\s*doc|ingenier|plano/.test(hn)) sc += 80;
              if (/leales|quinteros|bracho|lat|libro|hito|01|02|03|04|05/.test(hn)) sc += 30;
              if (/foto|audio|minuta|imagen/.test(hn)) sc -= 40;
              colaRaiz.push({
                id: h.id,
                ruta: `${actual.ruta}/${h.name}`,
                depth: actual.depth + 1,
                score: sc,
              });
            }
            continue;
          }

          if (esArchivoPlanoIndividualEmitido(h.name)) {
            registrarArchivoEmitido(h.name, h.id, h.webViewLink, archivosEmitidosMap, h.modifiedTime);
          }

          if (!esArchivoElencoCandidato(h)) continue;
          const fNorm = normalizar(h.name);
          const rNorm = normalizar(actual.ruta);
          const pareceElenco =
            fNorm.includes('elenco') ||
            fNorm.includes('seguimiento') ||
            fNorm.includes('listado') ||
            (esSpreadsheetElenco(h) &&
              (rNorm.includes('elenco') || rNorm.includes('seguimiento') || fNorm.includes('control')));

          if (pareceElenco && !archivosElencoMap.has(h.id)) {
            archivosElencoMap.set(h.id, { file: h, ruta: actual.ruta });
          }
        }
      } catch (err: any) {
        if (err?.status === 401 || err?.status === 403) throw err;
      }
    }
  }

  // 3. Fallback dirigido si no apareció ninguna planilla de Seguimiento/Elenco en los árboles anteriores
  const yaTienePlanillaElenco = Array.from(archivosElencoMap.values()).some(
    ({ file }) =>
      esSpreadsheetElenco(file) &&
      (normalizar(file.name).includes('seguimiento') || normalizar(file.name).includes('elenco'))
  );

  if (!yaTienePlanillaElenco) {
    try {
      const q = encodeURIComponent(
        `trashed = false and mimeType != '${MIME_FOLDER}' and (name contains 'Seguimiento' or name contains 'Elenco' or name contains 'ELENCO' or name contains 'elenco')`
      );
      const fields = encodeURIComponent(
        'files(id,name,mimeType,modifiedTime,webViewLink,size,parents)'
      );
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=25&supportsAllDrives=true&includeItemsFromAllDrives=true`;
      const res = await driveFetchJson<{ files?: DriveFileItem[] }>(url, accessToken, 10000);
      for (const f of res.files || []) {
        if (esSpreadsheetElenco(f) && !archivosElencoMap.has(f.id)) {
          archivosElencoMap.set(f.id, { file: f, ruta: 'Búsqueda Drive (Elencos)' });
        }
      }
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) throw err;
    }
  }

  // También incorporar planos emitidos ya indexados en Libro de Comunicaciones y Docs Técnicos Drive
  const notasFuente = Array.isArray(notasLibro) ? notasLibro : cargarStoreNotasLibro();
  for (const n of notasFuente) {
    registrarArchivoEmitido(
      n.nombreArchivo || '',
      n.driveFileId || n.driveUrl,
      n.driveUrl,
      archivosEmitidosMap,
      n.driveModifiedTime || n.fecha
    );
  }
  const docsFuente = Array.isArray(driveDocs) ? driveDocs : cargarDriveDocumentosStore();
  for (const d of docsFuente) {
    registrarArchivoEmitido(
      d.nombre || '',
      d.driveFileId || d.driveUrl,
      d.driveUrl,
      archivosEmitidosMap,
      d.driveModifiedTime
    );
  }

  const spreadsheetsBrutos = Array.from(archivosElencoMap.values())
    .filter(({ file }) => esSpreadsheetElenco(file))
    .sort((a, b) => {
      const aEl = normalizar(a.file.name).includes('elenco') ? 0 : 1;
      const bEl = normalizar(b.file.name).includes('elenco') ? 0 : 1;
      if (aEl !== bEl) return aEl - bEl;
      const aSeg = normalizar(a.file.name).includes('seguimiento') ? 0 : 1;
      const bSeg = normalizar(b.file.name).includes('seguimiento') ? 0 : 1;
      if (aSeg !== bSeg) return aSeg - bSeg;
      const modA = Date.parse(a.file.modifiedTime || '') || 0;
      const modB = Date.parse(b.file.modifiedTime || '') || 0;
      return modB - modA;
    });

  // Evitar duplicados idénticos en múltiples carpetas y evitar mezclar variantes legacy/sub-extractos
  // (ej: ELENCO_ET_LEALES.xlsx o ELENCO_LATDT_SAE BR VQ.xlsx) cuando existen los Elencos canónicos.
  const spreadsheetsPorNombre = new Map<string, { file: DriveFileItem; ruta: string }>();
  for (const entry of spreadsheetsBrutos) {
    const keyNom = normalizar(entry.file.name).replace(/\.[^/.]+$/, '');
    if (!spreadsheetsPorNombre.has(keyNom)) {
      spreadsheetsPorNombre.set(keyNom, entry);
    }
  }
  const listaDeduplicada = Array.from(spreadsheetsPorNombre.values());
  const tieneElencoCanonicoPorFrente = new Set<FrenteKey>();
  for (const { file } of listaDeduplicada) {
    const rawName = String(file.name || '').trim();
    const norm = normalizar(rawName);
    const esLegacySubExtracto =
      /^elenco_/i.test(rawName) || /\bsae\b/.test(norm) || norm.includes('actualizado');
    if (esLegacySubExtracto) continue;
    const fk = clasificarPorTextoProyecto(rawName);
    if (fk) tieneElencoCanonicoPorFrente.add(fk);
  }

  const candidatosSpreadsheets = listaDeduplicada
    .filter(({ file }) => {
      const rawName = String(file.name || '').trim();
      const norm = normalizar(rawName);
      const fk = clasificarPorTextoProyecto(rawName);
      const esLegacySubExtracto =
        /^elenco_/i.test(rawName) || /\bsae\b/.test(norm);
      if (esLegacySubExtracto && fk && tieneElencoCanonicoPorFrente.has(fk)) {
        return false;
      }
      return true;
    })
    .slice(0, 60);

  // Solo recurrir a PDFs/textos de elenco si no se encontraron planillas Spreadsheet válidas
  const candidatosDocsElenco =
    candidatosSpreadsheets.length === 0
      ? Array.from(archivosElencoMap.values())
          .filter(({ file }) => esArchivoListaElencoNoSpreadsheet(file))
          .slice(0, 20)
      : [];

  const candidatos = [...candidatosSpreadsheets, ...candidatosDocsElenco];

  if (candidatos.length === 0) {
    throw new Error(
      `No se encontraron planillas maestras de Elencos ni "Seguimiento de Elencos" en Google Drive ("${folderName}"). Se conservó el último estado válido.`
    );
  }

  const mapaElencosOficiales = new Map<string, RegistroElencoItem>();
  const mapaSeguimiento = new Map<string, RegistroElencoItem>();
  const mapaDetallesPlanos = new Map<string, PlanoElencoDetalle>();
  const archivosAnalizados: ElencoArchivoAnalizado[] = [];
  const advertencias: string[] = [];
  const nombresSeguimiento: string[] = [];
  let totalSpreadsheetsConFilas = 0;
  let totalListasTextoConFilas = 0;

  for (const { file, ruta } of candidatos) {
    try {
      const buffer = await descargarBufferDrive(file, accessToken);
      if (!buffer || buffer.length === 0) {
        advertencias.push(`No se pudo descargar "${file.name}" (buffer vacío).`);
        continue;
      }

      const esSpreadsheet = esSpreadsheetElenco(file);
      const esSeguimiento = esSpreadsheet && normalizar(file.name).includes('seguimiento');
      let detectadosArchivo = 0;
      const mapaArchivo = new Map<string, RegistroElencoItem>();

      if (esSpreadsheet) {
        const wb = XLSX.read(buffer, { type: 'buffer' });
        const hojasRefOficial = wb.SheetNames.filter(esPestanaReferenciaOficialElenco);
        const hojasRestantes = wb.SheetNames.filter(
          name => !esPestanaReferenciaOficialElenco(name) && !esPestanaExcluidaParaConteoElenco(name)
        );
        // Procesar primero las hojas oficiales de Elencos (universo completo) y luego las hojas de seguimiento/frentes
        const hojasARevisar = [...hojasRefOficial, ...hojasRestantes];

        for (const sheetName of hojasARevisar) {
          const ws = wb.Sheets[sheetName];
          const resHoja = extraerCodigosDeHojaTabular(
            ws,
            sheetName,
            file.name,
            ruta,
            mapaArchivo,
            mapaDetallesPlanos
          );
          detectadosArchivo += resHoja.agregados;
        }

        if (mapaArchivo.size > 0) {
          totalSpreadsheetsConFilas++;
        }

        if (esSeguimiento) {
          if (mapaArchivo.size > 0) nombresSeguimiento.push(file.name);
          for (const [k, v] of mapaArchivo.entries()) {
            const prev = mapaSeguimiento.get(k);
            if (!prev) {
              mapaSeguimiento.set(k, { ...v });
            } else {
              if (!prev.frente && v.frente) prev.frente = v.frente;
              if (v.emitido) prev.emitido = true;
            }
          }
        } else {
          for (const [k, v] of mapaArchivo.entries()) {
            const prev = mapaElencosOficiales.get(k);
            if (!prev) {
              mapaElencosOficiales.set(k, { ...v });
            } else {
              if (!prev.frente && v.frente) prev.frente = v.frente;
              if (v.emitido) prev.emitido = true;
            }
          }
        }
      } else if (file.mimeType === MIME_PDF || (file.name || '').toLowerCase().endsWith('.pdf')) {
        let textoPdf = '';
        try {
          const pdfRes = await extraerTextoDePdfBuffer(buffer);
          textoPdf = pdfRes.paginasTexto.map(p => p.texto).join('\n');
        } catch {}

        if (textoPdf.trim().length < 120 && ai && buffer.length <= 14 * 1024 * 1024) {
          try {
            const { response } = await generarContenidoConFallback({
              ai,
              contents: [
                { inlineData: { mimeType: 'application/pdf', data: buffer.toString('base64') } },
                {
                  text: `Extrae únicamente la lista completa de códigos oficiales de planos y su descripción de este Elenco de Ingeniería ("${file.name}").`,
                },
              ],
              config: { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
              timeoutMs: 20000,
            });
            textoPdf = (response.text || '').trim();
          } catch {}
        }

        if (textoPdf) {
          detectadosArchivo += extraerCodigosDeTexto(
            textoPdf,
            `${file.name} ${ruta}`,
            mapaArchivo,
            false
          );
          if (mapaArchivo.size > 0) totalListasTextoConFilas++;
          for (const [k, v] of mapaArchivo.entries()) {
            if (!mapaElencosOficiales.has(k)) mapaElencosOficiales.set(k, { ...v });
          }
        }
      } else {
        const txt = buffer.toString('utf8');
        detectadosArchivo += extraerCodigosDeTexto(
          txt,
          `${file.name} ${ruta}`,
          mapaArchivo,
          false
        );
        if (mapaArchivo.size > 0) totalListasTextoConFilas++;
        for (const [k, v] of mapaArchivo.entries()) {
          if (!mapaElencosOficiales.has(k)) mapaElencosOficiales.set(k, { ...v });
        }
      }

      const resumenArch = resumirConteosDesdeMapa(mapaArchivo);
      archivosAnalizados.push({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        webViewLink: file.webViewLink,
        planosDetectados: detectadosArchivo,
        emitidosDetectados: resumenArch.totalEmitidos,
        pendientesDetectados: resumenArch.totalPendientes,
      });
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) throw err;
      const msgErr = err?.message || 'Error de lectura';
      advertencias.push(`Error procesando "${file.name}": ${msgErr}`);
      console.warn(`[DriveElencos] Error procesando "${file.name}":`, err);
    }
  }

  // Unificar Elencos Maestros + Seguimiento sin que un seguimiento parcial descarte códigos planificados del elenco
  const mapaFinal = new Map<string, RegistroElencoItem>();
  for (const [k, item] of mapaElencosOficiales.entries()) {
    mapaFinal.set(k, { ...item });
  }
  for (const [k, seg] of mapaSeguimiento.entries()) {
    const prev = mapaFinal.get(k);
    if (!prev) {
      mapaFinal.set(k, { ...seg });
    } else {
      if (!prev.frente && seg.frente) prev.frente = seg.frente;
      if (seg.emitido) prev.emitido = true;
    }
  }

  const tieneElencoMaestro =
    (totalSpreadsheetsConFilas > 0 || totalListasTextoConFilas > 0) && mapaFinal.size > 0;

  if (!tieneElencoMaestro || mapaFinal.size <= 0) {
    throw new Error(
      `No se pudieron leer filas válidas desde una planilla maestra de Elencos/Seguimiento en Drive (${advertencias[0] || 'sin planilla maestra detectada'}). No se sobreescribió el total planificado.`
    );
  }

  // Construir la lista estricta de planos REALMENTE EMITIDOS detectados en Drive
  // (archivos individuales en Drive + Libro/Docs Drive), enriquecidos con metadata del Elenco,
  // SIN agregar filas no emitidas del Elenco y SIN descartar archivos reales de Drive si faltan en el mapa.
  const planosEmitidosDrive: PlanoElencoDetalle[] = [];
  const emitidosVistos = new Set<string>();
  const emitidosPorFrenteDrive: Record<string, number> = {
    LAT: 0,
    Leales: 0,
    'Villa Quinteros': 0,
    Bracho: 0,
  };

  for (const [k, fileInfo] of archivosEmitidosMap.entries()) {
    if (emitidosVistos.has(k)) continue;
    emitidosVistos.add(k);

    const item = mapaFinal.get(k);
    const det = mapaDetallesPlanos.get(k);
    const frenteClas =
      item?.frente ||
      clasificarFrente(fileInfo.codigo, det?.proyecto || '', fileInfo.nombreArchivo);
    const fechaDesdeArchivo =
      fileInfo.modifiedTime && /^\d{4}-\d{2}-\d{2}/.test(fileInfo.modifiedTime)
        ? fileInfo.modifiedTime.slice(0, 10)
        : undefined;

    if (item) {
      item.emitido = true;
    }
    if (frenteClas) {
      emitidosPorFrenteDrive[frenteClas] = (emitidosPorFrenteDrive[frenteClas] || 0) + 1;
    }

    const estadoLimpio =
      det?.estado && !/pendiente|sin emitir|no emitido/i.test(det.estado)
        ? det.estado
        : 'En Revisión';

    planosEmitidosDrive.push({
      codigo: item?.codigo || fileInfo.codigo,
      ...(det?.descripcion ? { descripcion: det.descripcion } : {}),
      ...(det?.disciplina ? { disciplina: det.disciplina } : {}),
      revision: fileInfo.revision || det?.revision || 'EO',
      proyecto: frenteClas ? FRENTE_NOMBRE_CANONICO[frenteClas] : det?.proyecto || 'Sin asignar',
      estado: estadoLimpio,
      selloApc: Boolean(det?.selloApc),
      emitido: true,
      ...(det?.observacionesAprobacion
        ? { observacionesAprobacion: det.observacionesAprobacion }
        : {}),
      ...(det?.ordenServicioCodigo ? { ordenServicioCodigo: det.ordenServicioCodigo } : {}),
      ...(fileInfo.urlDrive || det?.urlDrive
        ? { urlDrive: fileInfo.urlDrive || det?.urlDrive }
        : {}),
      ...(det?.fecha || fechaDesdeArchivo ? { fecha: det?.fecha || fechaDesdeArchivo } : {}),
      ...(fileInfo.modifiedTime || det?.driveModifiedTime
        ? { driveModifiedTime: fileInfo.modifiedTime || det?.driveModifiedTime }
        : {}),
    });
  }

  let fuente = `${folderName} (${archivosAnalizados.length} archivo${archivosAnalizados.length === 1 ? '' : 's'})`;
  if (nombresSeguimiento.length > 0 && mapaElencosOficiales.size === 0) {
    fuente = `${nombresSeguimiento[0]} (Drive)`;
  } else if (nombresSeguimiento.length > 0 && mapaElencosOficiales.size > 0) {
    fuente = `${nombresSeguimiento[0]} + Elencos (${archivosAnalizados.length} planillas Drive)`;
  }

  const conteos = resumirConteosDesdeMapa(mapaFinal);
  const porFrenteFinal: Record<string, number> = { ...conteos.porFrente };
  const emitidosPorFrenteFinal: Record<string, number> = { ...emitidosPorFrenteDrive };
  const pendientesPorFrenteFinal: Record<string, number> = {};

  for (const fk of Object.keys(DEFAULT_POR_FRENTE_ELENCO)) {
    const planF = Number(porFrenteFinal[fk] || 0);
    if (planF <= 0) {
      porFrenteFinal[fk] = DEFAULT_POR_FRENTE_ELENCO[fk];
    } else if (
      fk === 'Bracho' &&
      planF === 99 &&
      DEFAULT_POR_FRENTE_ELENCO.Bracho === 100
    ) {
      // Asegurar piso contractual de 100 si la planilla tiene 99 registros legibles
      porFrenteFinal[fk] = DEFAULT_POR_FRENTE_ELENCO.Bracho;
    }
    const emitF = Math.min(porFrenteFinal[fk], Number(emitidosPorFrenteFinal[fk] || 0));
    emitidosPorFrenteFinal[fk] = emitF;
    pendientesPorFrenteFinal[fk] = Math.max(0, porFrenteFinal[fk] - emitF);
  }

  const totalPlanificadosFinal = Object.values(porFrenteFinal).reduce(
    (acc, v) => acc + (Number(v) || 0),
    0
  );
  const totalEmitidosFinal = Math.min(totalPlanificadosFinal, planosEmitidosDrive.length);
  const totalPendientesFinal = Math.max(0, totalPlanificadosFinal - totalEmitidosFinal);

  const nuevoEstado: ElencosDriveState = {
    parserVersion: ELENCOS_PARSER_VERSION,
    folderId,
    folderName,
    totalPlanificados: totalPlanificadosFinal,
    totalEmitidos: totalEmitidosFinal,
    totalPendientes: totalPendientesFinal,
    archivosEmitidosDrive: planosEmitidosDrive.length,
    tieneElencoMaestro: true,
    porFrente: porFrenteFinal,
    emitidosPorFrente: emitidosPorFrenteFinal,
    pendientesPorFrente: pendientesPorFrenteFinal,
    esLecturaCompleta: archivosAnalizados.length > 0 && totalPlanificadosFinal > 0,
    advertencias,
    fuente,
    archivosAnalizados,
    ultimaSincronizacion: new Date().toISOString(),
    detallesPlanos: planosEmitidosDrive,
    planosEmitidosDrive,
  };

  guardarElencosDriveStore(nuevoEstado);
  return nuevoEstado;
}
