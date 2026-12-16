const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),assert=require('node:assert')
let received=[],v={id:12,estado:'RECOLECCION',version:'123',datos:{Folio:'ABC',Generador:'Cliente','Residuo':'Aceite','Peso previsto (kg)':'20200'}},firma
const server=http.createServer((r,s)=>{
if(r.url.startsWith('/api/')){
 let b='';r.on('data',c=>b+=c);r.on('end',()=>{
 if(b&&r.url.endsWith('perfil'))firma=JSON.parse(b).imagen
 if(b&&r.url.endsWith('guardar')){const o=JSON.parse(b);received.push(o);Object.assign(v,o);if(o.confirmar)v.estado='EN_TRANSITO'}
 s.end(JSON.stringify({nombre:'Prueba',viajes:[v],firma}))});return}
 s.setHeader('Content-Type',r.url.endsWith('.js')?'application/javascript':r.url.endsWith('.pdf')?'application/pdf':'text/html');s.end(r.url==='/'?'ok':fs.readFileSync('frontend/public'+r.url))
})
server.listen(3987,"127.0.0.1",async()=>{
const b=await chromium.launch({headless:true})
try{
const c=await b.newContext({viewport:{width:390,height:815}}),p=await c.newPage()
p.setDefaultTimeout(4400);p.on('pageerror',e=>console.log(e));await p.goto('http://127.0.0.1:3987/')
await p.evaluate(()=>{localStorage.sesion=JSON.stringify({area:'operador',usuario:'op-2',personaId:2,token:'x',expira:Date.now()+300000});localStorage.operadorApi=location.origin})
await p.goto('http://localhost:3987/operador/index.html');await p.waitForFunction(()=>document.querySelector('#status').textContent.includes('Disponible'))
async function draw(){
 await p.locator('#pad').scrollIntoViewIfNeeded()
 const r=await p.locator('#pad').boundingBox()
 await p.mouse.move(r.x+25,r.y+30);await p.mouse.down();await p.mouse.move(r.x+170,r.y+60,{steps:6});await p.mouse.up()
}
async function accept(){await p.check('#acepto');await p.click('#guardar');await p.waitForSelector('dialog',{state:'hidden'});await p.waitForTimeout(180)}
await p.click('#perfil');await draw();await accept();assert(firma)
await c.setOffline(true);await p.waitForTimeout(250)
await p.getByText('Firmar',{exact:true}).last().click();await p.click('#usar');await accept()
assert(await p.locator('#lista .go').isDisabled())
await p.reload();await p.getByText('Firmar',{exact:true}).click()
assert(!await p.isVisible('#usar'))
await p.fill('#responsable','Cliente');await p.fill('#cargo','Supervisor')
const png=await p.evaluate(()=>{const t=document.createElement('canvas'),x=t.getContext('2d');x.fillRect(20,65,100,6);return t.toDataURL().split(',')[1]})
await p.setInputFiles('#png',{name:'prueba.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await p.waitForTimeout(200);await accept()
p.on('dialog',d=>d.accept());await p.click('#lista .go');await p.waitForTimeout(200);await p.reload()
await p.getByText('Confirmación pendiente de sincronización').waitFor()
await c.setOffline(false);await p.getByText(/EN TRÁNSITO/).waitFor()
assert.equal(received.length,1);assert.equal(received[0].operador.metodo,'PERFIL');assert.equal(received[0].generador.metodo,'PNG')
console.log('PASS',await p.locator('#status').innerText())
}catch(e){console.log(e.message);for(const p of b.contexts()[0].pages())console.log((await p.locator('body').innerText()).slice(-550));process.exitCode=1}finally{await b.close();server.closeAllConnections();server.close()}
})
