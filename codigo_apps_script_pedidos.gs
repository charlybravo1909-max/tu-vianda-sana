/**
 * WEBHOOK RECEPTOR DE PEDIDOS + CONTROL DE CUPO + DEVOLUCIÓN POR CANCELACIÓN — TU VIANDA SANA
 * Pegar este código en Extensiones > Apps Script dentro de la planilla Tu_Vianda_Sana_Pedidos_Diarios.
 *
 * ACTIVACIÓN (solo una vez):
 * 1. Guardá el archivo.
 * 2. Actualizá la implementación web:
 *    Implementar > Administrar implementaciones > Editar (lápiz) > Versión: Nueva versión > Implementar.
 * 3. Para activar la devolución automática al cancelar un pedido:
 *    En la barra superior del editor elegí la función "instalarActivadorCancelaciones" y hacé clic en "Ejecutar" (autorizá los permisos cuando Google lo pida).
 */
var CATALOGO_SHEET_ID = "1XnuO1Uw9LQxsUNv1ZlazF5T7RrWLFBueHlxlHz4euK8";
var HOJAS_PRODUCTOS_ = ["Menus", "Ensaladas", "Wraps y Omelette", "Postres y Licuados"];

function normalizarTexto_(str) {
  return String(str || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function esFechaDeHoy_(valorFecha) {
  var hoy = Utilities.formatDate(new Date(), "GMT-3", "yyyy-MM-dd");
  if (valorFecha instanceof Date) {
    return Utilities.formatDate(valorFecha, "GMT-3", "yyyy-MM-dd") === hoy;
  }
  var s = String(valorFecha || "").trim();
  if (!s) return false;
  var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    var dd = ("0" + m[1]).slice(-2);
    var mm = ("0" + m[2]).slice(-2);
    return (m[3] + "-" + mm + "-" + dd) === hoy;
  }
  return s === hoy;
}

function parsearItemsDesdeDetalle_(detalleStr) {
  var texto = String(detalleStr || "").trim();
  if (!texto) return [];
  var partes = texto.split("|");
  var items = [];
  for (var i = 0; i < partes.length; i++) {
    var seg = partes[i].trim();
    var m = seg.match(/^(\d+)x\s+(.+?)(?:\s*\(|\s*\[|$)/i);
    if (m) {
      var qty = parseInt(m[1], 10);
      var nombre = m[2].trim();
      if (qty > 0 && nombre && normalizarTexto_(nombre) !== "ensalada armada") {
        items.push({ hoja: "", id: "", nombre: nombre, cantidad: qty });
      }
    }
  }
  return items;
}

/**
 * Ajusta el cupo en Tu_Vianda_Sana_Catalogo.
 * multiplicador = -1 para descontar (nuevo pedido)
 * multiplicador = +1 para devolver (pedido cancelado)
 */
function ajustarStockCatalogo_(itemsStock, multiplicador) {
  if (!Array.isArray(itemsStock) || itemsStock.length === 0) return [];

  var catalogoSS = SpreadsheetApp.openById(CATALOGO_SHEET_ID);
  var resultados = [];

  for (var i = 0; i < itemsStock.length; i++) {
    var it = itemsStock[i];
    if (!it) continue;
    var qty = Math.floor(Number(it.cantidad || 0));
    if (isNaN(qty) || qty <= 0) continue;

    var hojasABuscar = it.hoja ? [it.hoja] : HOJAS_PRODUCTOS_;
    var reqIdNorm = normalizarTexto_(it.id);
    var reqNombreNorm = normalizarTexto_(it.nombre);
    var encontrado = false;

    for (var h = 0; h < hojasABuscar.length && !encontrado; h++) {
      var nombreHoja = hojasABuscar[h];
      var hoja = catalogoSS.getSheetByName(nombreHoja);
      if (!hoja) continue;

      var lastRow = hoja.getLastRow();
      var lastCol = hoja.getLastColumn();
      if (lastRow < 2 || lastCol < 2) continue;

      var values = hoja.getRange(1, 1, lastRow, lastCol).getValues();
      var headers = values[0].map(normalizarTexto_);

      var idxId = headers.indexOf("id");
      var idxNombre = headers.indexOf("nombre");
      var idxStock = headers.indexOf("stock");
      var idxCupo = headers.indexOf("cupo");

      if (idxStock === -1 || idxCupo === -1) continue;

      var matchedRowIdx = -1;
      for (var r = 1; r < values.length; r++) {
        var rowId = idxId !== -1 ? normalizarTexto_(values[r][idxId]) : "";
        var rowNombre = idxNombre !== -1 ? normalizarTexto_(values[r][idxNombre]) : "";
        if ((reqIdNorm && rowId === reqIdNorm) || (reqNombreNorm && rowNombre === reqNombreNorm)) {
          matchedRowIdx = r;
          break;
        }
      }

      if (matchedRowIdx === -1) continue;
      encontrado = true;

      var rawCupo = values[matchedRowIdx][idxCupo];
      // Si la celda cupo está vacía, ese producto no tiene límite numérico
      if (rawCupo === "" || rawCupo === null || rawCupo === undefined) continue;

      var cupoActual = Number(String(rawCupo).trim().replace(",", "."));
      if (isNaN(cupoActual)) continue;

      var nuevoCupo = Math.max(0, Math.floor(cupoActual) + (multiplicador * qty));
      hoja.getRange(matchedRowIdx + 1, idxCupo + 1).setValue(nuevoCupo);

      var stockActual = String(values[matchedRowIdx][idxStock] || "").trim();
      var stockNorm = normalizarTexto_(stockActual);
      var nuevoStock = stockActual;

      if (multiplicador < 0 && nuevoCupo <= 0) {
        nuevoStock = "AGOTADO";
        hoja.getRange(matchedRowIdx + 1, idxStock + 1).setValue(nuevoStock);
      } else if (multiplicador > 0 && nuevoCupo > 0 && stockNorm === "agotado") {
        // Solo reactiva automáticamente si estaba en AGOTADO (respeta NO si lo ocultaste a mano)
        nuevoStock = "SI";
        hoja.getRange(matchedRowIdx + 1, idxStock + 1).setValue(nuevoStock);
      }

      resultados.push({
        hoja: nombreHoja,
        id: it.id || "",
        nombre: it.nombre || "",
        cupo_restante: nuevoCupo,
        stock: nuevoStock
      });
    }
  }

  SpreadsheetApp.flush();
  return resultados;
}

function asegurarColumnasControlStock_(sheet) {
  var h14 = String(sheet.getRange(1, 14).getValue() || "").trim();
  var h15 = String(sheet.getRange(1, 15).getValue() || "").trim();
  if (!h14) sheet.getRange(1, 14).setValue("Stock_JSON");
  if (!h15) sheet.getRange(1, 15).setValue("Stock_Devuelto");
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.tryLock(15000);

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName("Pedidos");
    if (!sheet) {
      throw new Error("No se encontró la pestaña 'Pedidos' en la planilla.");
    }

    asegurarColumnasControlStock_(sheet);

    var data = {};
    if (e && e.postData && e.postData.contents) {
      try {
        data = JSON.parse(e.postData.contents);
      } catch (jsonErr) {
        data = e.parameter || {};
      }
    } else if (e && e.parameter) {
      data = e.parameter;
    }

    var now = new Date();
    var idPedido = data.id_pedido || data.id || ("TVS-" + Utilities.formatDate(now, "GMT-3", "yyMMdd-HHmmss"));
    var fecha = data.fecha || Utilities.formatDate(now, "GMT-3", "dd/MM/yyyy");
    var hora = data.hora || Utilities.formatDate(now, "GMT-3", "HH:mm");

    var cliente = data.cliente || data.nombre || "";
    var telefono = data.telefono || "";
    var direccion = data.direccion_entrega || data.direccion || "";
    var detalle = data.detalle_pedido || data.detalle || (Array.isArray(data.items) ? data.items.join(" | ") : "");
    var total = Number(data.total_ars || data.total || 0);

    var formaPago = data.forma_pago || (data.metodo_pago === "efectivo" ? "Efectivo" : "Transferencia");
    var detallePago = data.detalle_pago_o_vuelto || data.detalle_pago || data.vuelto || "";

    var comprobante = data.comprobante_validado || (formaPago === "Efectivo" ? "Efectivo" : "Pendiente");
    var comentarios = data.comentarios || data.notas || "";
    var estado = data.estado_pedido || data.estado || "Pendiente";

    var itemsStock = Array.isArray(data.items_stock) ? data.items_stock : [];
    var stockJson = itemsStock.length > 0 ? JSON.stringify(itemsStock) : "";

    sheet.appendRow([
      idPedido, fecha, hora, cliente, telefono, direccion, detalle,
      total, formaPago, detallePago, comprobante, comentarios, estado,
      stockJson, ""
    ]);

    var stockActualizado = [];
    if (itemsStock.length > 0) {
      try {
        stockActualizado = ajustarStockCatalogo_(itemsStock, -1);
      } catch (stockErr) {
        stockActualizado = [{ error: stockErr.toString() }];
      }
    }

    return ContentService
      .createTextOutput(JSON.stringify({
        status: "success",
        id_pedido: idPedido,
        stock_actualizado: stockActualizado
      }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: "error", message: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Activador instalable al editar Estado_Pedido en la pestaña "Pedidos".
 * - Si un pedido de HOY pasa a "Cancelado", devuelve su cupo y reactiva "AGOTADO" -> "SI".
 * - Si se revierte de "Cancelado" a otro estado en el mismo día, vuelve a descontar el cupo.
 */
function alEditarEstadoPedido(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  if (!sheet || sheet.getName() !== "Pedidos") return;

  var row = e.range.getRow();
  var col = e.range.getColumn();
  if (row < 2) return;

  var headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 15)).getValues()[0].map(normalizarTexto_);
  var colEstado = headers.indexOf("estado_pedido") + 1;
  if (colEstado === 0) colEstado = 13;
  if (col !== colEstado) return;

  var lock = LockService.getScriptLock();
  lock.tryLock(15000);

  try {
    asegurarColumnasControlStock_(sheet);
    var rowValues = sheet.getRange(row, 1, 1, 15).getValues()[0];
    var fechaPedido = rowValues[1]; // Columna B: Fecha
    // Solo ajustar stock para pedidos del día de hoy (no alterar cupos de hoy por cancelaciones viejas)
    if (!esFechaDeHoy_(fechaPedido)) return;

    var nuevoEstado = normalizarTexto_(rowValues[colEstado - 1]);
    var yaDevuelto = normalizarTexto_(rowValues[14]) === "si"; // Columna O: Stock_Devuelto

    var itemsStock = [];
    var rawJson = String(rowValues[13] || "").trim(); // Columna N: Stock_JSON
    if (rawJson) {
      try {
        itemsStock = JSON.parse(rawJson);
      } catch (err) {
        itemsStock = [];
      }
    }
    if (!Array.isArray(itemsStock) || itemsStock.length === 0) {
      itemsStock = parsearItemsDesdeDetalle_(rowValues[6]); // Fallback: Columna G (Detalle_Pedido)
    }
    if (!itemsStock || itemsStock.length === 0) return;

    if (nuevoEstado === "cancelado" && !yaDevuelto) {
      ajustarStockCatalogo_(itemsStock, 1);
      sheet.getRange(row, 15).setValue("SI");
    } else if (nuevoEstado !== "cancelado" && yaDevuelto) {
      ajustarStockCatalogo_(itemsStock, -1);
      sheet.getRange(row, 15).setValue("");
    }
  } finally {
    lock.releaseLock();
  }
}

/**
 * Ejecutar esta función UNA SOLA VEZ desde el editor de Apps Script
 * para instalar el activador de devolución automática al cancelar pedidos.
 */
function instalarActivadorCancelaciones() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "alEditarEstadoPedido") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger("alEditarEstadoPedido")
    .forSpreadsheet(ss)
    .onEdit()
    .create();
}

function doGet(e) {
  return ContentService
    .createTextOutput(JSON.stringify({ status: "online", message: "Webhook de Tu Vianda Sana operativo (cupo + devolución por cancelación)." }))
    .setMimeType(ContentService.MimeType.JSON);
}
