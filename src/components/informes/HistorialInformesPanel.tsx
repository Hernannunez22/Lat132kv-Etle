import React from 'react';
import { Trash2, FileText, X } from 'lucide-react';
import { InformeGuardadoItem } from '../../types';

interface HistorialInformesPanelProps {
  items: InformeGuardadoItem[];
  onAbrirInforme: (item: InformeGuardadoItem) => void;
  onEliminarInforme: (id: string) => void;
  onCerrar: () => void;
}

export const HistorialInformesPanel: React.FC<HistorialInformesPanelProps> = ({
  items,
  onAbrirInforme,
  onEliminarInforme,
  onCerrar,
}) => {
  return (
    <div className="bento-card p-4 sm:p-5 space-y-3 border-slate-800">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-800/80">
        <div>
          <h3 className="text-xs font-semibold text-white">
            Historial de Informes Guardados ({items.length})
          </h3>
          <p className="text-[11px] text-slate-400">
            Reabre cualquier informe semanal o mensual guardado para consultarlo o exportarlo
          </p>
        </div>
        <button
          type="button"
          onClick={onCerrar}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          aria-label="Cerrar historial"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {items.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-400">
          Todavía no guardaste informes en el historial. Genera un informe y pulsa &quot;Guardar en Historial&quot;.
        </div>
      ) : (
        <div className="divide-y divide-slate-800/70 max-h-72 overflow-y-auto pr-1">
          {items.map(item => (
            <div
              key={item.id}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100 truncate">
                  {item.titulo}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-0.5 tabular-nums">
                  <span>{item.fecha}</span>
                  {item.cadencia && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{item.cadencia}</span>
                    </>
                  )}
                  {item.periodoLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{item.periodoLabel}</span>
                    </>
                  )}
                  {item.fuente && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-sky-400">{item.fuente}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onAbrirInforme(item)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-sky-400" />
                  <span>Abrir</span>
                </button>
                <button
                  type="button"
                  onClick={() => onEliminarInforme(item.id)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-950/30 transition-colors cursor-pointer"
                  aria-label={`Eliminar ${item.titulo}`}
                  title="Eliminar del historial"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
