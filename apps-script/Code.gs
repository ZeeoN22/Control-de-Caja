/**
 * ============================================================================
 * Control Caja — Movimientos Internos
 * Backend Google Apps Script (Code.gs) + Google Sheets + Google Drive
 * ============================================================================
 * Pestañas de la planilla Control_Movimientos_Internos:
 *   1. Control_Diario      -> Estado operativo de la jornada + gastos efectivo
 *   2. Importacion_PDF_MP  -> Registro de importaciones PDF de Mercado Pago
 *   3. Historial_Cierres   -> Archivo inmutable de cierres diarios
 *
 * Compatible con:
 *   - WebApp embebida (HtmlService Index.html + wrapper PWA en iframe ALLOWALL)
 *   - API JSON opcional (doGet ?action=ping|getState y doPost) para enlace externo
 * ============================================================================
 */

var TZ = 'America/Argentina/Buenos_Aires';
var SHEET_DIARIO = 'Control_Diario';
var SHEET_MP = 'Importacion_PDF_MP';
var SHEET_HISTORIAL = 'Historial_Cierres';
var BACKUP_FOLDER_NAME = 'Control_Movimientos_Internos_Respaldos';

// Cache de lecturas dentro de la misma ejecución (se invalida en toda escritura)
var _R = {};

function _clearCache() {
  _R = {};
}

/* ============================================================================
 * HELPERS SEGUROS DE FECHA, HORA, MONEDA Y LECTURA (GMT-3)
 * ========================================================================== */

function todayStr() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function nowTs() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
}

function nowHHMM() {
  return Utilities.formatDate(new Date(), TZ, 'HH:mm');
}

function round2(n) {
  var v = Number(n);
  if (!isFinite(v)) return 0;
  return Math.round((v + 0.0000001) * 100) / 100;
}

function money(val) {
  if (typeof val === 'number') {
    return isFinite(val) ? round2(val) : 0;
  }
  var clean = String(val === null || val === undefined ? '' : val)
    .replace(/[^\d.,-]/g, '')
    .trim();
  if (!clean) return 0;
  var normalized = clean;
  if (clean.indexOf(',') !== -1 && clean.indexOf('.') !== -1) {
    if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
      normalized = clean.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = clean.replace(/,/g, '');
    }
  } else if (clean.indexOf(',') !== -1) {
    normalized = clean.replace(',', '.');
  }
  var parsed = Number(normalized);
  return isFinite(parsed) ? round2(parsed) : 0;
}

function fstr(raw) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return Utilities.formatDate(raw, TZ, 'yyyy-MM-dd');
  }
  var s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var isoSlash = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(s);
  if (isoSlash) return isoSlash[1] + '-' + isoSlash[2] + '-' + isoSlash[3];
  var latam = /^(\d{2})[-\/](\d{2})[-\/](\d{4})$/.exec(s);
  if (latam) return latam[3] + '-' + latam[2] + '-' + latam[1];
  return todayStr();
}

function hhmm(raw) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return Utilities.formatDate(raw, TZ, 'HH:mm');
  }
  var s = String(raw === null || raw === undefined ? '' : raw).trim();
  var m = /^(\d{1,2}):(\d{2})/.exec(s);
  if (m) {
    var h = ('0' + m[1]).slice(-2);
    return h + ':' + m[2];
  }
  return s;
}

function getSS() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) return ss;
  var props = PropertiesService.getScriptProperties();
  var savedId = props.getProperty('SPREADSHEET_ID');
  if (savedId) {
    try {
      return SpreadsheetApp.openById(savedId);
    } catch (e) {
      // Si fue eliminada, se crea o busca una nueva abajo
    }
  }
  var files = DriveApp.getFilesByName('Control_Movimientos_Internos');
  while (files.hasNext()) {
    var f = files.next();
    if (!f.isTrashed() && f.getMimeType() === MimeType.GOOGLE_SHEETS) {
      props.setProperty('SPREADSHEET_ID', f.getId());
      return SpreadsheetApp.openById(f.getId());
    }
  }
  var created = SpreadsheetApp.create('Control_Movimientos_Internos');
  props.setProperty('SPREADSHEET_ID', created.getId());
  return created;
}

function rawRows(sheetName) {
  var key = 'raw_' + sheetName;
  if (_R[key]) return _R[key];
  var sh = getSS().getSheetByName(sheetName);
  if (!sh || sh.getLastRow() === 0) {
    _R[key] = [];
    return _R[key];
  }
  var vals = sh.getDataRange().getDisplayValues();
  _R[key] = vals;
  return vals;
}

function putTextCell(sh, a1, value) {
  var rng = sh.getRange(a1);
  rng.setNumberFormat('@');
  rng.setValue(String(value === null || value === undefined ? '' : value));
}

