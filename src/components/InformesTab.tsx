import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { apiFetch, readJsonResponse } from '../utils/apiClient';
import { getGoogleDriveAccessToken } from '../utils/googleAuth';
import { FRENTES_OBRA, matchPlanoFrente } from '../data/initialData';
import { MarkdownRenderer } from './MarkdownRenderer';
import { descargarMarkdownComoWord, markdownToCleanHtml } from '../utils/exportWord';
import {
  calcularMetricasEmisionYAprobacion,
  consolidarCatalogoPlanos,
  evaluarAprobacionPlano,
} from '../utils/planoAprobacion';
import {
  Zap,
  Copy,
  Download,
  Printer,
  Save,
  CheckCircle,
  Calendar,
  FolderSearch,
  RefreshCw,
} from 'lucide-react';

type TipoInformeModo = 'documental' | 'ejecutivo';
type PeriodicidadInforme = 'mensual' | 'semanal';

const PLANTILLAS_INFORMES = {
  avance_diseno: `4. Una descripción del avance actual del trabajo de diseño.\n\n¿Qué planos se han emitido hasta ahora?\n¿El ritmo de emisión de planos está en línea con los requisitos del cronograma del proyecto?`,
  sellos_apc: `Informe ejecutivo sobre estado de documentación: ¿Qué planos se han emitido en cada frente y cuáles están en circuito de revisión?`,
  interferencias: `Detalle del estado de tramitación y expedientes de interferencias de la LAT 132 kV (TGN, Gasnor, Vialidad Nacional RN 38, Belgrano Cargas y EDET). ¿Cuáles están habilitados para iniciar obra y cuáles tienen faltantes?`,
  sla_vencidos: `Auditoría de plazos de revisión documental (SLA 15 días). ¿Qué planos se encuentran demorados y qué impacto tienen en la ruta crítica del cronograma?`,
};

