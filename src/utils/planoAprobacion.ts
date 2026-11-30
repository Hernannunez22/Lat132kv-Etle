import type {
  CategoriaEquipamiento,
  EquipamientoAprobadoItem,
  EstadoAprobacionPlano,
  NotaLibro,
  Plano,
} from '../types';
import {
  PLANIFICADOS_POR_FRENTE_CONTRATO,
  TOTAL_PLANIFICADOS_CONTRATO_GLOBAL,
} from '../data/initialData';

export interface ArchivoPlanoDriveIndex {
  codigoNorm: string;
  revision: string;
  driveFileId: string;
  driveUrl: string;
  nombreArchivo: string;
}

export interface EvaluacionAprobacionPlano {
  estado: EstadoAprobacionPlano;
  esEmitido: boolean;
  esPendienteEmision: boolean;
  esAprobadoDirecto: boolean;
  esAprobadoConObs: boolean;
  esAprobadoOCondicional: boolean;
  notasVinculadas: NotaLibro[];
  ordenesServicio: NotaLibro[];
  ordenServicioAprobacion: NotaLibro | null;
  ordenServicioCodigo: string | null;
  observacionTexto: string | null;
  revisionAprobada?: string | null;
  calificacionEnNota?: string | null;
  notaOriginante?: NotaLibro | null;
  notaOriginanteCodigo?: string | null;
  archivoPlanoDrive?: ArchivoPlanoDriveIndex | null;
  archivosPlanoDrive?: ArchivoPlanoDriveIndex[];
}

export interface CalificacionDocumentoOS {
  codigo: string;
  codigoNorm: string;
  revision: string;
  descripcion: string;
  calificacionRaw: string;
  estado: EstadoAprobacionPlano;
}

