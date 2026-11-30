import React, { useEffect, useState } from 'react';
import {
  X,
  FileCheck2,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  Search,
  Eye,
  FolderOpen,
} from 'lucide-react';
import type { EstadoAprobacionPlano, NotaLibro, Plano } from '../../types';
import { useApp } from '../../context/AppContext';
import { getGoogleDriveAccessToken } from '../../utils/googleAuth';
import {
  buildDrivePreviewUrl,
  buildDriveViewUrl,
  esDocumentoEquipamiento,
  extractDriveFileId,
  extraerFragmentosPlanoDeNota,
  normalizarTextoPlano,
  obtenerCodigoDisplayOS,
} from '../../utils/planoAprobacion';

interface VisorOrdenServicioModalProps {
  nota: NotaLibro | null;
  ordenCodigoFallback?: string | null;
  plano: Plano;
  estadoAprobacion: EstadoAprobacionPlano;
  observacionTexto?: string | null;
  onClose: () => void;
  onAbrirPlano: (plano: Plano) => void;
}

interface DriveMatchItem {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
}

export const VisorOrdenServicioModal: React.FC<VisorOrdenServicioModalProps> = ({
  nota,
  ordenCodigoFallback,
  plano,
  estadoAprobacion,
  observacionTexto,
  onClose,
  onAbrirPlano,
}) => {
  const { hasDriveToken, conectarGoogleDriveChat } = useApp();

  const osCodigo =
    obtenerCodigoDisplayOS(nota, ordenCodigoFallback) || 'Orden de Servicio';
  const esEquip = esDocumentoEquipamiento(plano.codigo, plano.descripcion, nota);
  const initialFileId = extractDriveFileId(nota?.driveFileId || nota?.driveUrl);

  const [selectedFileId, setSelectedFileId] = useState<string | null>(initialFileId);
  const [selectedFileName, setSelectedFileName] = useState<string>(nota?.nombreArchivo || osCodigo);
  const [viewMode, setViewMode] = useState<'documento' | 'texto'>(
    initialFileId ? 'documento' : 'texto'
  );
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobMime, setBlobMime] = useState<string>('application/pdf');
  const [loadingPdf, setLoadingPdf] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [buscandoDrive, setBuscandoDrive] = useState<boolean>(false);
  const [driveMatches, setDriveMatches] = useState<DriveMatchItem[]>([]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  // Si la OS no trae driveFileId explícito y Drive está conectado, buscar automáticamente por código
  useEffect(() => {
    if (initialFileId || !hasDriveToken || !osCodigo) return;
    const token = getGoogleDriveAccessToken();
    if (!token) return;

    let cancelled = false;
    setBuscandoDrive(true);
    fetch(`/api/drive/buscar-archivo?codigo=${encodeURIComponent(osCodigo)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async res => {
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (res.ok && json?.exito && Array.isArray(json.archivos)) {
          setDriveMatches(json.archivos);
          const firstPdf =
            json.archivos.find(
              (a: DriveMatchItem) =>
                a.mimeType === 'application/pdf' || a.name.toLowerCase().endsWith('.pdf')
            ) || json.archivos[0];
          if (firstPdf) {
            setSelectedFileId(firstPdf.id);
            setSelectedFileName(firstPdf.name);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setBuscandoDrive(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialFileId, hasDriveToken, osCodigo]);

  // Descargar binario autenticado para embeber PDF sin depender de cookies de terceros en iframe
  useEffect(() => {
    if (!selectedFileId || !hasDriveToken || viewMode !== 'documento') {
      return;
    }
    const token = getGoogleDriveAccessToken();
    if (!token) return;

    let cancelled = false;
    let objectUrlCreated: string | null = null;
    setLoadingPdf(true);
    setPdfError(null);

    fetch(`/api/drive/archivo/${encodeURIComponent(selectedFileId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async res => {
        if (!res.ok) {
          const errJson = await res.json().catch(() => null);
          throw new Error(errJson?.error || `HTTP ${res.status}`);
        }
        const ctype = res.headers.get('content-type') || 'application/pdf';
        const blob = await res.blob();
        if (cancelled) return;
        objectUrlCreated = URL.createObjectURL(blob);
        setBlobMime(ctype);
        setBlobUrl(objectUrlCreated);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setPdfError(err?.message || 'No se pudo cargar la vista previa directa.');
          setBlobUrl(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPdf(false);
      });

    return () => {
      cancelled = true;
      if (objectUrlCreated) URL.revokeObjectURL(objectUrlCreated);
    };
  }, [selectedFileId, hasDriveToken, viewMode]);

  const fragmentosPlano = nota ? extraerFragmentosPlanoDeNota(nota, plano.codigo) : [];
  const drivePreviewFallback = buildDrivePreviewUrl(selectedFileId || nota?.driveUrl);
  const driveViewExternal = buildDriveViewUrl(selectedFileId || nota?.driveUrl) || nota?.driveUrl;

  const codigoPlanoNorm = normalizarTextoPlano(plano.codigo);
  const lineasContenido = (nota?.contenidoTexto || '').split(/\r?\n/).filter(l => l.trim().length > 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[92vh] bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-start justify-between gap-3 bg-slate-950/80">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-sky-300 bg-sky-950/80 border border-sky-700/60 px-2.5 py-0.5 rounded-md">
                <FileCheck2 className="w-3.5 h-3.5 text-sky-400" />
                {nota?.tipoNota || 'Orden de Servicio'} · {osCodigo}
              </span>
              <span className="text-[11px] font-semibold text-slate-300">
                {esEquip
                  ? 'Nota que evalúa el equipo'
                  : 'Nota que indica estado del plano'}{' '}
                <span className="font-mono text-white font-bold">
                  {plano.codigo} (Rev {plano.revision || 'EO'})
                </span>
              </span>
              {estadoAprobacion === 'aprobado_con_observaciones' ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-950/80 text-amber-300 border border-amber-700/60">
                  <AlertTriangle className="w-3 h-3" />
                  Aprobado c/ Observaciones
                </span>
              ) : estadoAprobacion === 'observado' ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-950/80 text-rose-300 border border-rose-700/60">
                  <AlertTriangle className="w-3 h-3" />
                  Rechazado / Observado
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-950/80 text-emerald-300 border border-emerald-700/60">
                  <CheckCircle2 className="w-3 h-3" />
                  {esEquip ? 'Aprobado' : 'Aprobado (APC)'}
                </span>
              )}
            </div>
            {nota && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                <span>{nota.titulo}</span>
                <span className="text-slate-600">·</span>
                <span className="font-mono">{nota.fecha || 'Sin fecha'}</span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-300">
                  {nota.actorEmisor} ➔ {nota.actorReceptor}
                </span>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            title="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Barra de observación puntual si existe */}
        {observacionTexto && (
          <div className="px-4 py-2.5 bg-amber-950/35 border-b border-amber-700/40 flex items-start gap-2.5 text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 text-amber-100">
              <span className="font-bold text-amber-300">Observación registrada: </span>
              <span>{observacionTexto}</span>
            </div>
          </div>
        )}

        {/* Toolbar de conmutación Documento / Texto */}
        <div className="px-4 py-2 border-b border-slate-800 bg-slate-900 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewMode('documento')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                viewMode === 'documento'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Documento OS Original</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('texto')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                viewMode === 'texto'
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{esEquip ? 'Texto y Extracto del Equipo' : 'Texto y Extracto del Plano'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {driveMatches.length > 1 && viewMode === 'documento' && (
              <select
                value={selectedFileId || ''}
                onChange={e => {
                  const found = driveMatches.find(m => m.id === e.target.value);
                  if (found) {
                    setSelectedFileId(found.id);
                    setSelectedFileName(found.name);
                  }
                }}
                className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200 max-w-[220px]"
              >
                {driveMatches.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}

            {driveViewExternal && (
              <a
                href={driveViewExternal}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5 text-sky-400" />
                <span>Abrir en Drive</span>
              </a>
            )}
            {!esEquip && (
              <button
                type="button"
                onClick={() => onAbrirPlano(plano)}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Ver Plano ({plano.codigo})</span>
              </button>
            )}
          </div>
        </div>

        {/* Contenido principal */}
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col bg-slate-950">
          {viewMode === 'documento' ? (
            <div className="flex-1 min-h-0 flex flex-col p-3">
              {buscandoDrive ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                  <span>Buscando {osCodigo} en Google Drive...</span>
                </div>
              ) : selectedFileId ? (
                loadingPdf ? (
                  <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                    <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                    <span>Cargando documento "{selectedFileName}" desde Google Drive...</span>
                  </div>
                ) : blobUrl && blobMime.includes('pdf') ? (
                  <iframe
                    src={blobUrl}
                    title={`Orden de Servicio ${osCodigo}`}
                    className="w-full h-full rounded-xl border border-slate-800 bg-white"
                  />
                ) : drivePreviewFallback ? (
                  <div className="flex-1 flex flex-col gap-2 min-h-0">
                    {pdfError && (
                      <div className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-400 flex items-center justify-between gap-2">
                        <span>Vista embebida directa de Drive ({pdfError})</span>
                        {driveViewExternal && (
                          <a
                            href={driveViewExternal}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sky-400 hover:underline font-semibold"
                          >
                            Abrir en pestaña nueva ↗
                          </a>
                        )}
                      </div>
                    )}
                    <iframe
                      src={drivePreviewFallback}
                      title={`Preview Drive ${osCodigo}`}
                      className="w-full flex-1 rounded-xl border border-slate-800 bg-white"
                      allow="autoplay"
                    />
                  </div>
                ) : null
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-6 max-w-md mx-auto space-y-3">
                  <FolderOpen className="w-9 h-9 text-slate-600" />
                  <div className="text-sm font-bold text-slate-200">
                    {hasDriveToken
                      ? `No se encontró un archivo PDF directo para ${osCodigo}`
                      : `Conecta Google Drive para previsualizar el PDF de ${osCodigo}`}
                  </div>
                  <p className="text-xs text-slate-400">
                    Puedes leer el texto extraído y las menciones del plano en la pestaña "Texto y Extracto del Plano".
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {!hasDriveToken && (
                      <button
                        type="button"
                        onClick={() => void conectarGoogleDriveChat({ forceConsent: false })}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Conectar Google Drive</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setViewMode('texto')}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      Ver texto de la OS
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {!nota ? (
                <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300 space-y-2">
                  <div className="font-bold text-white">Referencia registrada desde Elenco: {osCodigo}</div>
                  <p className="text-slate-400">
                    Este plano indica la Orden de Servicio <strong className="text-sky-300">{osCodigo}</strong> en el listado de seguimiento, pero esa nota aún no está indexada en el Libro de Comunicaciones local. Sincroniza el Libro de Comunicaciones desde Google Drive para ver su texto completo aquí.
                  </p>
                </div>
              ) : (
                <>
                  {/* Fragmentos donde se menciona este plano */}
                  {fragmentosPlano.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-sky-950/30 border border-sky-700/40 space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                        Menciones específicas de {plano.codigo} en {osCodigo}
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-100">
                        {fragmentosPlano.map((frag, idx) => (
                          <li
                            key={idx}
                            className="p-2 rounded-lg bg-slate-900/90 border border-slate-800 leading-relaxed"
                          >
                            {frag}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Resumen ejecutivo */}
                  {nota.resumen && (
                    <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1.5">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Resumen de la Orden de Servicio
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">{nota.resumen}</p>
                    </div>
                  )}

                  {/* Puntos / Instrucciones y Descargos */}
                  {(nota.preguntasOPuntos.length > 0 || nota.respuestasODescargos.length > 0) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {nota.preguntasOPuntos.length > 0 && (
                        <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                            Puntos / Observaciones emitidas
                          </div>
                          <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                            {nota.preguntasOPuntos.map((pt, i) => (
                              <li key={i}>{pt}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {nota.respuestasODescargos.length > 0 && (
                        <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                            Resolución / Aprobación
                          </div>
                          <ul className="space-y-1.5 text-xs text-slate-300 list-disc pl-4">
                            {nota.respuestasODescargos.map((rs, i) => (
                              <li key={i}>{rs}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Texto completo con resaltado de líneas que mencionan el plano */}
                  <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Texto Completo de {osCodigo} ({nota.nombreArchivo || 'Documento'})
                    </div>
                    {lineasContenido.length === 0 ? (
                      <p className="text-xs text-slate-500">Sin texto extraído disponible.</p>
                    ) : (
                      <div className="space-y-1 font-mono text-[11px] leading-relaxed max-h-[340px] overflow-y-auto pr-1">
                        {lineasContenido.map((linea, idx) => {
                          const resalta =
                            codigoPlanoNorm.length >= 4 &&
                            normalizarTextoPlano(linea.replace(/_/g, '-')).includes(codigoPlanoNorm);
                          return (
                            <div
                              key={idx}
                              className={
                                resalta
                                  ? 'px-2 py-1 rounded bg-amber-500/20 border border-amber-500/40 text-amber-100 font-semibold'
                                  : 'text-slate-300 px-1'
                              }
                            >
                              {linea}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