const MESES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function extraerFechaIsoLocal(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoMatch = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const latam = s.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (latam) {
    const d = Number(latam[1]);
    const m = Number(latam[2]);
    let y = Number(latam[3]);
    if (y < 100) y += 2000;
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function fmtAr(iso: string): string {
  const clean = extraerFechaIsoLocal(iso);
  if (!clean) return iso || '-';
  const [y, m, d] = clean.split('-');
  return `${d}/${m}/${y}`;
}

function calcularRangoMensual(ym: string): { inicio: string; fin: string; label: string } {
  const match = ym.match(/^(\d{4})-(\d{2})$/);
  const hoy = new Date();
  const y = match ? Number(match[1]) : hoy.getFullYear();
  const m = match ? Number(match[2]) : hoy.getMonth() + 1;
  const lastDay = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  return {
    inicio: `${y}-${mm}-01`,
    fin: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
    label: `${MESES_ES[m - 1] || mm} ${y}`,
  };
}

function calcularRangoSemanalDesdeFecha(fechaIso: string): { inicio: string; fin: string; label: string } {
  const clean = extraerFechaIsoLocal(fechaIso) || new Date().toISOString().slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Dom..6=Sab
  const diffToMon = day === 0 ? -6 : 1 - day;
  const lunes = new Date(dt);
  lunes.setUTCDate(dt.getUTCDate() + diffToMon);
  const domingo = new Date(lunes);
  domingo.setUTCDate(lunes.getUTCDate() + 6);
  const inicio = lunes.toISOString().slice(0, 10);
  const fin = domingo.toISOString().slice(0, 10);
  return {
    inicio,
    fin,
    label: `Semana ${fmtAr(inicio)} al ${fmtAr(fin)}`,
  };
}

function limpiarCelda(txt: unknown, maxLen = 95): string {
  const s = String(txt ?? '')
    .replace(/\|/g, '/')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '-';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

export const InformesTab: React.FC = () => {
  const {
    planos,
    notasLibro,
    driveDocs,
    totalPlanificados,
    planificadosPorFrente,
    elencosMeta,
    hitos,
    interferencias,
    minutas,
    compromisosMinutas,
    notasPedido,
    notasCampo,
    fotosCampo,
    audiosCampo,
    driveFolderId,
    hasDriveToken,
    conectarGoogleDriveChat,
    ultimoInforme,
    setUltimoInforme,
  } = useApp();

  const hoyIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [tipoInforme, setTipoInforme] = useState<TipoInformeModo>('documental');
  const [periodicidad, setPeriodicidad] = useState<PeriodicidadInforme>('mensual');
  const [mesSeleccionado, setMesSeleccionado] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [semanaModo, setSemanaModo] = useState<'ultimos7' | 'calendario' | 'personalizado'>('ultimos7');
  const [fechaAnclaSemana, setFechaAnclaSemana] = useState<string>(hoyIso);
  const [fechaCustomInicio, setFechaCustomInicio] = useState<string>(() => {
    const dt = new Date();
    dt.setDate(dt.getDate() - 6);
    return dt.toISOString().slice(0, 10);
  });
  const [fechaCustomFin, setFechaCustomFin] = useState<string>(hoyIso);

  const [solicitud, setSolicitud] = useState(PLANTILLAS_INFORMES.avance_diseno);
  const [focoAdicional, setFocoAdicional] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [fuenteInforme, setFuenteInforme] = useState<string | null>(null);
  const [errorGeneracion, setErrorGeneracion] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedDbMessage, setSavedDbMessage] = useState('');
  const [conectandoDrive, setConectandoDrive] = useState(false);

  const rangoActivo = useMemo(() => {
    if (periodicidad === 'mensual') {
      return calcularRangoMensual(mesSeleccionado);
    }
    if (semanaModo === 'calendario') {
      return calcularRangoSemanalDesdeFecha(fechaAnclaSemana);
    }
    if (semanaModo === 'personalizado') {
      const a = extraerFechaIsoLocal(fechaCustomInicio) || hoyIso;
      const b = extraerFechaIsoLocal(fechaCustomFin) || a;
      const [inicio, fin] = a <= b ? [a, b] : [b, a];
      return {
        inicio,
        fin,
        label: `Período ${fmtAr(inicio)} al ${fmtAr(fin)}`,
      };
    }
    // Últimos 7 días hasta fechaAnclaSemana
    const fin = extraerFechaIsoLocal(fechaAnclaSemana) || hoyIso;
    const [y, m, d] = fin.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() - 6);
    const inicio = dt.toISOString().slice(0, 10);
    return {
      inicio,
      fin,
      label: `Últimos 7 días (${fmtAr(inicio)} al ${fmtAr(fin)})`,
    };
  }, [periodicidad, mesSeleccionado, semanaModo, fechaAnclaSemana, fechaCustomInicio, fechaCustomFin, hoyIso]);

  const planosConsolidados = useMemo(
    () => consolidarCatalogoPlanos(planos, notasLibro, driveDocs),
    [planos, notasLibro, driveDocs]
  );

  const metricas = useMemo(
    () =>
      calcularMetricasEmisionYAprobacion(planosConsolidados, notasLibro, {
        totalPlanificados,
        planificadosPorFrente,
        frenteIds: FRENTES_OBRA.map(f => f.id),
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

  // Vista previa en tiempo real de registros locales que caen dentro del rango seleccionado
  const vistaPreviaPeriodo = useMemo(() => {
    const { inicio, fin } = rangoActivo;
    const enRango = (f?: string | null) => {
      const iso = extraerFechaIsoLocal(f);
      return Boolean(iso && iso >= inicio && iso <= fin);
    };

    let planosPeriodo = 0;
    for (const p of planosConsolidados) {
      const ev = evaluarAprobacionPlano(p, notasLibro, driveDocs);
      if (!ev.esEmitido) continue;
      if (enRango(p.fechaDocumento || p.fecha || p.driveModifiedTime || p.fechaSubida)) {
        planosPeriodo++;
      }
    }

    const minutasPeriodo = minutas.filter(m =>
      enRango(m.fechaReunion || m.driveModifiedTime || m.fechaCarga)
    ).length;

    const notasPeriodo =
      notasLibro.filter(n => enRango(n.fecha || n.driveModifiedTime)).length +
      notasPedido.filter(np => enRango(np.fechaEmision)).length;

    const docsPeriodo = driveDocs.filter(d => enRango(d.fechaSubida)).length;

    return {
      planosPeriodo,
      minutasPeriodo,
      notasPeriodo,
      docsPeriodo,
    };
  }, [rangoActivo, planosConsolidados, notasLibro, driveDocs, minutas, notasPedido]);

  const conectarDriveDesdeInformes = async () => {
    setConectandoDrive(true);
    try {
      await conectarGoogleDriveChat();
    } catch {
      // UI de DriveContext maneja cualquier aviso
    } finally {
      setConectandoDrive(false);
    }
  };

  const construirConsolidadoLocalFallback = () => {
    const { inicio, fin, label } = rangoActivo;
    const enRango = (f?: string | null) => {
      const iso = extraerFechaIsoLocal(f);
      return Boolean(iso && iso >= inicio && iso <= fin);
    };

    const planosPeriodo = planosConsolidados.filter(p => {
      const ev = evaluarAprobacionPlano(p, notasLibro, driveDocs);
      if (!ev.esEmitido) return false;
      return enRango(p.fechaDocumento || p.fecha || p.driveModifiedTime || p.fechaSubida);
    });

    const tablaFrentes =
      `| Frente de Obra | Planificados | Emitidos Acum. | Pendientes | Avance % |\n` +
      `|---|---:|---:|---:|---:|\n` +
      FRENTES_OBRA.map(f => {
        const mf = metricas.porFrente[f.id] || {
          planificados: f.totalPlanificados,
          emitidos: 0,
          pendientesEmision: f.totalPlanificados,
          pctEmision: 0,
        };
        return `| ${f.nombre} | ${mf.planificados} | ${mf.emitidos} | ${mf.pendientesEmision} | ${mf.pctEmision}% |`;
      }).join('\n');

    const minutasPer = minutas.filter(m => enRango(m.fechaReunion || m.driveModifiedTime || m.fechaCarga));
    const notasPer = notasLibro.filter(n => enRango(n.fecha || n.driveModifiedTime));
    const npPer = notasPedido.filter(np => enRango(np.fechaEmision));
    const docsPer = driveDocs.filter(d => enRango(d.fechaSubida));

    const compromisosCrit = compromisosMinutas.filter(
      c => c.estado === 'INCUMPLIDO' || enRango(c.fechaLimite) || enRango(c.minutaFecha)
    );

    const seccion1 =
      `## 1. Planos Cargados y Emitidos en el Período (${planosPeriodo.length})\n\n` +
      tablaFrentes +
      '\n\n' +
      (planosPeriodo.length > 0
        ? `| Fecha | Código | Frente | Rev. | Estado |\n|---|---|---|---|---|\n` +
          planosPeriodo
            .slice(0, 60)
            .map(p => {
              const ev = evaluarAprobacionPlano(p, notasLibro, driveDocs);
              const f = extraerFechaIsoLocal(p.fechaDocumento || p.fecha || p.driveModifiedTime || p.fechaSubida);
              const estadoStr = ev.esAprobadoDirecto
                ? '✅ Aprobado APC'
                : ev.esAprobadoConObs
                  ? '⚠️ Aprobado c/ Obs.'
                  : ev.estado === 'observado'
                    ? '❌ Observado'
                    : p.estado || 'En Revisión';
              return `| ${fmtAr(f)} | \`${limpiarCelda(p.codigo, 38)}\` | ${limpiarCelda(p.proyecto, 30)} | ${limpiarCelda(p.revision || 'EO', 10)} | ${estadoStr} |`;
            })
            .join('\n')
        : `> Sin planos nuevos fechados en el rango **${fmtAr(inicio)} – ${fmtAr(fin)}** (acumulado: ${metricas.totalEmitidos} / ${metricas.totalPlanificados}).`);

    const seccion2 =
      `## 2. Minutas de Reunión y Compromisos (${minutasPer.length} minutas)\n\n` +
      (minutasPer.length > 0
        ? minutasPer
            .map(
              m =>
                `- **${fmtAr(m.fechaReunion)} · \`${m.codigo}\` ${m.titulo}** (${m.frente}): ${limpiarCelda(m.resumen || m.contenidoTexto, 150)}`
            )
            .join('\n')
        : `> Sin minutas fechadas entre el **${fmtAr(inicio)}** y el **${fmtAr(fin)}**.`) +
      (compromisosCrit.length > 0
        ? `\n\n### Compromisos del Período y Pendientes Activos (${compromisosCrit.length})\n` +
          compromisosCrit
            .slice(0, 25)
            .map(
              c =>
                `- **[\`${c.minutaCodigo}\`]** ${limpiarCelda(c.descripcion, 120)} · Resp: ${c.responsable} · Vence: ${fmtAr(c.fechaLimite)} · **${c.estado}**`
            )
            .join('\n')
        : '');

    const seccion3 =
      `## 3. Notas de Pedido, Órdenes de Servicio y Libro de Obra (${notasPer.length + npPer.length})\n\n` +
      (notasPer.length > 0 || npPer.length > 0
        ? `| Fecha | Código | Tipo | Emisor ➔ Receptor | Estado | Síntesis |\n|---|---|---|---|---|---|\n` +
          [
            ...notasPer.map(n => ({
              f: extraerFechaIsoLocal(n.fecha || n.driveModifiedTime),
              c: n.codigo,
              t: n.tipoNota,
              a: `${n.actorEmisor} ➔ ${n.actorReceptor}`,
              e: n.estadoRespuesta,
              s: n.resumen || n.titulo,
            })),
            ...npPer.map(np => ({
              f: extraerFechaIsoLocal(np.fechaEmision),
              c: np.numeroNota,
              t: 'Nota de Pedido',
              a: `${np.emisor} ➔ ${np.destinatario}`,
              e: `Plazo ${np.plazoDescargoDias}d`,
              s: np.asunto,
            })),
          ]
            .map(
              it =>
                `| ${fmtAr(it.f)} | \`${limpiarCelda(it.c, 22)}\` | ${limpiarCelda(it.t, 22)} | ${limpiarCelda(it.a, 34)} | ${limpiarCelda(it.e, 20)} | ${limpiarCelda(it.s, 90)} |`
            )
            .join('\n')
        : `> Sin Notas de Pedido u Órdenes de Servicio emitidas entre el **${fmtAr(inicio)}** y el **${fmtAr(fin)}**.`);

    const seccion4 =
      `## 4. Otros Movimientos y Novedades en Google Drive (${docsPer.length})\n\n` +
      (docsPer.length > 0
        ? docsPer
            .slice(0, 40)
            .map(
              d =>
                `- **${fmtAr(d.fechaSubida)}** · ${d.nombre} *(${d.rutaCarpeta || 'Google Drive'})*`
            )
            .join('\n')
        : `> Sin archivos técnicos cacheados en este rango. Conecta Google Drive para auditar en vivo todas las subcarpetas.`);

    return (
      `# 📊 Informe Documental ${periodicidad === 'mensual' ? 'Mensual' : 'Semanal'} — Obra 132 kV\n\n` +
      `**Período:** ${label} (Del ${fmtAr(inicio)} al ${fmtAr(fin)}) | **Generado:** ${fmtAr(hoyIso)} | **Fuente:** Modo local sincronizado\n\n` +
      `${seccion1}\n\n---\n\n${seccion2}\n\n---\n\n${seccion3}\n\n---\n\n${seccion4}`
    );
  };

  const ejecutarGeneracion = async () => {
    if (tipoInforme === 'ejecutivo' && !solicitud.trim()) return;

    setIsGenerating(true);
    setErrorGeneracion(null);
    const hoy = new Date();
    const fechaHoyStr = hoy.toLocaleDateString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });

    const fotosDetalle = fotosCampo.slice(0, 20).map(f => ({
      nombre: f.nombre,
      frente: f.frente || '',
      interferenciaId: f.interferenciaId || '',
      fecha: f.fecha,
      analisisIA: f.analisisIA || '',
    }));

    if (tipoInforme === 'documental') {
      try {
        const driveToken = getGoogleDriveAccessToken();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (driveToken) {
          headers.Authorization = `Bearer ${driveToken}`;
        }

        const res = await apiFetch('/api/informes/consolidado-drive', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            periodicidad,
            fechaInicio: rangoActivo.inicio,
            fechaFin: rangoActivo.fin,
            periodoLabel: rangoActivo.label,
            solicitud: focoAdicional.trim() || `Informe Documental ${periodicidad === 'mensual' ? 'Mensual' : 'Semanal'}`,
            driveFolderId,
            planos: planosConsolidados,
            totalPlanificados: metricas.totalPlanificados,
            planificadosPorFrente,
            elencosMeta,
            hitos,
            interferencias,
            minutas,
            compromisosMinutas,
            notasPedido,
            notasLibro,
            driveDocs,
            fotosDetalle,
            notasCampo,
            audiosCount: audiosCampo.length,
          }),
        });
        const data = await readJsonResponse(res, 'Error consolidando informe documental');
        if (!res.ok || !data?.exito || !data?.markdown) {
          throw new Error(data?.error || `Error consolidando informe (HTTP ${res.status})`);
        }
        setUltimoInforme(String(data.markdown));
        setFuenteInforme(String(data.fuente || 'drive-consolidado'));
      } catch (err: any) {
        setErrorGeneracion(
          err?.message
            ? `Consolidado generado con datos locales sincronizados (${err.message})`
            : 'Consolidado generado con datos locales sincronizados.'
        );
        setUltimoInforme(construirConsolidadoLocalFallback());
        setFuenteInforme('datos-vivos-locales');
      } finally {
        setIsGenerating(false);
      }
      return;
    }

    try {
      const res = await apiFetch('/api/informes/generar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          solicitud: solicitud.trim(),
          planos: planosConsolidados,
          totalPlanificados: metricas.totalPlanificados,
          hitos,
          interferencias,
          notasCampo,
          fotosCount: fotosCampo.length,
          audiosCount: audiosCampo.length,
          fotosDetalle,
        }),
      });
      const data = await readJsonResponse(res, 'Error generando informe');
      if (!res.ok || !data?.exito || !data?.markdown) {
        throw new Error(data?.error || `Error generando informe (HTTP ${res.status})`);
      }
      setUltimoInforme(String(data.markdown));
      setFuenteInforme(String(data.fuente || 'openrouter/free'));
    } catch (err: any) {
      setErrorGeneracion(
        err?.message ? `Generado en modo local (${err.message})` : 'Generado con datos locales.'
      );
      const totalEmitidos = metricas.totalEmitidos;
      const totalApc = metricas.totalAprobadosAny;

      const fechasValidas = planosConsolidados
        .map(p => String(p.fechaDocumento || p.fechaSubida || p.fecha || '').slice(0, 10))
        .filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f))
        .sort();
      const primerRegistroStr = fechasValidas[0] || hoy.toISOString().slice(0, 10);

      const filasTabla = planosConsolidados
        .map((p, idx) => {
          const ev = evaluarAprobacionPlano(p, notasLibro, driveDocs);
          const est = ev.esPendienteEmision
            ? '⏳ Pendiente de Emisión'
            : ev.esAprobadoDirecto
              ? '✅ Sello APC'
              : ev.esAprobadoConObs
                ? '⚠️ Aprobado c/ Obs.'
                : p.estado || 'En Revisión';
          return `| ${idx + 1} | \`${limpiarCelda(p.codigo, 40)}\` | ${limpiarCelda(p.descripcion, 80)} | ${limpiarCelda(p.disciplina, 25)} | ${limpiarCelda(p.proyecto, 30)} | ${limpiarCelda(p.revision, 10)} | ${est} |`;
        })
        .join('\n');

      const resumenInterf =
        interferencias.length > 0
          ? interferencias
              .map(
                c =>
                  `- **${c.empresa}** (${c.carpetaNombre || c.empresa}): ${c.estadoTramite} | Vanos: ${c.vanosAfectados || '-'} | Faltantes: ${(c.faltantes || []).join('; ') || 'Ninguno'}`
              )
              .join('\n')
          : '- Sin interferencias sincronizadas aún desde Drive.';

      const resumenFotos =
        fotosCampo.length > 0
          ? `\n\n## 4. Evidencia Fotográfica de Campo (${fotosCampo.length})\n` +
            fotosCampo
              .slice(0, 20)
              .map(
                f =>
                  `- **${f.nombre}**${f.frente ? ` (${f.frente})` : ''} [${f.fecha}]${f.analisisIA ? `: ${f.analisisIA.slice(0, 200)}` : ''}`
              )
              .join('\n')
          : '';

      const informeLocal =
        `# 📑 ${solicitud.trim().split('\n')[0]}\n` +
        `**FECHA DE CORTE:** ${fechaHoyStr} | **PRIMER REGISTRO:** ${primerRegistroStr}\n\n` +
        `## 1. KPIs Reales de Ingeniería\n` +
        `- **Planos Planificados:** ${metricas.totalPlanificados}\n` +
        `- **Planos Emitidos Válidos:** ${totalEmitidos} (${metricas.pctEmisionGlobal}%)\n` +
        `- **Planos Pendientes de Emisión:** ${metricas.totalPendientesEmision}\n` +
        `- **Con Sello APC / Aprobados:** ${totalApc} (${metricas.pctAprobacionSobreEmitidos}% s/ emitidos)\n` +
        `- **Cruces reales cargados:** ${interferencias.length}\n` +
        `- **Fotos de campo registradas:** ${fotosCampo.length}\n\n` +
        `## 2. Estado de Cruces / Interferencias Reales\n${resumenInterf}\n\n` +
        `## 3. Catálogo de Planos (${planosConsolidados.length})\n` +
        `| N° | CÓDIGO | DESCRIPCIÓN | DISCIPLINA | FRENTE | REV | ESTADO |\n|---|---|---|---|---|:---:|:---:|\n` +
        filasTabla +
        resumenFotos;

      setUltimoInforme(informeLocal);
      setFuenteInforme('datos-vivos-locales');
    } finally {
      setIsGenerating(false);
    }
  };

  const copiarPortapapeles = () => {
    if (!ultimoInforme) return;
    navigator.clipboard.writeText(ultimoInforme);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const descargarWord = () => {
    if (!ultimoInforme) return;
    const sufijo =
      tipoInforme === 'documental'
        ? `${periodicidad === 'mensual' ? 'Mensual' : 'Semanal'}_${rangoActivo.inicio}_al_${rangoActivo.fin}`
        : new Date().toISOString().split('T')[0];
    descargarMarkdownComoWord(
      `Informe_${sufijo}_Obra_132kV`,
      tipoInforme === 'documental'
        ? `Informe Documental ${periodicidad === 'mensual' ? 'Mensual' : 'Semanal'} - Obras 132 kV`
        : 'Informe Técnico Ejecutivo - Obras 132 kV',
      ultimoInforme
    );
  };

  const imprimir = () => {
    if (!ultimoInforme) return;
    try {
      const printIframe = document.createElement('iframe');
      printIframe.style.position = 'fixed';
      printIframe.style.right = '0';
      printIframe.style.bottom = '0';
      printIframe.style.width = '0';
      printIframe.style.height = '0';
      printIframe.style.border = '0';
      document.body.appendChild(printIframe);
      const htmlContenido = markdownToCleanHtml(ultimoInforme);
      const doc = printIframe.contentWindow?.document;
      if (doc) {
        doc.open();
        doc.write(`
          <!DOCTYPE html>
          <html>
            <head>
              <title>Informe Documental - Obra 132 kV</title>
              <style>
                body { font-family: 'Segoe UI', Arial, sans-serif; padding: 30px; color: #1e293b; line-height: 1.6; font-size: 12px; }
                h1 { font-size: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 6px; color: #0f172a; }
                h2 { font-size: 14px; color: #0369a1; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-top: 16px; }
                h3 { font-size: 12px; color: #15803d; margin-top: 14px; text-transform: uppercase; }
                table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 10px; }
                th { background: #0f172a; color: #fff; padding: 6px 8px; border: 1px solid #334155; text-align: left; }
                td { padding: 4px 6px; border: 1px solid #cbd5e1; }
                code { font-family: monospace; background: #f1f5f9; padding: 2px 4px; border-radius: 4px; }
              </style>
            </head>
            <body>
              ${htmlContenido}
            </body>
          </html>
        `);
        doc.close();
        setTimeout(() => {
          printIframe.contentWindow?.focus();
          printIframe.contentWindow?.print();
          setTimeout(() => printIframe.remove(), 1000);
        }, 300);
      }
    } catch {
      window.print();
    }
  };

  const guardarEnHistorialYNube = () => {
    if (!ultimoInforme) return;
    try {
      const fechaClave = new Date().toISOString().replace(/[:.]/g, '-');
      const saved = JSON.parse(localStorage.getItem('informes_privados_obra') || '[]');
      saved.unshift({
        titulo:
          tipoInforme === 'documental'
            ? `Informe_${periodicidad}_${rangoActivo.inicio}_${rangoActivo.fin}`
            : `Informe_${fechaClave.split('T')[0]}`,
        fecha: new Date().toLocaleString(),
        contenido: ultimoInforme,
      });
      localStorage.setItem('informes_privados_obra', JSON.stringify(saved.slice(0, 15)));
      setUltimoInforme(ultimoInforme);
      setSavedDbMessage('✅ Guardado en Historial');
      setTimeout(() => setSavedDbMessage(''), 3000);
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Card Bento Formulario */}
      <div className="bento-card p-3 sm:p-5 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/20 border-emerald-900/30 space-y-3 sm:space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xl shrink-0">📄</span>
            <div className="min-w-0">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                Centro de Informes Documentales & Ejecutivos (Drive)
              </h3>
              <p className="text-[11px] text-slate-400">
                Consolida planos, minutas, Notas de Pedido, Órdenes de Servicio y movimientos reales desde Google Drive
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
            {hasDriveToken ? (
              <span className="px-2.5 py-1 bg-emerald-950 text-emerald-300 border border-emerald-800/80 text-[10px] font-mono font-bold rounded-lg whitespace-nowrap">
                Drive en Vivo Activo
              </span>
            ) : (
              <button
                onClick={conectarDriveDesdeInformes}
                disabled={conectandoDrive}
                className="px-2.5 py-1 bg-sky-950 hover:bg-sky-900 text-sky-300 border border-sky-700/70 text-[10px] font-bold rounded-lg flex items-center gap-1 cursor-pointer transition-all whitespace-nowrap"
              >
                <RefreshCw className={`w-3 h-3 ${conectandoDrive ? 'animate-spin' : ''}`} />
                <span>{conectandoDrive ? 'Conectando...' : 'Conectar Drive para leer en vivo'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Selector Tipo de Informe */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setTipoInforme('documental')}
            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              tipoInforme === 'documental'
                ? 'bg-emerald-950/60 border-emerald-600/80 text-white shadow-inner'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <FolderSearch className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Informe Documental Consolidado (Drive)</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Mensual o semanal: planos emitidos, minutas, NP/OS y novedades de carpetas
            </p>
          </button>

          <button
            type="button"
            onClick={() => setTipoInforme('ejecutivo')}
            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              tipoInforme === 'ejecutivo'
                ? 'bg-sky-950/60 border-sky-600/80 text-white shadow-inner'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <Zap className="w-4 h-4 text-sky-400 shrink-0" />
              <span>Consulta / Plantilla Ejecutiva Libre</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Respuestas puntuales a requerimientos del comitente, interferencias o SLA
            </p>
          </button>
        </div>

        {tipoInforme === 'documental' ? (
          <div className="space-y-3 bg-slate-950/60 border border-slate-800/90 rounded-xl p-3 sm:p-4">
            {/* Periodicidad + Selector Fecha */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                  Periodicidad del Informe
                </span>
                <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 gap-1">
                  <button
                    type="button"
                    onClick={() => setPeriodicidad('mensual')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      periodicidad === 'mensual'
                        ? 'bg-emerald-600 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Informe Mensual
                  </button>
                  <button
                    type="button"
                    onClick={() => setPeriodicidad('semanal')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      periodicidad === 'semanal'
                        ? 'bg-emerald-600 text-white shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Informe Semanal
                  </button>
                </div>
              </div>

              {periodicidad === 'mensual' ? (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      Mes y Año
                    </label>
                    <input
                      type="month"
                      value={mesSeleccionado}
                      onChange={e => e.target.value && setMesSeleccionado(e.target.value)}
                      className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2.5">
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      Modo de Semana
                    </span>
                    <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setSemanaModo('ultimos7')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          semanaModo === 'ultimos7'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Últimos 7 días
                      </button>
                      <button
                        type="button"
                        onClick={() => setSemanaModo('calendario')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          semanaModo === 'calendario'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Lun–Dom
                      </button>
                      <button
                        type="button"
                        onClick={() => setSemanaModo('personalizado')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          semanaModo === 'personalizado'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Rango
                      </button>
                    </div>
                  </div>

                  {semanaModo === 'personalizado' ? (
                    <>
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-400 uppercase block">Desde</label>
                        <input
                          type="date"
                          value={fechaCustomInicio}
                          onChange={e => e.target.value && setFechaCustomInicio(e.target.value)}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-400 uppercase block">Hasta</label>
                        <input
                          type="date"
                          value={fechaCustomFin}
                          onChange={e => e.target.value && setFechaCustomFin(e.target.value)}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                    </>
                  ) : (
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-400 uppercase block">
                        {semanaModo === 'ultimos7' ? 'Fecha de Corte' : 'Día de la Semana'}
                      </label>
                      <input
                        type="date"
                        value={fechaAnclaSemana}
                        onChange={e => e.target.value && setFechaAnclaSemana(e.target.value)}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center gap-2 bg-slate-900/90 border border-slate-800 rounded-lg px-3 py-2 text-xs">
                <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="text-slate-300 font-mono font-semibold">
                  Del {fmtAr(rangoActivo.inicio)} al {fmtAr(rangoActivo.fin)}
                </span>
              </div>
            </div>

            {/* Indicadores preliminares en caché del rango seleccionado */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <div className="bg-slate-900/80 border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-sm font-extrabold text-emerald-400 font-mono tabular-nums">
                  {vistaPreviaPeriodo.planosPeriodo}
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-semibold">
                  Planos en período (caché)
                </div>
              </div>
              <div className="bg-slate-900/80 border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-sm font-extrabold text-sky-400 font-mono tabular-nums">
                  {vistaPreviaPeriodo.minutasPeriodo}
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-semibold">
                  Minutas del período
                </div>
              </div>
              <div className="bg-slate-900/80 border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-sm font-extrabold text-amber-400 font-mono tabular-nums">
                  {vistaPreviaPeriodo.notasPeriodo}
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-semibold">
                  Notas / OS Libro
                </div>
              </div>
              <div className="bg-slate-900/80 border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-sm font-extrabold text-indigo-400 font-mono tabular-nums">
                  {vistaPreviaPeriodo.docsPeriodo}
                </div>
                <div className="text-[10px] text-slate-400 uppercase font-semibold">
                  Docs Drive cacheados
                </div>
              </div>
            </div>

            {/* Foco opcional */}
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-300">
                Observaciones o foco adicional para la síntesis gerencial (opcional):
              </label>
              <input
                type="text"
                value={focoAdicional}
                onChange={e => setFocoAdicional(e.target.value)}
                placeholder="Ej: Destacar planos APC de ET Leales y cruce Vialidad Nacional RN 38..."
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>
        ) : (
          <>
            {/* Plantillas Rápidas */}
            <div className="space-y-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Plantillas Rápidas de Solicitud:
              </span>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 text-xs">
                <button
                  onClick={() => setSolicitud(PLANTILLAS_INFORMES.avance_diseno)}
                  className="px-3 py-1.5 bg-slate-800/90 hover:bg-slate-700 text-slate-200 rounded-lg whitespace-nowrap font-medium border border-slate-700 transition-all cursor-pointer"
                >
                  📊 Avance de Diseño & Cronograma
                </button>
                <button
                  onClick={() => setSolicitud(PLANTILLAS_INFORMES.sellos_apc)}
                  className="px-3 py-1.5 bg-slate-800/90 hover:bg-slate-700 text-emerald-300 rounded-lg whitespace-nowrap font-medium border border-slate-700 transition-all cursor-pointer"
                >
                  ✅ Estado de Emisión de Planos
                </button>
                <button
                  onClick={() => setSolicitud(PLANTILLAS_INFORMES.interferencias)}
                  className="px-3 py-1.5 bg-slate-800/90 hover:bg-slate-700 text-amber-300 rounded-lg whitespace-nowrap font-medium border border-slate-700 transition-all cursor-pointer"
                >
                  🚧 Cruces e Interferencias
                </button>
                <button
                  onClick={() => setSolicitud(PLANTILLAS_INFORMES.sla_vencidos)}
                  className="px-3 py-1.5 bg-slate-800/90 hover:bg-slate-700 text-rose-300 rounded-lg whitespace-nowrap font-medium border border-slate-700 transition-all cursor-pointer"
                >
                  🛡️ Desvíos de Plazos (SLA)
                </button>
              </div>
            </div>

            {/* Textarea Requerimiento */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-slate-300">
                Pega aquí lo que te solicitan (preguntas, requerimiento o directiva formal):
              </label>
              <textarea
                rows={4}
                value={solicitud}
                onChange={e => setSolicitud(e.target.value)}
                placeholder="Ejemplo: '4. Una descripción del avance actual del trabajo de diseño...'"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-sans"
              />
            </div>
          </>
        )}

        {/* Botones de Acción */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            onClick={ejecutarGeneracion}
            disabled={isGenerating}
            className="w-full sm:w-auto px-4 sm:px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs shadow-lg shadow-emerald-900/30 flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
          >
            <Zap className={`w-4 h-4 shrink-0 ${isGenerating ? 'animate-spin' : ''}`} />
            <span>
              {isGenerating
                ? tipoInforme === 'documental'
                  ? 'Consolidando Drive, Planos, Minutas y Notas...'
                  : 'Compilando Datos Vivos con IA...'
                : tipoInforme === 'documental'
                  ? `Generar Informe ${periodicidad === 'mensual' ? 'Mensual' : 'Semanal'} desde Drive`
                  : 'Generar Informe Completo en 1 Clic'}
            </span>
          </button>
          {tipoInforme === 'ejecutivo' ? (
            <button
              onClick={() => setSolicitud('')}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Limpiar
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">
              Incluye síntesis ejecutiva, exportación Word (.doc) e impresión PDF
            </span>
          )}
        </div>
      </div>

      {/* Spinner Loader */}
      {isGenerating && (
        <div className="bento-card p-6 sm:p-8 text-center space-y-3 border-emerald-800/40 bg-slate-900/90">
          <div className="w-8 h-8 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto"></div>
          <div className="text-xs font-bold text-white">
            {tipoInforme === 'documental'
              ? `Auditando Google Drive y consolidando documentos del período (${rangoActivo.label})...`
              : 'Compilando datos vivos de planos, cronograma y contratos...'}
          </div>
          <p className="text-[11px] text-slate-400 max-w-md mx-auto">
            Cruzando planos emitidos en los 4 frentes, minutas de reunión, Notas de Pedido, Órdenes de Servicio y archivos creados o modificados en Drive.
          </p>
        </div>
      )}

      {/* Hoja del Informe Renderizado */}
      {ultimoInforme && !isGenerating && (
        <div className="space-y-3 min-w-0">
          <div className="bento-card p-3 sm:p-4 flex flex-wrap items-center justify-between gap-2 border-emerald-800/60 bg-emerald-950/20">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-emerald-400 font-bold text-xs">✅ Informe Generado</span>
              {fuenteInforme && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-sky-300">
                  {fuenteInforme}
                </span>
              )}
              <span className="text-[11px] text-slate-400 font-mono">
                | {planos.length} planos · {minutas.length} minutas · {notasLibro.length} notas libro
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={copiarPortapapeles}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold border border-slate-700 flex items-center gap-1 transition-all cursor-pointer"
              >
                {copied ? <CheckCircle className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copiado' : 'Copiar Texto'}</span>
              </button>
              <button
                onClick={descargarWord}
                className="px-3 py-1.5 rounded-lg bg-blue-900/80 hover:bg-blue-800 text-blue-200 text-[11px] font-bold border border-blue-700 flex items-center gap-1.5 transition-all shadow-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Descargar Word (.doc)</span>
              </button>
              <button
                onClick={imprimir}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-bold border border-slate-700 flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir / PDF</span>
              </button>
              <button
                onClick={guardarEnHistorialYNube}
                className="px-3 py-1.5 rounded-lg bg-emerald-950 hover:bg-emerald-900 text-emerald-300 text-[11px] font-bold border border-emerald-800 flex items-center gap-1.5 transition-all cursor-pointer"
                title="Guarda el informe en el historial local"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savedDbMessage || 'Guardar Historial'}</span>
              </button>
            </div>
          </div>

          {errorGeneracion && (
            <div className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-800/40 rounded-lg px-3 py-2">
              {errorGeneracion}
            </div>
          )}

          {/* Hoja de Papel Digital del Informe */}
          <div className="bento-card p-3 sm:p-6 lg:p-8 text-xs leading-relaxed bg-slate-950/90 border-slate-800 text-slate-200 font-sans shadow-2xl w-full max-w-full overflow-x-auto">
            <MarkdownRenderer content={ultimoInforme} />
          </div>
        </div>
      )}
    </div>
  );
};
