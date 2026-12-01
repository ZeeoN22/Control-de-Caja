import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { MpMovement, ParsedPdfPreview, PdfPageText } from '../types/treasury';
import { getTodayPlainDate, normalizeToPlainDate, round2 } from './format';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  height: number;
}

export interface PdfExtractionPage {
  pageNumber: number;
  items: PositionedTextItem[];
  lines: string[];
}

export interface PdfExtractionResult {
  totalPages: number;
  pages: PdfExtractionPage[];
}

const SPANISH_MONTHS: Record<string, string> = {
  enero: '01',
  febrero: '02',
  marzo: '03',
  abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  setiembre: '09',
  octubre: '10',
  noviembre: '11',
  diciembre: '12',
};

/**
 * Parsea fechas en texto español como "Periodo: Del 26 al 26 de noviembre de 2026"
 * o "26 de noviembre de 2026".
 */
function parseSpanishPeriodDate(text: string): string | null {
  const rx =
    /\b(?:del\s+)?(\d{1,2})(?:\s+al\s+\d{1,2})?\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+de\s+(\d{4})\b/i;
  const match = rx.exec(text);
  if (!match) return null;
  const day = match[1].padStart(2, '0');
  const month = SPANISH_MONTHS[match[2].toLowerCase()];
  const year = match[3];
  return month ? `${year}-${month}-${day}` : null;
}

/**
 * Extrae items posicionados (x, y) y líneas de TODAS las páginas de un archivo PDF.
 */
export async function extractPagesWithItemsFromPdf(
  file: File
): Promise<PdfExtractionResult> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;

  const totalPages = pdf.numPages;
  const pages: PdfExtractionPage[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent({ includeMarkedContent: false });

    const items: PositionedTextItem[] = [];
    for (const rawItem of content.items) {
      if ('str' in rawItem) {
        const cleanedStr = rawItem.str
          .replace(/[\u00A0\u200B\uFEFF]/g, ' ')
          .replace(/[\u2212\u2013\u2014]/g, '-')
          .trim();
        if (cleanedStr.length > 0) {
          const transform = rawItem.transform as number[];
          const height =
            typeof rawItem.height === 'number' && rawItem.height > 0
              ? rawItem.height
              : Math.abs(transform[3] ?? 10) || 10;
          items.push({
            str: cleanedStr,
            x: transform[4] ?? 0,
            y: transform[5] ?? 0,
            height,
          });
        }
      }
    }

    const lines = groupItemsIntoLines(items);

    pages.push({
      pageNumber: pageNum,
      items,
      lines,
    });

    if (typeof page.cleanup === 'function') {
      page.cleanup();
    }
  }

  return { totalPages, pages };
}

function groupItemsIntoLines(items: PositionedTextItem[]): string[] {
  const sorted = [...items].sort((a, b) => {
    const tol = 3.5;
    if (Math.abs(a.y - b.y) > tol) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const rows: PositionedTextItem[][] = [];
  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    if (!lastRow) {
      rows.push([item]);
      continue;
    }
    if (Math.abs(lastRow[0].y - item.y) > 3.5) {
      rows.push([item]);
    } else {
      lastRow.push(item);
    }
  }

  return rows
    .map((row) =>
      row
        .sort((a, b) => a.x - b.x)
        .map((c) => c.str)
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean);
}

/**
 * Parsea un token monetario con signo opcional (-, + o paréntesis, antes o después del $),
 * separador de miles y decimales.
 */
export function parseMoneyToken(token: string): number | null {
  let raw = token.replace(/[\u2212\u2013\u2014]/g, '-').trim();
  if (!raw) return null;

  let isNegative = false;
  if (raw.startsWith('(') && raw.endsWith(')')) {
    isNegative = true;
    raw = raw.slice(1, -1).trim();
  }
  if (raw.includes('-')) {
    isNegative = true;
  }

  raw = raw.replace(/[$USARS+\-\s]/gi, '');
  if (!raw || !/\d/.test(raw)) return null;

  // Formato latino: 1.234,56 o 450,00
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(raw) || /^\d+,\d{1,2}$/.test(raw)) {
    const num = Number.parseFloat(raw.replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(num)) return null;
    return round2(isNegative ? -Math.abs(num) : num);
  }

  // Formato inglés: 1,234.56 o 450.00
  if (/^\d{1,3}(,\d{3})*\.\d{1,2}$/.test(raw) || /^\d+\.\d{1,2}$/.test(raw)) {
    const num = Number.parseFloat(raw.replace(/,/g, ''));
    if (!Number.isFinite(num)) return null;
    return round2(isNegative ? -Math.abs(num) : num);
  }

  if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    const num = Number.parseFloat(raw.replace(/\./g, ''));
    if (!Number.isFinite(num)) return null;
    return round2(isNegative ? -Math.abs(num) : num);
  }

  const fallback = Number.parseFloat(raw.replace(/,/g, '.'));
  if (!Number.isFinite(fallback)) return null;
  return round2(isNegative ? -Math.abs(fallback) : fallback);
}