function putNumberCell(sh, a1, value) {
  var rng = sh.getRange(a1);
  rng.setNumberFormat('#,##0.00');
  if (value === null || value === undefined || value === '') {
    rng.clearContent();
  } else {
    rng.setValue(round2(value));
  }
}

/* ============================================================================
 * AUTO-REPARACIÓN NO DESTRUCTIVA DE PESTAÑAS Y FÓRMULAS
 * ========================================================================== */

function usesSemicolonLocale(locale) {
  var loc = String(locale || '').trim();
  if (!loc) return false;
  var dotLocales = /^(en|ja|ko|zh|hi|th|fil|ms|es_MX|es_US|es_GT|es_HN|es_NI|es_PA|es_PR|es_SV|es_DO)\b/i;
  return !dotLocales.test(loc);
}

function applyDailyFormulas(sh, sep) {
  sh.getRange('B6').setFormula('=ROUND(IFERROR(SUM(F5:F104)' + sep + ' 0)' + sep + ' 2)');
  sh.getRange('B7').setFormula('=ROUND(B4+B5-B6' + sep + ' 2)');
  sh.getRange('B9').setFormula('=IF(ISBLANK(B8)' + sep + ' 0' + sep + ' ROUND(B8-B7' + sep + ' 2))');
  sh.getRange('B10').setFormula(
    '=IF(ISBLANK(B8)' + sep + ' "Pendiente"' + sep + ' IF(ABS(B9)*100<1' + sep + ' "Cuadrado OK"' + sep + ' IF(B9<0' + sep + ' "Faltante"' + sep + ' "Sobrante")))'
  );
  sh.getRange('B17').setFormula('=ROUND(IF(ISBLANK(B8)' + sep + ' B7' + sep + ' B8) + B15' + sep + ' 2)');
  sh.getRange('B6:B7').setNumberFormat('#,##0.00');
  sh.getRange('B9').setNumberFormat('#,##0.00');
  sh.getRange('B10').setNumberFormat('@');
  sh.getRange('B17').setNumberFormat('#,##0.00');
}

function ensureDailyFormulas(sh, ss) {
  var primarySep = usesSemicolonLocale(ss.getSpreadsheetLocale()) ? ';' : ',';
  applyDailyFormulas(sh, primarySep);
  SpreadsheetApp.flush();
  var check = String(sh.getRange('B6').getDisplayValue() || '');
  if (check.indexOf('#ERROR') !== -1) {
    var fallbackSep = primarySep === ';' ? ',' : ';';
    applyDailyFormulas(sh, fallbackSep);
    SpreadsheetApp.flush();
  }
}

function ensureDiarioSheet(ss) {
  var sh = ss.getSheetByName(SHEET_DIARIO);
  if (!sh) {
    var sheets = ss.getSheets();
    if (sheets.length === 1 && sheets[0].getLastRow() === 0 && sheets[0].getName() !== SHEET_MP && sheets[0].getName() !== SHEET_HISTORIAL) {
      sh = sheets[0];
      sh.setName(SHEET_DIARIO);
    } else {
      sh = ss.insertSheet(SHEET_DIARIO);
    }
  }
  var labelB2 = String(sh.getRange('A2').getDisplayValue() || '').trim();
  if (!labelB2) {
    var rowsAB = [
      ['Control_Diario — Movimientos Internos', ''],
      ['Fecha Jornada (YYYY-MM-DD)', todayStr()],
      ['CANAL EFECTIVO', 'Monto ($)'],
      ['Efectivo Inicial', 0],
      ['Ventas en Efectivo', 0],
      ['Total Gastos en Efectivo', ''],
      ['Cierre Teórico Efectivo', ''],
      ['Dinero Real / Arqueo Físico', ''],
      ['Desvío Efectivo', ''],
      ['Estado Arqueo', ''],
      ['CANAL MERCADO PAGO (PDF)', 'Monto ($)'],
      ['MP Saldo Inicial', 0],
      ['MP Entradas / Ventas', 0],
      ['MP Salidas / Egresos', 0],
      ['MP Saldo Final', 0],
      ['Archivo PDF MP', ''],
      ['Total Caja Consolidada', ''],
      ['Última Actualización', nowTs()],
      ['Importado MP En', ''],
      ['ID Importación MP', '']
    ];
    sh.getRange('B2').setNumberFormat('@');
    sh.getRange('B10').setNumberFormat('@');
    sh.getRange('B16').setNumberFormat('@');
    sh.getRange('B18:B20').setNumberFormat('@');
    sh.getRange('A1:B20').setValues(rowsAB);
    sh.getRange('A1:B1').setFontWeight('bold');
    sh.getRange('A3:B3').setBackground('#f1f5f9').setFontWeight('bold');
    sh.getRange('A11:B11').setBackground('#f1f5f9').setFontWeight('bold');
    sh.getRange('B4:B9').setNumberFormat('#,##0.00');
    sh.getRange('B12:B15').setNumberFormat('#,##0.00');
    sh.getRange('B17').setNumberFormat('#,##0.00');

    sh.getRange('D3:G4').setValues([
      ['DETALLE GASTOS EN EFECTIVO', '', '', ''],
      ['Comercio', 'Concepto', 'Monto', 'Hora']
    ]);
    sh.getRange('D3').setFontWeight('bold');
    sh.getRange('D4:G4').setBackground('#f1f5f9').setFontWeight('bold');
    sh.getRange('F5:F104').setNumberFormat('#,##0.00');
    sh.getRange('G5:G104').setNumberFormat('@');

    sh.setColumnWidth(1, 245);
    sh.setColumnWidth(2, 150);
    sh.setColumnWidth(4, 175);
    sh.setColumnWidth(5, 175);
    sh.setColumnWidth(6, 120);
    sh.setColumnWidth(7, 95);

    ensureDailyFormulas(sh, ss);
    _clearCache();
  }
  return sh;
}

