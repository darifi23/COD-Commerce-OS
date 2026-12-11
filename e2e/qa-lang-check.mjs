// Independent QA for language switching — local throwaway stack only.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import en from '../apps/client/src/i18n/en.js';
import fr from '../apps/client/src/i18n/fr.js';
import ar from '../apps/client/src/i18n/ar.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'e2e/screenshots/lang-qa');
fs.mkdirSync(shots, { recursive: true });
const results = []; const consoleErrors = []; const failedReqs = []; const badResponses = [];
function check(name, pass, evidence='') { results.push({name, pass: !!pass, evidence: String(evidence).slice(0,600)}); console.log(`${pass?'PASS':'FAIL'} ${name} :: ${String(evidence).slice(0,300)}`); }
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function waitFor(url, ms=60000){ const d=Date.now()+ms; while(Date.now()<d){ try{const r=await fetch(url); if(r.ok||r.status===404) return;}catch{} await sleep(500);} throw new Error('timeout '+url); }

// --- stack ---
const staging = path.join(root,'e2e/.staging-langqa'); fs.rmSync(staging,{recursive:true,force:true});
const dbPath = path.join(staging,'mongo-data'); fs.mkdirSync(dbPath,{recursive:true});
const mongodBin = path.join(os.homedir(),'.cache','mongodb-binaries','mongod-x64-ubuntu-8.2.6');
const procs=[];
function run(cmd,args,opts){ const out=fs.openSync(path.join(staging,opts.log),'a'); const c=spawn(cmd,args,{cwd:opts.cwd,env:{...process.env,...(opts.env||{})},detached:true,stdio:['ignore',out,out]}); c.unref(); procs.push(c); return c; }
run(mongodBin,['--dbpath',dbPath,'--port','27199','--bind_ip','127.0.0.1','--quiet'],{cwd:root,log:'mongod.log'});
await sleep(2500);
run('node',['src/index.js'],{cwd:path.join(root,'apps/server'),log:'api.log',env:{NODE_ENV:'development',PORT:'5000',CLIENT_URL:'http://localhost:5173',MONGODB_URI:'mongodb://127.0.0.1:27199/cod-langqa',JWT_ACCESS_SECRET:'langqa-access-secret-local-only-0123456789',JWT_REFRESH_SECRET:'langqa-refresh-secret-local-only-0123456789',BCRYPT_COST:'12',LOG_LEVEL:'error',RATE_LIMIT_AUTH_MAX:'1000',RATE_LIMIT_API_MAX:'10000',INTEGRATION_ENCRYPTION_KEY:'0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'}});
await waitFor('http://localhost:5000/health');
run('node',[path.join(root,'node_modules/vite/bin/vite.js'),'preview','--port','5173','--strictPort'],{cwd:path.join(root,'apps/client'),log:'preview.log'});
await waitFor('http://localhost:5173');
console.log('stack up');

