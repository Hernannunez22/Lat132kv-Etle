import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';
import {
  Plano,
  Hito,
  Interferencia,
  NotaAudio,
  FotoCampo,
  NotaLibro,
} from '../types';
import {
  PLANOS_INICIALES_FIJOS,
  HITOS_CONTRATUALES_INICIALES_FIJOS,
  INTERFERENCIAS_INICIALES,
  TOTAL_PLANIFICADOS_CONTRATO_GLOBAL,
  PLANIFICADOS_POR_FRENTE_CONTRATO,
} from '../data/initialData';
import { apiFetch, readJsonResponse, tryReadJsonResponse } from '../utils/apiClient';
import {
  DEFAULT_DRIVE_ROOT_FOLDER_ID,
  DEFAULT_ELENCOS_FOLDER_ID,
  getGoogleDriveAccessToken,
  runWithDriveToken,
  subscribeDriveToken,
  setDriveNeedsReauth,
  esErrorPermisoOAuthDrive,
} from '../utils/googleAuth';
import { isFirestoreSafeForWrite } from '../firebase';
import { baseCodigoPlano, normalizarCodigoKey } from '../utils/planoAprobacion';
import {
  FIRESTORE_AUTO_SYNC_WRITES,
  deleteWorkspaceSubdoc,
  syncAudioCampoToFirestore,
  syncFotoCampoToFirestore,
  syncHitosCollectionToFirestore,
  syncNotaLibroToFirestore,
  syncNotasLibroCollectionToFirestore,
  syncWorkspaceSettingsFields,
} from '../utils/firestoreSync';
import { useUI } from './UIContext';
import { useAuth } from './AuthContext';
import { useDrive } from './DriveContext';

export function filtrarInterferenciasRealesCache(lista: any[]): Interferencia[] {
  if (!Array.isArray(lista)) return [];
  // Purgar datos ficticios anteriores (INT-1..INT-5 sin origen Drive real)
  return lista.filter(
    item => item && (item.origen === 'drive' || !/^INT-[1-5]$/.test(String(item.id || '')))
  );
}

export interface ObraContextType {
  planos: Plano[];
  setPlanos: React.Dispatch<React.SetStateAction<Plano[]>>;
  hitos: Hito[];
  setHitos: React.Dispatch<React.SetStateAction<Hito[]>>;
  saveHitos: (nuevosHitos: Hito[]) => Promise<void>;
  totalPlanificados: number;
  setTotalPlanificados: React.Dispatch<React.SetStateAction<number>>;
  planificadosPorFrente: Record<string, number>;
  setPlanificadosPorFrente: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  elencosMeta: {
    fuente: string;
    ultimaSincronizacion: string | null;
    archivosAnalizados: number;
    folderId: string;
    totalEmitidosElenco?: number;
    totalPendientesElenco?: number;
    archivosEmitidosDrive?: number;
    tieneElencoMaestro?: boolean;
    emitidosPorFrente?: Record<string, number>;
    pendientesPorFrente?: Record<string, number>;
    esLecturaCompleta?: boolean;
    advertencias?: string[];
  };
  setElencosMeta: React.Dispatch<
    React.SetStateAction<{
      fuente: string;
      ultimaSincronizacion: string | null;
      archivosAnalizados: number;
      folderId: string;
      totalEmitidosElenco?: number;
      totalPendientesElenco?: number;
      archivosEmitidosDrive?: number;
      tieneElencoMaestro?: boolean;
      emitidosPorFrente?: Record<string, number>;
      pendientesPorFrente?: Record<string, number>;
      esLecturaCompleta?: boolean;
      advertencias?: string[];
    }>
  >;
  aplicarResultadoElencos: (elData: any, options?: { syncCloud?: boolean }) => void;
  sincronizarElencosDrive: (params?: {
    accessToken?: string;
    folderId?: string;
  }) => Promise<{
    totalPlanificados: number;
    totalEmitidos: number;
    totalPendientes: number;
    porFrente: Record<string, number>;
    emitidosPorFrente: Record<string, number>;
    pendientesPorFrente: Record<string, number>;
    fuente: string;
    advertencias?: string[];
  }>;
  megabytesR2: string;
  setMegabytesR2: React.Dispatch<React.SetStateAction<string>>;
  sincronizarDatos: () => Promise<void>;
  ultimoInforme: string;
  setUltimoInforme: (inf: string) => void;
  setUltimoInformeState: React.Dispatch<React.SetStateAction<string>>;
  interferencias: Interferencia[];
  setInterferencias: React.Dispatch<React.SetStateAction<Interferencia[]>>;
  sincronizarInterferenciasDrive: (params?: {
    accessToken?: string;
    folderId?: string;
    forzarRelectura?: boolean;
  }) => Promise<{
    carpetaInterferenciasNombre: string;
    subcarpetasDetectadas: number;
    subcarpetasProcesadas: number;
    interferencias: Interferencia[];
    erroresCarpetas: Array<{ carpeta: string; error: string }>;
  }>;
  hidratarInterferenciasEnServidorLocal: (lista: Interferencia[]) => Promise<void>;
  notasLibro: NotaLibro[];
  setNotasLibro: React.Dispatch<React.SetStateAction<NotaLibro[]>>;
  archivosPendientesNotasLibro: number;
  escaneoTruncadoNotasLibro: boolean;
  sincronizarNotasLibroDrive: (params?: {
    accessToken?: string;
    folderId?: string;
    forzarRelectura?: boolean;
    continuarLote?: boolean;
  }) => Promise<{
    carpetaRaizNombre: string;
    carpetasEscaneadas: number;
    archivosDetectados: number;
    archivosOmitidosSinCodigo: number;
    notasNuevas: number;
    notasActualizadas: number;
    notasOmitidasPorExistentes: number;
    archivosPendientes: number;
    escaneoTruncado: boolean;
    notasLibro: NotaLibro[];
    erroresArchivos: Array<{ nombre: string; error: string }>;
  }>;
  subirNotaLibroArchivo: (file: File) => Promise<{ nota: NotaLibro; notasLibro: NotaLibro[] }>;
  registrarNotaLibroTexto: (payload: {
    titulo?: string;
    contenidoTexto: string;
  }) => Promise<{ nota: NotaLibro; notasLibro: NotaLibro[] }>;
  actualizarNotaLibro: (
    id: string,
    cambios: Partial<
      Pick<
        NotaLibro,
        | 'codigo'
        | 'tipoNota'
        | 'actorEmisor'
        | 'emisorDetalle'
        | 'actorReceptor'
        | 'receptorDetalle'
        | 'sentido'
        | 'estadoRespuesta'
        | 'referenciasNotas'
        | 'resumen'
      >
    >
  ) => Promise<void>;
  eliminarNotaLibro: (id: string) => Promise<void>;
  hidratarNotasLibroEnServidorLocal: (lista: NotaLibro[]) => Promise<void>;
  notasCampo: string;
  setNotasCampo: (notas: string) => void;
  setNotasCampoState: React.Dispatch<React.SetStateAction<string>>;
  fotosCampo: FotoCampo[];
  setFotosCampo: React.Dispatch<React.SetStateAction<FotoCampo[]>>;
  addFoto: (foto: FotoCampo) => void;
  actualizarFotoAnalisis: (id: string, analisisIA: string) => void;
  deleteFoto: (id: string) => void;
  audiosCampo: NotaAudio[];
  setAudiosCampo: React.Dispatch<React.SetStateAction<NotaAudio[]>>;
  addAudio: (audio: NotaAudio) => void;
  actualizarAudioTranscripcion: (id: string, transcripcion: string) => void;
  deleteAudio: (id: string) => void;
}

