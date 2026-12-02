import { useMemo, useState } from 'react';
import type { ClosureRecord } from '../types/treasury';
import { formatCurrency, round2 } from '../utils/format';

interface HistoryBalanceChartProps {
  records: ClosureRecord[];
}

interface DailyAggregate {
  fecha: string;
  labelShort: string;
  ventas: number;
  ventasEfectivo: number;
  ventasMp: number;
  compras: number;
  comprasEfectivo: number;
  comprasMp: number;
  balance: number;
  cierresCount: number;
}

type DayRangeFilter = 'all' | '30' | '14' | '7';

function formatCompactAxis(value: number): string {
  if (value === 0) return '$0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    const millions = value / 1_000_000;
    return `$${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    const thousands = value / 1_000;
    return `$${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}k`;
  }
  return `$${Math.round(value)}`;
}

function formatShortDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}`;
}

export function HistoryBalanceChart({ records }: HistoryBalanceChartProps) {
  const [rangeFilter, setRangeFilter] = useState<DayRangeFilter>('all');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const dailySeries = useMemo<DailyAggregate[]>(() => {
    const byDate = new Map<string, DailyAggregate>();

    for (const row of records) {
      const ventasEf = round2(row.ventasEfectivo || 0);
      const ventasMp = round2(row.mpEntradas || 0);
      const comprasEf = round2(row.totalGastosEfectivo || 0);
      const comprasMp = round2(row.mpSalidas || 0);

      const existing = byDate.get(row.fecha);
      if (existing) {
        existing.ventasEfectivo = round2(existing.ventasEfectivo + ventasEf);
        existing.ventasMp = round2(existing.ventasMp + ventasMp);
        existing.ventas = round2(existing.ventasEfectivo + existing.ventasMp);
        existing.comprasEfectivo = round2(existing.comprasEfectivo + comprasEf);
        existing.comprasMp = round2(existing.comprasMp + comprasMp);
        existing.compras = round2(existing.comprasEfectivo + existing.comprasMp);
        existing.balance = round2(existing.ventas - existing.compras);
        existing.cierresCount += 1;
      } else {
        const ventas = round2(ventasEf + ventasMp);
        const compras = round2(comprasEf + comprasMp);
        byDate.set(row.fecha, {
          fecha: row.fecha,
          labelShort: formatShortDate(row.fecha),
          ventas,
          ventasEfectivo: ventasEf,
          ventasMp,
          compras,
          comprasEfectivo: comprasEf,
          comprasMp,
          balance: round2(ventas - compras),
          cierresCount: 1,
        });
      }
    }

    return Array.from(byDate.values()).sort((a, b) => a.fecha.localeCompare(b.fecha));
  }, [records]);

  const visibleSeries = useMemo(() => {
    if (rangeFilter === 'all') return dailySeries;
    const limit = Number(rangeFilter);
    return dailySeries.slice(-limit);
  }, [dailySeries, rangeFilter]);

  const totals = useMemo(() => {
    return visibleSeries.reduce(
      (acc, day) => ({
        ventas: round2(acc.ventas + day.ventas),
        ventasEfectivo: round2(acc.ventasEfectivo + day.ventasEfectivo),
        ventasMp: round2(acc.ventasMp + day.ventasMp),
        compras: round2(acc.compras + day.compras),
        comprasEfectivo: round2(acc.comprasEfectivo + day.comprasEfectivo),
        comprasMp: round2(acc.comprasMp + day.comprasMp),
        balance: round2(acc.balance + day.balance),
      }),
      {
        ventas: 0,
        ventasEfectivo: 0,
        ventasMp: 0,
        compras: 0,
        comprasEfectivo: 0,
        comprasMp: 0,
        balance: 0,
      }
    );
  }, [visibleSeries]);

  if (visibleSeries.length === 0) {
    return null;
  }

  const activeDay =
    visibleSeries.find((d) => d.fecha === selectedDate) ??
    visibleSeries[visibleSeries.length - 1];

  const rawMax = Math.max(
    ...visibleSeries.map((d) => Math.max(d.ventas, d.compras)),
    0
  );
  const niceMax = rawMax > 0 ? rawMax * 1.12 : 1000;
  const yTicks = [1, 0.75, 0.5, 0.25, 0].map((ratio) => round2(niceMax * ratio));

  return (
    <section
      aria-labelledby="balance-grafico-heading"
      className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl overflow-hidden"
    >
      {/* Cabecera del gráfico */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-[#1f325c] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2
            id="balance-grafico-heading"
            className="text-base font-bold text-[#081b4b] dark:text-white font-display"
          >
            Balance Gráfico por Día
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Comparativa diaria de ventas (todas las entradas) y compras (todas las salidas)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {/* Leyenda de colores */}
          <div className="flex items-center gap-4 text-xs font-medium text-slate-700 dark:text-slate-200">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-xs bg-blue-600 dark:bg-blue-500 inline-block"
              />
              <span>Ventas (Entradas)</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-xs bg-red-600 dark:bg-red-500 inline-block"
              />
              <span>Compras (Salidas)</span>
            </span>
          </div>

          {dailySeries.length > 7 && (
            <div className="flex items-center gap-1 p-0.5 bg-[#f1f5fb] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg">
              {(
                [
                  { id: '7', label: '7 días' },
                  { id: '14', label: '14 días' },
                  { id: '30', label: '30 días' },
                  { id: 'all', label: `Todos (${dailySeries.length})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRangeFilter(opt.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    rangeFilter === opt.id
                      ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a] shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Totales del período graficado */}
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-[#1f325c] border-b border-slate-200 dark:border-[#1f325c]">
        <div className="p-4 sm:px-6 space-y-0.5">
          <div className="text-xs text-slate-500 dark:text-slate-300">
            Ventas Totales ({visibleSeries.length}{' '}
            {visibleSeries.length === 1 ? 'día' : 'días'})
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
            +{formatCurrency(totals.ventas)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Ef: {formatCurrency(totals.ventasEfectivo)} · MP: {formatCurrency(totals.ventasMp)}
          </div>
        </div>

        <div className="p-4 sm:px-6 space-y-0.5">
          <div className="text-xs text-slate-500 dark:text-slate-300">
            Compras Totales ({visibleSeries.length}{' '}
            {visibleSeries.length === 1 ? 'día' : 'días'})
          </div>
          <div className="text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            -{formatCurrency(totals.compras)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Ef: {formatCurrency(totals.comprasEfectivo)} · MP: {formatCurrency(totals.comprasMp)}
          </div>
        </div>

        <div className="p-4 sm:px-6 space-y-0.5 bg-[#f8fafc] dark:bg-[#0e1d3d]">
          <div className="text-xs font-semibold text-[#9e7310] dark:text-[#d4a22a]">
            Balance Neto (Ventas - Compras)
          </div>
          <div
            className={`text-lg font-bold font-mono tabular-nums ${
              totals.balance > 0
                ? 'text-blue-700 dark:text-blue-400'
                : totals.balance < 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {totals.balance > 0
              ? `+${formatCurrency(totals.balance)}`
              : formatCurrency(totals.balance)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-300">
            {totals.balance > 0
              ? 'Superávit acumulado del período'
              : totals.balance < 0
              ? 'Déficit acumulado del período'
              : 'Entradas y salidas equilibradas'}
          </div>
        </div>
      </div>

      {/* Área del gráfico por día */}
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-stretch gap-3">
          {/* Eje Y fijo */}
          <div
            aria-hidden="true"
            className="w-14 sm:w-16 shrink-0 flex flex-col justify-between text-right pr-2 pb-7 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 h-64"
          >
            {yTicks.map((tick, idx) => (
              <span key={idx} className="leading-none">
                {formatCompactAxis(tick)}
              </span>
            ))}
          </div>

          {/* Columnas de barras por día */}
          <div className="flex-1 overflow-x-auto">
            <div
              className="relative h-64 min-w-full"
              style={{
                minWidth: `${Math.max(visibleSeries.length * 64, 320)}px`,
              }}
            >
              {/* Líneas guía horizontales */}
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-0 bottom-7 flex flex-col justify-between pointer-events-none"
              >
                {yTicks.map((_, idx) => (
                  <div
                    key={idx}
                    className={`w-full border-t ${
                      idx === yTicks.length - 1
                        ? 'border-slate-300 dark:border-[#2a4073]'
                        : 'border-dashed border-slate-200 dark:border-[#1c2f57]'
                    }`}
                  />
                ))}
              </div>

              {/* Barras agrupadas por día */}
              <div className="relative z-10 h-full grid grid-flow-col auto-cols-fr gap-2 sm:gap-3 px-1">
                {visibleSeries.map((day) => {
                  const ventasPct =
                    day.ventas > 0 ? Math.max((day.ventas / niceMax) * 100, 2) : 0;
                  const comprasPct =
                    day.compras > 0 ? Math.max((day.compras / niceMax) * 100, 2) : 0;
                  const isSelected = activeDay.fecha === day.fecha;

                  return (
                    <button
                      key={day.fecha}
                      type="button"
                      onMouseEnter={() => setSelectedDate(day.fecha)}
                      onFocus={() => setSelectedDate(day.fecha)}
                      onClick={() => setSelectedDate(day.fecha)}
                      aria-label={`${day.fecha}: Ventas ${formatCurrency(
                        day.ventas
                      )}, Compras ${formatCurrency(day.compras)}`}
                      className={`group flex flex-col items-center h-full rounded-lg px-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9971c] ${
                        isSelected
                          ? 'bg-[#f4f7fc] dark:bg-[#112246]/90'
                          : 'hover:bg-slate-50 dark:hover:bg-[#102045]/60'
                      }`}
                    >
                      <div className="flex-1 w-full flex items-end justify-center gap-1 sm:gap-1.5 pt-2">
                        {/* Barra Ventas (Azul) */}
                        <div className="w-3.5 sm:w-5 md:w-6 h-full flex items-end">
                          <div
                            style={{ height: `${ventasPct}%` }}
                            className="w-full rounded-t-sm bg-blue-600 dark:bg-blue-500 group-hover:bg-blue-700 dark:group-hover:bg-blue-400 transition-all duration-150"
                          />
                        </div>

                        {/* Barra Compras (Rojo) */}
                        <div className="w-3.5 sm:w-5 md:w-6 h-full flex items-end">
                          <div
                            style={{ height: `${comprasPct}%` }}
                            className="w-full rounded-t-sm bg-red-600 dark:bg-red-500 group-hover:bg-red-700 dark:group-hover:bg-red-400 transition-all duration-150"
                          />
                        </div>
                      </div>

                      <span
                        className={`h-7 flex items-center text-[11px] font-mono tabular-nums whitespace-nowrap ${
                          isSelected
                            ? 'font-bold text-[#081b4b] dark:text-[#e6b84d]'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {day.labelShort}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Detalle del día seleccionado / activo */}
        <div className="p-3.5 sm:px-4 bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
            <span>Día seleccionado:</span>
            <strong className="font-mono tabular-nums text-sm text-[#081b4b] dark:text-white">
              {activeDay.fecha}
            </strong>
            {activeDay.cierresCount > 1 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{activeDay.cierresCount} cierres acumulados</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:gap-6 font-mono tabular-nums">
            <div>
              <span className="text-slate-500 dark:text-slate-400 mr-1.5 font-sans">
                Ventas:
              </span>
              <span className="font-bold text-blue-600 dark:text-blue-400">
                +{formatCurrency(activeDay.ventas)}
              </span>
              <span className="text-slate-500 dark:text-slate-400 ml-1.5">
                (Ef {formatCurrency(activeDay.ventasEfectivo)} · MP{' '}
                {formatCurrency(activeDay.ventasMp)})
              </span>
            </div>

            <div>
              <span className="text-slate-500 dark:text-slate-400 mr-1.5 font-sans">
                Compras:
              </span>
              <span className="font-bold text-red-600 dark:text-red-400">
                -{formatCurrency(activeDay.compras)}
              </span>
              <span className="text-slate-500 dark:text-slate-400 ml-1.5">
                (Ef {formatCurrency(activeDay.comprasEfectivo)} · MP{' '}
                {formatCurrency(activeDay.comprasMp)})
              </span>
            </div>

            <div>
              <span className="text-slate-500 dark:text-slate-400 mr-1.5 font-sans">
                Balance:
              </span>
              <span
                className={`font-bold ${
                  activeDay.balance > 0
                    ? 'text-blue-700 dark:text-blue-400'
                    : activeDay.balance < 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {activeDay.balance > 0
                  ? `+${formatCurrency(activeDay.balance)}`
                  : formatCurrency(activeDay.balance)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
