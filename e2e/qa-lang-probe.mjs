import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const staging = path.join(root,'e2e/.staging-langqa'); fs.rmSync(staging,{recursive:true,force:true});
const dbPath = path.join(staging,'mongo-data'); fs.mkdirSync(dbPath,{recursive:true});
const procs=[]; const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function run(cmd,args,opts){ const out=fs.openSync(path.join(staging,opts.log),'a'); const c=spawn(cmd,args,{cwd:opts.cwd,env:{...process.env,...(opts.env||{})},detached:true,stdio:['ignore',out,out]}); c.unref(); procs.push(c); }
async function waitFor(url){ for(let i=0;i<120;i++){ try{const r=await fetch(url); if(r.ok) return;}catch{} await sleep(500);} throw new Error(url); }
run(path.join(os.homedir(),'.cache','mongodb-binaries','mongod-x64-ubuntu-8.2.6'),['--dbpath',dbPath,'--port','27199','--bind_ip','127.0.0.1','--quiet'],{cwd:root,log:'mongod.log'});
await sleep(2500);
run('node',['src/index.js'],{cwd:path.join(root,'apps/server'),log:'api.log',env:{NODE_ENV:'development',PORT:'5000',CLIENT_URL:'http://localhost:5173',MONGODB_URI:'mongodb://127.0.0.1:27199/cod-langprobe',JWT_ACCESS_SECRET:'langqa-access-secret-local-only-0123456789',JWT_REFRESH_SECRET:'langqa-refresh-secret-local-only-0123456789',BCRYPT_COST:'12',LOG_LEVEL:'error',RATE_LIMIT_AUTH_MAX:'1000',RATE_LIMIT_API_MAX:'10000',INTEGRATION_ENCRYPTION_KEY:'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'}});
await waitFor('http://localhost:5000/health');
run('node',[path.join(root,'node_modules/vite/bin/vite.js'),'preview','--port','5173','--strictPort'],{cwd:path.join(root,'apps/client'),log:'preview.log'});
await waitFor('http://localhost:5173');
const uid=Date.now().toString(36); const email=`qa-probe-${uid}@example.ma`;
const browser=await chromium.launch(); const ctx=await browser.newContext({viewport:{width:1280,height:900},locale:'en-GB'});
const page=await ctx.newPage();
async function findText(needle){ return page.evaluate((n)=>{
  const out=[];
  for(const el of document.querySelectorAll('body *')){
    if(el.children.length===0 && el.textContent && el.textContent.includes(n)){
      const r=el.getBoundingClientRect(); const cs=getComputedStyle(el);
      out.push({tag:el.tagName,cls:el.className?.toString().slice(0,80),text:el.textContent.trim().slice(0,120),visible:r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none',rect:[r.x,r.y,r.width,r.height].map(Math.round),parent:el.parentElement?.textContent?.trim().slice(0,160)});
    }
  } return out.slice(0,10);
},needle); }
async function switchLang(label){ await page.locator('button[aria-haspopup="listbox"][aria-label*=":"]').first().click(); await sleep(400);
  await page.locator('button[role="option"]').filter({hasText:label}).first().click(); await sleep(900); }
try{
 await page.goto('http://localhost:5173/register'); await sleep(700);
 await page.locator('#name').fill('QA Probe'); await page.locator('#email').fill(email);
 await page.locator('#workspaceName').fill('QA Probe Shop'); await page.locator('#password').fill('QaProbePass123!');
 await page.locator('#confirmPassword').fill('QaProbePass123!'); await page.locator('#language').selectOption('en');
 await page.getByRole('button',{name:/Create account/}).click(); await page.waitForURL('**/dashboard'); await sleep(1200);
 await page.getByRole('button',{name:'Create your first store'}).click();
 await page.locator('#new-store-name').fill('QA Store'); await page.getByRole('button',{name:'Create',exact:true}).click(); await sleep(1400);
 await page.goto('http://localhost:5173/products'); await sleep(900);
 await page.getByRole('button',{name:'New product'}).click(); await sleep(500);
 await page.locator('#product-name').fill('Probe Abaya'); await page.locator('#variant-0-sku').fill('P-1');
 await page.locator('#variant-0-price').fill('249'); await page.locator('#variant-0-cost').fill('90'); await page.locator('#variant-0-stock').fill('10');
 await page.getByRole('button',{name:'Create',exact:true}).click(); await sleep(1600);
 await page.goto('http://localhost:5173/orders'); await sleep(1100);
 await page.getByRole('button',{name:'Import CSV'}).first().click(); await sleep(400);
 await page.locator('#import-file').setInputFiles({name:'p.csv',mimeType:'text/csv',buffer:Buffer.from('external_order_id,customer_name,phone,city,address,sku,qty,unit_price,discount,shipping,source,notes\nEXT-P1,Fatima,0612345678,Casablanca,12 Rue,P-1,1,249,0,0,csv,x\n')});
 await page.getByRole('button',{name:/Uploading|Import/}).last().click(); await sleep(2800);
 await page.keyboard.press('Escape'); await sleep(400);
 await page.goto('http://localhost:5173/orders'); await sleep(1200);
 await switchLang('Français');
 console.log('FR orders Import CSV nodes:', JSON.stringify(await findText('Import CSV'),null,1));
 await page.goto('http://localhost:5173/finance'); await sleep(1800);
 console.log('FR finance Delivered nodes:', JSON.stringify(await findText('Delivered'),null,1));
 console.log('FR finance innerText:', (await page.evaluate(()=>document.body.innerText)).replace(/\n+/g,' | ').slice(0,2500));
 console.log('FR finance options:', await page.evaluate(()=>[...document.querySelectorAll('option')].map(o=>o.textContent.trim())));
 await switchLang('العربية'); await sleep(600);
 console.log('AR finance Delivered nodes:', JSON.stringify(await findText('Delivered'),null,1));
 // wrong password alert in EN too (message semantics)
 await page.locator('button[aria-haspopup="menu"]').first().click(); await sleep(400);
 await page.getByRole('menuitem').last().click(); await sleep(1300);
 await page.locator('#email').fill(email); await page.locator('#password').fill('Wrong123!');
 await page.locator('button[type="submit"]').first().click(); await sleep(1600);
 console.log('AR wrong-password alert:', await page.locator('[role="alert"]').allInnerTexts());
 const del=await page.request.post('http://localhost:5000/api/v1/auth/login',{data:{email,password:'QaProbePass123!'}});
 console.log('relogin',del.status());
 const del2=await page.request.post('http://localhost:5000/api/v1/pdpa/account/delete',{data:{email}});
 console.log('pdpa delete',del2.status());
} finally { await browser.close().catch(()=>{}); for(const c of procs){try{process.kill(-c.pid,'SIGTERM')}catch{}} }
