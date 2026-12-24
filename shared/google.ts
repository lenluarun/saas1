// The script runs under the owner's permissions in an unshared Apps Script
// project. Its one-time setup code is exchanged for a revocable script property.
export function googleScript(origin: string, key: string, mail: boolean) {
  return `// Lenlu BM • Private Google Workspace sync. Keep this project unshared.
// Run installLenlu once and approve access. Keep the managed tabs private.
const endpoint = ${JSON.stringify(origin + "/api/workspace/mcp")};
const setupCode = ${JSON.stringify(key)};
const props = PropertiesService.getScriptProperties();
function installLenlu(){ runLenlu_(true,true,false); }
function refreshLenlu(){ runLenlu_(false,true,false); }
function syncLenlu(event){ runLenlu_(false,false,!!event); }
function request_(method, params, key) {
 const auth=key||props.getProperty('lenluKey');
 if(!auth)throw Error('Run installLenlu in the latest private Lenlu project first.');
 const body={jsonrpc:'2.0',method:method,params:params||{}};
 if(method!=='notifications/initialized')body.id=Utilities.getUuid();
 const response=UrlFetchApp.fetch(endpoint,{method:'post',contentType:'application/json',followRedirects:false,
 headers:{Authorization:'Bearer '+auth,Accept:'application/json, text/event-stream'},
 payload:JSON.stringify(body),muteHttpExceptions:true});
 if(response.getResponseCode()===401){
 if(key)throw Error('Setup code expired, replaced or already used. Check Settings → Google Workspace. Use the original paired project or generate a new private script and run installLenlu within 15 minutes.');
 stopLenlu();
 throw Error('Google sync disconnected. This project’s access expired or was revoked. Check the latest project in Settings → Google Workspace. If disconnected, generate a new private script and run installLenlu.');
 }
 if(response.getResponseCode()===403)throw Error('Lenlu denied access. Check account limits and the connecting owner’s permissions.');
 if(response.getResponseCode()===202)return;
 if(response.getResponseCode()!==200)throw Error('Check your Lenlu connection: HTTP '+response.getResponseCode());
 const result=JSON.parse(response.getContentText()).result;
 if(!result||result.isError)throw Error('Lenlu could not run '+method);
 return result;
}
function callTool_(name,args){
 return JSON.parse(request_('tools/call',{name:name,arguments:args||{}}).content[0].text);
}
function start_(){
 request_('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'Lenlu Sheets',version:'1'}});
 request_('notifications/initialized');
}
function prepareBook_(){
 if(!props.getProperty('bookId')){
 const folder=DriveApp.createFolder('Lenlu BM • '+new Date().toISOString().slice(0,10));
 const book=SpreadsheetApp.create('Lenlu BM • Business records');
 DriveApp.getFileById(book.getId()).moveTo(folder);
 book.getSheets()[0].setName('Summary');
 props.setProperties({bookId:book.getId(),folderId:folder.getId()});
 }
 removeTriggers_();
 ScriptApp.newTrigger('syncLenlu').timeBased().everyMinutes(${mail ? 5 : 30}).create();
 props.setProperty('installed','1');
}
function heading_(key){
 return key.replace(/([a-z])([A-Z])/g,'$1 $2').split(/[_. ]/).map(s=>/^(sku|id|hsn|gst|pdf)$/i.test(s)?s.toUpperCase():s.charAt(0).toUpperCase()+s.slice(1)).join(' ');
}
function writeTab_(book,title,rows){
 const sheet=book.getSheetByName(title)||book.insertSheet(title);
 const last=sheet.getLastRow(),width=rows[0].length;
 if(sheet.getMaxRows()<rows.length)sheet.insertRowsAfter(sheet.getMaxRows(),rows.length-sheet.getMaxRows());
 if(sheet.getMaxColumns()<width)sheet.insertColumnsAfter(sheet.getMaxColumns(),width-sheet.getMaxColumns());
 const values=sheet.getRange(1,1,rows.length,width);
 values.setNumberFormat('@');
 values.setValues([title==='Summary'?rows[0]:rows[0].map(heading_)].concat(rows.slice(1)));
 if(!last)sheet.setColumnWidths(1,width,175);
 if(last>rows.length)sheet.getRange(rows.length+1,1,last-rows.length,width).clearContent();
 sheet.setFrozenRows(1);
 sheet.getRange(1,1,1,width).setBackground('#132337').setFontColor('#ffda24').setFontWeight('bold');
}
function runLenlu_(install,force,scheduled){
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(1000)){
 if(scheduled)return;
 throw Error('A sync is running. Try again when it finishes.');
 }
 let paired=false;
 try{
 const project=Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,setupCode));
 const same=props.getProperty('setupId')===project;
 if(!same||!props.getProperty('lenluKey')){
 if(scheduled){
 removeTriggers_();
 throw Error('Setup incomplete. Run installLenlu manually in the latest private project.');
 }
 if(same)throw Error('Google sync disconnected. Generate a fresh private script in Settings → Google Workspace and run installLenlu.');
 const r=request_('lenlu/pair',{},setupCode);
 if(!r.token)throw Error('Setup incomplete. Check the connection in Lenlu.');
 props.setProperties({lenluKey:r.token,setupId:project,bookId:'',folderId:'',lastSync:'0',installed:''});
 install=true;
 }
 paired=true;
 start_();
 if(install||!props.getProperty('installed')||!props.getProperty('bookId')){
 prepareBook_();
 force=true;
 }
 ${
   mail
     ? `for(let i=0;i<20;i++){
 if(MailApp.getRemainingDailyQuota()<=0){callTool_('mail_unavailable');break;}
 const msg=callTool_('claim_email');
 if(!msg)break;
 let ok=false,attempted=false,uncertain=false;
 try{
 const file=Utilities.newBlob(Utilities.base64Decode(msg.bytes),'application/pdf',msg.filename);
 attempted=true;
 MailApp.sendEmail({to:msg.to,subject:msg.subject,body:msg.text,htmlBody:msg.html,attachments:[file]});
 ok=true;
 }catch(err){
 // Only retry known rejections. A timeout may mean Google accepted the message.
 uncertain=attempted&&!/quota|limit exceeded|invoked too many times|not authorized|permission|authorization required|invalid (email|recipient)/i.test(String(err));
 }finally{callTool_('finish_email',{job:msg.job,lease:msg.lease,ok:ok,uncertain:uncertain});}
 if(!ok)break;
 }`
     : ""
 }
 if(!force&&Date.now()-Number(props.getProperty('lastSync'))<25*60000)return;
 const book=SpreadsheetApp.openById(props.getProperty('bookId'));
 const counts={};
 const summary=[['Dataset','Rows / value'],['Last snapshot',new Date()],['Money units','Paise unless labelled INR'],['Product tax','Basis points']];
 const names=request_('tools/list').tools.find(t=>t.name==='read_sheet').inputSchema.properties.sheet.enum;
 for(const name of names){
 let cursor,rows=[];
 do{
 const page=callTool_('read_sheet',{sheet:name,cursor:cursor});
 if(!rows.length)rows.push(page.fields);
 rows=rows.concat(page.rows);
 cursor=page.next;
 }while(cursor);
 writeTab_(book,name,rows);
 counts[name]=rows.length-1;
 summary.push([name,rows.length-1]);
 const col=k=>rows[0].indexOf(k);
 if(name==='Invoices')summary.push(['Net sales INR',rows.slice(1).reduce((n,r)=>n+(['Completed','Partially refunded','Return requested'].includes(r[col('status')])?Number(r[col('total')])-Number(r[col('refundTotal')]||0):0),0)/100]);
 if(name==='Tickets')summary.push(['People admitted',rows.slice(1).reduce((n,r)=>n+(r[col('used_at')]?Number(r[col('admit')]):0),0)]);
 }
 writeTab_(book,'Summary',summary);
 SpreadsheetApp.flush();
 callTool_('sync_complete',{book:book.getId(),folder:props.getProperty('folderId')||undefined,counts:counts});
 props.setProperty('lastSync',String(Date.now()));
 }catch(err){
 if(paired&&props.getProperty('lenluKey')){
 try{callTool_('sync_failed');}catch(ignored){}
 }
 throw err;
 }finally{lock.releaseLock();}
}
function removeTriggers_(){
 ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncLenlu').forEach(t=>ScriptApp.deleteTrigger(t));
}
function stopLenlu(){
 props.deleteProperty('lenluKey');
 removeTriggers_();
}`;
}