const MONEY_SOURCE =
  '(?:[-+]\\s*)?(?:\\$\\s*)?(?:[-+]\\s*)?(?:\\(\\s*)?(?:\\d{1,3}(?:[.,]\\d{3})+|\\d+)(?:[.,]\\d{2})(?:\\s*\\))?(?:\\s*-)?';
const MONEY_REGEX = new RegExp(MONEY_SOURCE, 'g');
const SINGLE_MONEY_EXACT_RX = new RegExp(`^${MONEY_SOURCE}$`);

const FULL_DATE_REGEX = /\b(\d{2}[-/]\d{2}[-/]\d{4}|\d{4}[-/]\d{2}[-/]\d{2})\b/;
const FULL_DATE_EXACT_RX = /^(\d{2}[-/]\d{2}[-/]\d{4}|\d{4}[-/]\d{2}[-/]\d{2})$/;
const SHORT_DATE_REGEX = /\b(\d{2})[-/](\d{2})\b/;

const OUTFLOW_KEYWORDS = [
  'pago a',
  'pago de',
  'pago con',
  'pago en',
  'pago claro',
  'pagaste',
  'pago qr',
  'transferencia enviada',
  'transferencia a',
  'enviaste',
  'envío',
  'envio',
  'retiro',
  'extracción',
  'extraccion',
  'compra',
  'débito',
  'debito',
  'comisión',
  'comision',
  'costo de',
  'impuesto',
  'percepción',
  'percepcion',
  'retención',
  'retencion',
  'iibb',
  'ingresos brutos',
  'iva',
  'cargo',
  'egreso',
  'salida',
  'suscripción',
  'suscripcion',
  'recarga',
  'servicio',
  'factura',
  'préstamo',
  'prestamo',
  'cuota',
];

const INFLOW_KEYWORDS = [
  'cobro',
  'cobraste',
  'venta',
  'qr',
  'point',
  'link de pago',
  'botón de pago',
  'boton de pago',
  'transferencia recibida',
  'recibiste',
  'ingreso de dinero',
  'dinero ingresado',
  'entrada',
  'acreditación',
  'acreditacion',
  'rendimiento',
  'devolución',
  'devolucion',
  'reintegro',
  'liberación',
  'liberacion',
];

function isUsdHoldingsPage(itemsOrLines: string[]): boolean {
  const joined = itemsOrLines.join(' ').toLowerCase();
  return (
    joined.includes('resumen de tenencias en dólares') ||
    joined.includes('resumen de tenencias en dolares') ||
    (joined.includes('cotización del dólar') && joined.includes('us$'))
  );
}

/**
 * Extractor espacial dedicado para el formato oficial "RESUMEN DE CUENTA EN PESOS" de Mercado Pago:
 * Cada fila de movimiento tiene un ancla horizontal con Fecha + ID + Valor + Saldo en la misma Y,
 * mientras la Descripción puede envolver en 1, 2 o 3 líneas por encima y por debajo de esa Y.
 */
