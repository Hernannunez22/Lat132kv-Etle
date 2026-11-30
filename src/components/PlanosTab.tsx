import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { matchPlanoFrente } from '../data/initialData';
import type { EquipamientoAprobadoItem, FiltroEstadoPlano, NotaLibro, Plano } from '../types';
import {
  baseCodigoPlano,
  calcularMetricasEmisionYAprobacion,
  consolidarCatalogoPlanos,
  evaluarAprobacionPlano,
  extraerEquipamientoAprobado,
  obtenerCodigoDisplayOS,
  type EvaluacionAprobacionPlano,
} from '../utils/planoAprobacion';
import { VisorPlanoAprobadoModal } from './planos/VisorPlanoAprobadoModal';
import { VisorOrdenServicioModal } from './planos/VisorOrdenServicioModal';
import { EquipamientoAprobadoPanel } from './planos/EquipamientoAprobadoPanel';
import {
  Search,
  Cloud,
  ExternalLink,
  Filter,
  History,
  MessageSquareText,
  ChevronDown,
  ChevronUp,
  Clock,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  FileCheck2,
  FileText,
  Eye,
  RefreshCw,
  Cpu,
  Layers,
} from 'lucide-react';

const FRENTES_FILTROS = ['TODOS', 'LAT', 'Leales', 'Villa Quinteros', 'Bracho'];
const PAGE_SIZE = 40;

