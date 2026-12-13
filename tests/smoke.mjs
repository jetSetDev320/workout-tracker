import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const root=resolve(process.cwd());
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
const server=createServer(async(req,res)=>{
  try{
    const pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
    const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
    if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403).end();return}
    const data=await readFile(file);
    res.writeHead(200,{'content-type':types[extname(file)]||'application/octet-stream','cache-control':'no-store'});res.end(data);
  }catch{res.writeHead(404).end('Not found')}
});
await new Promise(resolve=>server.listen(4173,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
try{
 const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 await page.goto('http://127.0.0.1:4173/',{waitUntil:'networkidle'});
 await page.getByRole('heading',{name:'Your training at a glance'}).waitFor();
 await page.evaluate(async()=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('workout-tracker',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
  const tx=db.transaction(['programmes','sessions','sets','settings'],'readwrite');
  const date=n=>{const d=new Date();d.setDate(d.getDate()-n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
  tx.objectStore('programmes').put({id:'programme-1',name:'Test A/B Plan',active:true});
  tx.objectStore('settings').put({id:'preferences',units:'lb',theme:'light'});
  const sessions=[{id:'session-old',programme:'programme-1',day:'Workout A',date:date(7),started:new Date(Date.now()-7*86400000).toISOString(),status:'done'},{id:'session-new',programme:'programme-1',day:'Workout B',date:date(0),started:new Date().toISOString(),status:'done'}];
  for(const s of sessions)tx.objectStore('sessions').put(s);
  const rows=[
   ['old-lat','session-old','ex-lat','Lat Pulldown',75,12,1],
   ['new-lat-1','session-new','ex-lat','Lat Pulldown',90,10,1],
   ['new-lat-2','session-new','ex-lat','Lat Pulldown',85,8,2],
   ['old-row','session-old','ex-row','Seated Cable Row',40,12,1],
   ['new-row','session-new','ex-row','Seated Cable Row',45,12,1],
   ['new-chest-row','session-new','ex-chest-row','Chest-Supported Row',35,10,1],
   ['new-curl','session-new','ex-curl','Lying Leg Curl',40,12,1]
  ];
  for(const [id,session,exercise,name,weight,reps,order] of rows)tx.objectStore('sets').put({id,session,exercise,name,weight,reps,order,status:'done',tracking:'weight_reps',rir:2});
  tx.objectStore('sets').put({id:'new-cardio',session:'session-new',exercise:'treadmill',name:'Treadmill',tracking:'time',duration:1800,weight:'',reps:'',status:'done'});
  await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)});
  db.close();
 });
 await page.reload({waitUntil:'networkidle'});
 await page.getByRole('heading',{name:'Your training at a glance'}).waitFor();
 assert.equal(await page.locator('.stat-card').nth(0).locator('strong').innerText(),'1','last-7-days sessions should be 1');
 assert.equal(await page.locator('.stat-card').nth(1).locator('strong').innerText(),'5','strength sets should exclude cardio');
 assert.match(await page.locator('body').innerText(),/6503\.6 lb·reps/,'overview volume should convert kg·reps to lb·reps exactly once');
 assert.match(await page.locator('body').innerText(),/Workout A \/ B/);
 assert.equal(await page.locator('.bottom-nav [data-nav]').count(),5);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'mobile overview must not overflow horizontally');

 await page.locator('[data-nav="progress"]').click();
 await page.getByRole('heading',{name:'Your training, over time'}).waitFor();
 assert.doesNotMatch(await page.locator('body').innerText(),/AVG RIR/,'imported placeholder RIR must not be presented as a meaningful average');
 await page.locator('[data-action="progress-exercises"]').first().click();
 await page.locator('[data-action="exercise-detail"][data-id="ex-lat"]').click();
 await page.getByRole('heading',{name:'Track what is improving'}).waitFor();
 assert.ok(await page.locator('svg.progress-chart').count()>0,'exercise progress chart should render');
 await page.locator('#progressExercise').selectOption('ex-lat');
 await page.locator('[data-action="metric"][data-value="volume"]').click();
 await page.getByRole('heading',{name:'Workout volume per workout'}).waitFor();
 assert.match(await page.locator('body').innerText(),/Workout volume per workout/);
 assert.match(await page.locator('body').innerText(),/3483\.3 lb·reps/,'volume should convert kg·reps to lb·reps exactly once');
 await page.locator('[data-action="metric"][data-value="e1rm"]').click();
 await page.getByRole('heading',{name:'Estimated 1RM per workout'}).waitFor();
 assert.match(await page.locator('body').innerText(),/Estimated 1RM per workout/);
 assert.match(await page.locator('body').innerText(),/Est\. 1RM/);

 await page.locator('[data-nav="analysis"]').click();
 await page.getByRole('heading',{name:'Is your training balanced?'}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'mobile analysis must not overflow horizontally');
 assert.match(await page.locator('body').innerText(),/Weekly sets by primary muscle/);
 assert.match(await page.locator('body').innerText(),/Forearms|Back|Hamstrings/);
 const cardioVisible=await page.locator('.mapping-row').filter({hasText:'Treadmill'}).count();
 assert.equal(cardioVisible,0,'timed cardio must not be classified as strength volume');
 const rowMuscle=page.locator('select[data-map-field="muscle"][data-id="ex-row"]');
 await rowMuscle.selectOption('Chest');
 await page.waitForFunction(()=>new Promise(resolve=>{const r=indexedDB.open('workout-tracker');r.onsuccess=()=>{const q=r.result.transaction('settings').objectStore('settings').get('analysis-mappings');q.onsuccess=()=>resolve(q.result?.mappings?.['ex-row']?.muscle==='Chest');q.onerror=()=>resolve(false)};r.onerror=()=>resolve(false)}));
 await page.reload({waitUntil:'networkidle'});
 await page.locator('[data-nav="analysis"]').click();
 await page.getByRole('heading',{name:'Is your training balanced?'}).waitFor();
 assert.equal(await page.locator('select[data-map-field="muscle"][data-id="ex-row"]').inputValue(),'Chest','exercise mapping should persist after reload');
 await page.locator('select[data-map-field="muscle"][data-id="ex-row"]').selectOption('Back');

 await page.setViewportSize({width:1280,height:900});
 await page.locator('[data-nav="home"]').click();
 await page.getByRole('heading',{name:'Your training at a glance'}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'desktop overview must not overflow horizontally');
 assert.deepEqual(errors,[],'browser console/runtime errors should be absent');
 console.log('PASS: overview, weekly stats, cardio exclusion, progress metrics, lb conversion, analysis, editable/persistent classifications, mobile and desktop layout; no browser errors.');
}finally{
 await browser.close();
 await new Promise(resolve=>server.close(resolve));
}
