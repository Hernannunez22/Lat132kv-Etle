import React, { useMemo, useState } from 'react';
import { BucketTemporalInforme } from '../../utils/informesEngine';

interface GraficoFlujoDocumentalProps {
  series: BucketTemporalInforme[];
  cadencia: 'semanal' | 'mensual';
  selectedKey: string;
  previousKey?: string;
  onSelectKey: (key: string) => void;
}

export const GraficoFlujoDocumental: React.FC<GraficoFlujoDocumentalProps> = ({
  series,
  cadencia,
  selectedKey,
  previousKey,
  onSelectKey,
}) => {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  // Mostrar hasta los últimos 14 períodos con actividad para mantener barras legibles
  const visibles = useMemo(() => {
    if (series.length <= 14) return series;
    const selIdx = series.findIndex(s => s.key === selectedKey);
    if (selIdx >= 0 && selIdx < series.length - 14) {
      const start = Math.max(0, selIdx - 6);
      return series.slice(start, start + 14);
    }
    return series.slice(-14);
  }, [series, selectedKey]);

  const maxTotal = useMemo(
    () => Math.max(1, ...visibles.map(b => b.total)),
    [visibles]
  );

  const focoBucket = useMemo(() => {
    const key = hoveredKey || selectedKey;
    return series.find(b => b.key === key) || visibles[visibles.length - 1] || null;
  }, [hoveredKey, selectedKey, series, visibles]);

  if (series.length === 0) {
    return (
      <div className="bento-card p-5 text-center space-y-2 border-slate-800/80">
        <p className="text-xs font-semibold text-slate-300">
          Sin registros con fecha válida para graficar la cadencia {cadencia === 'mensual' ? 'mensual' : 'semanal'}.
        </p>
        <p className="text-[11px] text-slate-500">
          Sincroniza el Libro de Comunicaciones o los Elencos para visualizar el flujo documental por período.
        </p>
      </div>
    );
  }

  return (
    <div className="bento-card p-4 sm:p-5 space-y-4">
      {/* Encabezado y lectura activa del período */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-slate-200">
            Flujo de Documentación Obtenida ({cadencia === 'mensual' ? 'Vista Mensual' : 'Vista Semanal'})
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Haz clic en cualquier barra para cambiar dinámicamente el período del informe
          </p>
        </div>

        {/* Leyenda limpia sin píldoras */}
        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-sky-400 shrink-0" aria-hidden="true" />
            Planos
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400 shrink-0" aria-hidden="true" />
            Notas / OS
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-400 shrink-0" aria-hidden="true" />
            Equipamiento
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-violet-400 shrink-0" aria-hidden="true" />
            Minutas / Cruces / Campo
          </span>
        </div>
      </div>

      {/* Cinta de lectura del período enfocado */}
      {focoBucket && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 bg-slate-950/60 border border-slate-800/80 rounded-xl px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-semibold text-white">{focoBucket.label}</span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-sky-300 font-semibold">
              {focoBucket.total} doc{focoBucket.total === 1 ? '' : 's'}
            </span>
            {focoBucket.key === selectedKey && (
              <>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="text-[11px] text-emerald-400 font-medium">Período seleccionado</span>
              </>
            )}
            {previousKey && focoBucket.key === previousKey && focoBucket.key !== selectedKey && (
              <>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <span className="text-[11px] text-slate-400">Período base de comparación</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 font-mono tabular-nums">
            <span>Planos: <strong className="text-sky-300">{focoBucket.porTipo.plano}</strong></span>
            <span>Notas/OS: <strong className="text-emerald-300">{focoBucket.porTipo.nota_libro}</strong></span>
            <span>Equip.: <strong className="text-amber-300">{focoBucket.porTipo.equipamiento}</strong></span>
            <span>
              Otros:{' '}
              <strong className="text-violet-300">
                {focoBucket.porTipo.minuta + focoBucket.porTipo.interferencia + focoBucket.porTipo.campo}
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Barras apiladas interactivas */}
      <div className="overflow-x-auto no-scrollbar pt-2">
        <div className="min-w-[540px] flex items-end gap-2 h-44 px-1 pb-1 border-b border-slate-800/80">
          {visibles.map(b => {
            const isSelected = b.key === selectedKey;
            const isPrev = Boolean(previousKey && b.key === previousKey);
            const otrosCount = b.porTipo.minuta + b.porTipo.interferencia + b.porTipo.campo;
            const heightPct = Math.max(8, Math.round((b.total / maxTotal) * 100));

            const planoShare = b.total > 0 ? (b.porTipo.plano / b.total) * 100 : 0;
            const notaShare = b.total > 0 ? (b.porTipo.nota_libro / b.total) * 100 : 0;
            const eqShare = b.total > 0 ? (b.porTipo.equipamiento / b.total) * 100 : 0;
            const otrosShare = b.total > 0 ? (otrosCount / b.total) * 100 : 0;

            return (
              <button
                key={b.key}
                type="button"
                onClick={() => onSelectKey(b.key)}
                onMouseEnter={() => setHoveredKey(b.key)}
                onMouseLeave={() => setHoveredKey(null)}
                onFocus={() => setHoveredKey(b.key)}
                onBlur={() => setHoveredKey(null)}
                title={`${b.label}: ${b.total} documentos (${b.porTipo.plano} planos, ${b.porTipo.nota_libro} notas, ${b.porTipo.equipamiento} equipos, ${otrosCount} otros)`}
                className={`group flex-1 min-w-[34px] h-full flex flex-col items-center justify-end gap-1.5 rounded-lg px-1 py-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                  isSelected
                    ? 'bg-sky-950/40 ring-1 ring-sky-500/60'
                    : isPrev
                      ? 'bg-slate-800/40 ring-1 ring-slate-700/60'
                      : 'hover:bg-slate-800/35'
                }`}
              >
                <span
                  className={`text-[10px] font-mono tabular-nums transition-colors ${
                    isSelected ? 'text-sky-300 font-bold' : 'text-slate-400 group-hover:text-slate-200'
                  }`}
                >
                  {b.total}
                </span>

                <div className="w-full max-w-[30px] flex-1 flex items-end justify-center">
                  <div
                    className={`w-full rounded-t-md overflow-hidden flex flex-col-reverse transition-opacity ${
                      selectedKey && !isSelected && hoveredKey !== b.key ? 'opacity-65 group-hover:opacity-100' : 'opacity-100'
                    }`}
                    style={{ height: `${heightPct}%` }}
                  >
                    {planoShare > 0 && (
                      <div className="w-full bg-sky-400" style={{ height: `${planoShare}%` }} />
                    )}
                    {notaShare > 0 && (
                      <div className="w-full bg-emerald-400" style={{ height: `${notaShare}%` }} />
                    )}
                    {eqShare > 0 && (
                      <div className="w-full bg-amber-400" style={{ height: `${eqShare}%` }} />
                    )}
                    {otrosShare > 0 && (
                      <div className="w-full bg-violet-400" style={{ height: `${otrosShare}%` }} />
                    )}
                  </div>
                </div>

                <span
                  className={`text-[10px] font-mono tabular-nums whitespace-nowrap truncate max-w-full ${
                    isSelected ? 'text-white font-semibold' : 'text-slate-400'
                  }`}
                >
                  {b.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