function ensureMpSheet(ss) {
  var sh = ss.getSheetByName(SHEET_MP);
  if (!sh) {
    sh = ss.insertSheet(SHEET_MP);
  }
  var firstHeader = String(sh.getRange('A1').getDisplayValue() || '').trim();
  if (!firstHeader) {
    var headers = [[
      'ID_Importacion',
      'Fecha_Jornada',
      'Archivo_PDF',
      'MP_Saldo_Inicial',
      'MP_Entradas',
      'MP_Salidas',
      'MP_Saldo_Final',
      'Tipo_Movimiento',
      'Fecha_Mov',
      'Descripcion',
      'Referencia',
      'Monto_Movimiento',
      'Importado_En'
    ]];
    sh.getRange(1, 1, 1, 13).setValues(headers).setBackground('#f1f5f9').setFontWeight('bold');
    sh.setFrozenRows(1);
    _clearCache();
  }
  return sh;
}

function ensureHistorialSheet(ss) {
  var sh = ss.getSheetByName(SHEET_HISTORIAL);
  if (!sh) {
    sh = ss.insertSheet(SHEET_HISTORIAL);
  }
  var firstHeader = String(sh.getRange('A1').getDisplayValue() || '').trim();
  if (!firstHeader) {
    var headers = [[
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
      'Cant_Gastos_Ef',
      'Archivo_PDF_MP',
      'Cerrado_En'
    ]];
    sh.getRange(1, 1, 1, 17).setValues(headers).setBackground('#f1f5f9').setFontWeight('bold');
    sh.setFrozenRows(1);
    _clearCache();
  }
  return sh;
}

function ensureAllSheets() {
  var ss = getSS();
  ensureDiarioSheet(ss);
  ensureMpSheet(ss);
  ensureHistorialSheet(ss);
  return ss;
}

/**
 * Ejecutar una vez desde el editor de Apps Script para inicializar las 3 pestañas
 * sin sobrescribir datos existentes.
 */
function setup() {
  var ss = ensureAllSheets();
  ensureBackupFolder();
  return {
    ok: true,
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    sheets: [SHEET_DIARIO, SHEET_MP, SHEET_HISTORIAL]
  };
}

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Control Caja')
      .addItem('Inicializar / Verificar Pestañas', 'setup')
      .addToUi();
  } catch (e) {
    // No disponible en ejecuciones headless
  }
}

/* ============================================================================
 * LECTURA CONSOLIDADA DEL ESTADO
 * ========================================================================== */

function calculateTreasuryBackend(daily) {
  var totalGastos = 0;
  var list = daily.gastosEfectivo || [];
  for (var i = 0; i < list.length; i++) {
    totalGastos = round2(totalGastos + money(list[i].monto));
  }
  var cierreTeorico = round2(money(daily.efectivoInicial) + money(daily.ventasEfectivo) - totalGastos);
  var realVal = (daily.efectivoReal === null || daily.efectivoReal === undefined || daily.efectivoReal === '')
    ? null
    : money(daily.efectivoReal);
  var desvio = 0;
  var estado = 'Pendiente';
  if (realVal !== null) {
    desvio = round2(realVal - cierreTeorico);
    if (Math.abs(desvio) < 0.01) {
      desvio = 0;
      estado = 'Cuadrado OK';
    } else if (desvio < 0) {
      estado = 'Faltante';
    } else {
      estado = 'Sobrante';
    }
  }
  var efectivoDisponible = realVal !== null ? realVal : cierreTeorico;
  var mpFinal = daily.mp ? money(daily.mp.saldoFinal) : 0;
  var totalConsolidado = round2(efectivoDisponible + mpFinal);
  return {
    totalGastos: totalGastos,
    cierreTeorico: cierreTeorico,
    desvio: desvio,
    estado: estado,
    efectivoDisponible: efectivoDisponible,
    totalConsolidado: totalConsolidado
  };
}