function tryParseMercadoPagoSpatialPages(
  pages: PdfExtractionPage[],
  archivoNombre: string,
  totalPages: number
): ParsedPdfPreview | null {
  let detectedDate: string | null = null;
  let saldoInicial: number | null = null;
  let entradas: number | null = null;
  let salidas: number | null = null;
  let saldoFinal: number | null = null;

  const movimientos: MpMovement[] = [];
  const allLinesFlat: string[] = [];
  const pagesExtracted: PdfPageText[] = [];
  let prevRunningSaldo: number | null = null;

  for (const page of pages) {
    pagesExtracted.push({ pageNumber: page.pageNumber, lines: page.lines });
    for (const line of page.lines) {
      allLinesFlat.push(`[Pág ${page.pageNumber}] ${line}`);
    }

    // Ignorar página anexa "RESUMEN DE TENENCIAS EN DÓLARES" (US$ 0,00) para no pisar la cuenta en pesos
    if (isUsdHoldingsPage(page.lines)) {
      continue;
    }

    // 1. Detectar fecha del período en español ("Periodo: Del 26 al 26 de noviembre de 2026")
    if (!detectedDate) {
      for (const line of page.lines) {
        if (line.toLowerCase().includes('fecha de generación')) continue;
        const spanishDate = parseSpanishPeriodDate(line);
        if (spanishDate) {
          detectedDate = spanishDate;
          break;
        }
      }
    }

    // 2. Extraer cuadro resumen espacialmente (por etiqueta + monto más cercano a su derecha en la misma Y)
    const labelSpecs: {
      key: 'saldoInicial' | 'entradas' | 'salidas' | 'saldoFinal';
      rx: RegExp;
    }[] = [
      { key: 'saldoInicial', rx: /^saldo inicial:?$/i },
      { key: 'entradas', rx: /^entradas:?$/i },
      { key: 'salidas', rx: /^salidas:?$/i },
      { key: 'saldoFinal', rx: /^saldo final:?$/i },
    ];

    for (const item of page.items) {
      for (const spec of labelSpecs) {
        if (spec.rx.test(item.str)) {
          const candidates = page.items
            .filter(
              (other) =>
                other !== item &&
                Math.abs(other.y - item.y) <= 4 &&
                other.x > item.x &&
                SINGLE_MONEY_EXACT_RX.test(other.str)
            )
            .sort((a, b) => a.x - b.x);
          if (candidates.length > 0) {
            const val = parseMoneyToken(candidates[0].str);
            if (val !== null) {
              if (spec.key === 'saldoInicial' && saldoInicial === null) {
                saldoInicial = Math.abs(val);
                prevRunningSaldo = Math.abs(val);
              } else if (spec.key === 'entradas' && entradas === null) {
                entradas = Math.abs(val);
              } else if (spec.key === 'salidas' && salidas === null) {
                salidas = Math.abs(val);
              } else if (spec.key === 'saldoFinal' && saldoFinal === null) {
                saldoFinal = val;
              }
            }
          }
        }
      }
    }

    // 3. Detectar anclas de tabla: filas con Fecha (x < 90) + 2 montos a la derecha (Valor y Saldo)
    const dateItems = page.items.filter(
      (it) => it.x < 90 && FULL_DATE_EXACT_RX.test(it.str)
    );

    if (dateItems.length === 0) {
      continue;
    }

    interface RowAnchor {
      fecha: string;
      y: number;
      fechaX: number;
      idOperacion: string;
      idX: number;
      valor: number;
      valorRaw: string;
      valorX: number;
      saldo: number | null;
      descParts: PositionedTextItem[];
    }

    const anchors: RowAnchor[] = [];
    const sortedDates = [...dateItems].sort((a, b) => b.y - a.y);

    for (const dItem of sortedDates) {
      const normalizedFecha = normalizeToPlainDate(dItem.str);
      if (!normalizedFecha) continue;

      const sameRowItems = page.items
        .filter((it) => Math.abs(it.y - dItem.y) <= 4)
        .sort((a, b) => a.x - b.x);

      const moneyItems = sameRowItems.filter(
        (it) => it.x > dItem.x + 120 && SINGLE_MONEY_EXACT_RX.test(it.str)
      );
      if (moneyItems.length === 0) continue;

      const valorItem =
        moneyItems.length >= 2
          ? moneyItems[moneyItems.length - 2]
          : moneyItems[moneyItems.length - 1];
      const saldoItem =
        moneyItems.length >= 2 ? moneyItems[moneyItems.length - 1] : null;

      const valorParsed = parseMoneyToken(valorItem.str);
      if (valorParsed === null || Math.abs(valorParsed) === 0) continue;

      const saldoParsed = saldoItem ? parseMoneyToken(saldoItem.str) : null;

      // Buscar ID de operación (8 a 16 dígitos) en la misma fila
      const idItem = sameRowItems.find(
        (it) => it.x > dItem.x + 40 && it.x < valorItem.x && /^\d{8,16}$/.test(it.str)
      );

      if (!detectedDate) {
        detectedDate = normalizedFecha;
      }

      anchors.push({
        fecha: normalizedFecha,
        y: dItem.y,
        fechaX: dItem.x,
        idOperacion: idItem ? idItem.str : '',
        idX: idItem ? idItem.x : valorItem.x - 95,
        valor: valorParsed,
        valorRaw: valorItem.str,
        valorX: valorItem.x,
        saldo: saldoParsed,
        descParts: [],
      });
    }

    if (anchors.length === 0) continue;

    // 4. Asignar cada fragmento de descripción (columna entre Fecha e ID) al ancla más cercana en Y
    const minDescX = Math.min(...anchors.map((a) => a.fechaX)) + 25;
    const maxDescX = Math.min(...anchors.map((a) => a.idX)) - 5;

    // Encontrar límite superior del encabezado de tabla ("Fecha | Descripción | ID | Valor | Saldo")
    const headerItem = page.items.find(
      (it) => /^descripci[oó]n$/i.test(it.str) && it.x >= minDescX - 10
    );
    const maxAllowedY = headerItem ? headerItem.y - 8 : Infinity;

    for (const it of page.items) {
      if (it.x < minDescX || it.x > maxDescX) continue;
      if (it.y > maxAllowedY) continue;
      if (FULL_DATE_EXACT_RX.test(it.str) || SINGLE_MONEY_EXACT_RX.test(it.str)) continue;
      if (/^(fecha|descripci[oó]n|id de la|operaci[oó]n|valor|saldo)$/i.test(it.str)) {
        continue;
      }
      if (/^\d+\/\d+$/.test(it.str)) continue;

      // Buscar ancla más cercana en Y (máximo 20px de distancia vertical)
      let bestAnchor: RowAnchor | null = null;
      let bestDist = Infinity;
      for (const a of anchors) {
        const dist = Math.abs(it.y - a.y);
        if (dist <= 22 && dist < bestDist) {
          bestDist = dist;
          bestAnchor = a;
        }
      }
      if (bestAnchor) {
        bestAnchor.descParts.push(it);
      }
    }

    // 5. Construir movimientos finales de la página en orden cronológico del PDF
    for (let aIdx = 0; aIdx < anchors.length; aIdx++) {
      const anchor = anchors[aIdx];
      const descripcion = anchor.descParts
        .sort((a, b) => {
          if (Math.abs(a.y - b.y) > 3) return b.y - a.y;
          return a.x - b.x;
        })
        .map((p) => p.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const absAmount = round2(Math.abs(anchor.valor));
      const hasExplicitMinus =
        anchor.valorRaw.includes('-') || anchor.valorRaw.includes('(');
      const hasExplicitPlus = anchor.valorRaw.includes('+');

      let tipo: 'salida' | 'entrada';
      if (hasExplicitMinus || anchor.valor < 0) {
        tipo = 'salida';
      } else if (hasExplicitPlus) {
        tipo = 'entrada';
      } else if (prevRunningSaldo !== null && anchor.saldo !== null) {
        const diffOut = Math.abs(round2(prevRunningSaldo - absAmount) - anchor.saldo);
        const diffIn = Math.abs(round2(prevRunningSaldo + absAmount) - anchor.saldo);
        if (diffOut < 0.05 && diffIn > 0.05) {
          tipo = 'salida';
        } else if (diffIn < 0.05 && diffOut > 0.05) {
          tipo = 'entrada';
        } else {
          const descLower = descripcion.toLowerCase();
          const hasOut = OUTFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
          const hasIn = INFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
          tipo = hasOut && !hasIn ? 'salida' : 'entrada';
        }
      } else {
        const descLower = descripcion.toLowerCase();
        const hasOut = OUTFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
        const hasIn = INFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
        tipo = hasOut && !hasIn ? 'salida' : 'entrada';
      }

      if (anchor.saldo !== null) {
        prevRunningSaldo = anchor.saldo;
      }

      movimientos.push({
        id: `mp-p${page.pageNumber}-${aIdx}-${Date.now().toString(36)}`,
        fecha: anchor.fecha,
        descripcion: descripcion || 'Movimiento Mercado Pago',
        referencia: anchor.idOperacion,
        tipo,
        monto: absAmount,
        pagina: page.pageNumber,
      });
    }
  }

  if (movimientos.length === 0 && saldoInicial === null && saldoFinal === null) {
    return null;
  }

  const sumEntradas = round2(
    movimientos.filter((m) => m.tipo === 'entrada').reduce((a, b) => a + b.monto, 0)
  );
  const sumSalidas = round2(
    movimientos.filter((m) => m.tipo === 'salida').reduce((a, b) => a + b.monto, 0)
  );

  const finalSaldoInicial = saldoInicial ?? 0;
  const finalEntradas = entradas ?? sumEntradas;
  const finalSalidas = salidas ?? sumSalidas;
  const finalSaldoFinal =
    saldoFinal ?? round2(finalSaldoInicial + finalEntradas - finalSalidas);

  const warnings: string[] = [];
  if (Math.abs(sumEntradas - finalEntradas) > 0.05) {
    warnings.push(
      `La suma de entradas detectadas ($ ${sumEntradas.toFixed(2)}) difiere del resumen ($ ${finalEntradas.toFixed(2)}).`
    );
  }
  if (Math.abs(sumSalidas - finalSalidas) > 0.05) {
    warnings.push(
      `La suma de salidas detectadas ($ ${sumSalidas.toFixed(2)}) difiere del resumen ($ ${finalSalidas.toFixed(2)}).`
    );
  }

  return {
    fecha: detectedDate ?? getTodayPlainDate(),
    archivoNombre,
    totalPages,
    pagesExtracted,
    saldoInicial: round2(finalSaldoInicial),
    entradas: round2(finalEntradas),
    salidas: round2(finalSalidas),
    saldoFinal: round2(finalSaldoFinal),
    movimientos,
    rawTextPreview: allLinesFlat.join('\n'),
    warnings,
  };
}

/* ========================================================================== */
/* FALLBACK BASADO EN TEXTO PLANO (para pegado de texto o PDFs atípicos)      */
/* ========================================================================== */

const HEADER_OR_NOISE_PATTERNS = [
  /^resumen de cuenta/i,
  /^resumen de movimientos/i,
  /^mercado pago\s*([-–|].*)?$/i,
  /^cvu\b/i,
  /^cbu\b/i,
  /^cuit\b/i,
  /^p[aá]gina\s+\d+/i,
  /^p[aá]g\.?\s*\d+/i,
  /^\d+\s*(?:de|\/)\s*\d+$/i,
  /^fecha\s+descripci[oó]n/i,
  /^fecha\s+detalle/i,
  /^detalle de movimientos/i,
  /^movimientos del per[ií]odo/i,
  /^per[ií]odo[:\s]/i,
  /^fecha de generaci[oó]n/i,
];

type SummaryKey = 'saldoInicial' | 'entradas' | 'salidas' | 'saldoFinal';

const SUMMARY_LABEL_PATTERNS: { key: SummaryKey; rx: RegExp }[] = [
  { key: 'saldoInicial', rx: /\b(?:saldo inicial|dinero inicial)\b/i },
  {
    key: 'entradas',
    rx: /\b(?:total entradas|total ingresos|dinero ingresado|entradas|ingresos(?!\s+brutos))\b/i,
  },
  {
    key: 'salidas',
    rx: /\b(?:total salidas|total egresos|dinero retirado|salidas|egresos)\b/i,
  },
  { key: 'saldoFinal', rx: /\b(?:saldo final|saldo al cierre|saldo disponible)\b/i },
];

function extractSummaryFieldsInLine(line: string): Partial<Record<SummaryKey, number>> {
  const found: Partial<Record<SummaryKey, number>> = {};
  if (line.toLowerCase().includes('ingresos brutos')) return found;

  const matches: { key: SummaryKey; index: number; end: number }[] = [];
  for (const { key, rx } of SUMMARY_LABEL_PATTERNS) {
    const m = rx.exec(line);
    if (m && m.index !== undefined) {
      matches.push({ key, index: m.index, end: m.index + m[0].length });
    }
  }
  if (matches.length === 0) return found;

  matches.sort((a, b) => a.index - b.index);

  for (let i = 0; i < matches.length; i++) {
    const curr = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].index : line.length;
    const segment = line.slice(curr.end, nextStart);
    const moneyInSegment = segment.match(MONEY_REGEX);
    if (moneyInSegment && moneyInSegment.length > 0) {
      const val = parseMoneyToken(moneyInSegment[0]);
      if (val !== null) {
        found[curr.key] = curr.key === 'saldoFinal' ? val : Math.abs(val);
      }
    }
  }

  return found;
}

