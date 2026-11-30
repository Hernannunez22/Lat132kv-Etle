import React, { useCallback, useMemo, useState } from 'react';
import { RefreshCw, ExternalLink, Cpu, AlertTriangle, CloudOff } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { FRENTES_OBRA, matchPlanoFrente } from '../data/initialData';
import { esErrorPopupBloqueado } from '../utils/googleAuth';
import {
  calcularMetricasEmisionYAprobacion,
  consolidarCatalogoPlanos,
  evaluarAprobacionPlano,
  extraerEquipamientoAprobado,
} from '../utils/planoAprobacion';

export const DashboardTab: React.FC = React.memo(() => {
  const {
    planos,
    notasLibro,
    driveDocs,
    megabytesR2,
    totalPlanificados,
    planificadosPorFrente,
    elencosMeta,
    sincronizarElencosDrive,
    hasDriveToken,
    driveConnectionState,
    driveNeedsReauth,
    conectarGoogleDriveChat,
    firestoreConnectionState,
    reintentarConexionFirestore,
    setActiveTab,
    setSelectedFrenteFilter,
    setSelectedEstadoPlanoFilter,
    setSelectedPlanosSubVista,
  } = useApp();

  const [sincronizandoElenco, setSincronizandoElenco] = useState(false);
  const [errorElenco, setErrorElenco] = useState<string | null>(null);
  const [avisoElenco, setAvisoElenco] = useState<string | null>(null);

  const planosConsolidados = useMemo(
    () => consolidarCatalogoPlanos(planos, notasLibro, driveDocs),
    [planos, notasLibro, driveDocs]
  );

  const frenteIds = useMemo(() => FRENTES_OBRA.map(f => f.id), []);

  const metricas = useMemo(
    () =>
      calcularMetricasEmisionYAprobacion(planosConsolidados, notasLibro, {
        totalPlanificados,
        planificadosPorFrente,
        frenteIds,
        matchFrenteFn: matchPlanoFrente,
        driveDocs,
      }),
    [
      planosConsolidados,
      notasLibro,
      driveDocs,
      totalPlanificados,
      planificadosPorFrente,
      frenteIds,
    ]
  );

  const equipamientoStats = useMemo(() => {
    const lista = extraerEquipamientoAprobado(notasLibro);
    let aprobados = 0;
    let secc = 0;
    let desc = 0;
    let cajas = 0;
    for (const item of lista) {
      if (item.estado === 'aprobado' || item.estado === 'aprobado_con_observaciones') {
        aprobados++;
        if (item.categoria === 'Seccionadores') secc++;
        else if (item.categoria === 'Descargadores') desc++;
        else if (item.categoria === 'Cajas de Comando') cajas++;
      }
    }
    return {
      total: lista.length,
      aprobados,
      secc,
      desc,
      cajas,
    };
  }, [notasLibro]);

  const otrosStats = useMemo(() => {
    const otrosPlanos = planosConsolidados.filter(
      p => !FRENTES_OBRA.some(f => matchPlanoFrente(p.proyecto, f.id))
    );
    let otrosEmitidos = 0;
    for (const p of otrosPlanos) {
      const ev = evaluarAprobacionPlano(p, notasLibro, driveDocs);
      if (ev.esEmitido) otrosEmitidos++;
    }
    const otrosPendientes = Math.max(0, otrosPlanos.length - otrosEmitidos);
    const pctOtros =
      otrosPlanos.length > 0
        ? Math.min(100, Math.round((otrosEmitidos / otrosPlanos.length) * 100))
        : 0;
    return {
      total: otrosPlanos.length,
      otrosEmitidos,
      otrosPendientes,
      pctOtros,
    };
  }, [planosConsolidados, notasLibro, driveDocs]);

  const isDirectDriveActive = hasDriveToken || Boolean(elencosMeta?.ultimaSincronizacion);
  const isFirestoreOffline =
    !isDirectDriveActive &&
    (firestoreConnectionState.status === 'offline' ||
      firestoreConnectionState.status === 'cache' ||
      firestoreConnectionState.fromCache);

  const handleSelectFrente = useCallback(
    (frenteId: string) => {
      setSelectedPlanosSubVista('planos');
      setSelectedEstadoPlanoFilter('todos');
      setSelectedFrenteFilter(frenteId);
      setActiveTab('planos');
    },
    [setSelectedPlanosSubVista, setSelectedEstadoPlanoFilter, setSelectedFrenteFilter, setActiveTab]
  );

  const handleVerPlanosAprobados = useCallback(() => {
    setSelectedPlanosSubVista('planos');
    setSelectedFrenteFilter('TODOS');
    setSelectedEstadoPlanoFilter('aprobados_todos');
    setActiveTab('planos');
  }, [setSelectedPlanosSubVista, setSelectedFrenteFilter, setSelectedEstadoPlanoFilter, setActiveTab]);

  const handleVerEquipamientoAprobado = useCallback(() => {
    setSelectedPlanosSubVista('equipamiento');
    setActiveTab('planos');
  }, [setSelectedPlanosSubVista, setActiveTab]);

  const handleSincronizarElencos = useCallback(async () => {
    setSincronizandoElenco(true);
    setErrorElenco(null);
    setAvisoElenco(null);
    try {
      const res = await sincronizarElencosDrive();
      setAvisoElenco(
        `Lectura limpia completada: ${res.totalEmitidos} emitidos / ${res.totalPendientes} pendientes sobre ${res.totalPlanificados} planificados (${res.fuente}).`
      );
    } catch (err: any) {
      setErrorElenco(
        err?.message ||
          'No se pudo leer la carpeta de Elencos en Google Drive. Se mantuvieron los datos anteriores intactos.'
      );
    } finally {
      setSincronizandoElenco(false);
    }
  }, [sincronizarElencosDrive]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {isFirestoreOffline && (
        <div className="rounded-xl bg-amber-950/60 border border-amber-500/45 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <div className="flex items-center gap-2 min-w-0">
            <CloudOff className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>Modo Directo Google Drive activo:</strong> los datos se consultan directamente desde Drive y respaldo local sin sobreescribir Firestore.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void reintentarConexionFirestore()}
            className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold cursor-pointer shrink-0"
          >
            Verificar Conexión
          </button>
        </div>
      )}

      {/* Tarjeta Superior: Métricas Globales (Bento Row) */}
      <div className="bento-card p-3 sm:p-5 lg:p-6 bg-gradient-to-br from-slate-900/90 via-slate-900/70 to-slate-950">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 mb-3 pb-3 sm:mb-5 sm:pb-4 border-b border-slate-800/80">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <span className="text-sky-400">📊</span> Resumen General de Ingeniería
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
              Estado consolidado de emisión documental y aprobación de las 4 obras del corredor eléctrico
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
            <span className="text-[10px] sm:text-[11px] bg-sky-950/60 text-sky-300 border border-sky-800/60 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full font-medium whitespace-nowrap">
              ⚡ 4 Frentes Contractuales
            </span>
          </div>
        </div>

        {/* Grilla 4 Métricas Destacadas */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5 mb-3.5 sm:mb-5">
          <div className="metric-pill rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] text-slate-400 font-semibold uppercase tracking-wider">
                Planos Emitidos
              </div>
              <div className="flex items-baseline gap-2 mt-0.5 sm:mt-1">
                <span className="text-lg sm:text-2xl font-extrabold text-white font-mono tabular-nums">
                  {metricas.totalEmitidos}
                </span>
                <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                  / {metricas.tieneElencoMaestro ? metricas.totalPlanificados : '—'}
                </span>
              </div>
              <div className="text-[10px] text-amber-300/90 mt-0.5 font-mono tabular-nums">
                {metricas.tieneElencoMaestro
                  ? `${metricas.totalPendientesEmision} pendientes de emisión`
                  : 'Sincronizar Elenco Drive para total contractual'}
              </div>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-slate-800/80 flex items-center justify-center text-base sm:text-lg text-slate-300 border border-slate-700/60 shrink-0">
              📁
            </div>
          </div>

          <button
            type="button"
            onClick={handleVerPlanosAprobados}
            className="metric-pill rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2 border-emerald-900/40 bg-emerald-950/20 hover:border-emerald-500/60 hover:bg-emerald-950/35 text-left transition-colors cursor-pointer"
            title="Ver directamente los planos de ingeniería aprobados y aprobados con observaciones"
          >
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] text-emerald-400 font-semibold uppercase tracking-wider">
                Planos Aprobados y c/ Obs.
              </div>
              <div className="flex items-baseline gap-2 mt-0.5 sm:mt-1">
                <span className="text-lg sm:text-2xl font-extrabold text-emerald-400 font-mono tabular-nums">
                  {metricas.totalAprobadosAny}
                </span>
                <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                  ({metricas.totalApcDirecto} APC{metricas.totalApcConObs > 0 ? ` · ${metricas.totalApcConObs} c/ obs` : ''})
                </span>
              </div>
              <div className="text-[10px] text-emerald-300/90 mt-0.5 font-medium">
                Ver planos y Orden de Servicio ➔
              </div>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-emerald-900/40 flex items-center justify-center text-base sm:text-lg text-emerald-300 border border-emerald-700/40 shrink-0">
              ✅
            </div>
          </button>

          <button
            type="button"
            onClick={handleVerEquipamientoAprobado}
            className="metric-pill rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2 border-teal-900/40 bg-teal-950/20 hover:border-teal-500/60 hover:bg-teal-950/35 text-left transition-colors cursor-pointer"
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

          <div className="metric-pill rounded-xl p-3 sm:p-4 flex items-center justify-between gap-2 border-sky-900/40 bg-sky-950/20">
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] text-sky-400 font-semibold uppercase tracking-wider">
                Respaldo Cloudflare R2
              </div>
              <div className="text-lg sm:text-2xl font-extrabold text-sky-400 font-mono tabular-nums mt-0.5 sm:mt-1">
                {megabytesR2}
              </div>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-sky-900/40 flex items-center justify-center text-base sm:text-lg text-sky-300 border border-sky-700/40 shrink-0">
              ☁️
            </div>
          </div>
        </div>

        {/* Barra de Avance Global de Emisión Documental */}
        <div className="space-y-1.5 sm:space-y-2">
          <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] sm:text-xs">
            <span className="text-slate-300 font-semibold min-w-0">
              Avance Global de Emisión Documental (
              <span className="text-sky-300 font-mono tabular-nums">
                {metricas.totalEmitidos} /{' '}
                {metricas.tieneElencoMaestro ? metricas.totalPlanificados : '—'}
              </span>
              )
              <span className="ml-2 text-[11px] text-amber-300/90 font-normal font-mono tabular-nums">
                {metricas.tieneElencoMaestro
                  ? `· ${metricas.totalPendientesEmision} pendientes`
                  : '· Pendiente de lectura de Elenco maestro'}
              </span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSincronizarElencos}
                disabled={sincronizandoElenco}
                className="px-2 py-0.5 rounded-lg bg-slate-800/80 hover:bg-sky-900/50 border border-slate-700/70 hover:border-sky-500/40 text-[10px] font-semibold text-sky-300 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
                title={`Forzar lectura limpia desde carpeta de Elencos en Google Drive (${elencosMeta.fuente})`}
              >
                <RefreshCw className={`w-2.5 h-2.5 ${sincronizandoElenco ? 'animate-spin' : ''}`} />
                <span>{sincronizandoElenco ? 'Leyendo Elencos...' : 'Actualizar Elencos Drive'}</span>
              </button>
              <span className="text-emerald-400 font-mono font-bold tabular-nums">
                {metricas.tieneElencoMaestro ? `${metricas.pctEmisionGlobal}%` : '—'}
              </span>
            </div>
          </div>
          <div className="h-2 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800/90">
            <div
              className="h-full bg-gradient-to-r from-sky-500 via-blue-500 to-emerald-400 rounded-full transition-all duration-700"
              style={{
                width: `${
                  metricas.tieneElencoMaestro &&
                  metricas.totalPlanificados > 0 &&
                  metricas.totalEmitidos > 0
                    ? Math.min(100, Math.max(2, metricas.pctEmisionGlobalNum))
                    : 0
                }%`,
              }}
            ></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
            <span>
              {metricas.tieneElencoMaestro
                ? `Base elenco: ${metricas.totalPlanificados} códigos · Emitidos: ${metricas.totalEmitidos} · Aprobados s/ catálogo emitido: ${metricas.totalAprobadosAny} (${metricas.pctAprobacionSobreEmitidos}%)`
                : `Emitidos detectados: ${metricas.totalEmitidos} · Aprobados: ${metricas.totalAprobadosAny} (${metricas.pctAprobacionSobreEmitidos}%) · Presiona «Actualizar Elencos Drive» para leer el total del elenco`}
              {elencosMeta.ultimaSincronizacion ? ` · Fuente: ${elencosMeta.fuente}` : ''}
              {hasDriveToken && driveConnectionState.accountEmail
                ? ` · Drive: ${driveConnectionState.accountEmail}${
                    driveConnectionState.remainingMinutes > 0 ? ` (${driveConnectionState.remainingMinutes}m)` : ''
                  }`
                : ''}
            </span>
            {avisoElenco && !errorElenco && (
              <span className="text-emerald-400 font-medium">{avisoElenco}</span>
            )}
            {errorElenco && (
              <div className="flex flex-wrap items-center gap-2 text-rose-400">
                <AlertTriangle className="w-3 h-3 shrink-0" />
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
                      await handleSincronizarElencos();
                    } catch (e: any) {
                      setErrorElenco(e?.message || errorElenco);
                    }
                  }}
                  className="underline text-sky-300 hover:text-sky-200 cursor-pointer"
                >
                  Reautorizar Drive
                </button>
              </div>
            )}
          </div>
          {elencosMeta.advertencias && elencosMeta.advertencias.length > 0 && (
            <div className="text-[10px] text-amber-300/90 bg-amber-950/30 border border-amber-700/30 rounded-lg px-2.5 py-1">
              Aviso de lectura Drive: {elencosMeta.advertencias.slice(0, 2).join(' · ')}
            </div>
          )}
        </div>
      </div>

      {driveNeedsReauth && (
        <div className="bg-amber-950/50 border border-amber-600/50 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-amber-200 text-xs shadow-lg">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>El acceso temporal a Google Drive expiró en segundo plano o requiere reautorización.</span>
          </div>
          <button
            type="button"
            onClick={async () => {
              try {
                await conectarGoogleDriveChat({ forceConsent: true });
                await handleSincronizarElencos();
              } catch (e: any) {
                setErrorElenco(e?.message || 'Error al reautorizar Drive');
              }
            }}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white font-semibold rounded-lg shadow transition-colors cursor-pointer"
          >
            Reautorizar Drive
          </button>
        </div>
      )}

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
          const mf = metricas.porFrente[frente.id];
          const totalElencoFrente =
            mf && mf.planificados > 0 ? mf.planificados : frente.totalPlanificados;
          const emitidosFrente = mf ? mf.emitidos : 0;
          const pendientesFrente = Math.max(0, totalElencoFrente - emitidosFrente);
          const rawPctAvance =
            totalElencoFrente > 0
              ? Math.min(100, Math.max(0, Math.round((emitidosFrente / totalElencoFrente) * 100)))
              : 0;
          const porcentajeAvance =
            totalElencoFrente > 0 && emitidosFrente < totalElencoFrente && rawPctAvance >= 100
              ? 99
              : rawPctAvance;

          return (
            <div
              key={frente.id}
              onClick={() => handleSelectFrente(frente.id)}
              className="bento-card p-3 sm:p-5 space-y-3 sm:space-y-4 cursor-pointer hover:border-sky-500/50 group"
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
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-slate-950 text-slate-300 border border-slate-800 font-mono tabular-nums shrink-0 whitespace-nowrap">
                  {emitidosFrente} / {totalElencoFrente}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-center">
                <div className="metric-pill rounded-xl p-2.5 sm:p-3 border-emerald-900/35 bg-emerald-950/25">
                  <div className="text-lg sm:text-xl font-extrabold text-emerald-400 font-mono tabular-nums leading-tight">
                    {emitidosFrente}
                  </div>
                  <div className="text-[9px] text-emerald-400 uppercase font-semibold tracking-wider mt-0.5">
                    PLANOS EMITIDOS
                  </div>
                </div>
                <div className="metric-pill rounded-xl p-2.5 sm:p-3 border-rose-900/35 bg-rose-950/25">
                  <div className="text-lg sm:text-xl font-extrabold text-rose-400 font-mono tabular-nums leading-tight">
                    {pendientesFrente}
                  </div>
                  <div className="text-[9px] text-rose-400 uppercase font-semibold tracking-wider mt-0.5">
                    PENDIENTES DE EMISIÓN
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Avance de Diseño</span>
                  <span className="font-bold text-white font-mono tabular-nums">
                    {porcentajeAvance}%
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800/80">
                  <div
                    className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.min(100, Math.max(0, porcentajeAvance))}%`,
                    }}
                  ></div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800/60">
                <span className="text-sky-400 font-semibold group-hover:text-sky-300">
                  Explorar planos del frente →
                </span>
                <span className="text-[11px] text-slate-400 font-normal font-mono tabular-nums">
                  Ver {emitidosFrente} planos
                </span>
              </div>
            </div>
          );
        })}

        {otrosStats.total > 0 && (
            <div
              onClick={() => handleSelectFrente('TODOS')}
              className="bento-card p-3 sm:p-5 space-y-3 sm:space-y-4 cursor-pointer hover:border-sky-500/50 group md:col-span-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-center text-lg sm:text-xl shadow-inner shrink-0">
                    📂
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white tracking-tight truncate">
                      Otros Planos / Sin Frente Asignado
                    </h4>
                    <p className="text-[11px] text-slate-400">
                      Planos cargados fuera de los 4 frentes principales
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-slate-950 text-slate-300 border border-slate-800 font-mono tabular-nums shrink-0 whitespace-nowrap">
                  {otrosStats.otrosEmitidos} / {otrosStats.total}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-center">
                <div className="metric-pill rounded-xl p-2.5 sm:p-3 border-emerald-900/35 bg-emerald-950/25">
                  <div className="text-lg sm:text-xl font-extrabold text-emerald-400 font-mono tabular-nums leading-tight">
                    {otrosStats.otrosEmitidos}
                  </div>
                  <div className="text-[9px] text-emerald-400 uppercase font-semibold tracking-wider mt-0.5">
                    PLANOS EMITIDOS
                  </div>
                </div>
                <div className="metric-pill rounded-xl p-2.5 sm:p-3 border-rose-900/35 bg-rose-950/25">
                  <div className="text-lg sm:text-xl font-extrabold text-rose-400 font-mono tabular-nums leading-tight">
                    {otrosStats.otrosPendientes}
                  </div>
                  <div className="text-[9px] text-rose-400 uppercase font-semibold tracking-wider mt-0.5">
                    PENDIENTES DE EMISIÓN
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Avance de Diseño</span>
                  <span className="font-bold text-white font-mono tabular-nums">{otrosStats.pctOtros}%</span>
                </div>
                <div className="h-1.5 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800/80">
                  <div
                    className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 rounded-full transition-all duration-500"
                    style={{ width: `${otrosStats.pctOtros}%` }}
                  ></div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800/60">
                <span className="text-sky-400 font-semibold group-hover:text-sky-300">
                  Explorar planos del frente →
                </span>
                <span className="text-[11px] text-slate-400 font-normal font-mono tabular-nums">
                  Ver {otrosStats.otrosEmitidos} planos
                </span>
              </div>
            </div>
        )}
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
          onClick={() => setActiveTab('anotador')} 
          className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-95 text-white font-bold text-xs shadow-lg shadow-sky-600/20 whitespace-nowrap transition-all cursor-pointer shrink-0">
          Abrir Anotador ➔
        </button>
      </div>
    </div>
  );
});
