import React, { startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  FileCheck2,
  ExternalLink,
  FolderOpen,
  Cpu,
  Filter,
  RefreshCw,
} from 'lucide-react';
import type {
  CategoriaEquipamiento,
  EquipamientoAprobadoItem,
  NotaLibro,
} from '../../types';
import { obtenerCodigoDisplayOS } from '../../utils/planoAprobacion';

interface EquipamientoAprobadoPanelProps {
  items: EquipamientoAprobadoItem[];
  onAbrirOrdenServicio: (item: EquipamientoAprobadoItem, notaOverride?: NotaLibro) => void;
  onSincronizarDrive: () => void;
  sincronizando: boolean;
  syncAviso: string | null;
}

type FiltroEstadoEquip = 'aprobados' | 'rechazados' | 'todos';
type FiltroCategoriaEquip = 'Todas' | CategoriaEquipamiento;

const PAGE_SIZE = 30;

const CATEGORIAS_ORDEN: CategoriaEquipamiento[] = [
  'Seccionadores',
  'Descargadores',
  'Cajas de Comando',
  'Interruptores',
  'Reactores / Transformadores',
  'Otro Equipamiento',
];

const FRENTES_EQUIP = ['TODOS', 'Leales', 'Villa Quinteros'] as const;

export const EquipamientoAprobadoPanel: React.FC<EquipamientoAprobadoPanelProps> = ({
  items,
  onAbrirOrdenServicio,
  onSincronizarDrive,
  sincronizando,
  syncAviso,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [filtroEstado, setFiltroEstado] = useState<FiltroEstadoEquip>('aprobados');
  const [filtroCategoria, setFiltroCategoria] = useState<FiltroCategoriaEquip>('Todas');
  const [filtroFrente, setFiltroFrente] = useState<(typeof FRENTES_EQUIP)[number]>('TODOS');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [deferredSearchQuery, filtroEstado, filtroCategoria, filtroFrente]);

  const itemsPorFrenteYTexto = useMemo(() => {
    const q = deferredSearchQuery.toLowerCase().trim();
    return items.filter(item => {
      if (filtroFrente !== 'TODOS') {
        const fUpper = item.frente.toUpperCase();
        if (filtroFrente === 'Leales' && !fUpper.includes('LEALES')) return false;
        if (filtroFrente === 'Villa Quinteros' && !fUpper.includes('VILLA QUINTEROS')) {
          return false;
        }
      }
      if (!q) return true;
      const haystack = [
        item.codigo,
        item.descripcion,
        item.categoria,
        item.marca || '',
        item.frente,
        item.ordenServicioCodigo,
        item.calificacionRaw,
        item.observacionTexto || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, filtroFrente, deferredSearchQuery]);

  const conteosEstado = useMemo(() => {
    let aprobados = 0;
    let rechazados = 0;
    for (const item of itemsPorFrenteYTexto) {
      if (item.estado === 'aprobado' || item.estado === 'aprobado_con_observaciones') {
        aprobados++;
      } else {
        rechazados++;
      }
    }
    return {
      aprobados,
      rechazados,
      todos: itemsPorFrenteYTexto.length,
    };
  }, [itemsPorFrenteYTexto]);

  const itemsPorEstado = useMemo(() => {
    return itemsPorFrenteYTexto.filter(item => {
      const esAp = item.estado === 'aprobado' || item.estado === 'aprobado_con_observaciones';
      if (filtroEstado === 'aprobados') return esAp;
      if (filtroEstado === 'rechazados') return !esAp;
      return true;
    });
  }, [itemsPorFrenteYTexto, filtroEstado]);

  const conteosPorCategoria = useMemo(() => {
    const counts = new Map<CategoriaEquipamiento, number>();
    for (const cat of CATEGORIAS_ORDEN) counts.set(cat, 0);
    for (const item of itemsPorEstado) {
      counts.set(item.categoria, (counts.get(item.categoria) || 0) + 1);
    }
    return counts;
  }, [itemsPorEstado]);

  const categoriasDisponibles = useMemo(() => {
    return CATEGORIAS_ORDEN.filter(
      cat =>
        (conteosPorCategoria.get(cat) || 0) > 0 ||
        items.some(i => i.categoria === cat)
    );
  }, [conteosPorCategoria, items]);

  const filtradosFinal = useMemo(() => {
    if (filtroCategoria === 'Todas') return itemsPorEstado;
    return itemsPorEstado.filter(i => i.categoria === filtroCategoria);
  }, [itemsPorEstado, filtroCategoria]);

  const visibles = useMemo(
    () => filtradosFinal.slice(0, visibleCount),
    [filtradosFinal, visibleCount]
  );
  const restantes = Math.max(0, filtradosFinal.length - visibles.length);

  useEffect(() => {
    if (restantes <= 0) return;
    const node = loadMoreSentinelRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries[0]?.isIntersecting) {
          startTransition(() => {
            setVisibleCount(v => v + PAGE_SIZE);
          });
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [restantes]);

  // Resumen global de aprobados para barra informativa superior
  const resumenAprobadosGlobal = useMemo(() => {
    let totalAprob = 0;
    let secc = 0;
    let desc = 0;
    let cajas = 0;
    let otrosRechazados = 0;
    for (const item of items) {
      if (item.estado === 'aprobado' || item.estado === 'aprobado_con_observaciones') {
        totalAprob++;
        if (item.categoria === 'Seccionadores') secc++;
        else if (item.categoria === 'Descargadores') desc++;
        else if (item.categoria === 'Cajas de Comando') cajas++;
      } else {
        otrosRechazados++;
      }
    }
    return { totalAprob, secc, desc, cajas, otrosRechazados };
  }, [items]);

  const folderGlobalUrl = useMemo(
    () => items.find(i => i.driveCarpetaUrl)?.driveCarpetaUrl || null,
    [items]
  );

  return (
    <div className="space-y-4">
      {/* Cabecera y controles de Equipamiento */}
      <div className="bento-card p-3 sm:p-4 space-y-3 bg-slate-900">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-950/70 border border-emerald-700/50 flex items-center justify-center shrink-0 mt-0.5">
              <Cpu className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Equipamiento Principal Aprobado y Calificaciones
              </h3>
              <p className="text-[11px] text-slate-400">
                Seccionadores, descargadores, cajas de comando, interruptores y reactores evaluados por Órdenes de Servicio (separados de los planos de obra)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {folderGlobalUrl && (
              <a
                href={folderGlobalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-transform transition-colors"
                title="Abrir carpeta de especificaciones de fabricantes en Google Drive"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                <span>Carpeta Equipos Drive</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <span className="text-xs text-slate-400 font-mono tabular-nums shrink-0">
              {filtradosFinal.length}/{items.length}
            </span>
          </div>
        </div>

        {/* Buscador */}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Buscar equipamiento por código (OP 7134, 3EL2, T4748), tipo (seccionador, descargador), marca (Siemens, EMA) u OS..."
            className="w-full bg-slate-950 border border-slate-700/80 rounded-xl pl-10 pr-8 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium"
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

        {/* Filtro por Calificación / Estado */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[10px] text-slate-500 flex items-center gap-1 font-semibold uppercase tracking-wider pl-1 shrink-0 whitespace-nowrap">
            <FileCheck2 className="w-3 h-3" /> Calificación:
          </span>
          <button
            type="button"
            onClick={() =>
              startTransition(() => {
                setFiltroEstado('aprobados');
                setFiltroCategoria('Todas');
              })
            }
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 active:scale-95 transition-transform transition-colors ${
              filtroEstado === 'aprobados'
                ? 'bg-emerald-600 text-white border border-emerald-400 font-bold'
                : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/70'
            }`}
          >
            <span>Aprobados</span>
            <span className="font-mono text-[10px] tabular-nums opacity-90">
              ({conteosEstado.aprobados})
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              startTransition(() => {
                setFiltroEstado('rechazados');
                setFiltroCategoria('Todas');
              })
            }
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 active:scale-95 transition-transform transition-colors ${
              filtroEstado === 'rechazados'
                ? 'bg-rose-600 text-white border border-rose-400 font-bold'
                : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/70'
            }`}
          >
            <span>Rechazados / Observados</span>
            <span className="font-mono text-[10px] tabular-nums opacity-90">
              ({conteosEstado.rechazados})
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              startTransition(() => {
                setFiltroEstado('todos');
                setFiltroCategoria('Todas');
              })
            }
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5 active:scale-95 transition-transform transition-colors ${
              filtroEstado === 'todos'
                ? 'bg-sky-600 text-white border border-sky-400 font-bold'
                : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/70'
            }`}
          >
            <span>Todos</span>
            <span className="font-mono text-[10px] tabular-nums opacity-90">
              ({conteosEstado.todos})
            </span>
          </button>
        </div>

        {/* Filtro por Tipo de Equipo */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[10px] text-slate-500 flex items-center gap-1 font-semibold uppercase tracking-wider pl-1 shrink-0 whitespace-nowrap">
            <Cpu className="w-3 h-3" /> Equipo:
          </span>
          <button
            type="button"
            onClick={() => startTransition(() => setFiltroCategoria('Todas'))}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer active:scale-95 transition-transform transition-colors ${
              filtroCategoria === 'Todas'
                ? 'bg-sky-600 text-white font-bold'
                : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/70'
            }`}
          >
            Todos ({itemsPorEstado.length})
          </button>
          {categoriasDisponibles.map(cat => {
            const count = conteosPorCategoria.get(cat) || 0;
            const active = filtroCategoria === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => startTransition(() => setFiltroCategoria(cat))}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1 active:scale-95 transition-transform transition-colors ${
                  active
                    ? 'bg-sky-600 text-white font-bold'
                    : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/70'
                }`}
              >
                <span>{cat}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-90">({count})</span>
              </button>
            );
          })}
        </div>

        {/* Filtro por Frente */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs">
          <span className="text-[10px] text-slate-500 flex items-center gap-1 font-semibold uppercase tracking-wider pl-1 shrink-0 whitespace-nowrap">
            <Filter className="w-3 h-3" /> Frente:
          </span>
          {FRENTES_EQUIP.map(fr => {
            const active = filtroFrente === fr;
            return (
              <button
                key={fr}
                type="button"
                onClick={() => startTransition(() => setFiltroFrente(fr))}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 active:scale-95 transition-transform transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-600 text-white font-bold'
                    : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300'
                }`}
              >
                {fr}
              </button>
            );
          })}
        </div>

        {/* Resumen unboxed y actualización Drive */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px] text-slate-400">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
            <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              {resumenAprobadosGlobal.totalAprob} Aprobados
            </span>
            <span className="text-slate-600">·</span>
            <span>Descargadores: {resumenAprobadosGlobal.desc}</span>
            <span className="text-slate-600">·</span>
            <span>Seccionadores: {resumenAprobadosGlobal.secc}</span>
            <span className="text-slate-600">·</span>
            <span>Cajas de Comando: {resumenAprobadosGlobal.cajas}</span>
            {resumenAprobadosGlobal.otrosRechazados > 0 && (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-rose-300">
                  Rechazados / Pend.: {resumenAprobadosGlobal.otrosRechazados}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {syncAviso && <span className="text-[10px] text-sky-300">{syncAviso}</span>}
            <button
              type="button"
              onClick={() => window.setTimeout(() => onSincronizarDrive(), 0)}
              disabled={sincronizando}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3 h-3 ${sincronizando ? 'animate-spin' : ''}`} />
              <span>{sincronizando ? 'Sincronizando OS...' : 'Actualizar desde OS Drive'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Lista de Equipamiento */}
      {items.length === 0 ? (
        <div className="bento-card p-8 text-center text-slate-400 text-xs space-y-2">
          <p className="font-semibold text-slate-200">
            No hay calificaciones de equipamiento registradas en el Libro de Comunicaciones local.
          </p>
          <p className="text-[11px] text-slate-500">
            Sincroniza las Órdenes de Servicio desde Google Drive para importar aprobaciones de seccionadores, descargadores, interruptores y reactores.
          </p>
        </div>
      ) : filtradosFinal.length === 0 ? (
        <div className="bento-card p-8 text-center text-slate-400 text-xs space-y-2">
          <p>No hay ítems de equipamiento para el filtro seleccionado.</p>
          {filtroCategoria !== 'Todas' && filtroEstado === 'aprobados' && (
            <p className="text-[11px] text-slate-500">
              Nota: Algunas categorías (como Interruptores EMA o Reactores pendientes) figuran bajo "Rechazados / Observados" o "Todos".
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibles.map(item => {
            const esAprobado =
              item.estado === 'aprobado' || item.estado === 'aprobado_con_observaciones';
            const esAprobadoConObs = item.estado === 'aprobado_con_observaciones';
            const notaOrigCodigo = item.notaOriginante
              ? obtenerCodigoDisplayOS(item.notaOriginante, item.notaOriginante.codigo)
              : null;

            return (
              <div
                key={item.id}
                className="bento-card p-3 sm:p-4 space-y-2.5 bg-slate-900 border border-slate-800 hover:border-sky-500/40 transition-colors"
              >
                {/* Fila superior: Código + Estado semántico + Revisión */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-bold text-sky-400 break-all">
                      {item.codigo}
                    </span>

                    {item.estado === 'aprobado' && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-700/70 shrink-0">
                        <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                        <span>{item.calificacionRaw || 'Aprobado'}</span>
                      </span>
                    )}

                    {esAprobadoConObs && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-950/90 text-amber-300 border border-amber-700/70 shrink-0">
                        <AlertTriangle className="w-3 h-3 text-amber-400" />
                        <span>Aprobado c/ Observaciones</span>
                      </span>
                    )}

                    {!esAprobado && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-950/90 text-rose-300 border border-rose-700/70 shrink-0">
                        <AlertCircle className="w-3 h-3 text-rose-400" />
                        <span>{item.calificacionRaw || 'Rechazado'}</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 shrink-0">
                    <span>{item.categoria}</span>
                    {item.marca && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="text-slate-200 font-semibold">{item.marca}</span>
                      </>
                    )}
                    <span className="text-slate-600">·</span>
                    <span className="text-sky-300 font-bold">Rev {item.revision || 'EO'}</span>
                  </div>
                </div>

                {/* Descripción del equipo / documento */}
                <p className="text-xs text-slate-200 leading-snug font-medium">
                  {item.descripcion}
                </p>

                {/* Observación / requerimiento de TRANSNOA si existe */}
                {item.observacionTexto && (
                  <div
                    className={`p-2.5 rounded-lg border flex items-start gap-2 text-[11px] ${
                      esAprobado
                        ? 'bg-amber-950/25 border-amber-700/40 text-amber-100'
                        : 'bg-rose-950/25 border-rose-700/40 text-rose-100'
                    }`}
                  >
                    {esAprobado ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <span
                        className={`font-bold ${
                          esAprobado ? 'text-amber-300' : 'text-rose-300'
                        }`}
                      >
                        {esAprobado ? 'Requerimiento / Nota OS: ' : 'Motivo de rechazo / Faltantes: '}
                      </span>
                      <span>{item.observacionTexto}</span>
                    </div>
                  </div>
                )}

                {/* Pie de tarjeta: Trazabilidad OS + Frente + Acciones */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-[11px]">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-400">
                    <span className="text-slate-300 font-semibold">{item.frente}</span>
                    <span className="text-slate-600">·</span>
                    <span>
                      OS:{' '}
                      <strong className="font-mono text-white">
                        {item.ordenServicioCodigo}
                      </strong>
                    </span>
                    {item.fecha && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="font-mono text-slate-500">{item.fecha}</span>
                      </>
                    )}
                    {notaOrigCodigo && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span>
                          Nota Originante:{' '}
                          <span className="font-mono text-slate-300">{notaOrigCodigo}</span>
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 self-end sm:self-auto">
                    <button
                      type="button"
                      onClick={() => startTransition(() => onAbrirOrdenServicio(item))}
                      className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Ver Orden de Servicio</span>
                    </button>

                    {item.notaOriginante && (
                      <button
                        type="button"
                        onClick={() =>
                          startTransition(() => onAbrirOrdenServicio(item, item.notaOriginante!))
                        }
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer whitespace-nowrap transition-colors"
                        title="Ver Nota de Remisión de Especificaciones Técnicas de Equipos"
                      >
                        <span>Nota Originante</span>
                      </button>
                    )}

                    {item.driveCarpetaUrl && (
                      <a
                        href={item.driveCarpetaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-medium border border-slate-700 inline-flex items-center gap-1 active:scale-95 transition-transform whitespace-nowrap transition-colors"
                        title="Abrir carpeta compartida de especificaciones del fabricante"
                      >
                        <FolderOpen className="w-3 h-3 text-sky-400" />
                        <span>Docs Fabricante</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {restantes > 0 && (
            <div ref={loadMoreSentinelRef} className="pt-2 flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => startTransition(() => setVisibleCount(v => v + PAGE_SIZE))}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold border border-slate-700 active:scale-95 transition-transform cursor-pointer transition-colors"
              >
                Cargar más ({Math.min(PAGE_SIZE, restantes)} más · {restantes} restantes)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