function readFullStateInternal() {
  var ss = ensureAllSheets();
  var diarioRows = rawRows(SHEET_DIARIO);
  var mpRows = rawRows(SHEET_MP);
  var histRows = rawRows(SHEET_HISTORIAL);

  function cellB(row1) {
    if (!diarioRows || diarioRows.length < row1) return '';
    var r = diarioRows[row1 - 1];
    return r && r.length > 1 ? String(r[1] || '').trim() : '';
  }

  var fecha = fstr(cellB(2));
  var efectivoInicial = money(cellB(4));
  var ventasEfectivo = money(cellB(5));
  var realRaw = cellB(8);
  var efectivoReal = realRaw === '' ? null : money(realRaw);

  var mpSaldoInicial = money(cellB(12));
  var mpEntradas = money(cellB(13));
  var mpSalidas = money(cellB(14));
  var mpSaldoFinal = money(cellB(15));
  var archivoPdf = cellB(16);
  var ultimaActualizacion = cellB(18);
  var importadoEn = cellB(19);
  var savedImportId = cellB(20);

  var gastosEfectivo = [];
  var maxGastoRow = Math.min(diarioRows.length, 104);
  for (var i = 4; i < maxGastoRow; i++) {
    var row = diarioRows[i] || [];
    var comercio = String(row[3] || '').trim();
    var concepto = String(row[4] || '').trim();
    var monto = money(row[5]);
    var hora = hhmm(row[6]);
    if (comercio !== '' || monto > 0) {
      gastosEfectivo.push({
        id: 'ef-' + (i - 3),
        comercio: comercio || 'Gasto sin nombre',
        concepto: concepto,
        monto: monto,
        hora: hora
      });
    }
  }

  var latestImportId = savedImportId;
  if (!latestImportId && archivoPdf && mpRows.length > 1) {
    for (var r = mpRows.length - 1; r >= 1; r--) {
      if (String(mpRows[r][2] || '').trim() === archivoPdf) {
        latestImportId = String(mpRows[r][0] || '').trim();
        break;
      }
    }
  }

  var movimientosMp = [];
  if (latestImportId && mpRows.length > 1) {
    for (var k = 1; k < mpRows.length; k++) {
      var mRow = mpRows[k];
      if (String(mRow[0] || '').trim() === latestImportId && String(mRow[7] || '').trim() !== 'resumen') {
        movimientosMp.push({
          id: 'mp-row-' + k,
          fecha: fstr(mRow[8] || fecha),
          descripcion: String(mRow[9] || '').trim(),
          referencia: String(mRow[10] || '').trim(),
          tipo: String(mRow[7] || '').trim() === 'salida' ? 'salida' : 'entrada',
          monto: money(mRow[11])
        });
      }
    }
  }

  var history = [];
  if (histRows.length > 1) {
    var startHist = Math.max(1, histRows.length - 120);
    for (var h = histRows.length - 1; h >= startHist; h--) {
      var hRow = histRows[h];
      var cid = String(hRow[0] || '').trim();
      if (!cid) continue;
      var estadoRaw = String(hRow[8] || '').trim();
      var estadoArqueo = estadoRaw === 'Faltante'
        ? 'Faltante'
        : (estadoRaw === 'Sobrante' ? 'Sobrante' : 'Cuadrado OK');
      history.push({
        id: cid,
        fecha: fstr(hRow[1]),
        efectivoInicial: money(hRow[2]),
        ventasEfectivo: money(hRow[3]),
        totalGastosEfectivo: money(hRow[4]),
        cierreTeoricoEfectivo: money(hRow[5]),
        efectivoReal: money(hRow[6]),
        desvioEfectivo: money(hRow[7]),
        estadoArqueo: estadoArqueo,
        mpSaldoInicial: money(hRow[9]),
        mpEntradas: money(hRow[10]),
        mpSalidas: money(hRow[11]),
        mpSaldoFinal: money(hRow[12]),
        totalConsolidado: money(hRow[13]),
        cantidadGastosEfectivo: parseInt(hRow[14], 10) || 0,
        archivoPdfMp: String(hRow[15] || '').trim(),
        cerradoEn: String(hRow[16] || '').trim()
      });
    }
  }

  return {
    daily: {
      fecha: fecha,
      efectivoInicial: efectivoInicial,
      ventasEfectivo: ventasEfectivo,
      gastosEfectivo: gastosEfectivo,
      efectivoReal: efectivoReal,
      mp: {
        fecha: fecha,
        archivoNombre: archivoPdf,
        saldoInicial: mpSaldoInicial,
        entradas: mpEntradas,
        salidas: mpSalidas,
        saldoFinal: mpSaldoFinal,
        movimientos: movimientosMp,
        importadoEn: importadoEn
      },
      ultimaActualizacion: ultimaActualizacion
    },
    history: history,
    source: 'sheets',
    meta: {
      spreadsheetName: ss.getName(),
      spreadsheetUrl: ss.getUrl(),
      backupFolderName: BACKUP_FOLDER_NAME
    }
  };
}

