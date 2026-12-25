// Install only in a new private Google spreadsheet. Run setupWorkspace once.
// Deploy as the owner. The key is never written to a spreadsheet cell or log.
function setupWorkspace() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("key")) {
    if (book.getSheets().some(function(tab){ return tab.getLastRow() !== 0; }))
      throw Error("Use a new empty spreadsheet");
    const key = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g,"");
    props.setProperties({key:key,book:book.getId()});
  }
  if (props.getProperty("book") !== book.getId()) throw Error("Different workspace");
  SpreadsheetApp.getUi().alert("Private Lenlu BM pairing key",props.getProperty("key"),SpreadsheetApp.getUi().ButtonSet.OK);
}

function workspaceTool(name, args, props) {
  const tenant = props.getProperty("tenant");
  if (typeof args.tenant !== "string" || !args.tenant || args.tenant.length > 240) throw Error();
  if (name === "workspace_pair" && !tenant) props.setProperty("tenant",args.tenant);
  if (props.getProperty("tenant") !== args.tenant) throw Error();
  const revision = Number(props.getProperty("revision") || "0");
  const result = {tenant:args.tenant,revision:revision};
  if (name === "workspace_pair") return result;
  const book = SpreadsheetApp.openById(props.getProperty("book"));
  function tabName(n){ return n % 2 ? "BM A" : "BM B"; }
  if (name === "workspace_read") {
    if (!revision) return Object.assign(result,{payload:"{}"});
    const tab = book.getSheetByName(tabName(revision));
    const rows = tab.getRange(1,1,tab.getLastRow(),2).getValues();
    if (Number(rows[0][0]) !== revision) throw Error();
    result.stamp = String(rows[0][1]).slice(1);
    const tables = Object.create(null);
    for (let i=1; i<rows.length; i++) {
      const table = rows[i][0];
      if (!/^[a-z_]+$/.test(table)) throw Error();
      tables[table] = (tables[table] || "") + String(rows[i][1]).slice(1);
    }
    result.payload = "{" + Object.keys(tables).map(function(k){return JSON.stringify(k)+":"+tables[k];}).join(",") + "}";
    return result;
  }
  if (name !== "workspace_commit" || args.revision !== revision ||
      typeof args.stamp !== "string" || args.payload.length > 8388608) throw Error();
  const next = revision+1;
  const tables = JSON.parse(args.payload);
  const rows = [[next,"|"+args.stamp]];
  Object.keys(tables).forEach(function(table) {
    if (!/^[a-z_]+$/.test(table) || !Array.isArray(tables[table])) throw Error();
    const raw = JSON.stringify(tables[table]);
    // Prefix text to prevent formula evaluation, including continuation cells.
    for (let i=0; i<raw.length;) {
      let end = Math.min(i+32000,raw.length);
      if (/[\uD800-\uDBFF]/.test(raw.charAt(end-1))) end--;
      rows.push([table,"|"+raw.slice(i,end)]);
      i = end;
    }
  });
  const title = tabName(next);
  const tab = book.getSheetByName(title) || book.insertSheet(title);
  tab.clearContents();
  if (tab.getMaxRows()<rows.length) tab.insertRowsAfter(tab.getMaxRows(),rows.length-tab.getMaxRows());
  tab.getRange(1,1,rows.length,2).setValues(rows);
  SpreadsheetApp.flush();
  // Switch only after writing the inactive tab. A failed write preserves the
  // previous revision, including receipts and their idempotency records.
  props.setProperty("revision",String(next));
  return Object.assign(result,{revision:next});
}

function doPost(e) {
  const reply = {jsonrpc:"2.0",id:null};
  const lock = LockService.getScriptLock();
  try {
    const request = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const params = request.params || {};
    reply.id = request.id || null;
    if (request.jsonrpc !== "2.0" || !props.getProperty("key") ||
        !params._meta || params._meta.key !== props.getProperty("key")) throw Error();
    if (request.method === "initialize") {
      reply.result = {protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"lenlu-bm-sheets",version:"1.0.0"}};
    } else if (request.method === "tools/list") {
      reply.result = {tools:["workspace_pair","workspace_read","workspace_commit"].map(function(name){
        const fields = {tenant:{type:"string"}};
        if(name === "workspace_commit") Object.assign(fields,{revision:{type:"integer"},payload:{type:"string"},stamp:{type:"string"}});
        return {name:name,inputSchema:{type:"object",properties:fields,required:Object.keys(fields)}};
      })};
    } else if (request.method === "tools/call") {
      lock.waitLock(7000);
      const value = workspaceTool(params.name,params.arguments,props);
      reply.result = {structuredContent:value,content:[{type:"text",text:"Revision "+value.revision}]};
    } else throw Error();
  } catch (_) {
    reply.error = {code:-32000,message:"Workspace busy, unpaired or changed"};
  } finally {
    if(lock.hasLock()) lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}