function detectSummaryLabelOrder(line: string): SummaryKey[] {
  if (line.toLowerCase().includes('ingresos brutos')) return [];
  const matches: { key: SummaryKey; index: number }[] = [];
  for (const { key, rx } of SUMMARY_LABEL_PATTERNS) {
    const m = rx.exec(line);
    if (m && m.index !== undefined) {
      matches.push({ key, index: m.index });
    }
  }
  matches.sort((a, b) => a.index - b.index);
  return matches.map((m) => m.key);
}

function isPureSummaryLine(line: string): boolean {
  const lower = line.toLowerCase();
  if (lower.includes('ingresos brutos')) return false;
  const labels = detectSummaryLabelOrder(line);
  if (labels.length === 0) return false;
  let stripped = line;
  for (const { rx } of SUMMARY_LABEL_PATTERNS) {
    stripped = stripped.replace(new RegExp(rx.source, 'gi'), '');
  }
  stripped = stripped.replace(MONEY_REGEX, '').replace(/[:\-–|/\s]/g, '');
  return stripped.length < 6;
}

export function parseMercadoPagoPages(
  pages: PdfPageText[],
  archivoNombre: string,
  totalPages: number = pages.length
): ParsedPdfPreview {
  const warnings: string[] = [];
  let detectedDate: string | null = null;
  let lastSeenDate: string | null = null;

  let saldoInicial: number | null = null;
  let entradas: number | null = null;
  let salidas: number | null = null;
  let saldoFinal: number | null = null;
  let pendingSummaryKeys: SummaryKey[] = [];

  const movimientos: MpMovement[] = [];
  const allLinesFlat: string[] = [];
  let prevRunningSaldo: number | null = null;

  for (const page of pages) {
    if (isUsdHoldingsPage(page.lines)) continue;

    let pendingLines: string[] = [];
    let pendingDate: string | null = null;

    for (let idx = 0; idx < page.lines.length; idx++) {
      const line = page.lines[idx].replace(/[\u2212\u2013\u2014]/g, '-');
      allLinesFlat.push(`[Pág ${page.pageNumber}] ${line}`);

      if (!detectedDate && !line.toLowerCase().includes('fecha de generación')) {
        const spDate = parseSpanishPeriodDate(line);
        if (spDate) detectedDate = spDate;
      }

      const fullDateMatch = FULL_DATE_REGEX.exec(line);
      if (fullDateMatch && !line.toLowerCase().includes('fecha de generación')) {
        const normalized = normalizeToPlainDate(fullDateMatch[1]);
        if (normalized) {
          if (!detectedDate) detectedDate = normalized;
          lastSeenDate = normalized;
        }
      }

      if (pendingSummaryKeys.length > 0) {
        const vals = [...line.matchAll(MONEY_REGEX)]
          .map((m) => parseMoneyToken(m[0]))
          .filter((v): v is number => v !== null);
        if (vals.length >= pendingSummaryKeys.length && !FULL_DATE_REGEX.test(line)) {
          pendingSummaryKeys.forEach((key, kIdx) => {
            const v = vals[kIdx];
            if (key === 'saldoInicial' && saldoInicial === null) {
              saldoInicial = Math.abs(v);
              prevRunningSaldo = Math.abs(v);
            } else if (key === 'entradas' && entradas === null) {
              entradas = Math.abs(v);
            } else if (key === 'salidas' && salidas === null) {
              salidas = Math.abs(v);
            } else if (key === 'saldoFinal' && saldoFinal === null) {
              saldoFinal = v;
            }
          });
          pendingSummaryKeys = [];
          pendingLines = [];
          continue;
        }
        pendingSummaryKeys = [];
      }

      if (isPureSummaryLine(line)) {
        const inlineSummary = extractSummaryFieldsInLine(line);
        const extractedKeys = Object.keys(inlineSummary) as SummaryKey[];

        if (extractedKeys.length > 0) {
          if (inlineSummary.saldoInicial !== undefined && saldoInicial === null) {
            saldoInicial = inlineSummary.saldoInicial;
            prevRunningSaldo = inlineSummary.saldoInicial;
          }
          if (inlineSummary.entradas !== undefined && entradas === null) {
            entradas = inlineSummary.entradas;
          }
          if (inlineSummary.salidas !== undefined && salidas === null) {
            salidas = inlineSummary.salidas;
          }
          if (inlineSummary.saldoFinal !== undefined && saldoFinal === null) {
            saldoFinal = inlineSummary.saldoFinal;
          }
          pendingLines = [];
          continue;
        }

        const labelOrder = detectSummaryLabelOrder(line);
        if (labelOrder.length > 0) {
          pendingSummaryKeys = labelOrder;
          pendingLines = [];
          continue;
        }
      }

      if (HEADER_OR_NOISE_PATTERNS.some((rx) => rx.test(line))) {
        pendingLines = [];
        continue;
      }

      const moneyMatches = [...line.matchAll(MONEY_REGEX)];
      if (moneyMatches.length === 0) {
        if (fullDateMatch) {
          pendingDate = normalizeToPlainDate(fullDateMatch[1]);
        }
        if (line.length <= 120) {
          pendingLines.push(line);
          if (pendingLines.length > 2) {
            pendingLines.shift();
          }
        }
        continue;
      }

      const combinedSource =
        pendingLines.length > 0 ? `${pendingLines.join(' ')} ${line}` : line;
      pendingLines = [];

      const hasRunningSaldoCol = moneyMatches.length >= 2;
      const valorMatch = hasRunningSaldoCol
        ? moneyMatches[moneyMatches.length - 2]
        : moneyMatches[moneyMatches.length - 1];
      const runningSaldoMatch = hasRunningSaldoCol
        ? moneyMatches[moneyMatches.length - 1]
        : null;

      const rawAmountStr = valorMatch[0];
      const parsedAmount = parseMoneyToken(rawAmountStr);
      if (parsedAmount === null || Math.abs(parsedAmount) === 0) continue;

      const currRunningSaldo = runningSaldoMatch
        ? parseMoneyToken(runningSaldoMatch[0])
        : null;

      const movFullDate = FULL_DATE_REGEX.exec(combinedSource);
      let movFecha =
        (movFullDate && normalizeToPlainDate(movFullDate[1])) ||
        pendingDate ||
        lastSeenDate ||
        detectedDate ||
        getTodayPlainDate();
      pendingDate = null;

      if (!movFullDate) {
        const shortMatch = SHORT_DATE_REGEX.exec(combinedSource);
        if (shortMatch) {
          const baseYear = (detectedDate || getTodayPlainDate()).slice(0, 4);
          movFecha = `${baseYear}-${shortMatch[2]}-${shortMatch[1]}`;
        }
      }

      let descripcion = combinedSource;
      if (movFullDate) {
        descripcion = descripcion.replace(movFullDate[0], '');
      }
      descripcion = descripcion.replace(SHORT_DATE_REGEX, '');
      for (const m of moneyMatches) {
        descripcion = descripcion.replace(m[0], '');
      }

      let referencia = '';
      const refMatch = /\b\d{8,16}\b/.exec(descripcion);
      if (refMatch) {
        referencia = refMatch[0];
        descripcion = descripcion.replace(refMatch[0], '');
      }

      descripcion = descripcion
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-–:|]+|[\s\-–:|]+$/g, '')
        .trim();

      if (!descripcion || descripcion.length < 2) continue;

      const absAmount = round2(Math.abs(parsedAmount));
      const hasExplicitMinus = rawAmountStr.includes('-') || rawAmountStr.includes('(');
      const hasExplicitPlus = rawAmountStr.includes('+');

      let tipo: 'salida' | 'entrada';
      if (hasExplicitMinus || parsedAmount < 0) {
        tipo = 'salida';
      } else if (hasExplicitPlus) {
        tipo = 'entrada';
      } else if (prevRunningSaldo !== null && currRunningSaldo !== null) {
        const diffOut = Math.abs(round2(prevRunningSaldo - absAmount) - currRunningSaldo);
        const diffIn = Math.abs(round2(prevRunningSaldo + absAmount) - currRunningSaldo);
        if (diffOut < 0.05 && diffIn > 0.05) {
          tipo = 'salida';
        } else if (diffIn < 0.05 && diffOut > 0.05) {
          tipo = 'entrada';
        } else {
          const descLower = descripcion.toLowerCase();
          const hasOut = OUTFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
          const hasIn = INFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
          tipo = hasOut && !hasIn ? 'salida' : 'entrada';
        }
      } else {
        const descLower = descripcion.toLowerCase();
        const hasOut = OUTFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
        const hasIn = INFLOW_KEYWORDS.some((kw) => descLower.includes(kw));
        tipo = hasOut && !hasIn ? 'salida' : 'entrada';
      }

      if (currRunningSaldo !== null) {
        prevRunningSaldo = currRunningSaldo;
      }

      movimientos.push({
        id: `mp-p${page.pageNumber}-${idx}-${Date.now().toString(36)}`,
        fecha: movFecha,
        descripcion,
        referencia,
        tipo,
        monto: absAmount,
        pagina: page.pageNumber,
      });
    }
  }

  const sumEntradas = round2(
    movimientos.filter((m) => m.tipo === 'entrada').reduce((a, b) => a + b.monto, 0)
  );
  const sumSalidas = round2(
    movimientos.filter((m) => m.tipo === 'salida').reduce((a, b) => a + b.monto, 0)
  );

  const finalEntradas = entradas ?? sumEntradas;
  const finalSalidas = salidas ?? sumSalidas;
  const finalSaldoInicial = saldoInicial ?? 0;
  const finalSaldoFinal =
    saldoFinal ?? round2(finalSaldoInicial + finalEntradas - finalSalidas);

  if (movimientos.length === 0) {
    warnings.push(
      'No se detectaron líneas de movimientos individuales con el formato estándar de Mercado Pago.'
    );
  }
  if (saldoInicial === null) {
    warnings.push(
      'No se encontró la línea explícita de "Saldo inicial" en el PDF (se asumió $ 0,00).'
    );
  }

  return {
    fecha: detectedDate ?? getTodayPlainDate(),
    archivoNombre,
    totalPages,
    pagesExtracted: pages,
    saldoInicial: round2(finalSaldoInicial),
    entradas: round2(finalEntradas),
    salidas: round2(finalSalidas),
    saldoFinal: round2(finalSaldoFinal),
    movimientos,
    rawTextPreview: allLinesFlat.join('\n'),
    warnings,
  };
}