/* ============================================================================
 * ESCRITURAS PROTEGIDAS CON LOCKSERVICE
 * ========================================================================== */

function withScriptLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function writeCashInternal(payload) {
  var ss = ensureAllSheets();
  var sh = ss.getSheetByName(SHEET_DIARIO);
  var safeFecha = fstr(payload.fecha);
  var efIni = money(payload.efectivoInicial);
  var vtasEf = money(payload.ventasEfectivo);
  var efReal = (payload.efectivoReal === null || payload.efectivoReal === undefined || payload.efectivoReal === '')
    ? null
    : money(payload.efectivoReal);
  var gastos = Array.isArray(payload.gastosEfectivo) ? payload.gastosEfectivo : [];

  putTextCell(sh, 'B2', safeFecha);
  putNumberCell(sh, 'B4', efIni);
  putNumberCell(sh, 'B5', vtasEf);
  putNumberCell(sh, 'B8', efReal);
  putTextCell(sh, 'B18', nowTs());

  // Reescribir bloque D5:G104 sin borrar encabezados
  var grid = [];
  var limit = Math.min(gastos.length, 100);
  for (var i = 0; i < 100; i++) {
    if (i < limit) {
      var g = gastos[i] || {};
      grid.push([
        String(g.comercio || '').trim(),
        String(g.concepto || '').trim(),
        money(g.monto),
        hhmm(g.hora || nowHHMM())
      ]);
    } else {
      grid.push(['', '', '', '']);
    }
  }
  sh.getRange('D5:E104').setNumberFormat('@');
  sh.getRange('F5:F104').setNumberFormat('#,##0.00');
  sh.getRange('G5:G104').setNumberFormat('@');
  sh.getRange('D5:G104').setValues(grid);

  ensureDailyFormulas(sh, ss);
  SpreadsheetApp.flush();
  _clearCache();
  return readFullStateInternal();
}

function writeMpImportInternal(payload) {
  var ss = ensureAllSheets();
  var shDiario = ss.getSheetByName(SHEET_DIARIO);
  var shMp = ss.getSheetByName(SHEET_MP);

  var mp = payload.mp || payload || {};
  var safeFecha = fstr(mp.fecha || payload.fecha);
  var archivo = String(mp.archivoNombre || 'resumen_mp.pdf').trim();
  var sIni = money(mp.saldoInicial);
  var ent = money(mp.entradas);
  var sal = money(mp.salidas);
  var sFin = money(mp.saldoFinal);
  var movs = Array.isArray(mp.movimientos) ? mp.movimientos : [];
  var impTs = nowTs();
  var importId = 'IMP-' + safeFecha.replace(/-/g, '') + '-' + String(new Date().getTime()).slice(-4);

  var rowsToAppend = [];
  if (movs.length > 0) {
    for (var i = 0; i < movs.length; i++) {
      var m = movs[i] || {};
      rowsToAppend.push([
        importId,
        safeFecha,
        archivo,
        sIni,
        ent,
        sal,
        sFin,
        m.tipo === 'salida' ? 'salida' : 'entrada',
        fstr(m.fecha || safeFecha),
        String(m.descripcion || 'Movimiento Mercado Pago').trim(),
        String(m.referencia || '').trim(),
        money(m.monto),
        impTs
      ]);
    }
  } else {
    rowsToAppend.push([
      importId,
      safeFecha,
      archivo,
      sIni,
      ent,
      sal,
      sFin,
      'resumen',
      safeFecha,
      'Resumen importado sin detalle',
      '',
      0,
      impTs
    ]);
  }

  var startRow = shMp.getLastRow() + 1;
  var numRows = rowsToAppend.length;
  shMp.getRange(startRow, 1, numRows, 3).setNumberFormat('@');
  shMp.getRange(startRow, 4, numRows, 4).setNumberFormat('#,##0.00');
  shMp.getRange(startRow, 8, numRows, 4).setNumberFormat('@');
  shMp.getRange(startRow, 12, numRows, 1).setNumberFormat('#,##0.00');
  shMp.getRange(startRow, 13, numRows, 1).setNumberFormat('@');
  shMp.getRange(startRow, 1, numRows, 13).setValues(rowsToAppend);

  putNumberCell(shDiario, 'B12', sIni);
  putNumberCell(shDiario, 'B13', ent);
  putNumberCell(shDiario, 'B14', sal);
  putNumberCell(shDiario, 'B15', sFin);
  putTextCell(shDiario, 'B16', archivo);
  putTextCell(shDiario, 'B18', impTs);
  putTextCell(shDiario, 'B19', impTs);
  putTextCell(shDiario, 'B20', importId);

  ensureDailyFormulas(shDiario, ss);
  SpreadsheetApp.flush();
  _clearCache();
  return readFullStateInternal();
}

