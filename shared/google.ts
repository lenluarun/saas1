// The script runs under the owner's permissions in an unshared Apps Script
// project. Its one-time setup code is exchanged for a revocable script property.
export function googleScript(origin: string, key: string, mail: boolean) {
  return `// Lenlu BM • Private Google Workspace sync. Keep this project unshared.
// Run installLenlu once. Do not edit the managed data tabs.
const endpoint = ${JSON.stringify(origin + "/api/workspace/mcp")};
const setupCode = ${JSON.stringify(key)};
const props = PropertiesService.getScriptProperties();
function request(method, params, key) {
 const body={jsonrpc:'2.0',method:method,params:params||{}};
 if(method!=='notifications/initialized')body.id=Utilities.getUuid();
 const response=UrlFetchApp.fetch(endpoint,{method:'post',contentType:'application/json',followRedirects:false,
 headers:{Authorization:'Bearer '+(key||props.getProperty('lenluKey')),Accept:'application/json, text/event-stream'},
 payload:JSON.stringify(body),muteHttpExceptions:true});
 if(response.getResponseCode()===401&&!key){
 stopLenlu();
 throw Error('Google sync disconnected. Create a new private script in Lenlu settings.');
 }
 if(response.getResponseCode()===202)return;
 if(response.getResponseCode()!==200)throw Error('Check your Lenlu connection: HTTP '+response.getResponseCode());
 const result=JSON.parse(response.getContentText()).result;
 if(!result||result.isError)throw Error('Lenlu could not run '+method);
 return result;
}
function callTool(name,args){
 return JSON.parse(request('tools/call',{name:name,arguments:args||{}}).content[0].text);
}
function start(){
 request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Lenlu Sheets',version:'1'}});
 request('notifications/initialized');
}
function installLenlu(){
 const project=Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,setupCode));
 if(props.getProperty('setupId')!==project){
 const r=request('lenlu/pair',{},setupCode);
 props.setProperties({lenluKey:r.token,setupId:project,bookId:'',lastSync:'0'});
 }
 start();
 if(!props.getProperty('bookId')){
 const folder=DriveApp.createFolder('Lenlu BM • '+new Date().toISOString().slice(0,10));
 const book=SpreadsheetApp.create('Lenlu BM • Business records');
 DriveApp.getFileById(book.getId()).moveTo(folder);
 book.getSheets()[0].setName('Summary');
 props.setProperties({bookId:book.getId(),folderId:folder.getId()});
 }
 ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncLenlu').forEach(t=>ScriptApp.deleteTrigger(t));
 ScriptApp.newTrigger('syncLenlu').timeBased().everyMinutes(${mail ? 5 : 30}).create();
 refreshLenlu();
}
function heading(key){
 return key.replace(/([a-z])([A-Z])/g,'$1 $2').split(/[_. ]/).map(s=>/^(sku|id|hsn|gst|pdf)$/i.test(s)?s.toUpperCase():s.charAt(0).toUpperCase()+s.slice(1)).join(' ');
}
function writeTab(book,title,rows){
 const sheet=book.getSheetByName(title)||book.insertSheet(title);
 const last=sheet.getLastRow(),width=rows[0].length;
 if(sheet.getMaxRows()<rows.length)sheet.insertRowsAfter(sheet.getMaxRows(),rows.length-sheet.getMaxRows());
 if(sheet.getMaxColumns()<width)sheet.insertColumnsAfter(sheet.getMaxColumns(),width-sheet.getMaxColumns());
 const values=sheet.getRange(1,1,rows.length,width);
 values.setNumberFormat('@');
 values.setValues([title==='Summary'?rows[0]:rows[0].map(heading)].concat(rows.slice(1)));
 if(!last)sheet.setColumnWidths(1,width,175);
 if(last>rows.length)sheet.getRange(rows.length+1,1,last-rows.length,width).clearContent();
 sheet.setFrozenRows(1);
 sheet.getRange(1,1,1,width).setBackground('#132337').setFontColor('#ffda24').setFontWeight('bold');
}
function refreshLenlu(){
 props.setProperty('lastSync','0');
 syncLenlu();
}
function syncLenlu(){
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(1000))return;
 try{
 start();
 ${
   mail
     ? `for(let i=0;i<20&&MailApp.getRemainingDailyQuota()>0;i++){
 const msg=callTool('claim_email');
 if(!msg)break;
 let ok=false;
 try{
 const file=Utilities.newBlob(Utilities.base64Decode(msg.bytes),'application/pdf',msg.filename);
 MailApp.sendEmail({to:msg.to,subject:msg.subject,body:msg.text,htmlBody:msg.html,attachments:[file]});
 ok=true;
 }finally{callTool('finish_email',{job:msg.job,lease:msg.lease,ok:ok});}
 }`
     : ""
 }
 if(Date.now()-Number(props.getProperty('lastSync'))<25*60000)return;
 const book=SpreadsheetApp.openById(props.getProperty('bookId'));
 const counts={};
 const summary=[['Dataset','Rows / value'],['Last snapshot',new Date()],['Money units','Paise unless labelled INR'],['Product tax','Basis points']];
 const names=request('tools/list').tools.find(t=>t.name==='read_sheet').inputSchema.properties.sheet.enum;
 for(const name of names){
 let cursor,rows=[];
 do{
 const page=callTool('read_sheet',{sheet:name,cursor:cursor});
 if(!rows.length)rows.push(page.fields);
 rows=rows.concat(page.rows);
 cursor=page.next;
 }while(cursor);
 writeTab(book,name,rows);
 counts[name]=rows.length-1;
 summary.push([name,rows.length-1]);
 const col=k=>rows[0].indexOf(k);
 if(name==='Invoices')summary.push(['Completed sales INR',rows.slice(1).reduce((n,r)=>n+(r[col('status')]==='Completed'?Number(r[col('total')]):0),0)/100]);
 if(name==='Tickets')summary.push(['People admitted',rows.slice(1).reduce((n,r)=>n+(r[col('used_at')]?Number(r[col('admit')]):0),0)]);
 }
 writeTab(book,'Summary',summary);
 SpreadsheetApp.flush();
 callTool('sync_complete',{book:book.getId(),folder:props.getProperty('folderId')||undefined,counts:counts});
 props.setProperty('lastSync',String(Date.now()));
 }catch(err){
 if(props.getProperty('lenluKey')){
 try{callTool('sync_failed');}catch(ignored){}
 }
 throw err;
 }finally{lock.releaseLock();}
}
function stopLenlu(){
 ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncLenlu').forEach(t=>ScriptApp.deleteTrigger(t));
 props.deleteProperty('lenluKey');
 props.deleteProperty('setupId');
}`;
}