export function parseMercadoPagoText(
  lines: string[],
  archivoNombre: string
): ParsedPdfPreview {
  return parseMercadoPagoPages([{ pageNumber: 1, lines }], archivoNombre, 1);
}

export async function parseMercadoPagoPdf(file: File): Promise<ParsedPdfPreview> {
  const { totalPages, pages } = await extractPagesWithItemsFromPdf(file);
  const spatialResult = tryParseMercadoPagoSpatialPages(pages, file.name, totalPages);
  if (spatialResult && spatialResult.movimientos.length > 0) {
    return spatialResult;
  }
  return parseMercadoPagoPages(
    pages.map((p) => ({ pageNumber: p.pageNumber, lines: p.lines })),
    file.name,
    totalPages
  );
}

/**
 * Texto de ejemplo realista basado en un resumen diario de Mercado Pago.
 */
export function getSampleMercadoPagoLines(fechaTexto: string): string[] {
  const [y, m, d] = fechaTexto.split('-');
  const fechaLatam = d && m && y ? `${d}-${m}-${y}` : '26-11-2026';
  return [
    'RESUMEN DE CUENTA EN PESOS',
    `Periodo: Del ${d || '26'} al ${d || '26'} de noviembre de ${y || '2026'}`,
    'Saldo inicial: $ 84.500,00   Entradas: $ 196.400,00   Salidas: $ -63.250,00   Saldo final: $ 217.650,00',
    'Fecha Descripción ID de la operación Valor Saldo',
    `${fechaLatam} Cobro con QR - Caja 1 9482710031 $ 68.900,00 $ 153.400,00`,
    `${fechaLatam} Cobro Point Tarjeta Débito 9482714582 $ 82.500,00 $ 235.900,00`,
    `${fechaLatam} Transferencia enviada Distribuidora Norte 9482721904 $ -41.500,00 $ 194.400,00`,
    `${fechaLatam} Transferencia enviada Alquiler Local 9482738810 $ -18.000,00 $ 176.400,00`,
    `${fechaLatam} Pago Claro 9482738819 $ -3.750,00 $ 172.650,00`,
    `${fechaLatam} Transferencia recibida Cliente Mostrador 9482751120 $ 45.000,00 $ 217.650,00`,
  ];
}