function parseFechaPlanoMs(fecha?: string): number | null {
  if (!fecha) return null;
  const iso = String(fecha).trim();
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const ms = Date.parse(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
    return Number.isFinite(ms) ? ms : null;
  }
  const lat = iso.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (lat) {
    const ms = Date.parse(`${lat[3]}-${lat[2]}-${lat[1]}T00:00:00Z`);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export const PlanosTab: React.FC = () => {
  const {
    planos,
    notasLibro,
    driveDocs,
    totalPlanificados,
    planificadosPorFrente,
    elencosMeta,
    selectedFrenteFilter,
    setSelectedFrenteFilter,
    selectedEstadoPlanoFilter,
    setSelectedEstadoPlanoFilter,
    selectedPlanosSubVista,
    setSelectedPlanosSubVista,
    config,
    sendChatMessage,
    setActiveTab,
    hasDriveToken,
    driveFolderId,
    conectarGoogleDriveChat,
    sincronizarNotasLibroDrive,
    sincronizarElencosDrive,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [mostrarHistorial, setMostrarHistorial] = useState(false);
  const [expandedNotaCodigo, setExpandedNotaCodigo] = useState<string | null>(null);
  const [sincronizandoNotas, setSincronizandoNotas] = useState(false);
  const [syncNotasAviso, setSyncNotasAviso] = useState<string | null>(null);
  const [sincronizandoElencos, setSincronizandoElencos] = useState(false);
  const [syncElencosError, setSyncElencosError] = useState<string | null>(null);

  const [planoModalState, setPlanoModalState] = useState<{
    plano: Plano;
    evalInfo: EvaluacionAprobacionPlano;
    r2FallbackUrl: string;
  } | null>(null);

  const [osModalState, setOsModalState] = useState<{
    plano: Plano;
    evalInfo: EvaluacionAprobacionPlano;
    r2FallbackUrl: string;
  } | null>(null);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchQuery, selectedFrenteFilter, selectedEstadoPlanoFilter]);

  const accountId = config.r2AccountId || 'e1d197bd1aa5e242733d883eab2a9322';
  const bucketName = config.r2Bucket || 'backup-obra-132kv';

  const getR2FallbackUrl = (item: Plano) =>
    `https://${accountId}.r2.cloudflarestorage.com/${bucketName}/${encodeURI(item.proyecto || 'Documentación')}/${encodeURI(item.codigo)}.pdf`;

  // Consolidar planos de ingeniería (excluyendo equipamiento principal de proveedores)
  const planosConsolidados = useMemo(
    () => consolidarCatalogoPlanos(planos, notasLibro, driveDocs),
    [planos, notasLibro, driveDocs]
  );

  // Extraer aprobaciones y calificaciones de equipamiento principal desde Órdenes de Servicio
  const equipamientoLista = useMemo(
    () => extraerEquipamientoAprobado(notasLibro),
    [notasLibro]
  );

  const aprobadosEquipCount = useMemo(
    () =>
      equipamientoLista.filter(
        e => e.estado === 'aprobado' || e.estado === 'aprobado_con_observaciones'
      ).length,
    [equipamientoLista]
  );

  // Evaluar cada plano frente a Notas de Libro (Órdenes de Servicio) y estado del elenco
  const evaluacionesPorPlano = useMemo(() => {
    const map = new Map<string, EvaluacionAprobacionPlano>();
    for (let i = 0; i < planosConsolidados.length; i++) {
      const p = planosConsolidados[i];
      const key = `${(p.codigo || '').trim().toUpperCase()}#${i}`;
      map.set(key, evaluarAprobacionPlano(p, notasLibro, driveDocs));
    }
    return map;
  }, [planosConsolidados, notasLibro, driveDocs]);

  // Filtro base (Frente + Búsqueda) para calcular contadores reales por estado
  const filtradosBase = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return planosConsolidados
      .map((plano, idx) => ({
        plano,
        idx,
        evalInfo:
          evaluacionesPorPlano.get(`${(plano.codigo || '').trim().toUpperCase()}#${idx}`) ||
          evaluarAprobacionPlano(plano, notasLibro, driveDocs),
      }))
      .filter(({ plano, evalInfo }) => {
        const matchFrente = matchPlanoFrente(plano.proyecto, selectedFrenteFilter);
        if (!matchFrente) return false;
        if (!q) return true;
        const osCod = (evalInfo.ordenServicioCodigo || '').toLowerCase();
        const obsTxt = (evalInfo.observacionTexto || '').toLowerCase();
        return (
          (plano.codigo || '').toLowerCase().includes(q) ||
          (plano.descripcion || '').toLowerCase().includes(q) ||
          (plano.disciplina || '').toLowerCase().includes(q) ||
          (plano.revision || '').toLowerCase().includes(q) ||
          osCod.includes(q) ||
          obsTxt.includes(q)
        );
      });
  }, [planosConsolidados, evaluacionesPorPlano, notasLibro, driveDocs, selectedFrenteFilter, searchQuery]);

  const metricasGlobales = useMemo(
    () =>
      calcularMetricasEmisionYAprobacion(planosConsolidados, notasLibro, {
        totalPlanificados,
        planificadosPorFrente,
        frenteIds: ['LAT', 'Leales', 'Villa Quinteros', 'Bracho'],
        matchFrenteFn: matchPlanoFrente,
        driveDocs,
      }),
    [
      planosConsolidados,
      notasLibro,
      driveDocs,
      totalPlanificados,
      planificadosPorFrente,
    ]
  );

  const metricaActivaFrente =
    selectedFrenteFilter !== 'TODOS'
      ? metricasGlobales.porFrente[selectedFrenteFilter] || null
      : null;
  const resumenTieneElenco = metricaActivaFrente
    ? metricaActivaFrente.tieneElencoMaestro
    : metricasGlobales.tieneElencoMaestro;
  const resumenEmitidosCount = metricaActivaFrente
    ? metricaActivaFrente.emitidos
    : metricasGlobales.totalEmitidos;
  const resumenPlanificadosCount = metricaActivaFrente
    ? metricaActivaFrente.planificados
    : metricasGlobales.totalPlanificados;
  const resumenPctEmision = metricaActivaFrente
    ? String(metricaActivaFrente.pctEmision)
    : metricasGlobales.pctEmisionGlobal;
  const resumenPendientesElencoCount = metricaActivaFrente
    ? metricaActivaFrente.pendientesEmision
    : metricasGlobales.totalPendientesEmision;

  const conteosEstado = useMemo(() => {
    let aprobado = 0;
    let aprobadoConObs = 0;
    let enRevision = 0;
    let pendienteEmision = 0;
    let conOrdenServicio = 0;
    for (const item of filtradosBase) {
      if (item.evalInfo.esPendienteEmision) {
        pendienteEmision++;
      } else if (item.evalInfo.esAprobadoDirecto) {
        aprobado++;
      } else if (item.evalInfo.esAprobadoConObs) {
        aprobadoConObs++;
      } else {
        enRevision++;
      }
      if (item.evalInfo.ordenServicioAprobacion || item.evalInfo.ordenServicioCodigo) {
        conOrdenServicio++;
      }
    }
    return {
      todos: filtradosBase.length,
      emitidosTotal: aprobado + aprobadoConObs + enRevision,
      aprobadosTodos: aprobado + aprobadoConObs,
      aprobado,
      aprobadoConObs,
      enRevision,
      pendienteEmision,
      conOrdenServicio,
    };
  }, [filtradosBase]);

  const filtradosPorEstado = useMemo(() => {
    return filtradosBase.filter(({ evalInfo }) => {
      switch (selectedEstadoPlanoFilter) {
        case 'aprobados_todos':
          return evalInfo.esEmitido && evalInfo.esAprobadoOCondicional;
        case 'aprobado':
          return evalInfo.esEmitido && evalInfo.esAprobadoDirecto;
        case 'aprobado_con_observaciones':
          return evalInfo.esEmitido && evalInfo.esAprobadoConObs;
        case 'en_revision':
          return evalInfo.esEmitido && !evalInfo.esAprobadoOCondicional;
        case 'pendiente_emision':
          return evalInfo.esPendienteEmision;
        case 'todos':
        default:
          return true;
      }
    });
  }, [filtradosBase, selectedEstadoPlanoFilter]);

  // Historial de revisiones agrupado por código base y tiempos promedio por disciplina
  const historialRevisiones = useMemo(() => {
    const porCodigo = new Map<string, Plano[]>();
    const disciplinaStats = new Map<
      string,
      { total: number; apc: number; cambios: number[]; revMultiples: number }
    >();

    for (const { plano: p, evalInfo } of filtradosPorEstado) {
      const base = baseCodigoPlano(p.codigo);
      const list = porCodigo.get(base) || [];
      list.push(p);
      porCodigo.set(base, list);

      const disc = (p.disciplina || 'General').trim() || 'General';
      const st = disciplinaStats.get(disc) || { total: 0, apc: 0, cambios: [], revMultiples: 0 };
      st.total += 1;
      if (evalInfo.esAprobadoOCondicional) st.apc += 1;
      disciplinaStats.set(disc, st);
    }

    const familias: Array<{
      codigoBase: string;
      descripcion: string;
      disciplina: string;
      revisiones: Plano[];
      diasEntreRevisiones: number | null;
    }> = [];

    for (const [codigoBase, revs] of porCodigo.entries()) {
      const ordenadas = [...revs].sort((a, b) => {
        const ma = parseFechaPlanoMs(a.fechaDocumento || a.fechaSubida || a.fecha);
        const mb = parseFechaPlanoMs(b.fechaDocumento || b.fechaSubida || b.fecha);
        if (ma !== null && mb !== null) return ma - mb;
        return String(a.revision || '').localeCompare(String(b.revision || ''));
      });
      let diasTotal: number | null = null;
      if (ordenadas.length >= 2) {
        const primera = parseFechaPlanoMs(
          ordenadas[0].fechaDocumento || ordenadas[0].fechaSubida || ordenadas[0].fecha
        );
        const ultima = parseFechaPlanoMs(
          ordenadas[ordenadas.length - 1].fechaDocumento ||
            ordenadas[ordenadas.length - 1].fechaSubida ||
            ordenadas[ordenadas.length - 1].fecha
        );
        if (primera !== null && ultima !== null && ultima >= primera) {
          diasTotal = Math.round((ultima - primera) / (1000 * 60 * 60 * 24));
        }
        const disc = (ordenadas[0].disciplina || 'General').trim() || 'General';
        const ds = disciplinaStats.get(disc);
        if (ds) {
          ds.revMultiples += 1;
          if (diasTotal !== null) ds.cambios.push(diasTotal);
        }
      }
      familias.push({
        codigoBase,
        descripcion: ordenadas[ordenadas.length - 1]?.descripcion || ordenadas[0]?.descripcion || '',
        disciplina: ordenadas[0]?.disciplina || 'General',
        revisiones: ordenadas,
        diasEntreRevisiones: diasTotal,
      });
    }

    const familiasOrdenadas = familias.sort(
      (a, b) => b.revisiones.length - a.revisiones.length || a.codigoBase.localeCompare(b.codigoBase)
    );

    const resumenDisciplinas = Array.from(disciplinaStats.entries())
      .map(([disciplina, st]) => ({
        disciplina,
        total: st.total,
        apc: st.apc,
        pctApc: st.total > 0 ? Math.round((st.apc / st.total) * 100) : 0,
        promedioDiasRev:
          st.cambios.length > 0
            ? Math.round(st.cambios.reduce((acc, v) => acc + v, 0) / st.cambios.length)
            : null,
      }))
      .sort((a, b) => b.total - a.total);

    return {
      familias: familiasOrdenadas,
      resumenDisciplinas,
      conMultiplesRev: familiasOrdenadas.filter(f => f.revisiones.length > 1).length,
    };
  }, [filtradosPorEstado]);

  const visibles = filtradosPorEstado.slice(0, visibleCount);
  const restantes = Math.max(0, filtradosPorEstado.length - visibles.length);

  const consultarPlanoEnChat = (plano: Plano, notas: NotaLibro[]) => {
    const listaCodigos = notas.map(n => `${n.codigo} (${n.estadoRespuesta})`).join(', ');
    void sendChatMessage(
      `Analiza la trazabilidad contractual del plano ${plano.codigo} (${plano.descripcion}, Rev ${plano.revision || 'EO'}) y sus Notas de Libro vinculadas (${listaCodigos}). Resume observaciones vigentes, si ya tiene sello APC o si falta respuesta.`
    );
    setActiveTab('chat');
  };

  const handleSincronizarNotasDrive = async () => {
    setSincronizandoNotas(true);
    setSyncNotasAviso(null);
    try {
      if (!hasDriveToken) {
        const ok = await conectarGoogleDriveChat({ forceConsent: false });
        if (!ok) {
          setSyncNotasAviso('Conecta Google Drive para leer las Órdenes de Servicio del Libro.');
          return;
        }
      }
      const res = await sincronizarNotasLibroDrive({ folderId: driveFolderId });
      setSyncNotasAviso(
        `Sincronizadas ${res.notasLibro.length} nota(s) de Libro desde "${res.carpetaRaizNombre}".`
      );
    } catch (err: any) {
      setSyncNotasAviso(err?.message || 'No se pudieron sincronizar las notas desde Google Drive.');
    } finally {
      setSincronizandoNotas(false);
    }
  };

  const handleSincronizarElencos = async () => {
    setSincronizandoElencos(true);
    setSyncElencosError(null);
    setSyncNotasAviso(null);
    try {
      const res = await sincronizarElencosDrive();
      setSyncNotasAviso(
        `Elenco Drive actualizado: ${res.totalEmitidos}/${res.totalPlanificados} emitidos (${res.totalPendientes} pendientes).`
      );
    } catch (err: any) {
      setSyncElencosError(
        err?.message || 'Error al leer Elencos desde Google Drive. Datos anteriores conservados.'
      );
    } finally {
      setSincronizandoElencos(false);
    }
  };

  const filtrosEstadoLista: Array<{
    id: FiltroEstadoPlano;
    label: string;
    count: number;
    tone: 'neutral' | 'allApproved' | 'approved' | 'obs' | 'pending' | 'unissued';
  }> = [
    { id: 'todos', label: 'Todos', count: conteosEstado.todos, tone: 'neutral' },
    {
      id: 'aprobados_todos',
      label: 'Aprobados + c/ Obs.',
      count: conteosEstado.aprobadosTodos,
      tone: 'allApproved',
    },
    { id: 'aprobado', label: 'Aprobados (APC)', count: conteosEstado.aprobado, tone: 'approved' },
    {
      id: 'aprobado_con_observaciones',
      label: 'Aprobados c/ Obs.',
      count: conteosEstado.aprobadoConObs,
      tone: 'obs',
    },
    { id: 'en_revision', label: 'En Revisión', count: conteosEstado.enRevision, tone: 'pending' },
    {
      id: 'pendiente_emision',
      label: 'Pendientes de Emisión',
      count: conteosEstado.pendienteEmision,
      tone: 'unissued',
    },
  ];

  const getFiltroEstadoClasses = (
    active: boolean,
    tone: 'neutral' | 'allApproved' | 'approved' | 'obs' | 'pending' | 'unissued'
  ) => {
    if (!active) {
      return 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/70';
    }
    switch (tone) {
      case 'allApproved':
        return 'bg-sky-600 text-white border border-sky-400 font-bold shadow-sm';
      case 'approved':
        return 'bg-emerald-600 text-white border border-emerald-400 font-bold shadow-sm';
      case 'obs':
        return 'bg-amber-600 text-white border border-amber-400 font-bold shadow-sm';
      case 'unissued':
        return 'bg-rose-700 text-white border border-rose-400 font-bold shadow-sm';
      case 'pending':
        return 'bg-slate-600 text-white border border-slate-400 font-bold shadow-sm';
      default:
        return 'bg-sky-600 text-white border border-sky-400 font-bold shadow-sm';
    }
  };

  const abrirOsEquipamiento = (item: EquipamientoAprobadoItem, notaOverride?: NotaLibro) => {
    const notaTarget = notaOverride || item.ordenServicio;
    const codTarget = obtenerCodigoDisplayOS(notaTarget, item.ordenServicioCodigo);
    const planoEquiv: Plano = {
      codigo: item.codigo,
      descripcion: item.descripcion,
      disciplina: item.categoria,
      revision: item.revision,
      proyecto: item.frente,
      estado: item.calificacionRaw,
      emitido: true,
      fecha: item.fecha,
      ordenServicioCodigo: codTarget || item.ordenServicioCodigo,
      observacionesAprobacion: item.observacionTexto || undefined,
    };
    const evalEquiv: EvaluacionAprobacionPlano = {
      estado: item.estado,
      esEmitido: true,
      esPendienteEmision: false,
      esAprobadoDirecto: item.estado === 'aprobado',
      esAprobadoConObs: item.estado === 'aprobado_con_observaciones',
      esAprobadoOCondicional:
        item.estado === 'aprobado' || item.estado === 'aprobado_con_observaciones',
      notasVinculadas: [item.ordenServicio, ...(item.notaOriginante ? [item.notaOriginante] : [])],
      ordenesServicio: [item.ordenServicio],
      ordenServicioAprobacion: notaTarget,
      ordenServicioCodigo: codTarget,
      observacionTexto: item.observacionTexto,
    };
    setOsModalState({
      plano: planoEquiv,
      evalInfo: evalEquiv,
      r2FallbackUrl: getR2FallbackUrl(planoEquiv),
    });
  };

  return (
    <div className="space-y-4">
      {/* Selector segmentado: Planos de Ingeniería vs Equipamiento Aprobado */}
      <div className="bento-card p-2 sm:p-2.5 bg-slate-900 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap items-center gap-1.5 bg-slate-950/90 p-1 rounded-xl border border-slate-800">
          <button
            type="button"
            onClick={() => setSelectedPlanosSubVista('planos')}
            className={`px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              selectedPlanosSubVista === 'planos'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Planos de Ingeniería</span>
            <span className="font-mono text-[11px] tabular-nums opacity-90">
              ({planosConsolidados.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedPlanosSubVista('equipamiento')}
            className={`px-3 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              selectedPlanosSubVista === 'equipamiento'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Equipamiento Aprobado</span>
            <span className="font-mono text-[11px] tabular-nums opacity-90">
              ({aprobadosEquipCount})
            </span>
          </button>
        </div>

        <span className="text-[11px] text-slate-400 px-2">
          {selectedPlanosSubVista === 'planos'
            ? 'Planos y memorias del Elenco de obra'
            : 'Seccionadores, descargadores, cajas de comando, interruptores y reactores'}
        </span>
      </div>

      {selectedPlanosSubVista === 'equipamiento' ? (
        <EquipamientoAprobadoPanel
          items={equipamientoLista}
          onAbrirOrdenServicio={abrirOsEquipamiento}
          onSincronizarDrive={handleSincronizarNotasDrive}
          sincronizando={sincronizandoNotas}
          syncAviso={syncNotasAviso}
        />
      ) : (
        <>
          {/* Search & Filter Bar Bento */}
          <div className="bento-card p-3 sm:p-4 space-y-3 bg-slate-900">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xl shrink-0">📁</span>
            <div className="min-w-0">
              <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Catálogo de Planos y Documentación Técnica
              </h3>
              <p className="text-[11px] text-slate-400">
                Vista directa de planos aprobados, aprobados con observaciones, Orden de Servicio y archivo
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMostrarHistorial(v => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                mostrarHistorial
                  ? 'bg-sky-600/25 border-sky-400/60 text-sky-200'
                  : 'bg-slate-800/80 hover:bg-slate-700 border-slate-700 text-slate-300'
              }`}
            >
              <History className="w-3.5 h-3.5 text-sky-400" />
              <span>Revisiones y Tiempos ({historialRevisiones.familias.length})</span>
              {mostrarHistorial ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
            <span className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
              {filtradosPorEstado.length}/{planosConsolidados.length}
            </span>
          </div>
        </div>

        {/* Buscador */}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            id="txtBuscadorPlanos"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Buscar por código de plano (ej: PL-500), Orden de Servicio (OS-...), palabra clave o disciplina..."
            className="w-full bg-slate-950 border border-slate-700/80 rounded-xl pl-10 pr-8 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-500 font-medium"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-white text-xs cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>

        {/* Botones de Filtro por Estado de Aprobación */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
          <span className="text-[10px] text-slate-500 flex items-center gap-1 font-semibold uppercase tracking-wider pl-1 shrink-0 whitespace-nowrap">
            <FileCheck2 className="w-3 h-3" /> Estado:
          </span>
          {filtrosEstadoLista.map(f => {
            const active = selectedEstadoPlanoFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedEstadoPlanoFilter(f.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${getFiltroEstadoClasses(
                  active,
                  f.tone
                )}`}
              >
                <span>{f.label}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-90">({f.count})</span>
              </button>
            );
          })}
        </div>

        {/* Botones de Filtro por Frente */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs">
          <span className="text-[10px] text-slate-500 flex items-center gap-1 font-semibold uppercase tracking-wider pl-1 shrink-0 whitespace-nowrap">
            <Filter className="w-3 h-3" /> Frente:
          </span>
          {FRENTES_FILTROS.map(frente => {
            const isSelected = selectedFrenteFilter === frente;
            return (
              <button
                key={frente}
                type="button"
                onClick={() => setSelectedFrenteFilter(frente)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-sky-600 text-white font-bold shadow-sm'
                    : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {frente}
              </button>
            );
          })}
        </div>

        {/* Barra de resumen rápido y sincronización de Elencos / Órdenes de Servicio */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px] text-slate-400">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1 text-sky-300 font-semibold tabular-nums">
              {resumenTieneElenco
                ? `Emisión: ${resumenEmitidosCount}/${resumenPlanificadosCount} (${resumenPctEmision}%)`
                : `Emitidos detectados: ${resumenEmitidosCount} (sincronizar Elenco Drive para total contractual)`}
            </span>
            <span className="text-slate-600">·</span>
            <span className="inline-flex items-center gap-1 text-emerald-300 font-medium tabular-nums">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              {conteosEstado.aprobado} Aprobados (APC)
            </span>
            <span className="text-slate-600">·</span>
            <span className="inline-flex items-center gap-1 text-amber-300 font-medium tabular-nums">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              {conteosEstado.aprobadoConObs} Aprobados c/ Observaciones
            </span>
            <span className="text-slate-600">·</span>
            <span className="inline-flex items-center gap-1 text-rose-300 font-medium tabular-nums">
              <Clock className="w-3.5 h-3.5 text-rose-400" />
              {!searchQuery.trim() && resumenTieneElenco
                ? `${resumenPendientesElencoCount} Pendientes de Emisión`
                : `${conteosEstado.pendienteEmision} Pendientes de Emisión`}
            </span>
            <span className="text-slate-600">·</span>
            <span className="inline-flex items-center gap-1 text-sky-300 font-medium tabular-nums">
              <FileCheck2 className="w-3.5 h-3.5 text-sky-400" />
              {conteosEstado.conOrdenServicio} con Orden de Servicio vinculada
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {syncNotasAviso && <span className="text-[10px] text-sky-300">{syncNotasAviso}</span>}
            {syncElencosError && <span className="text-[10px] text-rose-400">{syncElencosError}</span>}
            <button
              type="button"
              onClick={handleSincronizarElencos}
              disabled={sincronizandoElencos}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-sky-900/50 border border-slate-700 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
              title="Forzar lectura limpia desde Google Drive para discriminar planos emitidos vs pendientes"
            >
              <RefreshCw className={`w-3 h-3 ${sincronizandoElencos ? 'animate-spin' : ''}`} />
              <span>{sincronizandoElencos ? 'Leyendo Elencos...' : 'Actualizar Elencos Drive'}</span>
            </button>
            <button
              type="button"
              onClick={handleSincronizarNotasDrive}
              disabled={sincronizandoNotas}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
              title="Leer Órdenes de Servicio del Libro de Comunicaciones en Google Drive para vincular aprobaciones y observaciones"
            >
              <RefreshCw className={`w-3 h-3 ${sincronizandoNotas ? 'animate-spin' : ''}`} />
              <span>
                {sincronizandoNotas
                  ? 'Sincronizando OS...'
                  : notasLibro.length > 0
                    ? `Actualizar OS Drive (${notasLibro.length})`
                    : 'Vincular OS desde Drive'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Panel Historial de Revisiones y Tiempos por Disciplina */}
      {mostrarHistorial && (
        <div className="bento-card p-3 sm:p-4 space-y-3 border-sky-500/30 bg-slate-950/90">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
              <Clock className="w-4 h-4" />
              <span>Tiempos y Madurez APC por Disciplina</span>
            </div>
            <span className="text-[10px] font-mono text-slate-400">
              {historialRevisiones.conMultiplesRev} código(s) con múltiples revisiones registradas
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {historialRevisiones.resumenDisciplinas.map(d => (
              <div
                key={d.disciplina}
                className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 text-[11px] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-100 truncate">{d.disciplina}</span>
                  <span className="font-mono text-[10px] text-emerald-300 shrink-0 tabular-nums">
                    {d.apc}/{d.total} APC ({d.pctApc}%)
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: `${d.pctApc}%` }} />
                </div>
                {d.promedioDiasRev !== null && (
                  <div className="text-[10px] text-slate-400 font-mono">
                    Ciclo promedio entre revisiones:{' '}
                    <strong className="text-sky-300">{d.promedioDiasRev} d</strong>
                  </div>
                )}
              </div>
            ))}
          </div>

          {historialRevisiones.familias.some(f => f.revisiones.length > 1) && (
            <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Cadena de Revisiones Detectadas
              </div>
              <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                {historialRevisiones.familias
                  .filter(f => f.revisiones.length > 1)
                  .slice(0, 25)
                  .map(fam => (
                    <div
                      key={fam.codigoBase}
                      className="p-2 rounded-lg bg-slate-900/70 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10px]"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-sky-300">{fam.codigoBase}</span>
                        <span className="text-slate-400 ml-2 truncate">{fam.descripcion}</span>
                      </div>
                      <div className="flex items-center gap-1 flex-wrap shrink-0">
                        {fam.revisiones.map((r, rIdx) => (
                          <React.Fragment key={`${r.codigo}-${rIdx}`}>
                            {rIdx > 0 && <span className="text-slate-600">➔</span>}
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono border ${
                                r.selloApc
                                  ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700'
                                  : 'bg-slate-950 text-slate-300 border-slate-700'
                              }`}
                            >
                              Rev {r.revision || 'EO'}
                              {r.fecha ? ` (${r.fecha})` : ''}
                            </span>
                          </React.Fragment>
                        ))}
                        {fam.diasEntreRevisiones !== null && (
                          <span className="text-amber-300 font-mono ml-1">
                            · {fam.diasEntreRevisiones}d
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Listado de Planos */}
      <div id="listaPlanosContenedor" className="space-y-3">
        {filtradosPorEstado.length === 0 ? (
          <div className="bento-card p-8 text-center text-slate-400 text-xs space-y-2">
            <p>
              {selectedEstadoPlanoFilter === 'aprobado_con_observaciones'
                ? 'No se detectaron planos marcados como "Aprobado con Observaciones" todavía.'
                : 'No se encontraron planos con esos criterios de búsqueda o filtro.'}
            </p>
            {selectedEstadoPlanoFilter === 'aprobado_con_observaciones' && (
              <p className="text-[11px] text-slate-500">
                Sincroniza los Elencos o el Libro de Comunicaciones (Órdenes de Servicio) desde Google Drive para detectar automáticamente aprobaciones con observaciones.
              </p>
            )}
          </div>
        ) : (
          <>
            {visibles.map(({ plano: item, idx, evalInfo }) => {
              const urlR2Fallback = getR2FallbackUrl(item);
              const urlDescargaR2 = item.urlR2 || urlR2Fallback;
              const codKey = (item.codigo || '').trim().toUpperCase();
              const notasVinculadas = evalInfo.notasVinculadas;
              const notasExpandidas = expandedNotaCodigo === codKey;
              const osPrincipal = evalInfo.ordenServicioAprobacion;
              const osCodigo = evalInfo.ordenServicioCodigo;

              return (
                <div
                  key={`${item.codigo}-${idx}`}
                  className="bento-card p-3 sm:p-4 space-y-2.5 hover:border-sky-500/40 bg-slate-900"
                >
                  {/* Fila superior: Plano y su código + Estado semántico + Notas reales + Rev */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Plano
                      </span>
                      <span className="font-mono text-xs font-bold text-sky-400 break-all">
                        {item.codigo}
                      </span>

                      {evalInfo.esAprobadoDirecto && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-700/70 shrink-0">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          <span>Aprobado (APC)</span>
                        </span>
                      )}

                      {evalInfo.esAprobadoConObs && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-950/90 text-amber-300 border border-amber-700/70 shrink-0">
                          <AlertTriangle className="w-3 h-3 text-amber-400" />
                          <span>Aprobado c/ Observaciones</span>
                        </span>
                      )}

                      {evalInfo.estado === 'observado' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-950/90 text-rose-300 border border-rose-700/70 shrink-0">
                          <AlertCircle className="w-3 h-3 text-rose-400" />
                          <span>Observado</span>
                        </span>
                      )}

                      {evalInfo.estado === 'en_revision' && evalInfo.esPendienteEmision && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-rose-950/70 text-rose-200 border border-rose-700/50 shrink-0">
                          <Clock className="w-3 h-3 text-rose-300" />
                          <span>Pendiente de Emisión</span>
                        </span>
                      )}

                      {evalInfo.estado === 'en_revision' && !evalInfo.esPendienteEmision && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-slate-700 shrink-0">
                          <Clock className="w-3 h-3 text-slate-400" />
                          <span>{item.estado || 'En Revisión'}</span>
                        </span>
                      )}

                      {notasVinculadas.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedNotaCodigo(notasExpandidas ? null : codKey)}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-violet-950/70 hover:bg-violet-900/70 text-violet-200 border border-violet-500/40 inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <MessageSquareText className="w-3 h-3 text-violet-300" />
                          <span>{notasVinculadas.length} nota(s) Libro</span>
                        </button>
                      )}
                    </div>

                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-md bg-sky-950 text-sky-300 border border-sky-800 font-mono shrink-0">
                      Rev {item.revision || 'EO'}
                    </span>
                  </div>

                  {/* Descripción técnica del plano */}
                  <p className="text-xs text-slate-200 leading-snug font-medium">
                    {item.descripcion}
                  </p>

                  {/* Archivo físico del plano (PDF) separado de la nota */}
                  {evalInfo.archivoPlanoDrive && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                      <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="text-slate-400">Archivo del plano:</span>
                      <span className="font-mono text-slate-200 break-all">
                        {evalInfo.archivoPlanoDrive.nombreArchivo}
                      </span>
                    </div>
                  )}

                  {/* Observaciones de aprobación si aplica */}
                  {evalInfo.observacionTexto && (
                    <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-700/40 flex items-start gap-2 text-[11px] text-amber-100">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <span className="font-bold text-amber-300">Observación: </span>
                        <span>{evalInfo.observacionTexto}</span>
                      </div>
                    </div>
                  )}

                  {/* Nota / Orden de Servicio que indica el estado del plano */}
                  {osPrincipal || osCodigo ? (
                    <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <FileCheck2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          <span className="font-semibold text-slate-300">
                            {evalInfo.esAprobadoOCondicional
                              ? 'Nota que aprueba este plano:'
                              : 'Nota de evaluación:'}
                          </span>
                          <span className="font-mono font-bold text-sky-300">
                            {osCodigo || osPrincipal?.codigo}
                          </span>
                          {osPrincipal?.tipoNota && (
                            <span className="text-slate-400">({osPrincipal.tipoNota})</span>
                          )}
                          {osPrincipal?.fecha && (
                            <span className="text-slate-400 font-mono">· {osPrincipal.fecha}</span>
                          )}
                          {osPrincipal && (
                            <span className="text-slate-400">
                              · {osPrincipal.actorEmisor} ➔ {osPrincipal.actorReceptor}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                          {evalInfo.calificacionEnNota && (
                            <span>
                              Dictamen:{' '}
                              <strong className="text-slate-200">
                                {evalInfo.calificacionEnNota}
                              </strong>
                            </span>
                          )}
                          {evalInfo.notaOriginanteCodigo && (
                            <>
                              {evalInfo.calificacionEnNota && (
                                <span className="text-slate-600">·</span>
                              )}
                              <span>
                                Remitido en nota:{' '}
                                <span className="font-mono text-slate-300">
                                  {evalInfo.notaOriginanteCodigo}
                                </span>
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setOsModalState({ plano: item, evalInfo, r2FallbackUrl: urlR2Fallback })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-auto whitespace-nowrap"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>Ver Nota ({osCodigo || osPrincipal?.codigo})</span>
                      </button>
                    </div>
                  ) : (
                    evalInfo.esAprobadoOCondicional && (
                      <div className="text-[11px] text-slate-500">
                        Aprobación registrada en Elenco Base (sin Nota / Orden de Servicio vinculada en el Libro local)
                      </div>
                    )
                  )}

                  {/* Desplegable de notas de libro reales */}
                  {notasExpandidas && notasVinculadas.length > 0 && (
                    <div className="p-2.5 rounded-lg bg-violet-950/20 border border-violet-500/30 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-violet-200 text-[10px] uppercase tracking-wider">
                          Notas del Libro vinculadas al plano {item.codigo}
                        </span>
                        <button
                          type="button"
                          onClick={() => consultarPlanoEnChat(item, notasVinculadas)}
                          className="px-2 py-0.5 rounded bg-violet-600 hover:bg-violet-500 text-white text-[10px] font-bold cursor-pointer"
                        >
                          Consultar en Chat
                        </button>
                      </div>
                      {notasVinculadas.slice(0, 6).map(n => (
                        <div
                          key={n.id}
                          className="text-[10px] text-slate-300 flex flex-wrap items-center justify-between gap-1.5"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-white">
                              {obtenerCodigoDisplayOS(n)}
                            </span>
                            <span className="text-slate-400">({n.tipoNota})</span>
                            <span className="text-slate-400">
                              · {n.actorEmisor} ➔ {n.actorReceptor}
                            </span>
                            <span className="text-amber-300 font-mono">
                              {n.estadoRespuesta.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setOsModalState({
                                plano: item,
                                evalInfo: {
                                  ...evalInfo,
                                  ordenServicioAprobacion: n,
                                  ordenServicioCodigo: obtenerCodigoDisplayOS(n),
                                },
                                r2FallbackUrl: urlR2Fallback,
                              })
                            }
                            className="text-sky-300 hover:underline font-semibold cursor-pointer"
                          >
                            Ver nota ↗
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Pie de tarjeta: metadata + acciones directas del plano */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-400 pt-2 border-t border-slate-800/80">
                    <div className="text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-slate-300 font-semibold">{item.proyecto}</span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400">{item.disciplina}</span>
                      {item.fecha && (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="text-slate-500 font-mono">{item.fecha}</span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 self-end sm:self-auto">
                      <button
                        type="button"
                        onClick={() =>
                          setPlanoModalState({
                            plano: item,
                            evalInfo,
                            r2FallbackUrl: urlR2Fallback,
                          })
                        }
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                          evalInfo.esAprobadoOCondicional
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>
                          {evalInfo.esAprobadoOCondicional
                            ? `Ver Plano (${item.codigo})`
                            : `Ver Plano (${item.codigo})`}
                        </span>
                      </button>

                      <a
                        href={urlDescargaR2}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-sky-950/80 hover:bg-sky-900 text-sky-300 text-xs font-bold border border-sky-800/60 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        title="Descargar copia de seguridad en Cloudflare R2"
                      >
                        <Cloud className="w-3 h-3 text-sky-400" />
                        <span>R2 Backup</span>
                      </a>

                      {item.urlDrive && (
                        <a
                          href={item.urlDrive}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 flex items-center gap-1 transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Drive</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {restantes > 0 && (
              <div className="pt-2 flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setVisibleCount(v => v + PAGE_SIZE)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold border border-slate-700 cursor-pointer transition-colors"
                >
                  Mostrar {Math.min(PAGE_SIZE, restantes)} más ({restantes} restantes)
                </button>
              </div>
            )}
          </>
        )}
          </div>
        </>
      )}

      {/* Modal: Ver Plano Aprobado en sí */}
      {planoModalState && (
        <VisorPlanoAprobadoModal
          plano={planoModalState.plano}
          estado={planoModalState.evalInfo.estado}
          ordenServicio={planoModalState.evalInfo.ordenServicioAprobacion}
          ordenServicioCodigo={planoModalState.evalInfo.ordenServicioCodigo}
          observacionTexto={planoModalState.evalInfo.observacionTexto}
          archivoPlanoNombre={planoModalState.evalInfo.archivoPlanoDrive?.nombreArchivo || null}
          r2FallbackUrl={planoModalState.r2FallbackUrl}
          onClose={() => setPlanoModalState(null)}
          onAbrirOrdenServicio={() => {
            const snap = planoModalState;
            setPlanoModalState(null);
            setOsModalState(snap);
          }}
        />
      )}

      {/* Modal: Ver Orden de Servicio donde se aprobó */}
      {osModalState && (
        <VisorOrdenServicioModal
          nota={osModalState.evalInfo.ordenServicioAprobacion}
          ordenCodigoFallback={osModalState.evalInfo.ordenServicioCodigo}
          plano={osModalState.plano}
          estadoAprobacion={osModalState.evalInfo.estado}
          observacionTexto={osModalState.evalInfo.observacionTexto}
          onClose={() => setOsModalState(null)}
          onAbrirPlano={() => {
            const snap = osModalState;
            setOsModalState(null);
            setPlanoModalState(snap);
          }}
        />
      )}
    </div>
  );
};
