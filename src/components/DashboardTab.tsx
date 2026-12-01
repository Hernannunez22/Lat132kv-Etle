import React, { startTransition, useMemo, useState } from 'react';
import { RefreshCw, ExternalLink, Cpu } from 'lucide-react';
import { useUI } from '../context/UIContext';
import { useObra } from '../context/ObraContext';
import { useDrive } from '../context/DriveContext';
import { FRENTES_OBRA, matchPlanoFrente } from '../data/initialData';
import { esErrorPopupBloqueado } from '../utils/googleAuth';

export const DashboardTab: React.FC = () => {
  const {
    setActiveTab,
    setSelectedFrenteFilter,
    setSelectedEstadoPlanoFilter,
    setSelectedPlanosSubVista,
  } = useUI();

  const {
    planosConsolidados,
    planosEmitidosDrive,
    evaluacionesPlanosMap,
    equipamientoLista,
    megabytesR2,
    totalPlanificados,
    planificadosPorFrente,
    elencosMeta,
    sincronizarElencosDrive,
  } = useObra();

  const { hasDriveToken, driveConnectionState, conectarGoogleDriveChat } = useDrive();

  const [sincronizandoElenco, setSincronizandoElenco] = useState(false);
  const [errorElenco, setErrorElenco] = useState<string | null>(null);

  const totalEmitidos =
    planosEmitidosDrive.length > 0
      ? planosEmitidosDrive.length
      : Number(elencosMeta.conciliadosTotal || 0);

  const totalPendientes = Math.max(0, totalPlanificados - totalEmitidos);

  const { totalApcDirecto, totalApcConObs } = useMemo(() => {
    if (planosConsolidados.length === 0) {
      return {
        totalApcDirecto: Number(elencosMeta.apcCerradosResumen || 0),
        totalApcConObs: Number(elencosMeta.aprobadosObsResumen || 0),
      };
    }
    let directo = 0;
    let conObs = 0;
    for (let i = 0; i < planosConsolidados.length; i++) {
      const p = planosConsolidados[i];
      const ev = evaluacionesPlanosMap.get(`${(p.codigo || '').trim().toUpperCase()}#${i}`);
      if (!ev) continue;
      if (ev.esAprobadoConObs) conObs++;
      else if (ev.esAprobadoDirecto) directo++;
    }
    return {
      totalApcDirecto: directo,
      totalApcConObs: conObs,
    };
  }, [
    planosConsolidados,
    evaluacionesPlanosMap,
    elencosMeta.apcCerradosResumen,
    elencosMeta.aprobadosObsResumen,
  ]);

  const equipamientoStats = useMemo(() => {
    let aprobados = 0;
    let secc = 0;
    let desc = 0;
    let cajas = 0;
    for (const item of equipamientoLista) {
      if (item.estado === 'aprobado' || item.estado === 'aprobado_con_observaciones') {
        aprobados++;
        if (item.categoria === 'Seccionadores') secc++;
        else if (item.categoria === 'Descargadores') desc++;
        else if (item.categoria === 'Cajas de Comando') cajas++;
      }
    }
    return {
      total: equipamientoLista.length,
      aprobados,
      secc,
      desc,
      cajas,
    };
  }, [equipamientoLista]);

  const countEmitidosPorFrente = useMemo(() => {
    const map: Record<string, number> = {};
    for (const frente of FRENTES_OBRA) {
      map[frente.id] = 0;
    }
    if (planosEmitidosDrive.length > 0) {
      for (const p of planosEmitidosDrive) {
        for (const frente of FRENTES_OBRA) {
          if (matchPlanoFrente(p.proyecto, frente.id, p.codigo)) {
            map[frente.id] = (map[frente.id] || 0) + 1;
            break;
          }
        }
      }
    }
    return map;
  }, [planosEmitidosDrive]);

  const pctGlobalNum =
    totalPlanificados > 0
      ? Math.min(100, (totalEmitidos / totalPlanificados) * 100)
      : 0;
  const pctGlobal = pctGlobalNum.toFixed(1);

  const handleSelectFrente = (frenteId: string) => {
    startTransition(() => {
      setSelectedPlanosSubVista('planos');
      setSelectedEstadoPlanoFilter('todos');
      setSelectedFrenteFilter(frenteId);
      setActiveTab('planos');
    });
  };

  const handleVerPlanosApcCerrados = () => {
    startTransition(() => {
      setSelectedPlanosSubVista('planos');
      setSelectedFrenteFilter('TODOS');
      setSelectedEstadoPlanoFilter('aprobado');
      setActiveTab('planos');
    });
  };

  const handleVerPlanosConObs = () => {
    startTransition(() => {
      setSelectedPlanosSubVista('planos');
      setSelectedFrenteFilter('TODOS');
      setSelectedEstadoPlanoFilter('aprobado_con_observaciones');
      setActiveTab('planos');
    });
  };

  const handleVerEquipamientoAprobado = () => {
    startTransition(() => {
      setSelectedPlanosSubVista('equipamiento');
      setActiveTab('planos');
    });
  };

  const handleSincronizarElencos = () => {
    setSincronizandoElenco(true);
    setErrorElenco(null);
    window.setTimeout(async () => {
      try {
        await sincronizarElencosDrive();
      } catch (err: any) {
        setErrorElenco(err?.message || 'No se pudo leer la carpeta de Elencos en Google Drive.');
      } finally {
        setSincronizandoElenco(false);
      }
    }, 0);
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Tarjeta Superior: Métricas Globales (Bento Row) */}
      <div className="bento-card p-3 sm:p-5 lg:p-6 bg-gradient-to-br from-slate-900/90 via-slate-900/70 to-slate-950">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 mb-3 pb-3 sm:mb-5 sm:pb-4 border-b border-slate-800/80">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <span className="text-sky-400">📊</span> Resumen General de Ingeniería
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              Conciliación de elencos sobre las 4 obras del corredor eléctrico 132 kV
            </p>
          </div>
          <div className="flex items-center gap-3 self-start sm:self-auto shrink-0 text-[11px] font-mono tabular-nums text-slate-400">
            <span className="whitespace-nowrap">
              R2: <strong className="text-sky-300">{megabytesR2}</strong>
            </span>
            <span className="text-slate-700">|</span>
            <span className="whitespace-nowrap text-sky-300 font-semibold">4 Frentes</span>
          </div>
        </div>

        {/* Grilla 4 Métricas Destacadas */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 mb-3.5 sm:mb-5">
          <div className="metric-pill rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
                Planificados (Elenco)
              </div>
              <div className="text-lg sm:text-2xl font-extrabold text-white font-mono tabular-nums mt-0.5 sm:mt-1">
                {totalPlanificados}
              </div>
              <div className="text-[10px] text-slate-400 font-mono tabular-nums mt-0.5">
                {totalPendientes} pendientes de emisión
              </div>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-slate-800/80 flex items-center justify-center text-base sm:text-lg text-slate-300 border border-slate-700/60 shrink-0">
              📋
            </div>
          </div>

          <div className="metric-pill rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2 border-sky-900/40 bg-sky-950/20">
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] text-sky-400 font-semibold uppercase tracking-wider">
                Emitidos en Drive
              </div>
              <div className="flex items-baseline gap-1.5 mt-0.5 sm:mt-1">
                <span className="text-lg sm:text-2xl font-extrabold text-sky-300 font-mono tabular-nums">
                  {totalEmitidos}
                </span>
                <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                  / {totalPlanificados}
                </span>
              </div>
              <div className="text-[10px] text-sky-300/90 font-mono tabular-nums mt-0.5">
                {pctGlobal}% conciliado en Drive
              </div>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-sky-900/40 flex items-center justify-center text-base sm:text-lg text-sky-300 border border-sky-700/40 shrink-0">
              📁
            </div>
          </div>

          <div className="metric-pill rounded-xl p-3 sm:p-4 flex flex-col justify-between gap-1.5 border-emerald-900/40 bg-emerald-950/20">
            <button
              type="button"
              onClick={handleVerPlanosApcCerrados}
              className="flex items-center justify-between gap-2 text-left w-full active:scale-95 transition-transform cursor-pointer group"
              title="Ver únicamente planos cerrados Aptos Para Construcción (APC)"
            >
              <div className="min-w-0">
                <div className="text-[10px] sm:text-[11px] text-emerald-400 font-semibold uppercase tracking-wider">
                  Aptos p/ Construcción (APC)
                </div>
                <div className="flex items-baseline gap-2 mt-0.5 sm:mt-1">
                  <span className="text-lg sm:text-2xl font-extrabold text-emerald-400 font-mono tabular-nums">
                    {totalApcDirecto}
                  </span>
                  <span className="text-[10px] text-emerald-300/85 font-medium group-hover:underline">
                    Cerrados ➔
                  </span>
                </div>
              </div>
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-emerald-900/40 flex items-center justify-center text-base sm:text-lg text-emerald-300 border border-emerald-700/40 shrink-0">
                ✅
              </div>
            </button>
            <button
              type="button"
              onClick={handleVerPlanosConObs}
              className="pt-1 border-t border-emerald-900/40 flex items-center justify-between text-[10px] text-amber-300/95 hover:text-amber-200 font-medium active:scale-95 transition-transform cursor-pointer"
              title="Ver por separado planos aprobados con observaciones"
            >
              <span className="font-mono tabular-nums">{totalApcConObs} Aprobados c/ Obs.</span>
              <span>Ver detalle ➔</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleVerEquipamientoAprobado}
            className="metric-pill rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2 border-teal-900/40 bg-teal-950/20 hover:border-teal-500/60 hover:bg-teal-950/35 text-left active:scale-95 transition-transform transition-colors cursor-pointer"
            title="Ver seccionadores, descargadores, cajas de comando e interruptores evaluados por OS"
          >
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] text-teal-400 font-semibold uppercase tracking-wider">
                Equipamiento Aprobado
              </div>
              <div className="flex items-baseline gap-2 mt-0.5 sm:mt-1">
                <span className="text-lg sm:text-2xl font-extrabold text-teal-300 font-mono tabular-nums">
                  {equipamientoStats.aprobados}
                </span>
                <span className="text-[10px] text-slate-400 font-mono tabular-nums truncate">
                  ({equipamientoStats.secc} Secc. · {equipamientoStats.desc} Desc. · {equipamientoStats.cajas} Cajas)
                </span>
              </div>
              <div className="text-[10px] text-teal-300/90 mt-0.5 font-medium">
                Ver equipamiento y OS ➔
              </div>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-teal-900/40 flex items-center justify-center text-teal-300 border border-teal-700/40 shrink-0">
              <Cpu className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </button>
        </div>

        {/* Barra de Avance Global (Sincronizada con Seguimiento / Carpeta de Elencos en Drive) */}
        <div className="space-y-1.5 sm:space-y-2">
          <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] sm:text-xs">
            <span className="text-slate-400 font-medium min-w-0">
              Avance Global de Emisión Documental (
              <span className="text-slate-200 font-mono tabular-nums">
                {totalEmitidos} / {totalPlanificados}
              </span>
              <span className="text-slate-500 font-mono tabular-nums">
                {' '}· {totalPendientes} pendientes
              </span>
              )
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSincronizarElencos}
                disabled={sincronizandoElenco}
                className="px-2 py-0.5 rounded-lg bg-slate-800/80 hover:bg-sky-900/50 border border-slate-700/70 hover:border-sky-500/40 text-[10px] font-semibold text-sky-300 inline-flex items-center gap-1 active:scale-95 transition-transform transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                title={`Leer automáticamente carpeta de Elencos y Seguimiento en Google Drive (${elencosMeta.fuente})`}
              >
                <RefreshCw className={`w-2.5 h-2.5 ${sincronizandoElenco ? 'animate-spin' : ''}`} />
                <span>{sincronizandoElenco ? 'Leyendo Elencos...' : 'Actualizar Elencos Drive'}</span>
              </button>
              <span className="text-emerald-400 font-mono font-bold tabular-nums">{pctGlobal}%</span>
            </div>
          </div>
          <div className="h-2 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800/90">
            <div 
              className="h-full bg-gradient-to-r from-sky-500 via-blue-500 to-emerald-400 rounded-full transition-all duration-700" 
              style={{ width: `${pctGlobalNum}%` }}
            ></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
            <span>
              Fuente elenco: {elencosMeta.fuente}
              {hasDriveToken && driveConnectionState.accountEmail
                ? ` · Drive: ${driveConnectionState.accountEmail}${
                    driveConnectionState.remainingMinutes > 0 ? ` (${driveConnectionState.remainingMinutes}m)` : ''
                  }`
                : ''}
            </span>
            {errorElenco && (
              <div className="flex flex-wrap items-center gap-2 text-rose-400">
                <span>{errorElenco}</span>
                {esErrorPopupBloqueado(errorElenco) && (
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white font-semibold"
                  >
                    <ExternalLink className="w-2.5 h-2.5" />
                    <span>Abrir en pestaña nueva</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await conectarGoogleDriveChat({ forceConsent: true });
                      handleSincronizarElencos();
                    } catch (e: any) {
                      setErrorElenco(e?.message || errorElenco);
                    }
                  }}
                  className="underline text-sky-300 hover:text-sky-200 active:scale-95 transition-transform cursor-pointer"
                >
                  Reautorizar Drive
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Cabecera de Frentes de Obra */}
      <div className="flex flex-wrap items-center justify-between gap-1 px-1">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
          <span>🏗️</span> Frentes de Obra (132 kV)
        </h3>
        <span className="text-[11px] sm:text-xs text-slate-500">Haz clic en una tarjeta para ver sus planos</span>
      </div>

      {/* Grilla de Frentes de Obra */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        {FRENTES_OBRA.map(frente => {
          const totalFrente =
            Number(planificadosPorFrente[frente.id]) > 0
              ? Number(planificadosPorFrente[frente.id])
              : frente.totalPlanificados;

          const countCargados =
            planosEmitidosDrive.length > 0
              ? (countEmitidosPorFrente[frente.id] || 0)
              : Number(elencosMeta.conciliadosPorFrente?.[frente.id] || 0);
          const faltantes = Math.max(0, totalFrente - countCargados);
          const pctNum =
            totalFrente > 0
              ? Math.min(100, Number(((countCargados / totalFrente) * 100).toFixed(1)))
              : 0;
          const pctLabel = pctNum === 0 ? '0%' : `${pctNum}%`;

          return (
            <div 
              key={frente.id}
              role="button"
              tabIndex={0}
              onClick={() => handleSelectFrente(frente.id)}
              onKeyDown={e => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleSelectFrente(frente.id);
                }
              }}
              className="bento-card p-3 sm:p-5 space-y-3 sm:space-y-4 cursor-pointer hover:border-sky-500/50 active:scale-95 transition-transform group"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-center text-lg sm:text-xl shadow-inner shrink-0 group-hover:scale-105 transition-transform">
                    {frente.icono}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white tracking-tight truncate">{frente.nombre}</h4>
                    <p className="text-[11px] text-slate-400">
                      {frente.tipo} • <span className="font-mono text-sky-400 font-semibold">{frente.tension}</span>
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold text-slate-300 font-mono tabular-nums shrink-0 whitespace-nowrap">
                  {countCargados} / {totalFrente}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="metric-pill rounded-lg p-2 sm:p-2.5 border-emerald-900/30 bg-emerald-950/20">
                  <div className="text-xs font-bold text-emerald-400 font-mono tabular-nums">{countCargados}</div>
                  <div className="text-[9px] text-emerald-400 uppercase font-semibold mt-0.5">Emitidos en Drive</div>
                </div>
                <div className="metric-pill rounded-lg p-2 sm:p-2.5 border-rose-900/30 bg-rose-950/20">
                  <div className="text-xs font-bold text-rose-400 font-mono tabular-nums">{faltantes}</div>
                  <div className="text-[9px] text-rose-400 uppercase font-semibold mt-0.5">Pendientes de Emisión</div>
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Avance de Emisión</span>
                  <span className="font-bold text-white font-mono tabular-nums">{pctLabel}</span>
                </div>
                <div className="h-1.5 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800/80">
                  <div 
                    className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 rounded-full transition-all duration-500" 
                    style={{ width: `${pctNum}%` }}
                  ></div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-sky-400 font-semibold pt-1 border-t border-slate-800/60 group-hover:text-sky-300">
                <span>Explorar planos del frente ➔</span>
                <span className="text-[11px] text-slate-500 font-normal font-mono tabular-nums">
                  {countCargados} emitidos
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Banner Acceso Directo Anotador de Campo */}
      <div className="bento-card p-3 sm:p-5 bg-gradient-to-r from-sky-950/40 via-slate-900 to-indigo-950/40 border-sky-800/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center gap-3 sm:gap-3.5 min-w-0">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-xl sm:text-2xl shrink-0">
            💡
          </div>
          <div className="min-w-0">
            <h4 className="text-xs sm:text-sm font-bold text-white leading-snug">Anotador Técnico & Auditor de Campo</h4>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">Coteja al instante qué exige el pliego vs qué indica el plano aprobado.</p>
          </div>
        </div>
        <button 
          type="button"
          onClick={() => startTransition(() => setActiveTab('anotador'))} 
          className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-95 transition-transform text-white font-bold text-xs shadow-lg shadow-sky-600/20 whitespace-nowrap cursor-pointer shrink-0">
          Abrir Anotador ➔
        </button>
      </div>
    </div>
  );
};