export function normalizarTextoPlano(txt: string): string {
  return String(txt || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function normalizarCodigoKey(codigo: string): string {
  return String(codigo || '')
    .toUpperCase()
    .replace(/_/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

export function baseCodigoPlano(codigo: string): string {
  const clean = normalizarCodigoKey(codigo);
  return (
    clean
      .replace(/(?<=\d{2,})[-_\s]+(?:REV\.?|R)[-_\s.]*(?:EO|E0|APC|[A-Z0-9]{1,3})$/i, '')
      .replace(/(?<=\d{2,})[-_\s]+(?:EO|E0|APC|[A-Z]|0)$/i, '')
      .replace(/(?<=\d{2,})(?:EO|E0|APC|[A-Z])$/i, '')
      .trim() || clean
  );
}

export function esEstadoPendienteEmision(plano: Plano | null | undefined): boolean {
  if (!plano) return true;
  if (plano.emitido === false) return true;
  const estNorm = normalizarTextoPlano(plano.estado || '');
  if (!estNorm && !plano.selloApc && !plano.ordenServicioCodigo) {
    return true;
  }
  return /pendiente\s+de\s+emisi|sin\s+emitir|no\s+emitido|a\s+emitir|por\s+emitir|en\s+elaboracion|en\s+confeccion|en\s+diseno|sin\s+presentar|programad|planificad|anulado|cancelado/.test(
    estNorm
  );
}

export function extractDriveFileId(urlOrId?: string): string | null {
  const raw = String(urlOrId || '').trim();
  if (!raw) return null;

  const byPath = raw.match(/\/d\/([a-zA-Z0-9_-]{12,128})/);
  if (byPath?.[1]) return byPath[1];

  const byParam = raw.match(/[?&]id=([a-zA-Z0-9_-]{12,128})/);
  if (byParam?.[1]) return byParam[1];

  if (/^[a-zA-Z0-9_-]{18,128}$/.test(raw) && !raw.includes('http')) {
    return raw;
  }

  return null;
}

export function buildDrivePreviewUrl(urlOrId?: string): string | null {
  const fileId = extractDriveFileId(urlOrId);
  return fileId ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview` : null;
}

export function buildDriveViewUrl(urlOrId?: string): string | null {
  const fileId = extractDriveFileId(urlOrId);
  return fileId ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view` : null;
}

const esOrdenServicioCache = new WeakMap<NotaLibro, boolean>();
const esArchivoPlanoCache = new WeakMap<NotaLibro, boolean>();
const displayOsCache = new WeakMap<NotaLibro, string | null>();
const fechaDocMsCache = new WeakMap<NotaLibro, number>();
const calificacionesNotaCache = new WeakMap<NotaLibro, CalificacionDocumentoOS[]>();

export function esOrdenDeServicioNota(nota: NotaLibro): boolean {
  if (!nota) return false;
  const cached = esOrdenServicioCache.get(nota);
  if (cached !== undefined) return cached;

  const archivo = String(nota.nombreArchivo || '').trim();
  let result = false;
  if (!/\bmodelo\b/i.test(archivo) && !/^(?:ET|L-EB-VQ|T\d{4}|OP\s+\d+|PDTG|3EL2|3EX5|GT\s+S|00139100)[-_ ]/i.test(archivo)) {
    if (nota.tipoNota === 'Orden de Servicio') {
      result = true;
    } else {
      const rutaNorm = normalizarTextoPlano(nota.driveRuta || '');
      if (rutaNorm.includes('ordenes de servicio') || rutaNorm.includes('orden de servicio')) {
        result = true;
      } else {
        const cod = String(nota.codigo || '').trim();
        if (/^(?:LIB[-_])?(?:Nota[-_\s]*)?OS[-_\s]/i.test(cod) || /^(?:COMTC2|Nota[-_\s]*OS|OS)[-_\s]/i.test(archivo)) {
          result = true;
        } else {
          const titNorm = normalizarTextoPlano(`${nota.titulo || ''} ${archivo}`);
          result = titNorm.includes('orden de servicio');
        }
      }
    }
  }
  esOrdenServicioCache.set(nota, result);
  return result;
}

export function obtenerCodigoDisplayOS(
  nota: NotaLibro | null | undefined,
  fallback?: string | null
): string | null {
  if (!nota) return (fallback && fallback.trim()) || null;

  let baseResolved = displayOsCache.get(nota);
  if (baseResolved === undefined) {
    const archivo = String(nota.nombreArchivo || '').trim();
    const header = String(nota.contenidoTexto || '').slice(0, 750).split(/Nota Originante/i)[0] || '';

    const headerComtc = header.match(/\b(COM(?:TC|CT)2[-_]TU1[-_]\d{3,5})\b/i);
    if (headerComtc?.[1]) {
      baseResolved = headerComtc[1].toUpperCase().replace(/_/g, '-');
    } else {
      const headerOs = header.match(/\b(OS[-_](?:UT|UTE)[-_][A-Z]+[-_]\d{3,6})\b/i);
      if (headerOs?.[1]) {
        baseResolved = headerOs[1].toUpperCase().replace(/_/g, '-');
      } else {
        const archComtc = archivo.match(/\b(COM(?:TC|CT)2[-_]TU1[-_]\d{2,5})\b/i);
        if (archComtc?.[1]) {
          baseResolved = archComtc[1].toUpperCase().replace(/_/g, '-');
        } else {
          const archOs = archivo.match(/\b(OS[-_](?:UT|UTE)[-_][A-Z]+[-_]\d{2,6})\b/i);
          if (archOs?.[1]) {
            baseResolved = archOs[1].toUpperCase().replace(/_/g, '-');
          } else {
            const cod = String(nota.codigo || '').trim();
            baseResolved = cod || null;
          }
        }
      }
    }
    displayOsCache.set(nota, baseResolved);
  }

  if (baseResolved && !/^LIB[-_]/i.test(baseResolved)) return baseResolved;
  return baseResolved || (fallback && fallback.trim()) || null;
}

const MESES_ES: Record<string, string> = {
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

function parseFechaDocumentoMs(nota: NotaLibro): number {
  const cached = fechaDocMsCache.get(nota);
  if (cached !== undefined) return cached;

  let msResult = 0;
  const header = String(nota.contenidoTexto || '').slice(0, 450);
  const mEs = normalizarTextoPlano(header).match(
    /(\d{1,2})\s+de\s+([a-z]+)\s+de\s+(\d{4})/
  );
  if (mEs) {
    const mes = MESES_ES[mEs[2]];
    if (mes) {
      const iso = `${mEs[3]}-${mes}-${mEs[1].padStart(2, '0')}T00:00:00Z`;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) msResult = ms;
    }
  }
  if (!msResult) {
    const mSlash = header.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
    if (mSlash) {
      const iso = `${mSlash[3]}-${mSlash[2].padStart(2, '0')}-${mSlash[1].padStart(2, '0')}T00:00:00Z`;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) msResult = ms;
    }
  }
  if (!msResult && nota.fecha) {
    const ms = Date.parse(`${String(nota.fecha).slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(ms)) msResult = ms;
  }
  fechaDocMsCache.set(nota, msResult);
  return msResult;
}

function compararNotasMasRecientes(a: NotaLibro, b: NotaLibro): number {
  const ma = parseFechaDocumentoMs(a);
  const mb = parseFechaDocumentoMs(b);
  if (mb !== ma) return mb - ma;

  const aOficial = normalizarTextoPlano(a.driveRuta || '').includes('ordenes de servicio (lp)') ? 1 : 0;
  const bOficial = normalizarTextoPlano(b.driveRuta || '').includes('ordenes de servicio (lp)') ? 1 : 0;
  if (bOficial !== aOficial) return bOficial - aOficial;

  const codA = obtenerCodigoDisplayOS(a) || '';
  const codB = obtenerCodigoDisplayOS(b) || '';
  return codB.localeCompare(codA);
}

export function clasificarTextoEstadoAprobacion(texto: string): EstadoAprobacionPlano | null {
  let n = normalizarTextoPlano(texto);
  if (!n) return null;

  // Normalizar variantes de PDF sin espacio ("conobservaciones") y evitar falsos positivos en "sin observaciones"
  n = n.replace(/\bcon\s*observaciones\b/g, 'con observaciones');
  const tieneSinObsExplicito = /\bsin\s+observ/.test(n);
  const sinObsLimpio = n.replace(/\bsin\s+observ\w*/g, ' ');

  if (/\bsin\s+calificaci/.test(n)) {
    return null;
  }

  const tieneAprob =
    sinObsLimpio.includes('aprob') ||
    /\bapc\b/.test(sinObsLimpio) ||
    sinObsLimpio.includes('apto para construccion') ||
    sinObsLimpio.includes('apta para construccion');

  const tieneObs =
    sinObsLimpio.includes('observ') ||
    /\bc\/\s*obs\b/.test(sinObsLimpio) ||
    /\bcon\s+obs\.?\b/.test(sinObsLimpio) ||
    sinObsLimpio.includes('con reparo') ||
    sinObsLimpio.includes('condicionad') ||
    sinObsLimpio.includes('supeditad') ||
    sinObsLimpio.includes('con comentario');

  const tieneRechazo =
    sinObsLimpio.includes('rechazad') ||
    sinObsLimpio.includes('no aprobad') ||
    sinObsLimpio.includes('desaprobad') ||
    sinObsLimpio.includes('no apto');

  if (tieneAprob && tieneObs) return 'aprobado_con_observaciones';
  if (tieneRechazo) return 'observado';
  if (tieneAprob) return 'aprobado';
  if (tieneSinObsExplicito && !tieneObs && !tieneRechazo) return 'aprobado';
  if (tieneObs) return 'observado';
  return null;
}

const CALIFICACION_FIN_RX =
  /(Aprobado\s+con\s*observaciones|Aprobado|Observado|Rechazado|Sin\s+observaciones|Sin\s+calificaci[oó]n)\s*$/i;

function parseFilaTablaCalificacion(rowText: string): CalificacionDocumentoOS | null {
  const clean = rowText.replace(/\s+/g, ' ').trim();
  const calMatch = clean.match(CALIFICACION_FIN_RX);
  if (!calMatch || calMatch.index === undefined) return null;

  const calificacionRaw = calMatch[1].trim();
  const resto = clean.slice(0, calMatch.index).trim();
  if (!resto) return null;

  const estado = clasificarTextoEstadoAprobacion(calificacionRaw) || 'en_revision';

  let codigo = '';
  let revision = 'EO';
  let descripcion = '';

  // 1) Códigos estándar de obra (ET-..., L-EB-VQ-..., T4748-...)
  const mStd = resto.match(
    /^((?:ET|L-EB-VQ)-[A-Z0-9-]+|T\d{4}-\d{2}-\d{4})\s+(EO|E0|APC|[A-Z0-9]{1,3})\s+(.+)$/i
  );
  // 2) Planos de proveedor tipo OP 7134 MCG 0001 EO ...
  const mOp = !mStd
    ? resto.match(/^(OP\s+\d+\s+[A-Z]+\s+\d+)\s+(EO|E0|APC|[A-Z0-9]{1,3})\s+(.+)$/i)
    : null;
  // 3) Documentos de fabricante separados por " - " (ej: PDTG DESCARGADOR - ..., 3EL2 ... - ..., GT S TSE AR ... - ...)
  const mDash =
    !mStd && !mOp ? resto.match(/^([A-Z0-9][A-Z0-9\s./-]{2,30}?)\s+-\s+(.+)$/i) : null;

  if (mStd) {
    codigo = mStd[1].trim();
    revision = mStd[2].trim().toUpperCase().replace(/^E0$/, 'EO');
    descripcion = mStd[3].trim();
  } else if (mOp) {
    codigo = mOp[1].replace(/\s+/g, ' ').trim();
    revision = mOp[2].trim().toUpperCase().replace(/^E0$/, 'EO');
    descripcion = mOp[3].trim();
  } else if (mDash) {
    codigo = mDash[1].replace(/\s+/g, ' ').trim();
    revision = 'EO';
    descripcion = mDash[2].trim();
  } else {
    return null;
  }

  return {
    codigo,
    codigoNorm: normalizarCodigoKey(codigo),
    revision,
    descripcion,
    calificacionRaw,
    estado,
  };
}

export function extraerCalificacionesDeNota(nota: NotaLibro): CalificacionDocumentoOS[] {
  if (!nota) return [];
  const cached = calificacionesNotaCache.get(nota);
  if (cached) return cached;

  const texto = String(nota?.contenidoTexto || '');
  if (!texto) {
    calificacionesNotaCache.set(nota, []);
    return [];
  }

  const resultados: CalificacionDocumentoOS[] = [];
  const lineas = texto
    .split(/\r?\n/)
    .map(l => l.replace(/\[P[áa]gina\s*\d+\]/gi, '').trim())
    .filter(Boolean);

  // 1) Tabla formal: DOCUMENTO REV DESCRIPCION CALIFICACION
  const idxHeader = lineas.findIndex(l =>
    /^DOCUMENTO\s+REV\s+DESCRIPCI[ÓO]N\s+CALIFICACI[ÓO]N/i.test(normalizarTextoPlano(l).toUpperCase()) ||
    /DOCUMENTO\s+REV\s+DESCRIPCION\s+CALIFICACION/i.test(normalizarTextoPlano(l))
  );

  if (idxHeader >= 0) {
    let buffer = '';
    for (let i = idxHeader + 1; i < lineas.length; i++) {
      const l = lineas[i];
      const lNorm = normalizarTextoPlano(l);
      const pendingAprobadoCon = /\baprobado\s+con$/i.test(buffer);

      if (
        !pendingAprobadoCon &&
        (/^observaciones(?:\s+generales)?\s*:?$/i.test(lNorm) ||
          /^documentos?\s+[a-z0-9]/i.test(lNorm) ||
          lNorm.startsWith('sin otro particular') ||
          lNorm.startsWith('ing. '))
      ) {
        break;
      }

      if (buffer) {
        buffer = `${buffer} ${l}`.replace(/\s+/g, ' ').trim();
      } else {
        buffer = l;
      }

      const endsWithPartialCon = /\baprobado\s+con$/i.test(buffer);
      if (!endsWithPartialCon && CALIFICACION_FIN_RX.test(buffer)) {
        const parsed = parseFilaTablaCalificacion(buffer);
        if (parsed) resultados.push(parsed);
        buffer = '';
      }
    }
  }

  // 2) Aprobaciones narrativas explícitas (ej. COMTC2-TU1-0014: "aprueba ... según plano ET-VQ-OC-PL-515 Rev. EO ...")
  const textCollapsed = texto.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ');
  const rxNarr =
    /aprueba[^.]{0,120}?plano\s+((?:ET|L-EB-VQ)-[A-Z0-9-]+)(?:\s+Rev\.?\s*([A-Z0-9]+))?(?:\s*[“"]([^”"]+)[”"])?/gi;
  let mNarr: RegExpExecArray | null;
  while ((mNarr = rxNarr.exec(textCollapsed)) !== null) {
    const codigo = mNarr[1].trim();
    const codigoNorm = normalizarCodigoKey(codigo);
    if (!resultados.some(r => r.codigoNorm === codigoNorm)) {
      resultados.push({
        codigo,
        codigoNorm,
        revision: (mNarr[2] || 'EO').toUpperCase(),
        descripcion: (mNarr[3] || `Plano aprobado mediante ${obtenerCodigoDisplayOS(nota) || nota.codigo}`).trim(),
        calificacionRaw: 'Aprobado',
        estado: 'aprobado',
      });
    }
  }

  calificacionesNotaCache.set(nota, resultados);
  return resultados;
}

function containsCode(corpusUpper: string, codigoPlano: string): boolean {
  const cod = normalizarCodigoKey(codigoPlano);
  if (!cod || cod.length < 4) return false;
  const escCod = cod.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(`(^|[^A-Z0-9])${escCod}([^A-Z0-9]|$)`);
  if (rx.test(corpusUpper)) return true;

  const base = baseCodigoPlano(cod);
  if (base && base !== cod && base.length >= 6) {
    const escBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rxBase = new RegExp(`(^|[^A-Z0-9])${escBase}([^A-Z0-9]|$)`);
    if (rxBase.test(corpusUpper)) return true;
  }
  return false;
}

function extraerSeccionObservacionesDocumento(
  nota: NotaLibro,
  codigoPlano: string,
  descripcionPlano?: string
): string | null {
  const texto = String(nota?.contenidoTexto || '');
  if (!texto) return null;

  const lineas = texto
    .split(/\r?\n/)
    .map(l => l.replace(/\[P[áa]gina\s*\d+\]/gi, '').trim())
    .filter(Boolean);

  interface SeccionDoc {
    header: string;
    bullets: string[];
  }

  const secciones: SeccionDoc[] = [];
  const obsGenerales: string[] = [];
  let inObsGenerales = false;
  let current: SeccionDoc | null = null;
  let expectingHeaderCont = false;

  for (const l of lineas) {
    const lNorm = normalizarTextoPlano(l);
    if (lNorm.startsWith('sin otro particular')) {
      break;
    }

    if (/^observaciones\s+generales\s*:?$/i.test(lNorm) || /^observaciones\s*:?$/i.test(lNorm)) {
      inObsGenerales = true;
      current = null;
      expectingHeaderCont = false;
      continue;
    }

    if (/^documentos?\s+[a-z0-9]/i.test(lNorm)) {
      inObsGenerales = false;
      current = { header: l, bullets: [] };
      secciones.push(current);
      expectingHeaderCont = !l.includes('•');
      continue;
    }

    if (current) {
      const esInicioBullet = l.startsWith('•') || /^o\s+/.test(l);
      const esInicioProsa =
        /^(?:se |la |el |los |las |para |deber[aá]|tener |enviar |indicar |agregar |verificar |completar |presentar |su aprobaci[oó]n)/i.test(
          lNorm
        );

      if (expectingHeaderCont && !esInicioBullet && !esInicioProsa) {
        current.header = `${current.header} ${l}`.trim();
      } else {
        expectingHeaderCont = false;
        if (esInicioBullet) {
          current.bullets.push(l.replace(/^[•o]\s*/, '').trim());
        } else if (current.bullets.length > 0) {
          // Continuación de línea partida del bullet anterior
          const lastIdx = current.bullets.length - 1;
          current.bullets[lastIdx] = `${current.bullets[lastIdx]} ${l}`.replace(/\s+/g, ' ').trim();
        } else {
          current.bullets.push(l);
        }
      }
    } else if (inObsGenerales) {
      if (l.startsWith('•')) {
        obsGenerales.push(l.replace(/^•\s*/, '').trim());
      } else if (obsGenerales.length > 0) {
        const lastIdx = obsGenerales.length - 1;
        obsGenerales[lastIdx] = `${obsGenerales[lastIdx]} ${l}`.replace(/\s+/g, ' ').trim();
      } else {
        obsGenerales.push(l);
      }
    }
  }

  const matching = secciones.filter(s =>
    containsCode(normalizarCodigoKey(s.header), codigoPlano) && s.bullets.length > 0
  );

  if (matching.length > 0) {
    // Si una misma OS tiene un encabezado duplicado por error de tipeo (ej. COMTC2-TU1-012 repite L-EB-VQ-OC-PL-001 sobre Resistividad), priorizar la que coincide con la descripción
    if (matching.length > 1 && descripcionPlano) {
      const descKeywords = normalizarTextoPlano(descripcionPlano)
        .split(/\s+/)
        .filter(w => w.length >= 5);
      const mejor = matching.find(s => {
        const hNorm = normalizarTextoPlano(s.header);
        return descKeywords.some(kw => hNorm.includes(kw));
      });
      if (mejor) {
        return mejor.bullets.join(' · ').slice(0, 600);
      }
    }
    return matching[0].bullets.join(' · ').slice(0, 600);
  }

  if (obsGenerales.length > 0) {
    return obsGenerales.slice(0, 3).join(' · ').slice(0, 400);
  }

  return null;
}

export function extraerFragmentosPlanoDeNota(nota: NotaLibro, codigoPlano: string): string[] {
  const cod = normalizarCodigoKey(codigoPlano);
  const base = baseCodigoPlano(cod);
  if (!cod) return [];

  const fragmentos: string[] = [];
  const vistos = new Set<string>();
  const agregar = (txt: string) => {
    const limpio = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!limpio || limpio.length < 6) return;
    const key = limpio.slice(0, 140).toLowerCase();
    if (!vistos.has(key)) {
      vistos.add(key);
      fragmentos.push(limpio);
    }
  };

  // Primero intentar extraer las observaciones específicas de la sección "Documento <CODE>"
  const secObs = extraerSeccionObservacionesDocumento(nota, cod);
  if (secObs) {
    agregar(secObs);
  }

  // Agregar fila de calificación si existe
  const califs = extraerCalificacionesDeNota(nota);
  const calMatch = califs.find(
    c => c.codigoNorm === cod || baseCodigoPlano(c.codigoNorm) === base
  );
  if (calMatch) {
    agregar(
      `${calMatch.codigo} (Rev ${calMatch.revision}) — ${calMatch.descripcion} — Calificación: ${calMatch.calificacionRaw}`
    );
  }

  const listasEstructuradas = [
    ...(Array.isArray(nota.respuestasODescargos) ? nota.respuestasODescargos : []),
    ...(Array.isArray(nota.preguntasOPuntos) ? nota.preguntasOPuntos : []),
  ];
  for (const item of listasEstructuradas) {
    const upper = normalizarCodigoKey(item);
    if (containsCode(upper, cod)) {
      agregar(item);
    }
  }

  const texto = String(nota.contenidoTexto || '');
  if (texto && fragmentos.length < 3) {
    const lineas = texto
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    for (let i = 0; i < lineas.length; i++) {
      const upper = normalizarCodigoKey(lineas[i]);
      if (containsCode(upper, cod) || (base.length >= 6 && upper.includes(base))) {
        const bloque = [lineas[i], lineas[i + 1] || '']
          .filter(Boolean)
          .join(' — ')
          .slice(0, 320);
        agregar(bloque);
        if (fragmentos.length >= 4) break;
      }
    }
  }

  if (fragmentos.length === 0 && nota.resumen) {
    const upper = normalizarCodigoKey(nota.resumen);
    if (containsCode(upper, cod)) {
      agregar(nota.resumen);
    }
  }

  return fragmentos;
}

/**
 * Determina si un registro proveniente de `notasLibro` es en realidad un archivo técnico/PDF
 * de un plano (ej. `ET-LE-OC-PL-500_A Layout...pdf`) y NO una nota u Orden de Servicio del Libro.
 */
export function esArchivoDePlanoNota(nota: NotaLibro | null | undefined): boolean {
  if (!nota) return false;
  const cached = esArchivoPlanoCache.get(nota);
  if (cached !== undefined) return cached;

  let result = false;
  if (!esOrdenDeServicioNota(nota)) {
    const archivo = String(nota.nombreArchivo || '').trim();
    const cod = String(nota.codigo || '').trim();
    if (
      !/^(?:COMTC2|COMCT2|NP|OS|Nota)[-_ ]/i.test(archivo) &&
      !/^(?:LIB[-_])?(?:COMTC2|COMCT2|NP|OS|Nota)/i.test(cod)
    ) {
      if (
        /^(?:ET|L-EB-VQ)[-_]/i.test(archivo) ||
        /^ET\s+VQ\s*-\s*Planta/i.test(archivo) ||
        /^(?:LIB[-_])?(?:ET|L-EB-VQ)[-_]/i.test(cod)
      ) {
        result = true;
      }
    }
  }
  esArchivoPlanoCache.set(nota, result);
  return result;
}

function extraerRevisionDeNombreArchivo(fileName: string, matchedCode: string): string {
  const afterCode = fileName.slice(matchedCode.length);
  const mRev = afterCode.match(
    /^\s*[-_\s]*(?:REV\.?\s*)?(APC|EO|E0|[A-Z](?=[-_.\s]|$)|0(?=[-_.\s]|$))/i
  );
  if (!mRev?.[1]) return '';
  return mRev[1].toUpperCase().replace(/^E0$/, 'EO');
}

function puntajeArchivoPlano(item: ArchivoPlanoDriveIndex, revisionPreferida?: string): number {
  let score = 0;
  const rev = (item.revision || '').toUpperCase();
  const pref = (revisionPreferida || '').toUpperCase().replace(/^E0$/, 'EO');
  const fnLower = item.nombreArchivo.toLowerCase();

  if (/no enviar|observado por ute/.test(fnLower)) {
    score -= 200;
  }
  if (pref && rev === pref) {
    score += 100;
  }
  if (rev === 'APC') score += 50;
  else if (/^[A-Z]$/.test(rev)) score += 20 + (rev.charCodeAt(0) - 64);
  else if (rev === 'EO') score += 10;
  else if (rev === '0') score += 5;

  return score;
}

export function seleccionarArchivoPlano(
  lista: ArchivoPlanoDriveIndex[] | undefined,
  revisionPreferida?: string
): ArchivoPlanoDriveIndex | null {
  if (!lista || lista.length === 0) return null;
  if (lista.length === 1) return lista[0];
  let best = lista[0];
  let bestScore = puntajeArchivoPlano(best, revisionPreferida);
  for (let i = 1; i < lista.length; i++) {
    const sc = puntajeArchivoPlano(lista[i], revisionPreferida);
    if (sc > bestScore) {
      best = lista[i];
      bestScore = sc;
    }
  }
  return best;
}

export interface DriveDocIndexable {
  driveFileId?: string;
  nombre?: string;
  driveUrl?: string;
}

const EMPTY_NOTAS_KEY: NotaLibro[] = [];
const EMPTY_DRIVE_DOCS_KEY: DriveDocIndexable[] = [];
const archivosIndexCache = new WeakMap<
  NotaLibro[],
  WeakMap<DriveDocIndexable[], Map<string, ArchivoPlanoDriveIndex[]>>
>();

export function indexarArchivosPlanosPorCodigo(
  notasLibro: NotaLibro[],
  driveDocs?: DriveDocIndexable[]
): Map<string, ArchivoPlanoDriveIndex[]> {
  const notasKey = Array.isArray(notasLibro) ? notasLibro : EMPTY_NOTAS_KEY;
  const docsKey = Array.isArray(driveDocs) && driveDocs.length > 0 ? driveDocs : EMPTY_DRIVE_DOCS_KEY;

  let byDocs = archivosIndexCache.get(notasKey);
  if (byDocs) {
    const cached = byDocs.get(docsKey);
    if (cached) return cached;
  } else {
    byDocs = new WeakMap();
    archivosIndexCache.set(notasKey, byDocs);
  }

  const index = new Map<string, ArchivoPlanoDriveIndex[]>();

  const registrar = (rawIdOrUrl: string | undefined, rawName: string | undefined, rawUrl?: string) => {
    const fileId = extractDriveFileId(rawIdOrUrl || rawUrl);
    const fileName = String(rawName || '').trim();
    if (!fileId || !fileName) return;
    if (/\b(?:no enviar|borrador|modelo)\b/i.test(fileName)) return;
    if (/^(?:COMTC2|COMCT2|OS-|Nota\s+OS|NP-|MODELO)/i.test(fileName)) return;

    const cleanName = fileName
      .replace(/\bL[\s_]+EB[\s_]+VQ\b/gi, 'L-EB-VQ')
      .replace(/\bET[\s_]+(LE|VQ|BR|EB)\b/gi, 'ET-$1');

    const mStd = cleanName.match(/^((?:ET|L-EB-VQ|LAT)-[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+-\d{2,4})/i);
    const mGen = !mStd
      ? cleanName.match(/^((?:ET|L-EB-VQ|LAT)-[A-Z0-9-]+?)(?:[-_\s]+(?:EO|E0|APC|REV))/i)
      : null;
    const rawCode = (mStd?.[1] || mGen?.[1] || '').trim();
    if (!rawCode) return;

    const codigoNorm = normalizarCodigoKey(rawCode);
    const revision = extraerRevisionDeNombreArchivo(cleanName, rawCode);
    const driveUrl = rawUrl || buildDriveViewUrl(fileId) || '';

    const lista = index.get(codigoNorm) || [];
    if (!lista.some(item => item.driveFileId === fileId)) {
      lista.push({
        codigoNorm,
        revision,
        driveFileId: fileId,
        driveUrl,
        nombreArchivo: fileName,
      });
      index.set(codigoNorm, lista);
    }
  };

  if (Array.isArray(notasLibro)) {
    for (const n of notasLibro) {
      registrar(n.driveFileId || n.driveUrl, n.nombreArchivo, n.driveUrl);
    }
  }
  if (Array.isArray(driveDocs)) {
    for (const d of driveDocs) {
      registrar(d.driveFileId || d.driveUrl, d.nombre, d.driveUrl);
    }
  }

  byDocs.set(docsKey, index);
  return index;
}

export function indexarPdfsPlanosEnNotas(
  notasLibro: NotaLibro[],
  driveDocs?: DriveDocIndexable[]
): Map<string, ArchivoPlanoDriveIndex> {
  const porCodigo = indexarArchivosPlanosPorCodigo(notasLibro, driveDocs);
  const index = new Map<string, ArchivoPlanoDriveIndex>();
  for (const [key, lista] of porCodigo.entries()) {
    const mejor = seleccionarArchivoPlano(lista);
    if (mejor) index.set(key, mejor);
  }
  return index;
}

function inferirProyectoPorCodigo(codigo: string, descripcion: string): string {
  const u = `${codigo} ${descripcion}`.toUpperCase();
  if (u.startsWith('L-EB-VQ') || u.includes('TRAZA LAT')) {
    return 'LAT El Bracho - Villa Quinteros';
  }
  if (u.startsWith('ET-LE') || u.includes('ET LEALES')) {
    return 'ET Leales';
  }
  if (u.startsWith('ET-VQ') || u.includes('ET VQ') || u.includes('VILLA QUINTEROS')) {
    return 'ET Villa Quinteros';
  }
  if (u.startsWith('ET-BR') || u.startsWith('ET-EB') || u.includes('EL BRACHO')) {
    return 'ET El Bracho';
  }
  return 'ET Leales / ET Villa Quinteros';
}

function inferirDisciplinaPorCodigo(codigo: string, descripcion: string): string {
  const u = `${codigo} ${descripcion}`.toUpperCase();
  if (u.includes('-OC-') || u.includes('PLATAFORMA') || u.includes('DESAGÜE') || u.includes('CALLE')) {
    return 'Civil';
  }
  if (
    u.includes('-OEM-') ||
    u.startsWith('OP ') ||
    u.startsWith('PDTG') ||
    u.startsWith('3EL2') ||
    u.startsWith('3EX5') ||
    u.startsWith('GT ')
  ) {
    return 'Electromecánico';
  }
  if (u.includes('-OE-')) return 'Estudios Eléctricos';
  if (u.includes('-TCYP-')) return 'Control y Protecciones';
  return 'Ingeniería';
}

/**
 * Determina si un código o fila corresponde a documentación de equipamiento principal
 * de proveedores (seccionadores, descargadores, interruptores, reactores, cajas de comando)
 * y NO a un plano de ingeniería del Elenco de obra (`ET-*`, `L-EB-VQ-*`).
 */
export function esDocumentoEquipamiento(
  codigo: string,
  descripcion?: string,
  nota?: NotaLibro | null
): boolean {
  const codNorm = normalizarCodigoKey(codigo);
  if (!codNorm) return false;

  // Todo plano del Elenco oficial de obra pertenece estrictamente a Planos
  if (/^(?:ET|L-EB-VQ)-/i.test(codNorm)) {
    return false;
  }

  // Patrones conocidos de equipamiento de fabricantes (Siemens, EMA, Tadeo Czerweny, Coelme/OP, etc.)
  if (
    /^(?:OP\s+\d+|PDTG\b|3EL2\b|3EX5\b|GT\s+S\b|T\d{4}-|\d{6,10}$)/i.test(codNorm)
  ) {
    return true;
  }

  const notaCtx = normalizarTextoPlano(
    `${nota?.titulo || ''} ${nota?.resumen || ''} ${String(nota?.contenidoTexto || '').slice(0, 600)}`
  );
  if (
    notaCtx.includes('equipos principales') ||
    notaCtx.includes('especificaciones tecnicas de equipos')
  ) {
    return true;
  }

  const descNorm = normalizarTextoPlano(descripcion || '');
  if (
    /\b(?:descargador|seccionador|secc\.?\s+tripolar|interruptor\s+de\s+at|caja\s+(?:de\s+)?comando|reactor|conjunto\s+armado\s+tr-rn)\b/i.test(
      descNorm
    )
  ) {
    return true;
  }

  return false;
}

function inferirCategoriaEquipamiento(
  codigo: string,
  descripcion: string
): CategoriaEquipamiento {
  const txt = normalizarTextoPlano(`${codigo} ${descripcion}`);
  if (/descargador|sobretension|monitor\s+de\s+descargas|\b3el2\b|\b3ex5\b/.test(txt)) {
    return 'Descargadores';
  }
  if (/\bsecc\.?\b|seccionador/.test(txt)) {
    return 'Seccionadores';
  }
  if (/caja\s*(?:de)?\s*comando/.test(txt)) {
    return 'Cajas de Comando';
  }
  if (/interruptor|\bhvcb\b/.test(txt)) {
    return 'Interruptores';
  }
  if (/reactor|conjunto\s+armado|\btr-rn\b|transformador/.test(txt)) {
    return 'Reactores / Transformadores';
  }
  return 'Otro Equipamiento';
}

function inferirMarcaEquipamiento(txtRaw: string): string | undefined {
  const txt = normalizarTextoPlano(txtRaw);
  if (/\bsiemens\b|\b3el2\b|\b3ex5\b/.test(txt)) return 'Siemens';
  if (/\bema\b|\bhvcb-145\b/.test(txt)) return 'EMA';
  if (/tadeo\s+czerweny/.test(txt)) return 'Tadeo Czerweny';
  if (/\bhitachi\b/.test(txt)) return 'Hitachi';
  if (/general\s+electric|\bge\b/.test(txt)) return 'General Electric';
  if (/\babb\b/.test(txt)) return 'ABB';
  return undefined;
}

function inferirFrenteEquipamiento(txtRaw: string): string {
  const u = txtRaw.toUpperCase();
  const tieneLeales = /\bET\s*LEALES\b/.test(u);
  const tieneVQ = /\bET\s*VILLA\s*QUINTEROS\b|\bET\s*VQ\b/.test(u);
  const tieneBracho = /\bET\s*EL\s*BRACHO\b|\bEL\s*BRACHO\b/.test(u);
  if (tieneLeales && tieneVQ) return 'ET Leales / ET Villa Quinteros';
  if (tieneLeales) return 'ET Leales';
  if (tieneVQ) return 'ET Villa Quinteros';
  if (tieneBracho) return 'ET El Bracho';
  return 'ET Leales / ET Villa Quinteros';
}

function extraerCodigoNotaOriginanteTexto(os: NotaLibro | null | undefined): string | null {
  if (!os) return null;
  const mOrig = String(os.contenidoTexto || '').match(
    /Nota\s+Originante\s*:\s*([A-Z0-9]+(?:[-_][A-Z0-9]+)+)/i
  );
  return mOrig?.[1] ? mOrig[1].toUpperCase().replace(/_/g, '-') : null;
}

function extraerDriveCarpetaUrl(texto: string): string | null {
  const m = String(texto || '').match(
    /https:\/\/drive\.google\.com\/drive\/folders\/[a-zA-Z0-9_-]+(?:\?[^\s)>\]]*)?/i
  );
  return m ? m[0] : null;
}

const equipamientoAprobadoCache = new WeakMap<NotaLibro[], EquipamientoAprobadoItem[]>();

/**
 * Extrae las calificaciones de equipamiento principal (seccionadores, descargadores,
 * cajas de comando, interruptores, reactores) aprobadas o evaluadas mediante Órdenes de Servicio,
 * manteniendo este módulo separado del catálogo de planos de ingeniería.
 */
export function extraerEquipamientoAprobado(
  notasLibro: NotaLibro[]
): EquipamientoAprobadoItem[] {
  if (!Array.isArray(notasLibro) || notasLibro.length === 0) return [];
  const cached = equipamientoAprobadoCache.get(notasLibro);
  if (cached) return cached;

  const ctx = getPreparedNotasContext(notasLibro);
  const ordenes = ctx.ordenesSorted;
  const vistos = new Map<string, EquipamientoAprobadoItem>();

  for (const os of ordenes) {
    const califs = extraerCalificacionesDeNota(os);
    if (califs.length === 0) continue;

    const osCodDisplay = obtenerCodigoDisplayOS(os) || os.codigo;
    const notaOrig = ctx.originanteByOsId.get(os.id) ?? null;
    const driveCarpetaUrl =
      extraerDriveCarpetaUrl(notaOrig?.contenidoTexto || '') ||
      extraerDriveCarpetaUrl(os.contenidoTexto || '');

    for (const cal of califs) {
      if (!esDocumentoEquipamiento(cal.codigo, cal.descripcion, os)) continue;
      if (vistos.has(cal.codigoNorm)) continue;

      const obs = extraerSeccionObservacionesDocumento(os, cal.codigo, cal.descripcion);
      const marca = inferirMarcaEquipamiento(`${cal.codigo} ${cal.descripcion} ${obs || ''}`);
      const categoria = inferirCategoriaEquipamiento(cal.codigo, cal.descripcion);
      const frente = inferirFrenteEquipamiento(cal.descripcion);

      vistos.set(cal.codigoNorm, {
        id: `${os.id}_${cal.codigoNorm}`,
        codigo: cal.codigo,
        revision: cal.revision || 'EO',
        descripcion: cal.descripcion,
        categoria,
        marca,
        frente,
        estado: cal.estado,
        calificacionRaw: cal.calificacionRaw,
        observacionTexto: obs,
        fecha: os.fecha || '',
        ordenServicio: os,
        ordenServicioCodigo: osCodDisplay,
        notaOriginante: notaOrig,
        driveCarpetaUrl,
      });
    }
  }

  const out = Array.from(vistos.values());
  equipamientoAprobadoCache.set(notasLibro, out);
  return out;
}

interface PreparedNotaEntry {
  nota: NotaLibro;
  corpusUpper: string;
  esOS: boolean;
  displayCodeCompact: string;
  rawCodeCompact: string;
  refsCompact: string[];
  originanteSearchHaystack: string;
}

interface PreparedNotasContext {
  entries: PreparedNotaEntry[];
  ordenesSorted: NotaLibro[];
  notasByCodeToken: Map<string, NotaLibro[]>;
  osByCodeCompact: Map<string, NotaLibro>;
  originanteByOsId: Map<string, NotaLibro | null>;
}

const preparedNotasCache = new WeakMap<NotaLibro[], PreparedNotasContext>();

function addTokenToIndex(map: Map<string, Set<NotaLibro>>, token: string, nota: NotaLibro) {
  if (!token || token.length < 4) return;
  let set = map.get(token);
  if (!set) {
    set = new Set();
    map.set(token, set);
  }
  set.add(nota);
}

function getPreparedNotasContext(notasLibro: NotaLibro[]): PreparedNotasContext {
  const key = Array.isArray(notasLibro) ? notasLibro : EMPTY_NOTAS_KEY;
  const cached = preparedNotasCache.get(key);
  if (cached) return cached;

  const entries: PreparedNotaEntry[] = [];
  const ordenesSorted: NotaLibro[] = [];
  const rawTokenMap = new Map<string, Set<NotaLibro>>();
  const osByCodeCompact = new Map<string, NotaLibro>();

  for (const n of key) {
    if (esArchivoDePlanoNota(n)) continue;
    const corpusUpper = normalizarCodigoKey(
      `${n.codigo || ''} ${n.titulo || ''} ${n.nombreArchivo || ''} ${n.resumen || ''} ${(n.referenciasNotas || []).join(' ')} ${(n.preguntasOPuntos || []).join(' ')} ${(n.respuestasODescargos || []).join(' ')} ${n.contenidoTexto || ''}`
    );
    const esOS = esOrdenDeServicioNota(n);
    const displayCodeCompact = normalizarCodigoKey(obtenerCodigoDisplayOS(n) || n.codigo || '').replace(/\s+/g, '');
    const rawCodeCompact = normalizarCodigoKey(n.codigo || '').replace(/\s+/g, '');
    const refsCompact = (n.referenciasNotas || []).map(r => normalizarCodigoKey(r).replace(/\s+/g, '')).filter(Boolean);
    const ownHeader = String(n.contenidoTexto || '').slice(0, 600).split(/Nota\s+(?:Originante|Antecedente)/i)[0];
    const originanteSearchHaystack = normalizarCodigoKey(
      `${n.nombreArchivo || ''} ${n.codigo || ''} ${ownHeader}`
    ).replace(/\s+/g, '');

    entries.push({
      nota: n,
      corpusUpper,
      esOS,
      displayCodeCompact,
      rawCodeCompact,
      refsCompact,
      originanteSearchHaystack,
    });

    if (esOS) {
      ordenesSorted.push(n);
    }

    if (displayCodeCompact && !osByCodeCompact.has(displayCodeCompact)) osByCodeCompact.set(displayCodeCompact, n);
    if (rawCodeCompact && !osByCodeCompact.has(rawCodeCompact)) osByCodeCompact.set(rawCodeCompact, n);
    for (const r of refsCompact) {
      if (!osByCodeCompact.has(r)) osByCodeCompact.set(r, n);
    }

    // Indexar tokens con guion del corpus para búsqueda O(1)
    const dashedMatches = corpusUpper.match(/[A-Z0-9]+(?:-[A-Z0-9]+)+/g);
    if (dashedMatches) {
      for (const tok of dashedMatches) {
        addTokenToIndex(rawTokenMap, tok, n);
        const baseTok = baseCodigoPlano(tok);
        if (baseTok && baseTok !== tok) addTokenToIndex(rawTokenMap, baseTok, n);
      }
    }
    const prefixMatches = corpusUpper.match(/(?:ET|L-EB-VQ|LAT)-[A-Z0-9]+(?:-[A-Z0-9]+)*/g);
    if (prefixMatches) {
      for (const tok of prefixMatches) {
        addTokenToIndex(rawTokenMap, tok, n);
        const baseTok = baseCodigoPlano(tok);
        if (baseTok && baseTok !== tok) addTokenToIndex(rawTokenMap, baseTok, n);
      }
    }
    if (esOS) {
      const califs = extraerCalificacionesDeNota(n);
      for (const cal of califs) {
        addTokenToIndex(rawTokenMap, cal.codigoNorm, n);
        const baseCal = baseCodigoPlano(cal.codigoNorm);
        if (baseCal && baseCal !== cal.codigoNorm) addTokenToIndex(rawTokenMap, baseCal, n);
      }
    }
  }

  ordenesSorted.sort(compararNotasMasRecientes);

  const notasByCodeToken = new Map<string, NotaLibro[]>();
  for (const [tok, set] of rawTokenMap.entries()) {
    const arr = Array.from(set);
    if (arr.length > 1) arr.sort(compararNotasMasRecientes);
    notasByCodeToken.set(tok, arr);
  }

  const originanteByOsId = new Map<string, NotaLibro | null>();
  for (const os of ordenesSorted) {
    const orig = buscarNotaOriginanteFast(os, entries);
    originanteByOsId.set(os.id, orig);
  }

  const ctx: PreparedNotasContext = {
    entries,
    ordenesSorted,
    notasByCodeToken,
    osByCodeCompact,
    originanteByOsId,
  };
  preparedNotasCache.set(key, ctx);
  return ctx;
}

function buscarNotaOriginanteFast(os: NotaLibro, entries: PreparedNotaEntry[]): NotaLibro | null {
  const osDisplay = normalizarCodigoKey(obtenerCodigoDisplayOS(os, os.codigo) || '').replace(/\s+/g, '');
  const origTexto = extraerCodigoNotaOriginanteTexto(os);
  const candidatos = [
    origTexto,
    ...(Array.isArray(os.respondeANotas) ? os.respondeANotas : []),
    ...(Array.isArray(os.referenciasNotas) ? os.referenciasNotas : []),
  ]
    .map(c => normalizarCodigoKey(c || '').replace(/\s+/g, ''))
    .filter(c => c.length >= 6 && c !== osDisplay);

  if (candidatos.length === 0) return null;

  for (const cand of candidatos) {
    const match = entries.find(e => {
      if (e.nota.id === os.id) return false;
      if (e.esOS) return false;
      if (osDisplay && e.displayCodeCompact === osDisplay) return false;
      return e.originanteSearchHaystack.includes(cand);
    });
    if (match) return match.nota;
  }
  return null;
}

export function consolidarCatalogoPlanos(
  planos: Plano[],
  notasLibro: NotaLibro[],
  driveDocs?: DriveDocIndexable[]
): Plano[] {
  const pdfListIndex = indexarArchivosPlanosPorCodigo(notasLibro, driveDocs);
  const map = new Map<string, Plano>();

  for (const p of planos) {
    const key = normalizarCodigoKey(p.codigo);
    if (!key) continue;
    const baseKey = baseCodigoPlano(key);
    const candidatos = pdfListIndex.get(key) || pdfListIndex.get(baseKey);
    const pdfMatch = seleccionarArchivoPlano(candidatos, p.revision);
    const emitidoActual =
      p.emitido === false
        ? Boolean(pdfMatch?.driveUrl || p.selloApc || p.ordenServicioCodigo)
        : true;
    const prev = map.get(baseKey);
    const nextItem: Plano = {
      ...p,
      emitido: emitidoActual,
      urlDrive: p.urlDrive || pdfMatch?.driveUrl,
    };
    if (!prev || (!prev.selloApc && nextItem.selloApc) || (prev.emitido === false && nextItem.emitido)) {
      map.set(baseKey, nextItem);
    }
  }

  const ctx = getPreparedNotasContext(notasLibro);
  for (const os of ctx.ordenesSorted) {
    const califs = extraerCalificacionesDeNota(os);
    const osCodDisplay = obtenerCodigoDisplayOS(os);
    for (const cal of califs) {
      const key = cal.codigoNorm;
      const baseKey = baseCodigoPlano(key);
      const candidatos = pdfListIndex.get(key) || pdfListIndex.get(baseKey);
      const pdfMatch = seleccionarArchivoPlano(candidatos, cal.revision);
      const existing = map.get(baseKey) || map.get(key);

      if (existing) {
        const esAprobOs = cal.estado === 'aprobado' || cal.estado === 'aprobado_con_observaciones';
        map.set(baseCodigoPlano(existing.codigo), {
          ...existing,
          emitido: true,
          revision: esAprobOs && cal.revision ? cal.revision : existing.revision,
          descripcion: esAprobOs && cal.descripcion ? cal.descripcion : existing.descripcion,
          urlDrive: pdfMatch?.driveUrl || existing.urlDrive,
          ordenServicioCodigo: existing.ordenServicioCodigo || osCodDisplay || undefined,
        });
      }
    }
  }

  return Array.from(map.values());
}

const evaluacionPlanoCache = new WeakMap<
  Plano,
  WeakMap<NotaLibro[], WeakMap<DriveDocIndexable[], EvaluacionAprobacionPlano>>
>();

export function evaluarAprobacionPlano(
  plano: Plano,
  notasLibro: NotaLibro[],
  driveDocs?: DriveDocIndexable[]
): EvaluacionAprobacionPlano {
  const notasKey = Array.isArray(notasLibro) ? notasLibro : EMPTY_NOTAS_KEY;
  const docsKey = Array.isArray(driveDocs) && driveDocs.length > 0 ? driveDocs : EMPTY_DRIVE_DOCS_KEY;

  let byNotas = evaluacionPlanoCache.get(plano);
  if (byNotas) {
    const byDocs = byNotas.get(notasKey);
    const cached = byDocs?.get(docsKey);
    if (cached) return cached;
  } else {
    byNotas = new WeakMap();
    evaluacionPlanoCache.set(plano, byNotas);
  }
  let byDocs = byNotas.get(notasKey);
  if (!byDocs) {
    byDocs = new WeakMap();
    byNotas.set(notasKey, byDocs);
  }

  const cod = normalizarCodigoKey(plano.codigo || '');
  const baseCod = baseCodigoPlano(cod);
  const ctx = getPreparedNotasContext(notasKey);
  let notasVinculadas: NotaLibro[] = [];

  if (cod.length >= 4 && ctx.entries.length > 0) {
    const isStandardDashed = /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(cod);
    if (isStandardDashed) {
      const mCod = ctx.notasByCodeToken.get(cod);
      const mBase = baseCod !== cod ? ctx.notasByCodeToken.get(baseCod) : undefined;
      if (mCod && mBase) {
        const merged = new Set<NotaLibro>([...mCod, ...mBase]);
        notasVinculadas = Array.from(merged).sort(compararNotasMasRecientes);
      } else if (mCod) {
        notasVinculadas = [...mCod];
      } else if (mBase) {
        notasVinculadas = [...mBase];
      }
    } else {
      for (const entry of ctx.entries) {
        if (containsCode(entry.corpusUpper, cod)) {
          notasVinculadas.push(entry.nota);
        }
      }
      if (notasVinculadas.length > 1) {
        notasVinculadas.sort(compararNotasMasRecientes);
      }
    }
  }

  const ordenesServicio = notasVinculadas.filter(esOrdenDeServicioNota);

  if (plano.ordenServicioCodigo && ctx.entries.length > 0) {
    const osCodNorm = normalizarCodigoKey(plano.ordenServicioCodigo).replace(/\s+/g, '');
    const explicit = ctx.osByCodeCompact.get(osCodNorm) || null;
    if (explicit && !ordenesServicio.some(o => o.id === explicit.id)) {
      ordenesServicio.unshift(explicit);
    }
  }

  let estado: EstadoAprobacionPlano = 'en_revision';
  const estadoPlanoTxt = normalizarTextoPlano(plano.estado || '');
  const estadoDesdePlano = clasificarTextoEstadoAprobacion(plano.estado || '');
  if (estadoDesdePlano === 'aprobado_con_observaciones') {
    estado = 'aprobado_con_observaciones';
  } else if (estadoDesdePlano === 'aprobado' || (plano.selloApc === true && !estadoPlanoTxt.includes('observ'))) {
    estado = 'aprobado';
  } else if (estadoDesdePlano === 'observado') {
    estado = 'observado';
  } else if (plano.observacionesAprobacion && plano.selloApc) {
    estado = 'aprobado_con_observaciones';
  }

  let ordenServicioAprobacion: NotaLibro | null = null;
  let observacionDesdeOs: string | null = null;
  let revisionAprobada: string | null = null;
  let calificacionEnNota: string | null = null;

  for (const os of ordenesServicio) {
    const califs = extraerCalificacionesDeNota(os);
    const calFila = califs.find(
      c => c.codigoNorm === cod || (baseCod.length >= 6 && baseCodigoPlano(c.codigoNorm) === baseCod)
    );

    if (calFila) {
      if (calFila.estado === 'aprobado') {
        estado = 'aprobado';
        ordenServicioAprobacion = os;
        observacionDesdeOs = null;
        revisionAprobada = calFila.revision || null;
        calificacionEnNota = calFila.calificacionRaw || 'Aprobado';
        break;
      }
      if (calFila.estado === 'aprobado_con_observaciones') {
        estado = 'aprobado_con_observaciones';
        ordenServicioAprobacion = os;
        revisionAprobada = calFila.revision || null;
        calificacionEnNota = calFila.calificacionRaw || 'Aprobado con Observaciones';
        observacionDesdeOs =
          extraerSeccionObservacionesDocumento(os, cod, plano.descripcion) ||
          extraerFragmentosPlanoDeNota(os, cod)[0] ||
          os.resumen ||
          null;
        break;
      }
      if (calFila.estado === 'observado') {
        const fechaOs = parseFechaDocumentoMs(os);
        const fechaPlano = plano.fecha ? Date.parse(`${String(plano.fecha).slice(0, 10)}T00:00:00Z`) : 0;
        if (estado === 'en_revision' || fechaOs >= fechaPlano) {
          estado = 'observado';
          ordenServicioAprobacion = os;
          revisionAprobada = calFila.revision || null;
          calificacionEnNota = calFila.calificacionRaw || 'Observado';
          observacionDesdeOs =
            extraerSeccionObservacionesDocumento(os, cod, plano.descripcion) ||
            extraerFragmentosPlanoDeNota(os, cod)[0] ||
            os.resumen ||
            null;
        }
        break;
      }
    } else {
      const fragmentos = extraerFragmentosPlanoDeNota(os, cod);
      const decisionLocal = clasificarTextoEstadoAprobacion(fragmentos.join(' '));
      if (decisionLocal === 'aprobado_con_observaciones') {
        estado = 'aprobado_con_observaciones';
        ordenServicioAprobacion = os;
        calificacionEnNota = 'Aprobado con observaciones';
        observacionDesdeOs = fragmentos[0] || os.resumen || null;
        break;
      }
      if (decisionLocal === 'aprobado' && estado === 'en_revision') {
        estado = 'aprobado';
        ordenServicioAprobacion = os;
        calificacionEnNota = 'Aprobado';
        break;
      }
      if (decisionLocal === 'observado' && estado === 'en_revision') {
        estado = 'observado';
        ordenServicioAprobacion = os;
        calificacionEnNota = 'Observado';
        observacionDesdeOs = fragmentos[0] || os.resumen || null;
        break;
      }
    }
  }

  if (!ordenServicioAprobacion && ordenesServicio.length > 0) {
    ordenServicioAprobacion = ordenesServicio[0];
  }

  if (
    estado === 'aprobado_con_observaciones' &&
    !observacionDesdeOs &&
    ordenServicioAprobacion
  ) {
    observacionDesdeOs =
      extraerSeccionObservacionesDocumento(ordenServicioAprobacion, cod, plano.descripcion) ||
      extraerFragmentosPlanoDeNota(ordenServicioAprobacion, cod)[0] ||
      ordenServicioAprobacion.resumen ||
      null;
  }

  const observacionTexto =
    estado === 'aprobado'
      ? null
      : (plano.observacionesAprobacion && plano.observacionesAprobacion.trim()) ||
        observacionDesdeOs ||
        null;

  const ordenServicioCodigo =
    obtenerCodigoDisplayOS(ordenServicioAprobacion, plano.ordenServicioCodigo) || null;

  const notaOriginante = ordenServicioAprobacion
    ? ctx.originanteByOsId.get(ordenServicioAprobacion.id) ?? null
    : null;
  const origRawFallback = extraerCodigoNotaOriginanteTexto(ordenServicioAprobacion);
  const notaOriginanteCodigo = notaOriginante
    ? obtenerCodigoDisplayOS(notaOriginante, origRawFallback || notaOriginante.codigo)
    : origRawFallback && origRawFallback !== ordenServicioCodigo
      ? origRawFallback
      : null;

  const archivosPorCod = indexarArchivosPlanosPorCodigo(notasKey, docsKey);
  const archivosPlanoDrive =
    archivosPorCod.get(cod) || archivosPorCod.get(baseCod) || [];
  const archivoPlanoDrive = seleccionarArchivoPlano(
    archivosPlanoDrive,
    revisionAprobada || plano.revision
  );

  const esAprobadoDirecto = estado === 'aprobado';
  const esAprobadoConObs = estado === 'aprobado_con_observaciones';
  const esAprobadoOCondicional = esAprobadoDirecto || esAprobadoConObs;
  const pendientePorEstado = esEstadoPendienteEmision(plano);
  const tieneRespaldoEmision =
    esAprobadoOCondicional ||
    estado === 'observado' ||
    Boolean(ordenServicioAprobacion) ||
    Boolean(archivoPlanoDrive);
  const esPendienteEmision = pendientePorEstado && !tieneRespaldoEmision;
  const esEmitido = !esPendienteEmision;

  const result: EvaluacionAprobacionPlano = {
    estado,
    esEmitido,
    esPendienteEmision,
    esAprobadoDirecto,
    esAprobadoConObs,
    esAprobadoOCondicional,
    notasVinculadas,
    ordenesServicio,
    ordenServicioAprobacion,
    ordenServicioCodigo,
    observacionTexto,
    revisionAprobada,
    calificacionEnNota,
    notaOriginante,
    notaOriginanteCodigo,
    archivoPlanoDrive,
    archivosPlanoDrive,
  };

  byDocs.set(docsKey, result);
  return result;
}

export interface MetricasFrenteIngenieria {
  frenteId: string;
  planificados: number;
  emitidos: number;
  pendientesEmision: number;
  tieneElencoMaestro: boolean;
  emitidosCatalogo: number;
  aprobadosDirecto: number;
  aprobadosConObs: number;
  aprobadosAny: number;
  enRevision: number;
  pctEmision: number;
  pctAprobacion: number;
}

export interface MetricasGlobalesIngenieria {
  totalPlanificados: number;
  totalEmitidos: number;
  totalPendientesEmision: number;
  tieneElencoMaestro: boolean;
  totalEmitidosCatalogo: number;
  totalApcDirecto: number;
  totalApcConObs: number;
  totalAprobadosAny: number;
  totalEnRevision: number;
  pctEmisionGlobal: string;
  pctEmisionGlobalNum: number;
  pctAprobacionSobreEmitidos: string;
  porFrente: Record<string, MetricasFrenteIngenieria>;
}

export function calcularMetricasEmisionYAprobacion(
  planosConsolidados: Plano[],
  notasLibro: NotaLibro[],
  options?: {
    totalPlanificados?: number;
    totalEmitidosElenco?: number;
    planificadosPorFrente?: Record<string, number>;
    emitidosPorFrenteElenco?: Record<string, number>;
    frenteIds?: string[];
    matchFrenteFn?: (proyecto: string, frenteId: string) => boolean;
    driveDocs?: DriveDocIndexable[];
  }
): MetricasGlobalesIngenieria {
  const evaluaciones = planosConsolidados.map(plano => ({
    plano,
    evalInfo: evaluarAprobacionPlano(plano, notasLibro, options?.driveDocs),
  }));

  let emitidosCatalogo = 0;
  let totalApcDirecto = 0;
  let totalApcConObs = 0;
  let totalEnRevision = 0;

  for (const { evalInfo } of evaluaciones) {
    if (!evalInfo.esEmitido) continue;
    emitidosCatalogo++;
    if (evalInfo.esAprobadoConObs) totalApcConObs++;
    else if (evalInfo.esAprobadoDirecto) totalApcDirecto++;
    else totalEnRevision++;
  }

  const totalAprobadosAny = totalApcDirecto + totalApcConObs;
  const planificadosElenco =
    Number.isFinite(Number(options?.totalPlanificados)) && Number(options?.totalPlanificados) > 0
      ? Math.round(Number(options?.totalPlanificados))
      : TOTAL_PLANIFICADOS_CONTRATO_GLOBAL;
  const tieneElencoMaestro = planificadosElenco > 0;
  const totalPlanificados = planificadosElenco;

  const rawEmitidos = emitidosCatalogo;

  const totalEmitidos =
    totalPlanificados > 0
      ? Math.max(0, Math.min(totalPlanificados, rawEmitidos))
      : Math.max(0, rawEmitidos);

  const totalPendientesEmision =
    totalPlanificados > 0 ? Math.max(0, totalPlanificados - totalEmitidos) : 0;

  const rawPctGlobal =
    totalPlanificados > 0
      ? Math.min(100, Math.max(0, (totalEmitidos / totalPlanificados) * 100))
      : 0;
  const pctEmisionGlobalNum =
    totalPlanificados > 0 && totalEmitidos < totalPlanificados && rawPctGlobal >= 99.95
      ? 99.9
      : rawPctGlobal;

  const baseAprobDenominador = Math.max(totalEmitidos, emitidosCatalogo);
  const pctAprobacionNum =
    baseAprobDenominador > 0
      ? Math.min(100, Math.max(0, (totalAprobadosAny / baseAprobDenominador) * 100))
      : 0;

  const porFrente: Record<string, MetricasFrenteIngenieria> = {};
  const frenteIds = options?.frenteIds || [];
  const matchFrenteFn = options?.matchFrenteFn;

  if (frenteIds.length > 0 && matchFrenteFn) {
    for (const frenteId of frenteIds) {
      const itemsFrente = evaluaciones.filter(it => matchFrenteFn(it.plano.proyecto, frenteId));
      let emitCatF = 0;
      let apDirectoF = 0;
      let apObsF = 0;
      let enRevF = 0;

      for (const { evalInfo } of itemsFrente) {
        if (!evalInfo.esEmitido) continue;
        emitCatF++;
        if (evalInfo.esAprobadoConObs) apObsF++;
        else if (evalInfo.esAprobadoDirecto) apDirectoF++;
        else enRevF++;
      }

      const planElencoRaw = Number(options?.planificadosPorFrente?.[frenteId] || 0);
      const fallbackFrente = Number(PLANIFICADOS_POR_FRENTE_CONTRATO[frenteId] || 0);
      const planElencoF = planElencoRaw > 0 ? Math.round(planElencoRaw) : fallbackFrente;
      const tieneElencoF = planElencoF > 0;

      const planificadosF = planElencoF > 0 ? planElencoF : itemsFrente.length;
      const rawEmitF = emitCatF;
      const emitidosF =
        planificadosF > 0 ? Math.max(0, Math.min(planificadosF, rawEmitF)) : Math.max(0, rawEmitF);
      const pendientesF = Math.max(0, planificadosF - emitidosF);
      const aprobadosAnyF = apDirectoF + apObsF;

      const pctRedondeadoF =
        planificadosF > 0
          ? Math.min(100, Math.max(0, Math.round((emitidosF / planificadosF) * 100)))
          : 0;
      const pctEmisionF =
        planificadosF > 0 && emitidosF < planificadosF && pctRedondeadoF >= 100
          ? 99
          : pctRedondeadoF;
      const baseAprobF = Math.max(emitidosF, emitCatF);
      const pctAprobacionF =
        baseAprobF > 0
          ? Math.min(100, Math.max(0, Math.round((aprobadosAnyF / baseAprobF) * 100)))
          : 0;

      porFrente[frenteId] = {
        frenteId,
        planificados: planificadosF,
        emitidos: emitidosF,
        pendientesEmision: pendientesF,
        tieneElencoMaestro: tieneElencoF,
        emitidosCatalogo: emitCatF,
        aprobadosDirecto: apDirectoF,
        aprobadosConObs: apObsF,
        aprobadosAny: aprobadosAnyF,
        enRevision: enRevF,
        pctEmision: pctEmisionF,
        pctAprobacion: pctAprobacionF,
      };
    }
  }

  return {
    totalPlanificados,
    totalEmitidos,
    totalPendientesEmision,
    tieneElencoMaestro,
    totalEmitidosCatalogo: emitidosCatalogo,
    totalApcDirecto,
    totalApcConObs,
    totalAprobadosAny,
    totalEnRevision,
    pctEmisionGlobal: pctEmisionGlobalNum.toFixed(1),
    pctEmisionGlobalNum,
    pctAprobacionSobreEmitidos: pctAprobacionNum.toFixed(1),
    porFrente,
  };
}