function writeClosureInternal(payload) {
  var ss = ensureAllSheets();
  var shHist = ss.getSheetByName(SHEET_HISTORIAL);

  // Si vienen los datos completos de diario, primero sincronizamos efectivo
  if (payload && payload.daily) {
    writeCashInternal(payload.daily);
  }
  var current = readFullStateInternal();
  var d = (payload && payload.daily) ? payload.daily : current.daily;
  var safeFecha = fstr((payload && payload.fecha) || d.fecha);

  var calc = calculateTreasuryBackend(d);
  var efectivoReal = (d.efectivoReal !== null && d.efectivoReal !== undefined && d.efectivoReal !== '')
    ? money(d.efectivoReal)
    : calc.cierreTeorico;
  var desvio = round2(efectivoReal - calc.cierreTeorico);
  var estado = Math.abs(desvio) < 0.01
    ? 'Cuadrado OK'
    : (desvio < 0 ? 'Faltante' : 'Sobrante');

  var mpObj = d.mp || current.daily.mp;
  var mpIni = money(payload && payload.mpSaldoInicial !== undefined ? payload.mpSaldoInicial : mpObj.saldoInicial);
  var mpEnt = money(payload && payload.mpEntradas !== undefined ? payload.mpEntradas : mpObj.entradas);
  var mpSal = money(payload && payload.mpSalidas !== undefined ? payload.mpSalidas : mpObj.salidas);
  var mpFin = money(payload && payload.mpSaldoFinal !== undefined ? payload.mpSaldoFinal : mpObj.saldoFinal);
  var archivoPdf = String((payload && payload.archivoPdfMp !== undefined ? payload.archivoPdfMp : mpObj.archivoNombre) || '').trim();
  var cantGastos = (d.gastosEfectivo && d.gastosEfectivo.length) ? d.gastosEfectivo.length : (parseInt(payload && payload.cantidadGastosEfectivo, 10) || 0);

  var totalConsolidado = round2(efectivoReal + mpFin);
  var cerradoEn = nowTs();
  var closureId = 'CIE-' + safeFecha.replace(/-/g, '') + '-' + String(new Date().getTime()).slice(-4);

  var row = [[
    closureId,
    safeFecha,
    money(d.efectivoInicial),
    money(d.ventasEfectivo),
    calc.totalGastos,
    calc.cierreTeorico,
    efectivoReal,
    desvio,
    estado,
    mpIni,
    mpEnt,
    mpSal,
    mpFin,
    totalConsolidado,
    cantGastos,
    archivoPdf,
    cerradoEn
  ]];

  var nextRow = shHist.getLastRow() + 1;
  shHist.getRange(nextRow, 1, 1, 2).setNumberFormat('@');
  shHist.getRange(nextRow, 3, 1, 6).setNumberFormat('#,##0.00');
  shHist.getRange(nextRow, 9, 1, 1).setNumberFormat('@');
  shHist.getRange(nextRow, 10, 1, 5).setNumberFormat('#,##0.00');
  shHist.getRange(nextRow, 15, 1, 1).setNumberFormat('0');
  shHist.getRange(nextRow, 16, 1, 2).setNumberFormat('@');
  shHist.getRange(nextRow, 1, 1, 17).setValues(row);

  SpreadsheetApp.flush();
  _clearCache();
  return readFullStateInternal();
}

