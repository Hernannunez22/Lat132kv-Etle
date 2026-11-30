import React, { useEffect, useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ExternalLink,
  Cloud,
  FileCheck2,
  Loader2,
  Search,
  FolderOpen,
} from 'lucide-react';
import type { EstadoAprobacionPlano, NotaLibro, Plano } from '../../types';
import { useApp } from '../../context/AppContext';
import { getGoogleDriveAccessToken } from '../../utils/googleAuth';
import {
  buildDrivePreviewUrl,
  buildDriveViewUrl,
  extractDriveFileId,
  obtenerCodigoDisplayOS,
} from '../../utils/planoAprobacion';

interface VisorPlanoAprobadoModalProps {
  plano: Plano;
  estado: EstadoAprobacionPlano;
  ordenServicio: NotaLibro | null;
  ordenServicioCodigo: string | null;
  observacionTexto: string | null;
  archivoPlanoNombre?: string | null;
  r2FallbackUrl: string;
  onClose: () => void;
  onAbrirOrdenServicio: () => void;
}

interface DriveMatchItem {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
}

export const VisorPlanoAprobadoModal: React.FC<VisorPlanoAprobadoModalProps> = ({
  plano,
  estado,
  ordenServicio,
  ordenServicioCodigo,
  observacionTexto,
  archivoPlanoNombre,
  r2FallbackUrl,
  onClose,
  onAbrirOrdenServicio,
}) => {
  const { hasDriveToken, conectarGoogleDriveChat } = useApp();

  const osDisplayCode =
    obtenerCodigoDisplayOS(ordenServicio, ordenServicioCodigo) || ordenServicioCodigo;
  const initialFileId = extractDriveFileId(plano.urlDrive);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(initialFileId);
  const [selectedFileName, setSelectedFileName] = useState<string>(
    archivoPlanoNombre || plano.codigo
  );
  const [driveMatches, setDriveMatches] = useState<DriveMatchItem[]>([]);
  const [buscandoDrive, setBuscandoDrive] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [blobMime, setBlobMime] = useState<string>('application/pdf');
  const [loadingPdf, setLoadingPdf] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const buscarArchivoEnDrive = async (tokenOverride?: string) => {
    const token = tokenOverride || getGoogleDriveAccessToken();
    if (!token) return;
    setBuscandoDrive(true);
    setSearchError(null);
    try {
      const res = await fetch(
        `/api/drive/buscar-archivo?codigo=${encodeURIComponent(plano.codigo)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.exito) {
        throw new Error(json?.error || `Error buscando ${plano.codigo} en Drive`);
      }
      const list: DriveMatchItem[] = Array.isArray(json.archivos) ? json.archivos : [];
      setDriveMatches(list);
      const preferido =
        list.find(f => f.mimeType === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) ||
        list[0];
      if (preferido) {
        setSelectedFileId(preferido.id);
        setSelectedFileName(preferido.name);
      }
    } catch (err: any) {
      setSearchError(err?.message || 'No se pudo consultar Google Drive.');
    } finally {
      setBuscandoDrive(false);
    }
  };

  // Si no hay urlDrive pero Drive está conectado, buscar el PDF del plano automáticamente
  useEffect(() => {
    if (initialFileId || !hasDriveToken) return;
    void buscarArchivoEnDrive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFileId, hasDriveToken, plano.codigo]);

  // Descargar binario autenticado para embeber PDF directamente dentro de iframe sin bloqueo de cookies
  useEffect(() => {
    if (!selectedFileId || !hasDriveToken) {
      setBlobUrl(null);
      return;
    }
    const token = getGoogleDriveAccessToken();
    if (!token) return;

    let cancelled = false;
    let createdUrl: string | null = null;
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
        createdUrl = URL.createObjectURL(blob);
        setBlobMime(ctype);
        setBlobUrl(createdUrl);
      })
      .catch((err: any) => {
        if (!cancelled) {
          setPdfError(err?.message || 'No se pudo descargar el PDF para vista previa.');
          setBlobUrl(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPdf(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [selectedFileId, hasDriveToken]);

  const urlR2Final = plano.urlR2 || r2FallbackUrl;
  const drivePreviewFallback = buildDrivePreviewUrl(selectedFileId || plano.urlDrive);
  const driveViewExternal = buildDriveViewUrl(selectedFileId || plano.urlDrive) || plano.urlDrive;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl h-[93vh] bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-800 flex items-start justify-between gap-3 bg-slate-950/80">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300 bg-emerald-950/70 border border-emerald-700/50 px-2 py-0.5 rounded">
                Plano
              </span>
              <span className="font-mono text-sm font-bold text-sky-300">{plano.codigo}</span>
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-sky-950 text-sky-300 border border-sky-800">
                Rev {plano.revision || 'EO'}
              </span>
              {estado === 'aprobado' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-950 text-emerald-300 border border-emerald-700/70">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Aprobado (APC)
                </span>
              )}
              {estado === 'aprobado_con_observaciones' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-950 text-amber-300 border border-amber-700/70">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Aprobado c/ Observaciones
                </span>
              )}
              {estado === 'observado' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-rose-950 text-rose-300 border border-rose-700/70">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Observado
                </span>
              )}
              {estado === 'en_revision' && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-slate-700">
                  <Clock className="w-3.5 h-3.5" />
                  {plano.emitido === false || /pendiente.*emisi|sin emitir|en elaboraci/i.test(plano.estado || '')
                    ? 'Pendiente de Emisión'
                    : 'En Revisión'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-200 font-medium leading-snug">{plano.descripcion}</p>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-400">
              <span>{plano.proyecto}</span>
              <span>·</span>
              <span>{plano.disciplina}</span>
              {plano.fecha && (
                <>
                  <span>·</span>
                  <span className="font-mono">{plano.fecha}</span>
                </>
              )}
              {selectedFileName && selectedFileName !== plano.codigo && (
                <>
                  <span>·</span>
                  <span className="font-mono text-slate-300">Archivo: {selectedFileName}</span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            title="Cerrar visor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Barra de Nota / Orden de Servicio que certifica la aprobación + Observaciones */}
        {(ordenServicio || ordenServicioCodigo || observacionTexto) && (
          <div className="px-4 py-2.5 border-b border-slate-800 bg-slate-900/95 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0 space-y-1">
              {(ordenServicio || ordenServicioCodigo) && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-200 inline-flex items-center gap-1.5">
                    <FileCheck2 className="w-3.5 h-3.5 text-sky-400" />
                    Nota que indica la aprobación ({ordenServicio?.tipoNota || 'Orden de Servicio'}):
                  </span>
                  <span className="font-mono font-bold text-sky-300">
                    {osDisplayCode}
                  </span>
                  {ordenServicio?.fecha && (
                    <span className="font-mono text-[11px] text-slate-400">
                      ({ordenServicio.fecha})
                    </span>
                  )}
                  {ordenServicio && (
                    <span className="text-[11px] text-slate-400">
                      {ordenServicio.actorEmisor} ➔ {ordenServicio.actorReceptor}
                    </span>
                  )}
                </div>
              )}
              {observacionTexto && (
                <div className="text-[11px] text-amber-200 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-amber-300">Observación: </strong>
                    {observacionTexto}
                  </span>
                </div>
              )}
            </div>

            {(ordenServicio || ordenServicioCodigo) && (
              <button
                type="button"
                onClick={onAbrirOrdenServicio}
                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap self-start sm:self-auto"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                <span>Ver Nota ({osDisplayCode})</span>
              </button>
            )}
          </div>
        )}

        {/* Toolbar de acciones de archivo */}
        <div className="px-4 py-2 border-b border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {driveMatches.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-400">Archivo Drive:</span>
                <select
                  value={selectedFileId || ''}
                  onChange={e => {
                    const match = driveMatches.find(m => m.id === e.target.value);
                    if (match) {
                      setSelectedFileId(match.id);
                      setSelectedFileName(match.name);
                    }
                  }}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200 max-w-[260px]"
                >
                  {driveMatches.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {!selectedFileId && hasDriveToken && !buscandoDrive && (
              <button
                type="button"
                onClick={() => void buscarArchivoEnDrive()}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Search className="w-3 h-3" />
                <span>Buscar archivo en Google Drive</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {driveViewExternal && (
              <a
                href={driveViewExternal}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5 text-sky-400" />
                <span>Abrir en Drive</span>
              </a>
            )}
            <a
              href={urlR2Final}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-sky-950 hover:bg-sky-900 border border-sky-800/70 text-sky-200 text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              <Cloud className="w-3.5 h-3.5 text-sky-400" />
              <span>Descargar R2 Backup</span>
            </a>
          </div>
        </div>

        {/* Área de previsualización del plano */}
        <div className="flex-1 min-h-0 p-3 bg-slate-950 flex flex-col">
          {buscandoDrive ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
              <span>Buscando plano {plano.codigo} en Google Drive...</span>
            </div>
          ) : selectedFileId ? (
            loadingPdf ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                <span>Descargando plano "{selectedFileName}" para vista previa...</span>
              </div>
            ) : blobUrl && blobMime.includes('pdf') ? (
              <iframe
                src={blobUrl}
                title={`Plano ${plano.codigo}`}
                className="w-full h-full rounded-xl border border-slate-800 bg-white"
              />
            ) : drivePreviewFallback ? (
              <div className="flex-1 flex flex-col gap-2 min-h-0">
                {pdfError && (
                  <div className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-400 flex items-center justify-between gap-2">
                    <span>Usando visor embebido de Drive ({pdfError})</span>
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
                  title={`Visor Drive ${plano.codigo}`}
                  className="w-full flex-1 rounded-xl border border-slate-800 bg-white"
                  allow="autoplay"
                />
              </div>
            ) : null
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 max-w-lg mx-auto space-y-3">
              <FolderOpen className="w-10 h-10 text-slate-600" />
              <div className="text-sm font-bold text-slate-100">
                {hasDriveToken
                  ? `No se encontró el archivo "${plano.codigo}" en Google Drive`
                  : `Conecta Google Drive para ver el plano "${plano.codigo}" aquí mismo`}
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                {searchError
                  ? searchError
                  : hasDriveToken
                    ? 'Verifica que el PDF del plano exista en tu carpeta compartida de Google Drive o descárgalo desde Cloudflare R2.'
                    : 'Al conectar Google Drive buscamos automáticamente el PDF del plano por su código y lo mostramos dentro de esta ventana.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {!hasDriveToken && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await conectarGoogleDriveChat({ forceConsent: false });
                      if (ok) void buscarArchivoEnDrive();
                    }}
                    className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Conectar Google Drive</span>
                  </button>
                )}
                <a
                  href={urlR2Final}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  <span>Abrir en Cloudflare R2</span>
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
