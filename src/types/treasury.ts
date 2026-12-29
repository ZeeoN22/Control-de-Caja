export type ArqueoEstado = 'Pendiente' | 'Cuadrado OK' | 'Faltante' | 'Sobrante';
export type AccessRole = 'owner' | 'staff';

export interface ExpenseItem {
  id: string;
  comercio: string;
  concepto: string;
  monto: number;
  hora: string;
}

export interface MpMovement {
  id: string;
  fecha: string; // YYYY-MM-DD o DD/MM/YYYY texto plano
  descripcion: string;
  referencia: string;
  tipo: 'salida' | 'entrada';
  monto: number;
  pagina?: number;
}

export interface MpSummary {
  fecha: string; // YYYY-MM-DD
  archivoNombre: string;
  saldoInicial: number;
  entradas: number;
  salidas: number;
  saldoFinal: number;
  movimientos: MpMovement[];
  importadoEn: string;
}

export interface DailyControlState {
  fecha: string; // YYYY-MM-DD texto plano
  efectivoInicial: number;
  ventasEfectivo: number;
  gastosEfectivo: ExpenseItem[];
  efectivoReal: number | null;
  mp: MpSummary;
  ultimaActualizacion: string;
}

export interface ClosureRecord {
  id: string;
  fecha: string; // YYYY-MM-DD texto plano
  efectivoInicial: number;
  ventasEfectivo: number;
  totalGastosEfectivo: number;
  cierreTeoricoEfectivo: number;
  efectivoReal: number;
  desvioEfectivo: number;
  estadoArqueo: Exclude<ArqueoEstado, 'Pendiente'>;
  mpSaldoInicial: number;
  mpEntradas: number;
  mpSalidas: number;
  mpSaldoFinal: number;
  totalConsolidado: number;
  cantidadGastosEfectivo: number;
  archivoPdfMp: string;
  cerradoEn: string;
}

export interface BridgeConfig {
  mode: 'local' | 'drive_sheets' | 'sheets';
  scriptUrl: string;
  spreadsheetId: string;
  folderId: string;
  folderName: string;
  spreadsheetName: string;
  lastTestedAt: string | null;
}

export interface PdfPageText {
  pageNumber: number;
  lines: string[];
}

export interface ParsedPdfPreview {
  fecha: string; // YYYY-MM-DD
  archivoNombre: string;
  totalPages: number;
  pagesExtracted: PdfPageText[];
  saldoInicial: number;
  entradas: number;
  salidas: number;
  saldoFinal: number;
  movimientos: MpMovement[];
  rawTextPreview: string;
  warnings: string[];
}

export interface FullBridgeState {
  daily: DailyControlState;
  history: ClosureRecord[];
  source: 'local' | 'drive_sheets' | 'sheets';
  role?: AccessRole;
}