function writeNewDayInternal(payload) {
  var ss = ensureAllSheets();
  var sh = ss.getSheetByName(SHEET_DIARIO);

  var safeNewDate = fstr(payload.newDate);
  var carryEf = money(payload.carryEfectivoInicial);
  var carryMp = money(payload.carryMpInicial);

  putTextCell(sh, 'B2', safeNewDate);
  putNumberCell(sh, 'B4', carryEf);
  putNumberCell(sh, 'B5', 0);
  putNumberCell(sh, 'B8', null);

  putNumberCell(sh, 'B12', carryMp);
  putNumberCell(sh, 'B13', 0);
  putNumberCell(sh, 'B14', 0);
  putNumberCell(sh, 'B15', carryMp);
  putTextCell(sh, 'B16', '');
  putTextCell(sh, 'B18', nowTs());
  putTextCell(sh, 'B19', '');
  putTextCell(sh, 'B20', '');

  var emptyGrid = [];
  for (var i = 0; i < 100; i++) {
    emptyGrid.push(['', '', '', '']);
  }
  sh.getRange('D5:G104').setValues(emptyGrid);

  ensureDailyFormulas(sh, ss);
  SpreadsheetApp.flush();
  _clearCache();
  return readFullStateInternal();
}

function writeDeleteClosureInternal(closureId) {
  var targetId = String(closureId || '').trim();
  if (!targetId) throw new Error('ID de cierre inválido.');
  var ss = ensureAllSheets();
  var shHist = ss.getSheetByName(SHEET_HISTORIAL);
  var lastRow = shHist.getLastRow();
  if (lastRow <= 1) {
    throw new Error('No hay cierres cargados en Historial_Cierres.');
  }
  var idCol = shHist.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
  var rowToDelete = -1;
  for (var i = idCol.length - 1; i >= 0; i--) {
    if (String(idCol[i][0] || '').trim() === targetId) {
      rowToDelete = i + 2;
      break;
    }
  }
  if (rowToDelete === -1) {
    throw new Error('No se encontró el cierre ' + targetId + ' en Historial_Cierres.');
  }
  shHist.deleteRow(rowToDelete);
  SpreadsheetApp.flush();
  _clearCache();
  return readFullStateInternal();
}

/* ============================================================================
 * GOOGLE DRIVE: CARPETA DE RESPALDOS Y LECTURA DE PDFS DE MERCADO PAGO
 * ========================================================================== */

function ensureBackupFolder() {
  var folders = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  while (folders.hasNext()) {
    var folder = folders.next();
    if (!folder.isTrashed()) return folder;
  }
  return DriveApp.createFolder(BACKUP_FOLDER_NAME);
}

function apiListDrivePdfs(searchQuery) {
  var q = String(searchQuery || '').trim().toLowerCase();
  var files = DriveApp.getFilesByType(MimeType.PDF);
  var list = [];
  var scanned = 0;
  while (files.hasNext() && list.length < 30 && scanned < 200) {
    var f = files.next();
    scanned++;
    if (f.isTrashed()) continue;
    var name = f.getName();
    if (q && name.toLowerCase().indexOf(q) === -1) continue;
    list.push({
      id: f.getId(),
      name: name,
      size: f.getSize(),
      modifiedTime: Utilities.formatDate(f.getLastUpdated(), TZ, 'yyyy-MM-dd HH:mm'),
      url: f.getUrl()
    });
  }
  list.sort(function(a, b) {
    return a.modifiedTime < b.modifiedTime ? 1 : (a.modifiedTime > b.modifiedTime ? -1 : 0);
  });
  return list;
}

function apiGetDrivePdfBase64(fileId) {
  if (!fileId) throw new Error('ID de archivo inválido.');
  var file = DriveApp.getFileById(String(fileId));
  var blob = file.getBlob();
  return {
    name: file.getName(),
    mimeType: blob.getContentType(),
    base64: Utilities.base64Encode(blob.getBytes())
  };
}

function apiBackupPdfToDrive(fileName, base64Data, fecha) {
  return withScriptLock(function() {
    if (!base64Data) throw new Error('No se recibieron datos del PDF.');
    var folder = ensureBackupFolder();
    var bytes = Utilities.base64Decode(String(base64Data));
    var safeName = String(fileName || ('MP_' + fstr(fecha) + '.pdf')).trim();
    var blob = Utilities.newBlob(bytes, 'application/pdf', safeName);
    var created = folder.createFile(blob);
    created.setDescription('Resumen PDF Mercado Pago (' + fstr(fecha) + ')');
    return {
      ok: true,
      id: created.getId(),
      name: created.getName(),
      url: created.getUrl(),
      folderUrl: folder.getUrl()
    };
  });
}

