import React, { useMemo, useState } from 'react';
import { Search, ExternalLink } from 'lucide-react';
import { RegistroDocumentalInforme, TipoDocumentoInforme } from '../../types';
import { formatFechaEs, LABELS_TIPO_DOC } from '../../utils/informesEngine';

interface TablaDocumentosPeriodoProps {
  registros: RegistroDocumentalInforme[];
  periodoLabel: string;
  onCambiarAAcumulado?: () => void;
}

const TIPO_COLORS: Record<TipoDocumentoInforme, string> = {
  plano: 'text-sky-300',
  equipamiento: 'text-amber-300',
  nota_libro: 'text-emerald-300',
  minuta: 'text-violet-300',
  interferencia: 'text-rose-300',
  campo: 'text-teal-300',
};

export const TablaDocumentosPeriodo: React.FC<TablaDocumentosPeriodoProps> = ({
  registros,
  periodoLabel,
  onCambiarAAcumulado,
}) => {
  const [busqueda, setBusqueda] = useState('');
  const [filtroTipo, setFiltroTipo] = useState<'todos' | TipoDocumentoInforme>('todos');

  const conteosPorTipo = useMemo(() => {
    const counts: Record<TipoDocumentoInforme, number> = {
      plano: 0,
      equipamiento: 0,
      nota_libro: 0,
      minuta: 0,
      interferencia: 0,
      campo: 0,
    };
    for (const r of registros) {
      counts[r.tipo] += 1;
    }
    return counts;
  }, [registros]);

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return registros.filter(r => {
      if (filtroTipo !== 'todos' && r.tipo !== filtroTipo) return false;
      if (!q) return true;
      const haystack = `${r.codigo} ${r.titulo} ${r.frente} ${r.disciplinaOArea} ${r.estado} ${r.detalle || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [registros, filtroTipo, busqueda]);

  return (
    <div className="bento-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-slate-200">
            Documentación del Período — {periodoLabel}
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-0.5 tabular-nums">
            <span>{filtrados.length} registros visibles</span>
            {registros.length !== filtrados.length && (
              <>
                <span aria-hidden="true">·</span>
                <span>{registros.length} en el corte</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[210px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
              placeholder="Filtrar código, título o estado..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
          </div>
        </div>
      </div>

      {/* Segmentación rápida por tipo */}
      <div className="flex items-center gap-1 p-1 bg-slate-950/70 border border-slate-800/80 rounded-lg overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setFiltroTipo('todos')}
          className={`px-3 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            filtroTipo === 'todos'
              ? 'bg-slate-800 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Todos ({registros.length})
        </button>
        {(['plano', 'nota_libro', 'equipamiento', 'minuta', 'interferencia', 'campo'] as TipoDocumentoInforme[]).map(
          t =>
            conteosPorTipo[t] > 0 && (
              <button
                key={t}
                type="button"
                onClick={() => setFiltroTipo(t)}
                className={`px-3 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  filtroTipo === t
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {LABELS_TIPO_DOC[t]} ({conteosPorTipo[t]})
              </button>
            )
        )}
      </div>

      {filtrados.length === 0 ? (
        <div className="py-10 text-center space-y-2.5 border border-dashed border-slate-800 rounded-xl bg-slate-950/40">
          <p className="text-xs font-medium text-slate-300">
            No se encontraron documentos para los filtros seleccionados en este período.
          </p>
          <div className="flex items-center justify-center gap-3">
            {(busqueda || filtroTipo !== 'todos') && (
              <button
                type="button"
                onClick={() => {
                  setBusqueda('');
                  setFiltroTipo('todos');
                }}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-white transition-colors cursor-pointer"
              >
                Limpiar filtros
              </button>
            )}
            {onCambiarAAcumulado && registros.length === 0 && (
              <button
                type="button"
                onClick={onCambiarAAcumulado}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-500 text-white transition-colors cursor-pointer"
              >
                Ver acumulado total
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800/80">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-950/80 border-b border-slate-800 text-[11px] text-slate-400 font-semibold">
                <th className="py-2.5 px-3 whitespace-nowrap">Fecha</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Código / Tipo</th>
                <th className="py-2.5 px-3">Documento / Descripción</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Frente</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Estado</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Archivo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtrados.slice(0, 80).map(item => (
                <tr key={item.id} className="hover:bg-slate-900/60 transition-colors">
                  <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-400 whitespace-nowrap">
                    {item.fechaIso ? formatFechaEs(item.fechaIso) : 'Sin fecha'}
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="font-mono font-semibold text-white text-[11px]">
                      {item.codigo}
                    </div>
                    <div className={`text-[10px] ${TIPO_COLORS[item.tipo]}`}>
                      {item.subtipo}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 min-w-[220px] max-w-[380px]">
                    <div className="text-slate-200 line-clamp-2 leading-snug">
                      {item.titulo}
                    </div>
                    {item.detalle && (
                      <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {item.detalle}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-[11px] text-slate-300 whitespace-nowrap">
                    <div>{item.frente}</div>
                    <div className="text-[10px] text-slate-500 truncate max-w-[160px]">
                      {item.disciplinaOArea}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span
                      className={`text-[11px] font-medium ${
                        item.esAprobado
                          ? 'text-emerald-400'
                          : item.estado.toLowerCase().includes('discrep') ||
                              item.estado.toLowerCase().includes('rechaz') ||
                              item.estado.toLowerCase().includes('sin respuesta')
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {item.estado}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    {item.urlDrive ? (
                      <a
                        href={item.urlDrive}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 hover:underline"
                      >
                        <span>Drive</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-[11px] text-slate-600">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtrados.length > 80 && (
            <div className="px-3 py-2 text-[11px] text-slate-400 bg-slate-950/60 border-t border-slate-800/80">
              Mostrando los primeros 80 de {filtrados.length} documentos del período. Refina con el buscador o genera el informe completo.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