const ObraContext = createContext<ObraContextType | undefined>(undefined);

const ELENCOS_CACHE_VERSION = 6;

export const ObraProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { setConnectionStatus, setIsSyncing } = useUI();
  const { config, cloudSessionRef } = useAuth();
  const { setHasDriveToken, registrarSyncDrive, driveFolderId } = useDrive();

  const [megabytesR2, setMegabytesR2] = useState<string>('0 MB');
  const [totalPlanificados, setTotalPlanificados] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('cache_elencos_meta_132kv');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          Number(parsed?.parserVersion) === ELENCOS_CACHE_VERSION &&
          parsed?.elencosMeta?.tieneElencoMaestro !== false &&
          Number.isFinite(Number(parsed?.totalPlanificados)) &&
          Number(parsed.totalPlanificados) > 0
        ) {
          return Math.round(Number(parsed.totalPlanificados));
        }
      }
    } catch {}
    return TOTAL_PLANIFICADOS_CONTRATO_GLOBAL;
  });
  const [planificadosPorFrente, setPlanificadosPorFrente] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem('cache_elencos_meta_132kv');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          Number(parsed?.parserVersion) === ELENCOS_CACHE_VERSION &&
          parsed?.elencosMeta?.tieneElencoMaestro !== false &&
          parsed?.planificadosPorFrente &&
          typeof parsed.planificadosPorFrente === 'object'
        ) {
          return {
            ...PLANIFICADOS_POR_FRENTE_CONTRATO,
            ...(parsed.planificadosPorFrente as Record<string, number>),
          };
        }
      }
    } catch {}
    return { ...PLANIFICADOS_POR_FRENTE_CONTRATO };
  });
  const [elencosMeta, setElencosMeta] = useState<{
    fuente: string;
    ultimaSincronizacion: string | null;
    archivosAnalizados: number;
    folderId: string;
    totalEmitidosElenco?: number;
    totalPendientesElenco?: number;
    archivosEmitidosDrive?: number;
    tieneElencoMaestro?: boolean;
    emitidosPorFrente?: Record<string, number>;
    pendientesPorFrente?: Record<string, number>;
    esLecturaCompleta?: boolean;
    advertencias?: string[];
  }>(() => {
    try {
      const saved = localStorage.getItem('cache_elencos_meta_132kv');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          Number(parsed?.parserVersion) === ELENCOS_CACHE_VERSION &&
          parsed?.elencosMeta &&
          typeof parsed.elencosMeta === 'object' &&
          parsed.elencosMeta.tieneElencoMaestro !== false
        ) {
          return {
            fuente: String(parsed.elencosMeta.fuente || 'Google Drive Elencos'),
            ultimaSincronizacion: parsed.elencosMeta.ultimaSincronizacion || null,
            archivosAnalizados: Number(parsed.elencosMeta.archivosAnalizados || 0),
            folderId: String(parsed.elencosMeta.folderId || DEFAULT_ELENCOS_FOLDER_ID),
            totalEmitidosElenco: parsed.elencosMeta.totalEmitidosElenco,
            totalPendientesElenco: parsed.elencosMeta.totalPendientesElenco,
            archivosEmitidosDrive: parsed.elencosMeta.archivosEmitidosDrive,
            tieneElencoMaestro: Boolean(parsed.elencosMeta.tieneElencoMaestro ?? true),
            emitidosPorFrente: parsed.elencosMeta.emitidosPorFrente,
            pendientesPorFrente: parsed.elencosMeta.pendientesPorFrente,
            esLecturaCompleta: parsed.elencosMeta.esLecturaCompleta,
            advertencias: Array.isArray(parsed.elencosMeta.advertencias)
              ? parsed.elencosMeta.advertencias
              : [],
          };
        }
      }
    } catch {}
    return {
      fuente: 'Catálogo de planos cargados',
      ultimaSincronizacion: null,
      archivosAnalizados: 0,
      folderId: DEFAULT_ELENCOS_FOLDER_ID,
      tieneElencoMaestro: false,
    };
  });

  const [archivosPendientesNotasLibro, setArchivosPendientesNotasLibro] = useState<number>(0);
  const [escaneoTruncadoNotasLibro, setEscaneoTruncadoNotasLibro] = useState<boolean>(false);

  const [notasLibro, setNotasLibro] = useState<NotaLibro[]>(() => {
    try {
      const saved = localStorage.getItem('cache_notas_libro_132kv');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [planos, setPlanos] = useState<Plano[]>(() => {
    try {
      let cacheEsVigente = false;
      try {
        const metaRaw = localStorage.getItem('cache_elencos_meta_132kv');
        if (metaRaw) {
          const metaParsed = JSON.parse(metaRaw);
          cacheEsVigente = Number(metaParsed?.parserVersion) === ELENCOS_CACHE_VERSION;
        }
      } catch {}

      const saved = localStorage.getItem('cache_planos_132kv');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Purgar cualquier catálogo contaminado por versiones anteriores (< v6) con filas del Elenco
          const pareceContaminado =
            !cacheEsVigente ||
            parsed.length > 180 ||
            parsed.some((p: any) => p && p.emitido === false);
          if (pareceContaminado) {
            const limpios = parsed.filter(
              (p: any) =>
                p &&
                p.emitido !== false &&
                Boolean(
                  p.urlDrive ||
                    p.urlR2 ||
                    p.driveModifiedTime ||
                    p.selloApc ||
                    p.ordenServicioCodigo
                )
            );
            const resultado = limpios.length > 0 ? limpios : PLANOS_INICIALES_FIJOS;
            try {
              localStorage.setItem('cache_planos_132kv', JSON.stringify(resultado));
            } catch {}
            return resultado;
          }
          return parsed;
        }
      }
    } catch (e) {
      console.error(e);
    }
    return PLANOS_INICIALES_FIJOS;
  });
  const planosRef = useRef<Plano[]>(planos);
  useEffect(() => {
    planosRef.current = planos;
  }, [planos]);

  const [hitos, setHitos] = useState<Hito[]>(() => {
    try {
      const saved = localStorage.getItem('cache_hitos_obra_132kv');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {
      console.error(e);
    }
    return HITOS_CONTRATUALES_INICIALES_FIJOS;
  });

  const [interferencias, setInterferencias] = useState<Interferencia[]>(() => {
    try {
      const saved = localStorage.getItem('cache_interferencias_132kv');
      if (saved) {
        const parsed = JSON.parse(saved);
        const reales = filtrarInterferenciasRealesCache(parsed);
        if (reales.length !== (Array.isArray(parsed) ? parsed.length : 0)) {
          localStorage.setItem('cache_interferencias_132kv', JSON.stringify(reales));
        }
        return reales;
      }
    } catch (e) {
      console.error(e);
    }
    return INTERFERENCIAS_INICIALES;
  });

  const [notasCampo, setNotasCampoState] = useState<string>(() => {
    return localStorage.getItem('notas_obra_132kv') || '';
  });

  const [audiosCampo, setAudiosCampo] = useState<NotaAudio[]>(() => {
    try {
      const saved = localStorage.getItem('audios_obra_132kv');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [fotosCampo, setFotosCampo] = useState<FotoCampo[]>(() => {
    try {
      const saved = localStorage.getItem('fotos_obra_132kv');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [ultimoInforme, setUltimoInformeState] = useState<string>('');

  const notasLibroHydratedSigRef = useRef<string>('');
  const interferenciasHydratedSigRef = useRef<string>('');

  // Hidrata Notas de Libro sincronizadas desde Firestore en la memoria del servidor local
  const hidratarNotasLibroEnServidorLocal = useCallback(async (lista: NotaLibro[]) => {
    if (!Array.isArray(lista) || lista.length === 0) return;
    const firma = lista.map(n => `${n.id}:${n.estadoRespuesta}:${n.actorEmisor}`).join('|');
    if (notasLibroHydratedSigRef.current === firma) return;
    notasLibroHydratedSigRef.current = firma;
    try {
      await apiFetch('/api/notas-libro/hidratar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notasLibro: lista, compact: true }),
      });
    } catch {
      notasLibroHydratedSigRef.current = '';
    }
  }, []);

  const hidratarInterferenciasEnServidorLocal = useCallback(async (lista: Interferencia[]) => {
    if (!Array.isArray(lista) || lista.length === 0) return;
    const firma = lista.map(x => `${x.id}:${x.estadoTramite}:${x.fechaDocumento || ''}`).join('|');
    if (interferenciasHydratedSigRef.current === firma) return;
    interferenciasHydratedSigRef.current = firma;
    try {
      await apiFetch('/api/interferencias/hidratar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interferencias: lista }),
      });
    } catch {
      interferenciasHydratedSigRef.current = '';
    }
  }, []);

  // Sincronización REAL de Interferencias y Cruces desde carpeta "interferencias" en Google Drive
  const sincronizarInterferenciasDrive = useCallback(
    async (params?: {
      accessToken?: string;
      folderId?: string;
      forzarRelectura?: boolean;
      isBackground?: boolean;
    }) => {
      const data = await runWithDriveToken(async token => {
        const res = await apiFetch('/api/interferencias/sincronizar-drive', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            folderId: params?.folderId || DEFAULT_DRIVE_ROOT_FOLDER_ID,
            forzarRelectura: Boolean(params?.forzarRelectura),
          }),
        });
        const json = await readJsonResponse(
          res,
          'Error sincronizando carpeta "interferencias" desde Drive'
        );
        if (!res.ok || !json?.exito) {
          throw new Error(
            json?.error ||
              `Error sincronizando carpeta "interferencias" desde Drive (HTTP ${res.status})`
          );
        }
        return json;
      }, params?.accessToken, params?.isBackground);

      const nuevas: Interferencia[] = Array.isArray(data.interferencias) ? data.interferencias : [];
      setInterferencias(nuevas);
      try {
        localStorage.setItem('cache_interferencias_132kv', JSON.stringify(nuevas));
      } catch {}
      registrarSyncDrive('Interferencias y Cruces', `${nuevas.length} cruces sincronizados desde Drive`);

      return {
        carpetaInterferenciasNombre: String(data.carpetaInterferenciasNombre || 'interferencias'),
        subcarpetasDetectadas: Number(data.subcarpetasDetectadas || 0),
        subcarpetasProcesadas: Number(data.subcarpetasProcesadas || 0),
        interferencias: nuevas,
        erroresCarpetas: Array.isArray(data.erroresCarpetas) ? data.erroresCarpetas : [],
      };
    },
    [registrarSyncDrive]
  );

  // Sincronización y gestión de Notas de Libro (Libro de Comunicaciones con Actores y Q&A)
  const sincronizarNotasLibroDrive = useCallback(
    async (params?: {
      accessToken?: string;
      folderId?: string;
      forzarRelectura?: boolean;
      continuarLote?: boolean;
      isBackground?: boolean;
    }) => {
      const data = await runWithDriveToken(async token => {
        const res = await apiFetch('/api/notas-libro/sincronizar-drive', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            folderId: params?.folderId || DEFAULT_DRIVE_ROOT_FOLDER_ID,
            forzarRelectura: Boolean(params?.forzarRelectura),
            continuarLote: Boolean(params?.continuarLote),
          }),
        });
        const json = await readJsonResponse(
          res,
          'Error sincronizando Notas de Libro desde Drive'
        );
        if (!res.ok || !json?.exito) {
          throw new Error(
            json?.error || `Error sincronizando Notas de Libro desde Drive (HTTP ${res.status})`
          );
        }
        return json;
      }, params?.accessToken, params?.isBackground);

      const nuevas: NotaLibro[] = Array.isArray(data.notasLibro) ? data.notasLibro : [];
      setNotasLibro(nuevas);
      setArchivosPendientesNotasLibro(Number(data.archivosPendientes || 0));
      setEscaneoTruncadoNotasLibro(Boolean(data.escaneoTruncado));
      try {
        localStorage.setItem('cache_notas_libro_132kv', JSON.stringify(nuevas));
      } catch {}
      registrarSyncDrive('Libro de Comunicaciones', `${nuevas.length} notas indexadas desde Drive`);

      return {
        carpetaRaizNombre: String(data.carpetaRaizNombre || 'Google Drive'),
        carpetasEscaneadas: Number(data.carpetasEscaneadas || 0),
        archivosDetectados: Number(data.archivosDetectados || 0),
        archivosOmitidosSinCodigo: Number(data.archivosOmitidosSinCodigo || 0),
        notasNuevas: Number(data.notasNuevas || 0),
        notasActualizadas: Number(data.notasActualizadas || 0),
        notasOmitidasPorExistentes: Number(data.notasOmitidasPorExistentes || 0),
        archivosPendientes: Number(data.archivosPendientes || 0),
        escaneoTruncado: Boolean(data.escaneoTruncado),
        notasLibro: nuevas,
        erroresArchivos: Array.isArray(data.erroresArchivos) ? data.erroresArchivos : [],
      };
    },
    [registrarSyncDrive]
  );

  const subirNotaLibroArchivo = useCallback(
    async (file: File) => {
      const res = await apiFetch('/api/notas-libro/subir', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-nota-nombre': encodeURIComponent(file.name),
          'x-nota-mime': file.type || 'application/pdf',
        },
        body: file,
      });
      const data = await readJsonResponse(res, 'No se pudo leer la nota de libro');
      if (!res.ok || !data?.exito) {
        throw new Error(data?.error || `No se pudo leer la nota (HTTP ${res.status})`);
      }
      const anteriores = [...notasLibro];
      const lista: NotaLibro[] = Array.isArray(data.notasLibro) ? data.notasLibro : [];
      setNotasLibro(lista);
      try {
        localStorage.setItem('cache_notas_libro_132kv', JSON.stringify(lista));
      } catch {}

      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        syncNotasLibroCollectionToFirestore(sess, lista, anteriores).catch(() => {});
      }
      return { nota: data.nota as NotaLibro, notasLibro: lista };
    },
    [notasLibro, cloudSessionRef]
  );

  const registrarNotaLibroTexto = useCallback(
    async (payload: { titulo?: string; contenidoTexto: string }) => {
      const res = await apiFetch('/api/notas-libro/registrar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await readJsonResponse(res, 'Error registrando nota de libro');
      if (!res.ok || !data?.exito) {
        throw new Error(data?.error || `Error registrando nota (HTTP ${res.status})`);
      }
      const anteriores = [...notasLibro];
      const lista: NotaLibro[] = Array.isArray(data.notasLibro) ? data.notasLibro : [];
      setNotasLibro(lista);
      try {
        localStorage.setItem('cache_notas_libro_132kv', JSON.stringify(lista));
      } catch {}

      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        syncNotasLibroCollectionToFirestore(sess, lista, anteriores).catch(() => {});
      }
      return { nota: data.nota as NotaLibro, notasLibro: lista };
    },
    [notasLibro, cloudSessionRef]
  );

  const actualizarNotaLibro = useCallback(
    async (
      id: string,
      cambios: Partial<
        Pick<
          NotaLibro,
          | 'codigo'
          | 'tipoNota'
          | 'actorEmisor'
          | 'emisorDetalle'
          | 'actorReceptor'
          | 'receptorDetalle'
          | 'sentido'
          | 'estadoRespuesta'
          | 'referenciasNotas'
          | 'resumen'
        >
      >
    ) => {
      const res = await apiFetch(`/api/notas-libro/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cambios),
      });
      const data = await readJsonResponse(res, 'Error actualizando nota de libro');
      if (!res.ok || !data?.exito) {
        throw new Error(data?.error || 'No se pudo actualizar la nota de libro');
      }
      const anteriores = [...notasLibro];
      const lista: NotaLibro[] = Array.isArray(data.notasLibro) ? data.notasLibro : anteriores;
      setNotasLibro(lista);
      try {
        localStorage.setItem('cache_notas_libro_132kv', JSON.stringify(lista));
      } catch {}

      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        if (data.nota) {
          await syncNotaLibroToFirestore(sess, data.nota as NotaLibro).catch(() => {});
        } else {
          await syncNotasLibroCollectionToFirestore(sess, lista, anteriores).catch(() => {});
        }
      }
    },
    [notasLibro, cloudSessionRef]
  );

  const eliminarNotaLibro = useCallback(
    async (id: string) => {
      const anteriores = [...notasLibro];
      const res = await apiFetch(`/api/notas-libro/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('No se pudo eliminar la nota de libro');
      const data = await tryReadJsonResponse(res);
      const lista: NotaLibro[] = Array.isArray(data?.notasLibro)
        ? data.notasLibro
        : anteriores.filter(n => n.id !== id);
      setNotasLibro(lista);
      try {
        localStorage.setItem('cache_notas_libro_132kv', JSON.stringify(lista));
      } catch {}

      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        await deleteWorkspaceSubdoc(sess, 'notas_libro', id).catch(() => {});
        await syncNotasLibroCollectionToFirestore(sess, lista, lista).catch(() => {});
      }
    },
    [notasLibro, cloudSessionRef]
  );

  // Lectura directa desde Google Drive al estado de React + localStorage (sin escrituras automáticas a Firestore)
  const aplicarResultadoElencos = useCallback((elData: any, _options?: { syncCloud?: boolean }) => {
    if (!elData || elData.exito === false) return;
    if (
      Number(elData.parserVersion || 0) > 0 &&
      Number(elData.parserVersion) !== ELENCOS_CACHE_VERSION
    ) {
      return;
    }
    const totalEl = Number(elData.totalPlanificados);
    if (
      !Number.isFinite(totalEl) ||
      totalEl <= 0 ||
      elData.esLecturaCompleta === false ||
      elData.tieneElencoMaestro === false
    ) {
      return;
    }

    const totalPlanificadosClean = Math.round(totalEl);
    const totalEmitidosRaw = Number(elData.totalEmitidos);
    const totalEmitidosClean = Number.isFinite(totalEmitidosRaw)
      ? Math.max(0, Math.min(totalPlanificadosClean, Math.round(totalEmitidosRaw)))
      : undefined;
    const totalPendientesClean =
      totalEmitidosClean !== undefined
        ? Math.max(0, totalPlanificadosClean - totalEmitidosClean)
        : undefined;

    const rawPorFrente =
      elData.porFrente && typeof elData.porFrente === 'object'
        ? (elData.porFrente as Record<string, number>)
        : {};
    const nextPorFrente: Record<string, number> = { ...PLANIFICADOS_POR_FRENTE_CONTRATO };
    for (const [k, v] of Object.entries(rawPorFrente)) {
      const num = Number(v);
      if (Number.isFinite(num) && num > 0) {
        nextPorFrente[k] = Math.round(num);
      }
    }

    const nextMeta = {
      fuente: String(elData.fuente || 'Google Drive Elencos'),
      ultimaSincronizacion: elData.ultimaSincronizacion || new Date().toISOString(),
      archivosAnalizados: Array.isArray(elData.archivosAnalizados)
        ? elData.archivosAnalizados.length
        : 0,
      folderId: String(elData.folderId || DEFAULT_ELENCOS_FOLDER_ID),
      totalEmitidosElenco: totalEmitidosClean,
      totalPendientesElenco: totalPendientesClean,
      archivosEmitidosDrive: Number(elData.archivosEmitidosDrive || 0),
      tieneElencoMaestro: Boolean(elData.tieneElencoMaestro ?? true),
      emitidosPorFrente:
        elData.emitidosPorFrente && typeof elData.emitidosPorFrente === 'object'
          ? (elData.emitidosPorFrente as Record<string, number>)
          : undefined,
      pendientesPorFrente:
        elData.pendientesPorFrente && typeof elData.pendientesPorFrente === 'object'
          ? (elData.pendientesPorFrente as Record<string, number>)
          : undefined,
      esLecturaCompleta: Boolean(elData.esLecturaCompleta ?? true),
      advertencias: Array.isArray(elData.advertencias) ? (elData.advertencias as string[]) : [],
    };

    setTotalPlanificados(totalPlanificadosClean);
    setPlanificadosPorFrente(nextPorFrente);
    setElencosMeta(nextMeta);

    try {
      localStorage.setItem(
        'cache_elencos_meta_132kv',
        JSON.stringify({
          parserVersion: ELENCOS_CACHE_VERSION,
          totalPlanificados: totalPlanificadosClean,
          planificadosPorFrente: nextPorFrente,
          elencosMeta: nextMeta,
        })
      );
    } catch {}

    const detallesFuente = Array.isArray(elData.planosEmitidosDrive)
      ? elData.planosEmitidosDrive
      : Array.isArray(elData.detallesPlanos)
        ? elData.detallesPlanos
        : [];
    // Nunca mezclar filas sin emisión real del Elenco dentro de `planos`:
    // solo aceptar archivos reales de planos emitidos detectados en Drive/OS.
    const detalles = detallesFuente.filter(
      (d: any) =>
        d &&
        d.emitido === true &&
        Boolean(d.urlDrive || d.driveModifiedTime || d.selloApc || d.ordenServicioCodigo)
    );

    if (detalles.length > 0) {
      const prevPlanos = planosRef.current;
      const prevByBaseKey = new Map<string, Plano>();
      for (const p of prevPlanos) {
        const key = baseCodigoPlano(p.codigo || '').replace(/[^A-Z0-9]/g, '');
        if (key && !prevByBaseKey.has(key)) {
          prevByBaseKey.set(key, p);
        }
      }

      const mapDetalles = new Map<string, any>();
      const detallesNormalizados: Plano[] = [];

      for (const d of detalles) {
        const codRaw = String(d?.codigo || '').trim();
        if (!codRaw) continue;
        const base = baseCodigoPlano(codRaw);
        const key = base.replace(/[^A-Z0-9]/g, '');
        if (!key || mapDetalles.has(key)) continue;
        mapDetalles.set(key, d);

        const prev = prevByBaseKey.get(key);
        const selloApc =
          typeof d.selloApc === 'boolean' ? d.selloApc : Boolean(prev?.selloApc);
        const estado =
          (d.estado && !/pendiente|sin emitir|no emitido/i.test(String(d.estado))
            ? d.estado
            : null) ||
          prev?.estado ||
          'En Revisión';

        detallesNormalizados.push({
          codigo: normalizarCodigoKey(base || codRaw),
          descripcion: d.descripcion || prev?.descripcion || '',
          disciplina: d.disciplina || prev?.disciplina || 'Ingeniería',
          revision: d.revision || prev?.revision || 'EO',
          proyecto: d.proyecto || prev?.proyecto || 'Sin asignar',
          estado,
          selloApc,
          emitido: true,
          ...(d.urlDrive || prev?.urlDrive ? { urlDrive: d.urlDrive || prev?.urlDrive } : {}),
          ...(prev?.urlR2 ? { urlR2: prev.urlR2 } : {}),
          ...(d.ordenServicioCodigo || prev?.ordenServicioCodigo
            ? { ordenServicioCodigo: d.ordenServicioCodigo || prev?.ordenServicioCodigo }
            : {}),
          ...(d.observacionesAprobacion || prev?.observacionesAprobacion
            ? {
                observacionesAprobacion:
                  d.observacionesAprobacion || prev?.observacionesAprobacion,
              }
            : {}),
          ...(d.fecha || prev?.fecha || d.driveModifiedTime || prev?.driveModifiedTime
            ? {
                fecha:
                  d.fecha ||
                  prev?.fecha ||
                  (d.driveModifiedTime || prev?.driveModifiedTime || '').slice(0, 10),
              }
            : {}),
          ...(d.driveModifiedTime || prev?.driveModifiedTime
            ? { driveModifiedTime: d.driveModifiedTime || prev?.driveModifiedTime }
            : {}),
        });
      }

      if (detallesNormalizados.length > 0) {
        let nextPlanos: Plano[];
        if (detallesNormalizados.length >= 20) {
          // Catálogo de archivos realmente emitidos detectados en Drive
          nextPlanos = detallesNormalizados;
        } else {
          const seenKeys = new Set<string>();
          nextPlanos = prevPlanos
            .filter(p => p.emitido !== false)
            .map(p => {
              const key = baseCodigoPlano(p.codigo || '').replace(/[^A-Z0-9]/g, '');
              seenKeys.add(key);
              const detMatch = detallesNormalizados.find(
                item => baseCodigoPlano(item.codigo).replace(/[^A-Z0-9]/g, '') === key
              );
              return detMatch ? { ...p, ...detMatch } : p;
            });
          for (const item of detallesNormalizados) {
            const key = baseCodigoPlano(item.codigo).replace(/[^A-Z0-9]/g, '');
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              nextPlanos.push(item);
            }
          }
        }

        setPlanos(nextPlanos);
        try {
          localStorage.setItem('cache_planos_132kv', JSON.stringify(nextPlanos));
        } catch {}
      }
    }
  }, []);

  const sincronizarElencosDrive = useCallback(
    async (params?: { accessToken?: string; folderId?: string; isBackground?: boolean }) => {
      const data = await runWithDriveToken(async token => {
        setHasDriveToken(true);
        const res = await apiFetch('/api/elencos/sincronizar-drive', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            folderId: params?.folderId || DEFAULT_ELENCOS_FOLDER_ID,
            rootFolderId: driveFolderId || DEFAULT_DRIVE_ROOT_FOLDER_ID,
            forzarRelectura: true,
          }),
        });
        const json = await readJsonResponse(
          res,
          'Error sincronizando carpeta de Elencos en Drive'
        );
        if (!res.ok || !json?.exito) {
          throw new Error(json?.error || `Error leyendo carpeta de Elencos (HTTP ${res.status})`);
        }
        if (
          !Number.isFinite(Number(json.totalPlanificados)) ||
          Number(json.totalPlanificados) <= 0 ||
          json.esLecturaCompleta === false ||
          json.tieneElencoMaestro === false
        ) {
          throw new Error(
            'La lectura de Google Drive no devolvió una planilla maestra de Elencos válida. No se sobreescribieron los datos.'
          );
        }
        return json;
      }, params?.accessToken, params?.isBackground);

      aplicarResultadoElencos(data, { syncCloud: false });
      const totalDetectados = Number(data.totalPlanificados || 0);
      const totalEmitidos = Number(data.totalEmitidos ?? 0);
      const totalPendientes = Math.max(0, totalDetectados - totalEmitidos);
      registrarSyncDrive(
        'Elencos Oficiales',
        `${totalEmitidos}/${totalDetectados} emitidos (${totalPendientes} pendientes)`
      );
      setConnectionStatus('Drive Directo ✓');
      return {
        totalPlanificados: totalDetectados,
        totalEmitidos,
        totalPendientes,
        porFrente: (data.porFrente || {}) as Record<string, number>,
        emitidosPorFrente: (data.emitidosPorFrente || {}) as Record<string, number>,
        pendientesPorFrente: (data.pendientesPorFrente || {}) as Record<string, number>,
        fuente: String(data.fuente || 'Google Drive Elencos'),
        advertencias: Array.isArray(data.advertencias) ? (data.advertencias as string[]) : [],
      };
    },
    [
      aplicarResultadoElencos,
      registrarSyncDrive,
      setHasDriveToken,
      setConnectionStatus,
      driveFolderId,
    ]
  );

  // Arranque inmediato en Modo Directo desde Google Drive (sin esperar a Firestore)
  const autoDriveBootTokenRef = useRef<string>('');
  const sincronizarElencosDriveRef = useRef(sincronizarElencosDrive);
  sincronizarElencosDriveRef.current = sincronizarElencosDrive;
  const sincronizarInterferenciasDriveRef = useRef(sincronizarInterferenciasDrive);
  sincronizarInterferenciasDriveRef.current = sincronizarInterferenciasDrive;
  const interferenciasCountRef = useRef<number>(interferencias.length);
  interferenciasCountRef.current = interferencias.length;

  useEffect(() => {
    let cancelado = false;
    (async () => {
      try {
        const [resEl, resInt, resNl] = await Promise.all([
          apiFetch('/api/elencos'),
          apiFetch('/api/interferencias'),
          apiFetch('/api/notas-libro'),
        ]);
        if (cancelado) return;
        if (resEl.ok) {
          const elData = await tryReadJsonResponse(resEl);
          if (elData?.exito) {
            aplicarResultadoElencos(elData);
            setConnectionStatus('Drive Directo ✓');
          }
        }
        if (resInt.ok && !cancelado) {
          const intData = await tryReadJsonResponse(resInt);
          if (Array.isArray(intData?.interferencias) && intData.interferencias.length > 0) {
            setInterferencias(intData.interferencias);
            try {
              localStorage.setItem(
                'cache_interferencias_132kv',
                JSON.stringify(intData.interferencias)
              );
            } catch {}
          }
        }
        if (resNl.ok && !cancelado) {
          const nlData = await tryReadJsonResponse(resNl);
          if (Array.isArray(nlData?.notasLibro) && nlData.notasLibro.length > 0) {
            setNotasLibro(nlData.notasLibro);
            try {
              localStorage.setItem('cache_notas_libro_132kv', JSON.stringify(nlData.notasLibro));
            } catch {}
          }
        }
      } catch {}
    })();
    return () => {
      cancelado = true;
    };
  }, [aplicarResultadoElencos, setConnectionStatus]);

  useEffect(() => {
    const dispararLecturaDirectaDrive = (token: string | null) => {
      setHasDriveToken(Boolean(token));
      if (!token) return;
      const sig = token.slice(-16);
      if (autoDriveBootTokenRef.current === sig) return;
      autoDriveBootTokenRef.current = sig;

      void sincronizarElencosDriveRef.current({ accessToken: token, isBackground: true }).catch(err => {
        if (esErrorPermisoOAuthDrive(err) || (err as any)?.code === 'auth/drive-needs-reauth') {
          setDriveNeedsReauth(true);
        } else {
          console.warn('[DirectDrive] Lectura automática de elencos diferida:', err);
        }
      });
      if (interferenciasCountRef.current === 0) {
        void sincronizarInterferenciasDriveRef.current({ accessToken: token, isBackground: true }).catch(err => {
          if (esErrorPermisoOAuthDrive(err) || (err as any)?.code === 'auth/drive-needs-reauth') {
            setDriveNeedsReauth(true);
          }
        });
      }
    };

    dispararLecturaDirectaDrive(getGoogleDriveAccessToken());
    return subscribeDriveToken(dispararLecturaDirectaDrive);
  }, [setHasDriveToken]);

  const notasTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setNotasCampo = useCallback(
    (txt: string) => {
      setNotasCampoState(txt);
      localStorage.setItem('notas_obra_132kv', txt);

      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        if (notasTimerRef.current) clearTimeout(notasTimerRef.current);
        notasTimerRef.current = setTimeout(() => {
          if (isFirestoreSafeForWrite()) {
            syncWorkspaceSettingsFields(sess, { notasCampo: txt }).catch(() => {});
          }
        }, 800);
      }
    },
    [cloudSessionRef]
  );

  const setUltimoInforme = useCallback(
    (inf: string) => {
      setUltimoInformeState(inf);
      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        syncWorkspaceSettingsFields(sess, { ultimoInforme: inf }).catch(() => {});
      }
    },
    [cloudSessionRef]
  );

  const addFoto = useCallback(
    (f: FotoCampo) => {
      setFotosCampo(prev => {
        const updated = [f, ...prev].slice(0, 10);
        try {
          localStorage.setItem('fotos_obra_132kv', JSON.stringify(updated));
        } catch (e) {
          console.warn('LocalStorage limit for photos:', e);
        }
        return updated;
      });
      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        syncFotoCampoToFirestore(sess, f).catch(() => {});
      }
    },
    [cloudSessionRef]
  );

  const actualizarFotoAnalisis = useCallback(
    (id: string, analisisIA: string) => {
      let fotoActualizada: FotoCampo | null = null;
      setFotosCampo(prev => {
        const updated = prev.map(f => {
          if (f.id === id) {
            fotoActualizada = { ...f, analisisIA };
            return fotoActualizada;
          }
          return f;
        });
        try {
          localStorage.setItem('fotos_obra_132kv', JSON.stringify(updated));
        } catch {}
        return updated;
      });
      const sess = cloudSessionRef.current;
      if (sess && fotoActualizada && isFirestoreSafeForWrite()) {
        syncFotoCampoToFirestore(sess, fotoActualizada).catch(() => {});
      }
    },
    [cloudSessionRef]
  );

  const deleteFoto = useCallback(
    (id: string) => {
      setFotosCampo(prev => {
        const updated = prev.filter(f => f.id !== id);
        localStorage.setItem('fotos_obra_132kv', JSON.stringify(updated));
        return updated;
      });
      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        deleteWorkspaceSubdoc(sess, 'fotos_campo', id).catch(() => {});
      }
    },
    [cloudSessionRef]
  );

  const addAudio = useCallback(
    (a: NotaAudio) => {
      setAudiosCampo(prev => {
        const updated = [a, ...prev].slice(0, 10);
        try {
          localStorage.setItem('audios_obra_132kv', JSON.stringify(updated));
        } catch (e) {
          console.warn('LocalStorage limit for audio:', e);
        }
        return updated;
      });
      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        syncAudioCampoToFirestore(sess, a).catch(() => {});
      }
    },
    [cloudSessionRef]
  );

  const actualizarAudioTranscripcion = useCallback(
    (id: string, transcripcion: string) => {
      let audioActualizado: NotaAudio | null = null;
      setAudiosCampo(prev => {
        const updated = prev.map(a => {
          if (a.id === id) {
            audioActualizado = { ...a, transcripcion };
            return audioActualizado;
          }
          return a;
        });
        try {
          localStorage.setItem('audios_obra_132kv', JSON.stringify(updated));
        } catch {}
        return updated;
      });
      const sess = cloudSessionRef.current;
      if (sess && audioActualizado && isFirestoreSafeForWrite()) {
        syncAudioCampoToFirestore(sess, audioActualizado).catch(() => {});
      }
    },
    [cloudSessionRef]
  );

  const deleteAudio = useCallback(
    (id: string) => {
      setAudiosCampo(prev => {
        const updated = prev.filter(a => a.id !== id);
        localStorage.setItem('audios_obra_132kv', JSON.stringify(updated));
        return updated;
      });
      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        deleteWorkspaceSubdoc(sess, 'audios_campo', id).catch(() => {});
      }
    },
    [cloudSessionRef]
  );

  const saveHitos = useCallback(
    async (nuevosHitos: Hito[]) => {
      const anteriores = [...hitos];
      setHitos(nuevosHitos);
      localStorage.setItem('cache_hitos_obra_132kv', JSON.stringify(nuevosHitos));

      const sess = cloudSessionRef.current;
      if (sess && isFirestoreSafeForWrite()) {
        syncHitosCollectionToFirestore(sess, nuevosHitos, anteriores).catch(err =>
          console.warn('[FirestoreSync] Error sincronizando hitos:', err)
        );
      }

      if (config.apiUrl && config.apiUrl.startsWith('http')) {
        let url = config.apiUrl;
        if (url.includes('/edit')) url = url.replace(/\/edit.*$/, '/exec');
        if (!url.endsWith('/exec')) url = url.replace(/\/?$/, '/exec');

        try {
          await fetch(url, {
            method: 'POST',
            body: JSON.stringify({
              accion: 'guardar_cronograma_hitos_r2',
              hitos: nuevosHitos,
            }),
          });
        } catch (e) {
          console.warn('Could not sync hitos to remote API:', e);
        }
      }
    },
    [hitos, config.apiUrl, cloudSessionRef]
  );

  // Sync Logic (Sheets/R2 + Cloud Firestore)
  const sincronizarDatos = useCallback(async () => {
    setIsSyncing(true);
    setConnectionStatus('Sincronizando...');

    const sess = cloudSessionRef.current;
    const apiUrl = config.apiUrl.trim();
    if (apiUrl && apiUrl.startsWith('http')) {
      let finalUrl = apiUrl;
      if (finalUrl.includes('/edit')) finalUrl = finalUrl.replace(/\/edit.*$/, '/exec');
      if (!finalUrl.endsWith('/exec') && !finalUrl.includes('/exec?'))
        finalUrl = finalUrl.replace(/\/?$/, '/exec');

      try {
        const separador = finalUrl.includes('?') ? '&' : '?';
        const res = await fetch(`${finalUrl}${separador}api=datos&_t=${Date.now()}`, {
          method: 'GET',
          redirect: 'follow',
        });
        const data = await readJsonResponse(res, 'Error leyendo Google Sheets');
        if (data && data.planos && Array.isArray(data.planos) && data.planos.length > 0) {
          setPlanos(data.planos);
          localStorage.setItem('cache_planos_132kv', JSON.stringify(data.planos));
          if (Array.isArray(data.hitos) && data.hitos.length > 0) {
            setHitos(data.hitos);
            localStorage.setItem('cache_hitos_obra_132kv', JSON.stringify(data.hitos));
          }
          if (data.megabytesR2) {
            setMegabytesR2(`${data.megabytesR2} MB`);
          }
          if (Number.isFinite(Number(data.totalPlanificados)) && Number(data.totalPlanificados) > 0) {
            setTotalPlanificados(Math.round(Number(data.totalPlanificados)));
          }
          if (data.porFrente && typeof data.porFrente === 'object') {
            setPlanificadosPorFrente(data.porFrente);
          }
          const driveToken = getGoogleDriveAccessToken();
          if (driveToken) {
            void sincronizarElencosDrive({ accessToken: driveToken }).catch(() => {});
          }
          setConnectionStatus('Drive Directo ✓');
          setIsSyncing(false);
          return;
        }
      } catch (err) {
        console.warn('Fetch to Sheets failed, trying Drive/R2...', err);
      }
    }

    // Si Google Drive está conectado, sincronizar automáticamente los Elencos / Seguimiento desde la carpeta oficial
    const activeDriveToken = getGoogleDriveAccessToken();
    if (activeDriveToken) {
      try {
        await sincronizarElencosDrive({ accessToken: activeDriveToken });
      } catch (errEl) {
        console.warn('Drive Elencos sync warning:', errEl);
      }
    } else {
      try {
        const resEl = await apiFetch('/api/elencos');
        if (resEl.ok) {
          const elData = await tryReadJsonResponse(resEl);
          if (elData?.exito) aplicarResultadoElencos(elData);
        }
      } catch {}
    }

    const accountId = config.r2AccountId || 'e1d197bd1aa5e242733d883eab2a9322';
    const bucketName = config.r2Bucket || 'backup-obra-132kv';
    const urlR2 = `https://${accountId}.r2.cloudflarestorage.com/${bucketName}/_indice_maestro_obra.json`;

    try {
      const resR2 = await fetch(urlR2, { signal: AbortSignal.timeout(12000) });
      const dataR2 = await readJsonResponse(resR2, 'Error leyendo respaldo R2');
      if (dataR2) {
        // Solo enriquecer urlR2 sobre los planos ya cargados; nunca reemplazar el catálogo con nombres de carpetas R2
        if (Array.isArray(dataR2.carpetas) && dataR2.carpetas.length > 0) {
          const mapaR2 = new Map<string, string>();
          for (const c of dataR2.carpetas as Array<{ ruta?: string; nombre?: string }>) {
            const ruta = String(c?.ruta || '').trim();
            if (!ruta) continue;
            const partes = ruta.split('/');
            const nombreDoc = String(partes[partes.length - 1] || c?.nombre || '').trim();
            const key = nombreDoc.replace(/\.[^/.]+$/, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (key) {
              mapaR2.set(
                key,
                `https://${accountId}.r2.cloudflarestorage.com/${bucketName}/${encodeURI(ruta)}`
              );
            }
          }
          if (mapaR2.size > 0) {
            setPlanos(prev => {
              let huboCambios = false;
              const next = prev.map(p => {
                const key = String(p.codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
                const r2Url = mapaR2.get(key);
                if (r2Url && r2Url !== p.urlR2) {
                  huboCambios = true;
                  return { ...p, urlR2: r2Url };
                }
                return p;
              });
              if (!huboCambios) return prev;
              try {
                localStorage.setItem('cache_planos_132kv', JSON.stringify(next));
              } catch {}
              return next;
            });
          }
        }
        if (dataR2.megabytes_transferidos) {
          const mb = `${dataR2.megabytes_transferidos} MB`;
          setMegabytesR2(mb);
          if (FIRESTORE_AUTO_SYNC_WRITES && sess && isFirestoreSafeForWrite()) {
            syncWorkspaceSettingsFields(sess, { megabytesR2: mb }).catch(() => {});
          }
        }
        setConnectionStatus('Drive Directo ✓');
        setIsSyncing(false);
        return;
      }
    } catch (errR2) {
      console.warn('R2 backup check:', errR2);
    }

    setConnectionStatus('Drive Directo ✓');
    setIsSyncing(false);
  }, [
    config.apiUrl,
    config.r2AccountId,
    config.r2Bucket,
    hitos,
    cloudSessionRef,
    setConnectionStatus,
    setIsSyncing,
    sincronizarElencosDrive,
    aplicarResultadoElencos,
  ]);

  const value = useMemo<ObraContextType>(
    () => ({
      planos,
      setPlanos,
      hitos,
      setHitos,
      saveHitos,
      totalPlanificados,
      setTotalPlanificados,
      planificadosPorFrente,
      setPlanificadosPorFrente,
      elencosMeta,
      setElencosMeta,
      aplicarResultadoElencos,
      sincronizarElencosDrive,
      megabytesR2,
      setMegabytesR2,
      sincronizarDatos,
      ultimoInforme,
      setUltimoInforme,
      setUltimoInformeState,
      interferencias,
      setInterferencias,
      sincronizarInterferenciasDrive,
      hidratarInterferenciasEnServidorLocal,
      notasLibro,
      setNotasLibro,
      archivosPendientesNotasLibro,
      escaneoTruncadoNotasLibro,
      sincronizarNotasLibroDrive,
      subirNotaLibroArchivo,
      registrarNotaLibroTexto,
      actualizarNotaLibro,
      eliminarNotaLibro,
      hidratarNotasLibroEnServidorLocal,
      notasCampo,
      setNotasCampo,
      setNotasCampoState,
      fotosCampo,
      setFotosCampo,
      addFoto,
      actualizarFotoAnalisis,
      deleteFoto,
      audiosCampo,
      setAudiosCampo,
      addAudio,
      actualizarAudioTranscripcion,
      deleteAudio,
    }),
    [
      planos,
      hitos,
      saveHitos,
      totalPlanificados,
      planificadosPorFrente,
      elencosMeta,
      aplicarResultadoElencos,
      sincronizarElencosDrive,
      megabytesR2,
      sincronizarDatos,
      ultimoInforme,
      setUltimoInforme,
      interferencias,
      sincronizarInterferenciasDrive,
      hidratarInterferenciasEnServidorLocal,
      notasLibro,
      archivosPendientesNotasLibro,
      escaneoTruncadoNotasLibro,
      sincronizarNotasLibroDrive,
      subirNotaLibroArchivo,
      registrarNotaLibroTexto,
      actualizarNotaLibro,
      eliminarNotaLibro,
      hidratarNotasLibroEnServidorLocal,
      notasCampo,
      setNotasCampo,
      fotosCampo,
      addFoto,
      actualizarFotoAnalisis,
      deleteFoto,
      audiosCampo,
      addAudio,
      actualizarAudioTranscripcion,
      deleteAudio,
    ]
  );

  return <ObraContext.Provider value={value}>{children}</ObraContext.Provider>;
};

export const useObra = () => {
  const context = useContext(ObraContext);
  if (!context) throw new Error('useObra must be used within an ObraProvider');
  return context;
};
