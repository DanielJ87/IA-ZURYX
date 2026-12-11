// ZURIX IA 12.0.0 — API Node.js + Gemini
// Configura GEMINI_API_KEY en el entorno. Nunca pongas la clave en el frontend.
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = __dirname;
const WWW = path.join(ROOT, "www");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const API_KEY = process.env.GEMINI_API_KEY || "";
const MODEL_FLASH = process.env.GEMINI_MODEL_FLASH || "gemini-2.5-flash";
const MODEL_PRO = process.env.GEMINI_MODEL_PRO || "gemini-2.5-pro";
const MAX_BODY = 8 * 1024 * 1024;
const proposals = new Map();
const requestBuckets = new Map();
function allowRequest(req) {
  const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown").split(",")[0].trim();
  const now = Date.now();
  const bucket = requestBuckets.get(ip) || { start: now, count: 0 };
  if (now - bucket.start > 60_000) { bucket.start = now; bucket.count = 0; }
  bucket.count += 1; requestBuckets.set(ip, bucket);
  return bucket.count <= Number(process.env.RATE_LIMIT_PER_MINUTE || 30);
}
const audit = [];
const backupDir = path.join(ROOT, "backups");
fs.mkdirSync(backupDir, { recursive: true });

const MIME = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".json":"application/json; charset=utf-8",".webmanifest":"application/manifest+json",".css":"text/css; charset=utf-8",".png":"image/png",".jpg":"image/jpeg",".svg":"image/svg+xml",".ico":"image/x-icon"};
const ALLOWED = new Set(["index.html","evolucion.js","api-config.js","manifest.webmanifest","service-worker.js","server.js","package.json","Dockerfile"]);
function send(res,status,data,headers={}) {
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Access-Control-Allow-Origin":process.env.CORS_ORIGIN || (process.env.CORS_ORIGIN || "http://localhost:3000"),"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type",...headers});
  res.end(JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve,reject)=>{
    let raw="",size=0;
    req.on("data",chunk=>{size+=chunk.length;if(size>MAX_BODY){reject(new Error("El archivo enviado supera el límite permitido."));req.destroy();return;}raw+=chunk;});
    req.on("end",()=>{try{resolve(raw?JSON.parse(raw):{});}catch{reject(new Error("JSON inválido."));}});
    req.on("error",reject);
  });
}
function safeTarget(name) {
  if(typeof name!=="string" || name.includes("..") || name.includes("/") || name.includes("\\") || !ALLOWED.has(name)) throw new Error("Archivo no permitido.");
  return name==="server.js" || name==="package.json" || name==="Dockerfile" ? path.join(ROOT,name) : path.join(WWW,name);
}
function log(kind,message,extra={}) {
  audit.unshift({id:crypto.randomUUID(),kind,message,time:new Date().toISOString(),...extra});
  if(audit.length>100) audit.length=100;
}
async function gemini(contents,system,model,maxTokens=4096) {
  if(!API_KEY) throw new Error("Falta configurar GEMINI_API_KEY en el servidor.");
  const url=`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(API_KEY)}`;
  const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({systemInstruction:{parts:[{text:system}]},contents,generationConfig:{temperature:0.55,maxOutputTokens:maxTokens}})});
  const data=await r.json();
  if(!r.ok) throw new Error(data.error?.message || `Error del proveedor (${r.status}).`);
  return data.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("") || "";
}
function historyContents(body) {
  const h=Array.isArray(body.history)?body.history.slice(-16):[];
  const contents=h.map(m=>({role:m.role==="assistant"||m.role==="model"?"model":"user",parts:[{text:String(m.text||m.content||"").slice(0,12000)}]}));
  const parts=[{text:String(body.message||"").slice(0,12000)}];
  const a=body.attachment;
  if(a && a.base64 && /^image\/(png|jpeg|webp|gif)$/i.test(a.mimeType||"")) parts.push({inline_data:{mime_type:a.mimeType,data:String(a.base64).slice(0,7000000)}});
  contents.push({role:"user",parts});
  return contents;
}
async function route(req,res,url) {
  if(req.method==="OPTIONS"){res.writeHead(204,{"Access-Control-Allow-Origin":process.env.CORS_ORIGIN||(process.env.CORS_ORIGIN || "http://localhost:3000"),"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type"});return res.end();}
  if(req.method==="GET" && url.pathname==="/api/health") return send(res,200,{ok:true,version:"12.0.0",app:"ZURIX IA 12.0.0",uptimeSeconds:Math.round(process.uptime()),geminiConfigured:!!API_KEY,models:{flash:MODEL_FLASH,pro:MODEL_PRO},backups:fs.readdirSync(backupDir).filter(x=>x.endsWith(".bak")).sort().reverse(),audit:audit.slice(0,30)});
  if(req.method==="GET" && (url.pathname==="/" || url.pathname.startsWith("/www/") || url.pathname==="/index.html")) {
    let rel=url.pathname==="/"?"index.html":url.pathname.replace(/^\/www\//,"");
    const file=path.resolve(WWW,rel);
    if(!file.startsWith(WWW+path.sep) && file!==path.join(WWW,"index.html")) return send(res,403,{error:"Ruta no permitida."});
    if(!fs.existsSync(file)||!fs.statSync(file).isFile()) return send(res,404,{error:"Archivo no encontrado."});
    const ext=path.extname(file);res.writeHead(200,{"Content-Type":MIME[ext]||"application/octet-stream"});return fs.createReadStream(file).pipe(res);
  }
  if(req.method!=="POST") return send(res,404,{error:"Ruta no encontrada."});
  let body;try{body=await readBody(req);}catch(e){return send(res,400,{error:e.message});}
  if(url.pathname==="/api/chat" || url.pathname==="/api/chat/stream") {
    try {
      const model=body.modelTier==="pro"?MODEL_PRO:MODEL_FLASH;
      const profile=String(body.profile||"arquitecto").slice(0,40),depth=String(body.depth||"equilibrado").slice(0,40);
      const system=`Eres ZURIX IA, un asistente profesional, útil, claro y amable. Perfil: ${profile}. Profundidad: ${depth}. Instrucción adicional del usuario: ${String(body.customPrompt||"").slice(0,1000)}. No afirmes haber ejecutado acciones que no realizaste.`;
      const contents=historyContents(body);
      if(url.pathname==="/api/chat/stream") {
        const answer=await gemini(contents,system,model,4096);
        res.writeHead(200,{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache","Connection":"keep-alive","Access-Control-Allow-Origin":process.env.CORS_ORIGIN||"*"});
        // Send a delta event; client can render it progressively if later upgraded to token streaming.
        const chunks=answer.match(/[\s\S]{1,120}/g)||[""];
        for(const chunk of chunks) res.write(`data: ${JSON.stringify({type:"delta",text:chunk})}\n\n`);
        res.end();return;
      }
      const reply=await gemini(contents,system,model,4096);
      return send(res,200,{reply,model});
    } catch(e){return send(res,502,{error:e.message});}
  }
  if(url.pathname==="/api/repair/diagnose") {
    try {
      const targetFile=body.targetFile;const file=safeTarget(targetFile);
      if(!fs.existsSync(file)) return send(res,404,{error:"El archivo seleccionado todavía no existe en el proyecto."});
      const current=fs.readFileSync(file,"utf8");
      const prompt=`Analiza el archivo y el problema. Devuelve SOLO JSON válido con las claves diagnosis, changeSummary y newContent. newContent debe contener el archivo completo propuesto. No agregues Markdown. Problema: ${String(body.issue||"Revisión técnica").slice(0,1000)}\nArchivo (${targetFile}):\n${current.slice(0,18000)}`;
      const raw=await gemini([{role:"user",parts:[{text:prompt}]}],"Eres un revisor de código prudente. Conserva funciones existentes y evita cambios innecesarios. No agregues código peligroso.",body.modelTier==="pro"?MODEL_PRO:MODEL_FLASH,8192);
      const cleaned=raw.replace(/^```(?:json)?/i,"").replace(/```$/,"").trim();
      const parsed=JSON.parse(cleaned);
      if(typeof parsed.newContent!=="string" || parsed.newContent.length>250000) throw new Error("La propuesta del modelo no es válida o es demasiado grande.");
      const patchId=crypto.randomUUID();
      const linesBefore=current.split("\n").length,linesAfter=parsed.newContent.split("\n").length;
      const proposal={patchId,targetFile,diagnosis:String(parsed.diagnosis||"Diagnóstico generado."),changeSummary:String(parsed.changeSummary||"Cambios propuestos."),newContent:parsed.newContent,originalHash:crypto.createHash("sha256").update(current).digest("hex"),permissionPrompt:"Revisa la propuesta. No se aplicará nada hasta que autorices expresamente.",diff:{linesBefore,linesAfter,added:Math.max(0,linesAfter-linesBefore),removed:Math.max(0,linesBefore-linesAfter),modified:0,preview:parsed.newContent.slice(0,14000)}};
      proposals.set(patchId,proposal);log("diagnose","Propuesta preparada",{targetFile,patchId});
      return send(res,200,{...proposal,newContent:undefined});
    } catch(e){return send(res,400,{error:"No se pudo generar la propuesta: "+e.message});}
  }
  if(url.pathname==="/api/repair/permission") {
    const p=proposals.get(body.patchId);if(!p)return send(res,404,{error:"La propuesta expiró o no existe."});
    proposals.delete(body.patchId);
    if(!body.granted){log("denied","El usuario rechazó la reparación",{targetFile:p.targetFile});return send(res,200,{message:"Reparación rechazada. No se modificó ningún archivo."});}
    try {
      const file=safeTarget(p.targetFile);const current=fs.readFileSync(file,"utf8");
      const hash=crypto.createHash("sha256").update(current).digest("hex");
      if(hash!==p.originalHash)return send(res,409,{error:"El archivo cambió desde el diagnóstico. Vuelve a diagnosticar antes de aplicar."});
      const backup=path.join(backupDir,`${path.basename(p.targetFile)}-${Date.now()}.bak`);
      fs.copyFileSync(file,backup);fs.writeFileSync(file,p.newContent,"utf8");
      log("applied","Reparación autorizada y aplicada",{targetFile:p.targetFile,backup:path.basename(backup)});
      return send(res,200,{message:`Reparación aplicada con autorización. Respaldo creado: ${path.basename(backup)}`});
    } catch(e){return send(res,500,{error:e.message});}
  }
  if(url.pathname==="/api/repair/restore") {
    try {
      const file=safeTarget(body.targetFile);const backupName=String(body.backupFile||"");
      if(path.basename(backupName)!==backupName || !backupName.endsWith(".bak")) throw new Error("Respaldo no válido.");
      const backup=path.join(backupDir,backupName);if(!fs.existsSync(backup))throw new Error("No se encontró el respaldo.");
      const currentBackup=path.join(backupDir,`${path.basename(body.targetFile)}-${Date.now()}-before-restore.bak`);
      fs.copyFileSync(file,currentBackup);fs.copyFileSync(backup,file);
      log("restore","Se restauró un respaldo",{targetFile:body.targetFile,backup:backupName});
      return send(res,200,{message:`Respaldo restaurado: ${backupName}`});
    }catch(e){return send(res,400,{error:e.message});}
  }
  return send(res,404,{error:"Ruta no encontrada."});
}
http.createServer((req,res)=>route(req,res,new URL(req.url,`http://${req.headers.host||"localhost"}`)).catch(e=>send(res,500,{error:e.message}))).listen(PORT,HOST,()=>console.log(`ZURIX IA API escuchando en ${HOST}:${PORT}`));
