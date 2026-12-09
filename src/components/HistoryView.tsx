import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Search,
  TrendingUp,
  X,
} from 'lucide-react';
import type { ClosureRecord } from '../types/treasury';
import { formatCurrency, formatPlain2 } from '../utils/format';
import { HistoryBalanceChart } from './HistoryBalanceChart';

interface HistoryViewProps {
  history: ClosureRecord[];
  isBusy?: boolean;
  onDeleteClosure?: (closure: ClosureRecord) => Promise<void>;
  onGoToDaily: () => void;
}

export function HistoryView({
  history,
  isBusy = false,
  onDeleteClosure,
  onGoToDaily,
}: HistoryViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'todos' | 'Cuadrado OK' | 'Faltante' | 'Sobrante'
  >('todos');
  const [pendingDelete, setPendingDelete] = useState<ClosureRecord | null>(null);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return history.filter((row) => {
      if (statusFilter !== 'todos' && row.estadoArqueo !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.fecha.toLowerCase().includes(q) ||
        row.id.toLowerCase().includes(q) ||
        row.archivoPdfMp.toLowerCase().includes(q)
      );
    });
  }, [history, searchTerm, statusFilter]);

  const handleExportCsv = () => {
    const headers = [
      'ID_Cierre',
      'Fecha',
      'Efectivo_Inicial',
      'Ventas_Efectivo',
      'Total_Gastos_Efectivo',
      'Cierre_Teorico_Efectivo',
      'Dinero_Real_Efectivo',
      'Desvio_Efectivo',
      'Estado_Arqueo',
      'MP_Saldo_Inicial',
      'MP_Entradas',
      'MP_Salidas',
      'MP_Saldo_Final',
      'Total_Consolidado',
      'Archivo_PDF_MP',
      'Cerrado_En',
    ];
    const rows = filtered.map((r) => [
      r.id,
      r.fecha,
      formatPlain2(r.efectivoInicial),
      formatPlain2(r.ventasEfectivo),
      formatPlain2(r.totalGastosEfectivo),
      formatPlain2(r.cierreTeoricoEfectivo),
      formatPlain2(r.efectivoReal),
      formatPlain2(r.desvioEfectivo),
      r.estadoArqueo,
      formatPlain2(r.mpSaldoInicial),
      formatPlain2(r.mpEntradas),
      formatPlain2(r.mpSalidas),
      formatPlain2(r.mpSaldoFinal),
      formatPlain2(r.totalConsolidado),
      `"${r.archivoPdfMp.replace(/"/g, '""')}"`,
      r.cerradoEn,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Historial_Cierres_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold tracking-wider uppercase text-[#9e7310] dark:text-[#d4a22a]">
            Registro inmutable de jornadas cerradas (Historial_Cierres)
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-[#081b4b] dark:text-white font-display">
            Historial de Cierres
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar fecha YYYY-MM-DD..."
              aria-label="Buscar en historial"
              className="pl-9 pr-3 py-2 min-h-[40px] text-sm bg-white dark:bg-[#09152e] border border-slate-300 dark:border-[#243a6b] rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#c9971c]"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#f1f5fb] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg">
            {(['todos', 'Cuadrado OK', 'Faltante', 'Sobrante'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-white dark:bg-[#13244a] text-[#081b4b] dark:text-white border border-[#c9971c] dark:border-[#d4a22a] shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`}
              >
                {status === 'todos' ? 'Todos' : status}
              </button>
            ))}
          </div>

          {filtered.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Exportar CSV</span>
            </button>
          )}
        </div>
      </section>

      {filtered.length > 0 && <HistoryBalanceChart records={filtered} />}

      <section className="bg-white dark:bg-[#0c1936] border border-[#cbd5e1] dark:border-[#1f325c] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {history.length === 0
                ? 'Todavía no guardaste ningún cierre diario en Historial_Cierres.'
                : 'No hay cierres que coincidan con el filtro aplicado.'}
            </p>
            {history.length === 0 && (
              <button
                type="button"
                onClick={onGoToDaily}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-white bg-[#081b4b] hover:bg-[#0d286b] dark:bg-[#13244a] dark:hover:bg-[#193061] dark:border dark:border-[#d4a22a] rounded-lg cursor-pointer"
              >
                Ir a Control Diario
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#f4f7fc] dark:bg-[#102045] text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-[#1f325c]">
                <tr>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Fecha</th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    Ef. Inicial
                  </th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    Ventas Ef.
                  </th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    Gastos Ef.
                  </th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    Real Ef.
                  </th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    Desvío
                  </th>
                  <th className="py-3 px-3 font-medium whitespace-nowrap">Estado</th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    MP Entradas
                  </th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    MP Salidas
                  </th>
                  <th className="py-3 px-3 font-medium text-right whitespace-nowrap">
                    MP Final
                  </th>
                  <th className="py-3 px-4 font-medium text-right whitespace-nowrap">
                    Consolidado
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1a2b52]">
                {filtered.map((row) => {
                  const Icon =
                    row.estadoArqueo === 'Cuadrado OK'
                      ? CheckCircle2
                      : row.estadoArqueo === 'Faltante'
                      ? AlertTriangle
                      : TrendingUp;
                  const tone =
                    row.estadoArqueo === 'Cuadrado OK'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : row.estadoArqueo === 'Faltante'
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-amber-700 dark:text-amber-400';
                  const badgeTone =
                    row.estadoArqueo === 'Cuadrado OK'
                      ? 'text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-700/60'
                      : row.estadoArqueo === 'Faltante'
                      ? 'text-red-800 bg-red-50 border-red-200 dark:text-red-300 dark:bg-red-950/60 dark:border-red-700/60'
                      : 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/60 dark:border-amber-700/60';

                  return (
                    <tr
                      key={row.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-[#112246]/70 transition-colors"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          {onDeleteClosure && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(row)}
                              disabled={isBusy}
                              title={`Eliminar cierre del ${row.fecha}`}
                              aria-label={`Eliminar cierre del ${row.fecha}`}
                              className="inline-flex items-center justify-center w-6 h-6 rounded-md border border-red-200 dark:border-red-700/60 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60 disabled:opacity-40 transition-colors cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <div>
                            <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {row.fecha}
                            </div>
                            <div className="text-[11px] font-mono text-slate-400 dark:text-slate-400">
                              {row.id}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {formatCurrency(row.efectivoInicial)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatCurrency(row.ventasEfectivo)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right text-red-700 dark:text-red-400 whitespace-nowrap">
                        {formatCurrency(row.totalGastosEfectivo)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatCurrency(row.efectivoReal)}
                      </td>
                      <td
                        className={`py-3 px-3 font-mono tabular-nums text-right font-semibold whitespace-nowrap ${tone}`}
                      >
                        {formatCurrency(row.desvioEfectivo)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold ${badgeTone}`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{row.estadoArqueo}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatCurrency(row.mpEntradas)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right text-red-700 dark:text-red-400 whitespace-nowrap">
                        {formatCurrency(row.mpSalidas)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatCurrency(row.mpSaldoFinal)}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-right font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatCurrency(row.totalConsolidado)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {pendingDelete && onDeleteClosure && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-delete-closure-title"
          className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/70 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#0c1936] border border-slate-200 dark:border-[#243a6b] border-t-2 border-t-[#c9971c] dark:border-t-[#d4a22a] rounded-xl max-w-md w-full p-6 space-y-4">
            <div>
              <p className="text-[11px] font-semibold tracking-wider uppercase text-red-700 dark:text-red-400">
                Eliminar del historial
              </p>
              <h3
                id="modal-delete-closure-title"
                className="text-lg font-bold text-[#081b4b] dark:text-white font-display mt-0.5"
              >
                ¿Eliminar cierre del {pendingDelete.fecha}?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                Esta acción borra la fila correspondiente en <strong className="font-mono">Historial_Cierres</strong> y no se puede deshacer.
              </p>
            </div>

            <div className="bg-[#f4f7fc] dark:bg-[#09152e] border border-slate-200 dark:border-[#1f325c] rounded-lg p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">ID Cierre:</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">{pendingDelete.id}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Efectivo Real:</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">{formatCurrency(pendingDelete.efectivoReal)}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Mercado Pago Final:</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">{formatCurrency(pendingDelete.mpSaldoFinal)}</span>
              </div>
              <div className="flex justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-[#1f325c]">
                <span className="text-slate-600 dark:text-slate-300 font-semibold">Total Consolidado:</span>
                <span className="font-mono font-bold text-[#9e7310] dark:text-[#e6b84d]">{formatCurrency(pendingDelete.totalConsolidado)}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                disabled={isBusy}
                className="px-4 py-2 min-h-[40px] text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#122142] border border-slate-300 dark:border-[#283f72] hover:bg-slate-50 dark:hover:bg-[#182c56] rounded-lg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = pendingDelete;
                  setPendingDelete(null);
                  await onDeleteClosure(target);
                }}
                disabled={isBusy}
                className="px-4 py-2 min-h-[40px] text-sm font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                Eliminar Cierre
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
