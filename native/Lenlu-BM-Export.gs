// Standalone, optional, one-way exports to a NEW private spreadsheet.
// Never attach this to a sheet used by the shared workspace database.
function setupExports() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty("exportKey")) {
    if (book.getSheets().some(function(sheet){ return sheet.getLastRow() > 0; })) throw Error("Use an empty private spreadsheet");
    properties.setProperties({exportKey:(Utilities.getUuid()+Utilities.getUuid()).replace(/-/g,""), book:book.getId()});
  }
  if (properties.getProperty("book") !== book.getId()) throw Error("Different spreadsheet");
  SpreadsheetApp.getUi().alert("Private export key", properties.getProperty("exportKey"), SpreadsheetApp.getUi().ButtonSet.OK);
}

function doPost(e) {
  const result = {ok:false};
  const lock = LockService.getScriptLock();
  try {
    const raw = e.postData.contents;
    if (raw.length > 2000000) throw Error();
    const input = JSON.parse(raw);
    const props = PropertiesService.getScriptProperties();
    if (!props.getProperty("exportKey") || props.getProperty("exportKey") !== input.key ||
        !/^[a-f0-9-]{36}$/.test(input.id) || !/^[a-f0-9]{64}$/.test(input.workspace) ||
        !["local","cloud"].includes(input.edition) || !["Inventory","Bills"].includes(input.kind) ||
        !Array.isArray(input.rows) || input.rows.length < 2 || input.rows.length > 5001) throw Error();
    const width = input.kind === "Inventory" ? 8 : 6;
    const rows = input.rows.map(function(row){
      if (!Array.isArray(row) || row.length !== width) throw Error();
      return row.map(function(value){
        if (typeof value !== "string" || value.length > 4096) throw Error();
        return value.length ? "'" + value : "";
      });
    });
    lock.waitLock(7000);
    const owner = props.getProperty("exportWorkspace");
    if (owner && owner !== input.workspace) throw Error();
    if (!owner) props.setProperty("exportWorkspace",input.workspace);
    const book = SpreadsheetApp.openById(props.getProperty("book"));
    const name = "BM " + input.edition + " " + input.kind + " " + input.id;
    let sheet = book.getSheetByName(name);
    if (!sheet) sheet = book.insertSheet(name);
    if (sheet.getLastRow() !== 0) throw Error();
    if (sheet.getMaxRows() < rows.length) sheet.insertRowsAfter(sheet.getMaxRows(),rows.length-sheet.getMaxRows());
    sheet.getRange(1,1,rows.length,width).setNumberFormat("@").setValues(rows);
    SpreadsheetApp.flush();
    result.ok=true;
    result.id=input.id;
    result.count=rows.length-1;
  } catch (_) {
    // Keep the pairing key and private contents out of logs and error responses.
  } finally {
    if(lock.hasLock())lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