function apiBackupSnapshotToDrive(kind) {
  return withScriptLock(function() {
    var folder = ensureBackupFolder();
    var state = readFullStateInternal();
    var stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd_HHmm');
    var created;
    if (kind === 'history') {
      var headers = [
        'ID_Cierre', 'Fecha', 'Efectivo_Inicial', 'Ventas_Efectivo',
        'Total_Gastos_Efectivo', 'Cierre_Teorico_Efectivo', 'Dinero_Real_Efectivo',
        'Desvio_Efectivo', 'Estado_Arqueo', 'MP_Saldo_Inicial', 'MP_Entradas',
        'MP_Salidas', 'MP_Saldo_Final', 'Total_Consolidado', 'Archivo_PDF_MP', 'Cerrado_En'
      ];
      var lines = [headers.join(',')];
      for (var i = 0; i < state.history.length; i++) {
        var r = state.history[i];
        lines.push([
          r.id,
          r.fecha,
          round2(r.efectivoInicial).toFixed(2),
          round2(r.ventasEfectivo).toFixed(2),
          round2(r.totalGastosEfectivo).toFixed(2),
          round2(r.cierreTeoricoEfectivo).toFixed(2),
          round2(r.efectivoReal).toFixed(2),
          round2(r.desvioEfectivo).toFixed(2),
          r.estadoArqueo,
          round2(r.mpSaldoInicial).toFixed(2),
          round2(r.mpEntradas).toFixed(2),
          round2(r.mpSalidas).toFixed(2),
          round2(r.mpSaldoFinal).toFixed(2),
          round2(r.totalConsolidado).toFixed(2),
          '"' + String(r.archivoPdfMp || '').replace(/"/g, '""') + '"',
          r.cerradoEn
        ].join(','));
      }
      var csvBlob = Utilities.newBlob(lines.join('\n'), 'text/csv', 'Historial_Cierres_' + stamp + '.csv');
      created = folder.createFile(csvBlob);
    } else {
      var jsonStr = JSON.stringify(state.daily, null, 2);
      var jsonBlob = Utilities.newBlob(jsonStr, 'application/json', 'Control_Diario_' + state.daily.fecha + '_' + stamp + '.json');
      created = folder.createFile(jsonBlob);
    }
    return {
      ok: true,
      name: created.getName(),
      url: created.getUrl(),
      folderUrl: folder.getUrl()
    };
  });
}

/* ============================================================================
 * ENDPOINTS RPC PARA google.script.run (Index.html)
 * ========================================================================== */

function apiGetState() {
  _clearCache();
  var state = readFullStateInternal();
  try {
    state.meta.backupFolderUrl = ensureBackupFolder().getUrl();
  } catch (e) {
    state.meta.backupFolderUrl = '';
  }
  return state;
}

function apiSaveCash(payload) {
  return withScriptLock(function() {
    return writeCashInternal(payload || {});
  });
}

function apiSaveMpImport(payload) {
  return withScriptLock(function() {
    return writeMpImportInternal(payload || {});
  });
}

function apiSaveClosure(payload) {
  return withScriptLock(function() {
    return writeClosureInternal(payload || {});
  });
}

function apiStartNewDay(payload) {
  return withScriptLock(function() {
    return writeNewDayInternal(payload || {});
  });
}

function apiDeleteClosure(closureId) {
  return withScriptLock(function() {
    return writeDeleteClosureInternal(closureId);
  });
}

/* ============================================================================
 * WEB APP ENTRYPOINTS (HtmlService + API JSON compatible con Netlify)
 * ========================================================================== */

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action).trim() : '';

  // Modo API JSON (compatibilidad con Enlace de equipo en Netlify)
  if (action === 'ping') {
    try {
      var ss = ensureAllSheets();
      return jsonResponse({
        ok: true,
        data: {
          spreadsheetName: ss.getName(),
          sheets: [SHEET_DIARIO, SHEET_MP, SHEET_HISTORIAL],
          serverTime: nowTs()
        }
      });
    } catch (err) {
      return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  }

  if (action === 'getState') {
    try {
      return jsonResponse({ ok: true, data: apiGetState() });
    } catch (err) {
      return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  }

  // Modo WebApp móvil (embebible en wrapper PWA con ALLOWALL)
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Control Caja — Movimientos Internos')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  try {
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);
    var action = String(payload.action || '').trim();

    if (action === 'saveCash') {
      return jsonResponse({ ok: true, data: apiSaveCash(payload) });
    }
    if (action === 'saveMpImport') {
      return jsonResponse({ ok: true, data: apiSaveMpImport(payload) });
    }
    if (action === 'saveClosure') {
      return jsonResponse({ ok: true, data: apiSaveClosure(payload) });
    }
    if (action === 'newDay') {
      return jsonResponse({ ok: true, data: apiStartNewDay(payload) });
    }
    if (action === 'deleteClosure') {
      return jsonResponse({ ok: true, data: apiDeleteClosure(payload.id || payload.closureId) });
    }
    return jsonResponse({ ok: false, error: 'Acción no reconocida: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}