const flat=(o,p='',r={})=>{for(const k in o){const v=o[k]; if(v&&typeof v==='object') flat(v,p+k+'.',r); else r[p+k]=v;} return r;};
const E=flat(en),F=flat(fr),A=flat(ar);
const uid = Date.now().toString(36);
const user = { name:`QA Lang ${uid}`, email:`qa-lang-${uid}@example.ma`, password:'QaLangPass123!', workspace:`QA Lang Shop ${uid}` };
const browser = await chromium.launch();
function watch(page,label){
  page.on('console',m=>{ if(m.type()==='error') consoleErrors.push(`${label}: ${m.text()}`); });
  page.on('pageerror',e=>consoleErrors.push(`${label} pageerror: ${e.message}`));
  page.on('requestfailed',r=>failedReqs.push(`${label}: ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  page.on('response',r=>{ if(r.status()>=400) badResponses.push(`${label}: ${r.status()} ${r.request().method()} ${r.url()}`); });
}
const overflow = page => page.evaluate(()=>({sw:document.documentElement.scrollWidth, iw:window.innerWidth, over:document.documentElement.scrollWidth-window.innerWidth, lang:document.documentElement.lang, dir:document.documentElement.dir, title:document.title, stored:localStorage.getItem('cco.locale')}));
const bodyText = page => page.evaluate(()=>document.body.innerText);
async function globe(page){ return page.locator('button[aria-haspopup="listbox"][aria-label*=":"]').first(); }
async function switchLang(page,label){ const g=await globe(page); await g.scrollIntoViewIfNeeded(); await g.click(); await sleep(500);
  let opt=page.locator('button[role="option"]').filter({hasText:label}).first();
  if(!(await opt.isVisible().catch(()=>false))){ console.log('switchLang retry, menu not open for',label); await g.click(); await sleep(500); }
  await opt.click({timeout:10000}); await sleep(700); }
async function shot(page,name){ await page.screenshot({path:path.join(shots,name+'.png')}); return `e2e/screenshots/lang-qa/${name}.png`; }
function englishLeftovers(text, dict){
  const hits=[];
  for(const [k,v] of Object.entries(E)){
    if(typeof v!=='string'||v.length<5) continue;
    if(dict[k]===v) continue; // same in target (cognate/brand)
    const clean=v.replace(/\{[^}]+\}/g,'').trim(); if(clean.length<5) continue;
    if(/^[A-Z0-9 ._-]+$/.test(clean)) continue; // acronyms/codes
    const esc=clean.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const re=new RegExp('(^|[^\\p{L}])'+esc+'([^\\p{L}]|$)','iu');
    const stripped=text.replace(/QA Lang Shop \S+|QA Lang \S+|QA Store|Ruffle Abaya QA|Fatima Zahra|Casablanca/g,'');
    if(re.test(stripped)) hits.push(`${k}="${clean}"`);
  }
  return [...new Set(hits)];
}

try {
 const ctx = await browser.newContext({viewport:{width:1280,height:900}, locale:'en-GB'});
 const page = await ctx.newPage(); watch(page,'main');
 // Register in EN via UI (register language select = en)
 await page.goto('http://localhost:5173/register'); await sleep(800);
 let o=await overflow(page); check('register pre-paint lang (en-GB browser)', o.lang==='en'&&o.dir==='ltr', JSON.stringify(o));
 await page.locator('#name').fill(user.name); await page.locator('#email').fill(user.email);
 await page.locator('#workspaceName').fill(user.workspace); await page.locator('#password').fill(user.password);
 await page.locator('#confirmPassword').fill(user.password);
 const regLang = page.locator('#language'); if(await regLang.count()) await regLang.selectOption('en');
 await page.getByRole('button',{name:/Create account/}).click();
 await page.waitForURL('**/dashboard',{timeout:20000}); await sleep(1200);
 o=await overflow(page); check('after register EN dashboard', o.lang==='en'&&o.title.includes('Dashboard'), JSON.stringify(o)+' '+await shot(page,'01-en-dashboard-1280'));
 // Seed: store, product, CSV order
 await page.getByRole('button',{name:'Create your first store'}).click();
 await page.locator('#new-store-name').fill('QA Store'); await page.getByRole('button',{name:'Create',exact:true}).click(); await sleep(1500);
 await page.goto('http://localhost:5173/products'); await sleep(1000);
 await page.getByRole('button',{name:'New product'}).click(); await sleep(600);
 o=await overflow(page); const modalBox = await page.evaluate(()=>{const d=document.querySelector('[role="dialog"]'); if(!d) return null; const r=d.getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height,parent:d.parentElement.tagName};});
 check('New product modal opens (portal)', !!modalBox && modalBox.y>=0, JSON.stringify(modalBox)+' '+await shot(page,'02-en-new-product-modal'));
 await page.locator('#product-name').fill('Ruffle Abaya QA');
 await page.locator('#variant-0-sku').fill('QA-SKU-1'); await page.locator('#variant-0-price').fill('249');
 await page.locator('#variant-0-cost').fill('90'); await page.locator('#variant-0-stock').fill('40');
 await page.getByRole('button',{name:'Create',exact:true}).click(); await sleep(1800);
 check('product created', (await bodyText(page)).includes('Ruffle Abaya QA'), '');
 await page.goto('http://localhost:5173/orders'); await sleep(1200);
 let txt=await bodyText(page); check('orders empty state EN', /No orders|Import CSV/.test(txt), txt.slice(0,200).replace(/\n/g,' | '));
 await page.getByRole('button',{name:'Import CSV'}).first().click(); await sleep(500);
 await page.locator('#import-file').setInputFiles({name:'qa.csv',mimeType:'text/csv',buffer:Buffer.from('external_order_id,customer_name,phone,city,address,sku,qty,unit_price,discount,shipping,source,notes\nEXT-QA-1,Fatima Zahra,0612345678,Casablanca,12 Rue QA,QA-SKU-1,2,249,0,0,csv,QA\n')});
 await page.getByRole('button',{name:/Uploading|Import/}).last().click(); await sleep(3000);
 txt=await bodyText(page); check('CSV import result EN', /Imported|Completed/.test(txt), txt.slice(0,300).replace(/\n/g,' | '));
 await page.keyboard.press('Escape'); await sleep(500);
 await page.goto('http://localhost:5173/orders'); await sleep(1500);
 txt=await bodyText(page); check('orders list has seeded order + badge EN', txt.includes('Fatima Zahra'), txt.slice(0,400).replace(/\n/g,' | ')+' '+await shot(page,'03-en-orders-1280'));
 // Orders filter URL sync
 const search = page.locator('input[type="search"], input[placeholder*="Search" i]').first();
 if(await search.count()){ await search.fill('Fatima'); await sleep(1200); check('orders search URL-sync', page.url().includes('Fatima')||page.url().includes('search'), page.url()); await page.goto('http://localhost:5173/orders'); await sleep(1000); }
 else check('orders search URL-sync', false, 'no search input found');

 // --- Switch EN->FR at 1280 ---
 await switchLang(page,'Français'); o=await overflow(page); txt=await bodyText(page);
 check('FR switch 1280: lang/dir/title/sidebar', o.lang==='fr'&&o.dir==='ltr'&&txt.includes('Commandes')&&o.title.includes('Commandes'), JSON.stringify(o));
 check('FR stored + globe label', o.stored==='fr' && (await (await globe(page)).innerText()).includes('Français'), await (await globe(page)).innerText());
 await shot(page,'04-fr-orders-1280');
 let left=englishLeftovers(txt,F); check('FR orders English leftovers', left.length===0, left.join('; ')||'none');
 // FR dashboard/products/customers/finance/settings scan
 for(const [route,frWord] of [['dashboard','Tableau de bord'],['products','Produits'],['customers','Clients'],['finance','Finance'],['settings','Paramètres']]){
   await page.goto('http://localhost:5173/'+route); await sleep(1300); txt=await bodyText(page); o=await overflow(page);
   left=englishLeftovers(txt,F);
   check(`FR /${route} translated, no EN leftovers, no overflow`, txt.includes(frWord)&&left.length===0&&o.over<=0, `title=${o.title} over=${o.over} leftovers=${left.join('; ')||'none'}`);
   if(route==='dashboard') await shot(page,'05-fr-dashboard-1280');
   if(route==='settings') await shot(page,'06-fr-settings-1280');
 }
 // FR money/percent/date samples from page text
 await page.goto('http://localhost:5173/finance'); await sleep(1500); txt=await bodyText(page);
 check('FR finance money format (comma decimal)', /\d,\d{2}/.test(txt), (txt.match(/[^\n]*\d,\d{2}[^\n]*/g)||[]).slice(0,3).join(' | '));
 check('FR percent format sample', /%/.test(txt) ? /\d,\d\s?%|\d\s?%/.test(txt) : true, (txt.match(/[^\n]*%[^\n]*/g)||[]).slice(0,3).join(' | ')||'no % on finance');
 // FR validation error (new product empty submit)
 await page.goto('http://localhost:5173/products'); await sleep(1000);
 await page.getByRole('button',{name:/Nouveau produit|New product/}).first().click(); await sleep(600);
 txt=await bodyText(page); check('FR new-product modal translated', !txt.includes('New product')&&/produit/i.test(txt), txt.slice(0,250).replace(/\n/g,' | ')+' '+await shot(page,'07-fr-new-product-modal'));
 await page.getByRole('button',{name:'Créer',exact:true}).click(); await sleep(900); txt=await bodyText(page);
 left=englishLeftovers(txt,F);
 check('FR validation error not English', left.length===0 && /requis|obligatoire|veuillez|doit/i.test(txt), txt.slice(0,400).replace(/\n/g,' | ')+' leftovers='+left.join(';'));
 await page.keyboard.press('Escape'); await sleep(400);

 // Settings select reflects FR, change to AR there
 await page.goto('http://localhost:5173/settings'); await sleep(1300);
 const selVal = await page.locator('#settings-language').inputValue().catch(()=>null);
 check('Settings select reflects FR', selVal==='fr', 'value='+selVal);
 await page.locator('#settings-language').selectOption('ar'); await sleep(900);
 o=await overflow(page); txt=await bodyText(page);
 check('Settings change to AR switches whole UI instantly + RTL', o.lang==='ar'&&o.dir==='rtl'&&txt.includes('الإعدادات'), JSON.stringify(o)+' '+await shot(page,'08-ar-settings-1280'));
 // save settings (button حفظ / Enregistrer / Save)
 const saveBtn = page.getByRole('button',{name:/حفظ|Enregistrer|Save/}).first();
 if(await saveBtn.count()){ await saveBtn.click(); await sleep(1500); txt=await bodyText(page); check('Settings save in AR (notice/error not English)', englishLeftovers(txt,A).length===0, txt.slice(0,300).replace(/\n/g,' | ')); }
 else check('Settings save in AR', false, 'no save button');

 // AR pages scan + overflow widths
 for(const route of ['dashboard','orders','products','customers','finance']){
   await page.goto('http://localhost:5173/'+route); await sleep(1400); txt=await bodyText(page); o=await overflow(page);
   left=englishLeftovers(txt,A);
   check(`AR /${route} RTL, no EN leftovers, no overflow @1280`, o.lang==='ar'&&o.dir==='rtl'&&o.over<=0&&left.length===0, `title=${o.title} over=${o.over} leftovers=${left.slice(0,8).join('; ')||'none'}`);
   if(route==='dashboard') await shot(page,'09-ar-dashboard-1280');
   if(route==='orders') await shot(page,'10-ar-orders-1280');
 }
 // AR money/date
 txt=await bodyText(page);
 await page.goto('http://localhost:5173/orders'); await sleep(1400); txt=await bodyText(page);
 check('AR orders money/date (د.م. or Arabic month)', /د\.م\.|دجنبر|MAD/.test(txt), (txt.match(/[^\n]*(د\.م\.|دجنبر|MAD)[^\n]*/g)||[]).slice(0,3).join(' | '));
 check('AR status badge translated (no raw enum)', !/\b(new|pending|confirmed|delivered|cancelled)\b/i.test(txt.replace(/Fatima Zahra|Ruffle Abaya QA|QA Store|EXT-QA-1/g,'')), txt.slice(0,500).replace(/\n/g,' | '));
 // AR validation error
 await page.goto('http://localhost:5173/products'); await sleep(1000);
 await page.locator('button').filter({hasText:/منتج/}).first().click().catch(async()=>{ await page.getByRole('button').nth(2).click(); });
 await sleep(700); txt=await bodyText(page);
 const createAr = page.getByRole('button',{name:'إنشاء',exact:true});
 if(await createAr.count()){ await createAr.click(); await sleep(900); txt=await bodyText(page); }
 left=englishLeftovers(txt,A);
 check('AR modal+validation not English', left.length===0, txt.slice(0,350).replace(/\n/g,' | ')+' leftovers='+left.slice(0,5).join(';')+' '+await shot(page,'11-ar-new-product-modal'));
 await page.keyboard.press('Escape'); await sleep(400);

 // Overflow + globe at widths in AR, then 390 switch cycle
 for(const w of [320,390,768,1920]){
   await page.setViewportSize({width:w,height:900}); await page.goto('http://localhost:5173/dashboard'); await sleep(1100); o=await overflow(page);
   const gbox = await (await globe(page)).boundingBox();
   check(`AR dashboard overflow @${w}, globe visible`, o.over<=0 && !!gbox && gbox.height>=44, `over=${o.over} globe=${JSON.stringify(gbox)} text=${await (await globe(page)).innerText()}`);
   if(w===390) await shot(page,'12-ar-dashboard-390');
   if(w===320) await shot(page,'13-ar-dashboard-320');
 }
 // 390: switch AR->EN->FR->AR via globe (mobile drawer closed; globe in header)
 await page.setViewportSize({width:390,height:844}); await page.goto('http://localhost:5173/orders'); await sleep(1200);
 const g390 = await (await globe(page)).boundingBox(); const g390txt = await (await globe(page)).innerText();
 check('390 globe shows عربي, >=44px', g390txt.includes('عربي')&&g390.height>=44&&g390.width>=44, `${g390txt} ${JSON.stringify(g390)}`);
 await switchLang(page,'English'); o=await overflow(page); txt=await bodyText(page);
 check('390 AR->EN via globe', o.lang==='en'&&o.dir==='ltr'&&txt.includes('Orders'), JSON.stringify(o)+' '+await shot(page,'14-en-orders-390'));
 check('390 globe shows EN', (await (await globe(page)).innerText()).includes('EN'), await (await globe(page)).innerText());
 await switchLang(page,'Français'); o=await overflow(page);
 check('390 EN->FR via globe, shows FR', o.lang==='fr'&&(await (await globe(page)).innerText()).includes('FR'), JSON.stringify(o));
 await switchLang(page,'العربية'); o=await overflow(page); txt=await bodyText(page);
 check('390 FR->AR via globe RTL', o.lang==='ar'&&o.dir==='rtl'&&txt.includes('الطلبات'), JSON.stringify(o)+' '+await shot(page,'15-ar-orders-390'));
 // mobile drawer RTL side
 const menuBtn = page.locator('header button').first(); await menuBtn.click(); await sleep(700);
 const drawer = await page.evaluate(()=>{const d=document.querySelector('[role="dialog"]'); if(!d) return null; const r=d.getBoundingClientRect(); const panel=d.querySelector('aside,div'); return {x:r.x,w:r.width,iw:window.innerWidth,text:d.innerText.slice(0,120)};});
 check('AR mobile drawer opens', !!drawer, JSON.stringify(drawer)+' '+await shot(page,'16-ar-drawer-390'));
 await page.keyboard.press('Escape'); await sleep(400);
 // overflow dashboard/orders/finance @390 AR
 for(const route of ['dashboard','orders','finance']){ await page.goto('http://localhost:5173/'+route); await sleep(1200); o=await overflow(page); check(`AR /${route} overflow @390`, o.over<=0, `over=${o.over}`); }

 // 320 overflow EN/FR too
 await page.setViewportSize({width:320,height:800});
 for(const [label,code] of [['English','en'],['Français','fr'],['العربية','ar']]){
   await page.goto('http://localhost:5173/dashboard'); await sleep(1000);
   const cur=await overflow(page); if(cur.lang!==code) await switchLang(page,label);
   await sleep(600); o=await overflow(page);
   check(`dashboard overflow @320 ${code}`, o.over<=0, `over=${o.over} lang=${o.lang}`);
   if(code==='ar') await shot(page,'13b-ar-dashboard-320-fixed');
 }
 await page.setViewportSize({width:390,height:844});
 // Keyboard: focus globe, Enter, ArrowDown, Escape, focus return
 await page.setViewportSize({width:1280,height:900}); await page.goto('http://localhost:5173/dashboard'); await sleep(1100);
 const g=await globe(page); await g.focus(); await page.keyboard.press('Enter'); await sleep(500);
 let kb = await page.evaluate(()=>({expanded:document.querySelector('button[aria-haspopup="listbox"][aria-label*=":"]')?.getAttribute('aria-expanded'), focused:document.activeElement?.textContent?.trim(), role:document.activeElement?.getAttribute('role')}));
 check('Keyboard Enter opens language menu, focus into menu', kb.expanded==='true', JSON.stringify(kb));
 await page.keyboard.press('ArrowDown'); await sleep(300);
 const kb2 = await page.evaluate(()=>document.activeElement?.textContent?.trim());
 check('Keyboard ArrowDown moves in menu', kb2!==kb.focused, `from=${kb.focused} to=${kb2}`);
 await page.keyboard.press('Escape'); await sleep(400);
 kb = await page.evaluate(()=>({expanded:document.querySelector('button[aria-haspopup="listbox"][aria-label*=":"]')?.getAttribute('aria-expanded'), focusedLabel:document.activeElement?.getAttribute('aria-label')}));
 check('Keyboard Escape closes + focus returns to globe', kb.expanded==='false'&&/اللغة|Language|Langue/.test(kb.focusedLabel||''), JSON.stringify(kb));
 // Keyboard select EN with arrows+Enter (menu order en,fr,ar; current ar)
 await g.focus(); await page.keyboard.press('Enter'); await sleep(400);
 await page.keyboard.press('Home'); await sleep(200); await page.keyboard.press('Enter'); await sleep(800);
 o=await overflow(page); check('Keyboard Home+Enter selects English', o.lang==='en', JSON.stringify(o));
 // back to AR for persistence tests (account should become ar)
 await switchLang(page,'العربية'); await sleep(1200); o=await overflow(page);
 check('pre-persistence AR set', o.lang==='ar'&&o.stored==='ar', JSON.stringify(o));
 // workspace locale via API readback
 const wsId = await page.evaluate(()=>localStorage.getItem('cco.workspaceId'));
 const wsRes = await page.request.get(`http://localhost:5000/api/v1/workspaces/${wsId}`,{headers:{'x-workspace-id':wsId}});
 const wsBody = await wsRes.text();
 check('workspace PATCH persisted locale=ar (API readback)', wsBody.includes('"locale":"ar"'), wsBody.slice(0,300));
 // navigate + refresh persistence
 await page.goto('http://localhost:5173/customers'); await sleep(1100); o=await overflow(page);
 check('AR persists across navigation', o.lang==='ar', JSON.stringify(o));
 await page.reload(); await sleep(1600); o=await overflow(page);
 check('AR persists across full refresh', o.lang==='ar'&&o.dir==='rtl', JSON.stringify(o));
 // dark mode toggle in AR + globe in dark
 await page.locator('button[aria-haspopup="menu"]').first().click(); await sleep(500);
 const darkBtn = page.getByRole('menuitemradio',{name:'داكن'}); 
 if(await darkBtn.count()){ await darkBtn.click(); await sleep(600); }
 const isDark = await page.evaluate(()=>document.documentElement.classList.contains('dark'));
 check('dark mode toggle (AR menu)', isDark, 'dark='+isDark+' '+await shot(page,'17-ar-dark-1280'));
 await switchLang(page,'Français'); o=await overflow(page);
 check('language switch in dark mode', o.lang==='fr'&&isDark, JSON.stringify(o)+' '+await shot(page,'18-fr-dark-1280'));
 await switchLang(page,'العربية'); await sleep(1000);
 // logout / login same profile
 await page.locator('button[aria-haspopup="menu"]').first().click(); await sleep(500);
 await page.getByRole('menuitem',{name:/تسجيل الخروج|Log out|Déconnexion/}).click(); await sleep(1500);
 check('logout lands on login', page.url().includes('/login'), page.url());
 // wrong-password error in current (AR) UI must not be English
 await page.locator('#email').fill(user.email); await page.locator('#password').fill('WrongPass123!');
 await page.locator('button[type="submit"]').first().click(); await sleep(1800); txt=await bodyText(page);
 left=englishLeftovers(txt,A);
 const alertAr = await page.locator('[role="alert"]').allInnerTexts().catch(()=>[]);
 check('AR login API error not English', left.length===0 && alertAr.join(' ').length>0 && /[\u0600-\u06FF]/.test(alertAr.join(' ')), 'ALERT='+alertAr.join(' | ')+' ;; '+txt.slice(0,350).replace(/\n/g,' | ')+' leftovers='+left.join(';')+' '+await shot(page,'19-ar-login-error'));
 // login correctly (no explicit auth choice) -> account AR
 await page.locator('#password').fill(user.password);
 await page.locator('button[type="submit"]').first().click(); await page.waitForURL('**/dashboard',{timeout:20000}); await sleep(1500);
 o=await overflow(page); check('logout/login restores account AR', o.lang==='ar'&&o.dir==='rtl', JSON.stringify(o));
 await ctx.close();

 // Fresh profile: cleared storage, browser en -> login -> account AR wins
 const ctx2 = await browser.newContext({viewport:{width:1280,height:900}, locale:'en-GB'});
 const p2 = await ctx2.newPage(); watch(p2,'fresh');
 await p2.goto('http://localhost:5173/login'); await sleep(900); o=await overflow(p2);
 check('fresh profile login page starts EN (browser)', o.lang==='en', JSON.stringify(o));
 await p2.locator('#email').fill(user.email); await p2.locator('#password').fill(user.password);
 await p2.locator('button[type="submit"]').first().click(); await p2.waitForURL('**/dashboard',{timeout:20000}); await sleep(1800);
 o=await overflow(p2); txt=await bodyText(p2);
 check('fresh profile login restores account AR (beats browser/local)', o.lang==='ar'&&o.dir==='rtl'&&txt.includes('لوحة التحكم'), JSON.stringify(o)+' '+await shot(p2,'20-ar-fresh-profile-login'));
 // logout, choose FR on login page explicitly, login -> FR wins + syncs to account
 await p2.locator('button[aria-haspopup="menu"]').first().click(); await sleep(500);
 await p2.getByRole('menuitem',{name:/تسجيل الخروج|Log out|Déconnexion/}).click(); await sleep(1500);
 await switchLang(p2,'Français'); o=await overflow(p2);
 check('login-page explicit FR choice', o.lang==='fr', JSON.stringify(o)+' '+await shot(p2,'21-fr-login-page'));
 // wrong password in FR
 await p2.locator('#email').fill(user.email); await p2.locator('#password').fill('WrongPass123!');
 await p2.locator('button[type="submit"]').first().click(); await sleep(1800); txt=await bodyText(p2);
 left=englishLeftovers(txt,F);
 const alertFr = await p2.locator('[role="alert"]').allInnerTexts().catch(()=>[]);
 check('FR login API error not English', left.length===0 && alertFr.join(' ').length>0, 'ALERT='+alertFr.join(' | ')+' ;; '+txt.slice(0,350).replace(/\n/g,' | ')+' leftovers='+left.join(';'));
 await p2.locator('#password').fill(user.password);
 await p2.locator('button[type="submit"]').first().click(); await p2.waitForURL('**/dashboard',{timeout:20000}); await sleep(2000);
 o=await overflow(p2); txt=await bodyText(p2);
 check('login-page FR wins over account AR', o.lang==='fr'&&txt.includes('Tableau de bord'), JSON.stringify(o));
 const wsId2 = await p2.evaluate(()=>localStorage.getItem('cco.workspaceId'));
 const wsRes2 = await p2.request.get(`http://localhost:5000/api/v1/workspaces/${wsId2}`,{headers:{'x-workspace-id':wsId2}});
 const wsBody2 = await wsRes2.text();
 check('login-page FR synced back to workspace locale', wsBody2.includes('"locale":"fr"'), wsBody2.slice(0,300));
 // adversarial: poison localStorage to en, reload while logged in -> account (fr) should win
 await p2.evaluate(()=>localStorage.setItem('cco.locale','en')); await p2.reload(); await sleep(2000); o=await overflow(p2);
 check('poisoned localStorage=en reload -> account FR wins', o.lang==='fr', JSON.stringify(o));
 // second workspace creation + switch if UI allows
 const wsSwitch = p2.locator('button[aria-label*="espace"], button[aria-label*="workspace" i]').first();
 check('workspace switcher present (2nd workspace not created - single-ws account)', await wsSwitch.count()>0, 'count='+await wsSwitch.count());
 // delete throwaway account via PDPA endpoint if exists
 const del = await p2.request.post('http://localhost:5000/api/v1/pdpa/account/delete',{data:{email:user.email}}).catch(e=>null);
 check('throwaway account deleted (PDPA)', !!del && del.status()<300, del?('status '+del.status()):'no response');
 await ctx2.close();
} catch(e){ check('SCRIPT COMPLETED WITHOUT FATAL', false, e.message+'\n'+e.stack?.split('\n').slice(0,4).join(' | ')); }
finally{
 await browser.close().catch(()=>{});
 for(const c of procs){ try{process.kill(-c.pid,'SIGTERM');}catch{ try{c.kill('SIGTERM');}catch{} } }
}
console.log('\n=== SUMMARY ===');
console.log(`checks: ${results.filter(r=>r.pass).length}/${results.length} pass`);
console.log('FAILURES:', JSON.stringify(results.filter(r=>!r.pass),null,1));
console.log('CONSOLE ERRORS:', JSON.stringify([...new Set(consoleErrors)],null,1));
console.log('FAILED REQUESTS:', JSON.stringify([...new Set(failedReqs)],null,1));
console.log('>=400 RESPONSES:', JSON.stringify([...new Set(badResponses)],null,1));
fs.writeFileSync(path.join(shots,'results.json'), JSON.stringify({results,consoleErrors,failedReqs,badResponses,userEmail:user.email},null,1));
