const { chromium } = require('playwright');
const { build } = require('esbuild');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const ar = require('../src/messages/ar.json');
const f = ar.flow;
async function smoke() {
  const [bundle, style] = await Promise.all([
    build({
      stdin: {
        contents: `
import {createRoot} from 'react-dom/client';
import {SessionInfo} from './src/app/(app)/sessions/session-words';
import {Directory} from './src/app/(app)/people/directory';
import {SessionAudioRecorder} from './src/components/mushaf/session-audio-recorder';
import {NewSessionForm} from './src/app/(app)/sessions/new-session-form';
import {Inbox} from './src/app/(app)/sessions/inbox';
import {SessionCounts} from './src/components/session-counts';
import {AppShell} from './src/components/app-shell';
import {ReaderDock} from './src/components/mushaf/reader-dock';
import {MushafView} from './src/components/mushaf/mushaf-view';
import {SendSessionButton} from './src/app/(app)/sessions/send-session-button';
import {ReviewComparison} from './src/components/mushaf/review-comparison';
import {ToolbarCustomization} from './src/app/(app)/profile/toolbar-customization';
import {mergeSessionMarkChanges} from './src/lib/mushaf/local-marks';
window.FontFace=class{async load(){}};
document.fonts.add=()=>{};
const root=createRoot(document.querySelector('main'));
window.compare=()=>{
  const mark={id:'mark',location:'78:1:1',word:'test',description:'detail',adopted:false};
  root.render(<ReviewComparison allowed reviews={[
    {id:'one',name:'A',status:'annotated_returned',items:[mark,{...mark,id:'voice',audio:'/sample.wav'}]},
    {id:'two',name:'B',status:'annotated_returned',items:[{...mark,id:'other'}]},
    {id:'three',name:'C',status:'pending',items:[]}
  ]}/>);
};
const contacts=[{personId:'t1',code:'100001',name:'أحمد'}];
const names={78:'النبأ',79:'النازعات'};
const settings={names,student:false,canEscalate:true,partner:'t1',reply:false,recording:[],base:[],revision:0,
  initial:{title:'',notes:'',manual:false,from:'78:1',to:'78:1',pages:[]}};
const types=[{id:1,code:'tanbeeh',name_ar:'تنبيه',color_hex:'#119944'},{id:2,code:'tajweed',name_ar:'تجويد',color_hex:'#9966ee'},
{id:3,code:'addition',name_ar:'زيادة',color_hex:'#2563eb'},
{id:4,code:'talqeen',name_ar:'تلقين',color_hex:'#ef4444'},
{id:5,code:'harakat_errors',name_ar:'تشكيل',color_hex:'#ea580c'},
{id:6,code:'ghunnah_errors',name_ar:'أخطاء الغنة',color_hex:'#0d9488'},
{id:7,code:'makhraj_errors',name_ar:'أخطاء المخارج والصفات',color_hex:'#7c3aed'},
{id:8,code:'madd_errors',name_ar:'أخطاء المدود',color_hex:'#2563eb'},
{id:9,code:'waqf_errors',name_ar:'أخطاء الوقف والابتداء',color_hex:'#be123c'},
{id:10,code:'rulings_errors',name_ar:'أخطاء الأحكام',color_hex:'#dc2626'}];
const subtypes=[
  {id:11,error_type_id:5,code:'vowel_form',name_ar:'تشكيل'},
  {id:12,error_type_id:7,code:'tafkhim_murraqaq',name_ar:'تفخيم المرقق'},
  {id:13,error_type_id:7,code:'tarqiq_mufakhham',name_ar:'ترقيق المفخم'},
  {id:14,error_type_id:2,code:'qalqalah',name_ar:'القلقلة'},
  {id:15,error_type_id:10,code:'leave_iqlaab',name_ar:'ترك الإقلاب'},
  {id:16,error_type_id:10,code:'leave_sakt',name_ar:'عدم تحقيق السكت'}
];
window.toolbarProfile=()=>root.render(<ToolbarCustomization owner="t" types={types} subtypes={subtypes}/>);
const lines=[[1,{kind:'header',chapterId:78}],[2,{kind:'words',markers:[],items:[{kind:'word',location:'78:1:1',text:'عَمَّ',codeV2:'عَمَّ'},{kind:'word',location:'78:1:2',text:'يَتَسَاءَلُونَ',codeV2:'يَتَسَاءَلُونَ'}]}]];
const initialMarks=[];
window.finalMarks = changes => mergeSessionMarkChanges(initialMarks, changes).map(mark => [mark.location, mark.typeId]);
const segments=[{verseKey:'78:1',startMs:1000,endMs:1600}];
lines[1][1].items.push({kind:'badge',verseKey:'78:1',verseNumber:1});
const router={replace:path=>window.redirect=path,push:path=>{window.path=path;window.render()},prefetch(){},refresh(){}};
window.router=router;
window.student=(page)=>{
  window.path='/mushaf/'+page;
  root.render(<>
    <SendSessionButton ctx={{...settings,student:true}} sessionId="demo" owner="student" initialGeneralNotes="" contacts={contacts} activePeerReviewId={null}/>
    <SessionAudioRecorder settingsPanel owner="student" sessionId="demo" page={page} chapters={[]} canSubmitToTeacher/>
  </>);
};
window.people=()=>root.render(<SessionCounts owner="s"><Directory owner="s" people={[
  {id:'a',name:'أحمد محمد عبدالله الطويل',code:'123456',watch:true,pending:3,errors:true},
  {id:'b',name:'خالد',code:'654321',flow:'teacher_marks'},
  {id:'c',name:'#987654',code:'987654',unsaved:true,auto:true,grantId:'grant',
    invitation:{id:'invite',pending:true,errors:true,audio:true}}
]}/></SessionCounts>);
window.counts=()=>{window.path='/sessions';root.render(<SessionCounts owner="s"><AppShell isAdmin={false}>
  <Inbox owner="s" queue={false} names={names}/>
</AppShell></SessionCounts>)};
window.shell=(admin)=>{window.path='/people';root.render(<AppShell isAdmin={admin}><div/></AppShell>)};
window.info=()=>root.render(<SessionInfo id="abc" title="sample" notes="notes"/>);
window.follow=()=>root.render(<Inbox owner="s" queue={false} names={names}/>);
window.many=()=>{window.largeList=true;root.render(<Inbox key="many" owner="s" queue={false} names={names}/>)};
window.render=()=>{
const page=+window.path.split('/').pop();
const owner=window.guest?undefined:'s';
const session=window.review?'id':null;
const fullPage=window.fullPage && Array.from({length:15},(_,i)=>[
  i+1, i===0 ? lines[0][1] : {...lines[1][1],markers:i===14?['hizb']:[]}
]);
root.render(<AppShell isAdmin={false} isSignedIn={!!owner}>
{session&&<SendSessionButton ctx={window.settings?settings:undefined} studentId="t1" sessionId="id" owner="t" initialGeneralNotes="" contacts={contacts} activePeerReviewId={null}/>}
<MushafView studentAudioUrl={window.audioTest} verseSegments={window.audioTest?segments:undefined} key={window.path} page={page} chapterNames={names} sessionId={session} lines={fullPage || (page===582?lines:[lines[0],[2,{...lines[1][1],items:[{kind:"word",location:"78:31:1",text:"إِنَّ",codeV2:"إِنَّ"}]}]])} history={session?[{id:'old',location:'78:1:2',readonly:true,historical:true,letterIndex:null,typeId:1,author:'test reviewer'}]:undefined} initialMarks={initialMarks} types={types} subtypes={subtypes} marksUnavailable={window.unavailable} canEdit={!window.unavailable} localStoreKey={session?'review:t:id':owner?'self:s':'guest'} isGuest={!owner} hrefBase="/mushaf/"/>
{!session&&<ReaderDock owner={owner} contacts={contacts}><NewSessionForm owner="s" chapters={[]} contacts={[{person_id:"t1",name:"أحمد"}]}/></ReaderDock>}</AppShell>)
};
window.path='/mushaf/582';window.render();
`,
        resolveDir: process.cwd(),
        loader: 'tsx',
      },
      jsx: 'automatic',
      loader: { '.css': 'empty' },
      bundle: true,
      write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [
        {
          name: 'test',
          setup(b) {
            b.onResolve(
              { filter: /^(next\/(navigation|link)|@\/lib\/(actions\/.*|supabase\/client))$/ },
              (a) => ({ path: a.path, namespace: 'mock' }),
            );
            b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
              contents: `
export const useRouter=()=>window.router,usePathname=()=>window.path;
export const useSelectedLayoutSegment=()=>null;
export const createClient=()=>({from:(table)=>table==='mushaf_errors'?
 {select(){return this},eq(){return this},order(){return this},range:async()=>({data:[
   {id:'e1',location:'78:31:1',error_type_id:2,subtype_id:9},
   {id:'e2',location:'78:1:1',error_type_id:1},
   {id:'e3',location:'78:1:1',error_type_id:2}
 ]})}:table==='quran_words'?{select:()=>({in:async()=>({data:[
 {location:'78:1:1',page:582,text_uthmani:'عَمَّ'},{location:'78:31:1',page:583,text_uthmani:'إِنَّ'}]})})}
 :table==='error_types'?{select:()=>({data:[{id:1,name_ar:'تنبيه'},{id:2,name_ar:'تجويد'}]})}
 :table==='error_subtypes'?{select:()=>({data:[{id:9,name_ar:'غنة'}]})}
 :table==='chapters'?{select:()=>({data:[{id:78,name_arabic:'النبأ'}]})}
 :({upsert:async()=>({}),select:async()=>({data:[
  {partner_id:'a',pending:3,unread:1,sent_unread:1,received_unread:0}
]})}),rpc:(name,args)=>{
  if(name==='mail_page'&&window.largeList){
    const start=Number(args.p_entry||0);
    const rows=Array.from({length:45},(_,i)=>({entry_id:String(i+1),session_id:String(i+1),
      box:args.p_box,status:'accepted',alias:'student '+(i+1),stamp:'2026-12-01T12:00:00Z'}));
    return Promise.resolve({data:rows.slice(start).filter(r=>r.alias.includes(args.p_query)).slice(0,21)});
  }
  if(name==='mail_page')return Promise.resolve({data:[{entry_id:'entry',session_id:'abc',box:args.p_box,
    page:583,mine:true,status:args.p_box==='received'?'accepted':'returned',alias:'test contact',stamp:'2026-12-01T12:00:00Z'}]});
  if(name==='adopt_review_items'){window.adopt=args;return Promise.resolve({error:null})}
  if(name==='review_recipients')return Promise.resolve({data:args.p_codes.filter(code=>code!=='000000').map(code=>({code,person:code}))});
  if(name==='save_session_settings'){window.savedSettings=args.p_settings;return Promise.resolve({data:true})}
  if(name==='save_contact'){window.contactSave=args;return Promise.resolve({error:null})}
  window.call=args;
  return {single:async()=>({data:{sid:'example',first_page:582,resume:!args.p_new}})};
}});
export const createSession=async (_,form)=>{window.started=Object.fromEntries(form);return {}},logout=()=>{},savePersonalMarks=async changes=>{window.savedChanges=changes;return {}},deleteWordCorrection=async()=>({});
export const uploadWordCorrection=async form=>{window.voice=Object.fromEntries(form);return {correction:{audioUrl:'test'}}};
export const removeRecitationTake=async()=>({});
export const startTeacherReview=async()=>{};
export const uploadSessionRecording=async form=>{window.studentClip=Object.fromEntries(form);return {error:'retry'}};
export const finishCorrection=async form=>{window.payload=Object.fromEntries(form);window.peers=form.getAll('peerCode');return window.ok?{success:'pending'}:{error:'test'}};
export const createAndSubmitQuickRecitationSession=async form=>{window.sent=Object.fromEntries(form);return {error:'test'}};
export default 'a';`,
            }));
          },
        },
      ],
    }),
    require('postcss')([require('@tailwindcss/postcss')()]).process(
      fs.readFileSync('src/app/globals.css', 'utf8'),
      { from: 'src/app/globals.css' },
    ),
  ]);
  const ios = process.env.GHARS_WEBKIT === '1';
  const browser = ios ? await require('playwright').webkit.launch({executablePath:process.env.GHARS_WEBKIT_PATH}) : await chromium.launch({
    channel: 'chrome',
    args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  try {
    const p = await browser.newPage(require('playwright').devices[ios?'iPhone 13':'Pixel 5']);
    p.setDefaultTimeout(4000);
    const errors = [];
    p.on('pageerror', (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    await p.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<html dir="rtl" lang="ar"><meta name="viewport" content="width=device-width, initial-scale=1"><main></main></html>' }),
    );
    async function mount(mode) {
      await p.goto('https://ghars.test');
      await p.evaluate((m) => {
        window.guest = m === 'guest';
        window.review = m === 'review'||m==='settings'||m==='playback';
        if(m==='playback'){
          // Silent PCM exercises the browser's real player without recording a user.
          const wav=new Uint8Array(44+8000*5*2);
          const view=new DataView(wav.buffer);
          const write=(at,text)=>wav.set(new TextEncoder().encode(text),at);
          write(0,'RIFF');write(8,'WAVEfmt ');write(36,'data');
          for(const [at,value] of [[4,wav.length-8],[16,16],[24,8000],[28,16000],[40,wav.length-44]])view.setUint32(at,value,true);
          for(const [at,value] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(at,value,true);
          window.audioTest=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));
          const NativeAudio=window.Audio;
          window.Audio=class extends NativeAudio{constructor(url){super(url);window.segment=this}};
        }
        window.settings = m==='settings';
      }, mode);
      await p.addStyleTag({
        content: style.css + fs.readFileSync('src/components/mushaf/mushaf.css', 'utf8'),
      });
      await p.addScriptTag({ content: bundle.outputFiles[0].text });
      await p.locator('.qw').first().waitFor();
    }
    const click = (t) => p.getByText(t, { exact: true }).first().click();
    async function eraseWordMark(word) {
      await p.locator('[data-tool="tanbeeh"]').click();
      await word.tap();
      await p.getByRole('dialog').getByRole('button', { name: new RegExp('^' + f.erase + ' ·') }).first().click();
      await p.keyboard.press('Escape');
    }
    async function options(){
      await p.getByLabel(ar.mushaf.settings).click();
      await click(ar.mushaf.recordingTools);
    }
    const originalViewport = p.viewportSize();
    await mount('settings');
    await p.evaluate(()=>{
      localStorage.setItem('ghars:toolbars:t:session:id','tajweed');
      window.fullPage=true;
      window.render();
    });
    await p.locator('.mushaf-lines [data-line="15"]').waitFor();
    for (const [width,height] of [[320,740],[812,375]]) {
      await p.setViewportSize({width,height});
      const layout = await p.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const toolbar = document.querySelector('.teacher-tools');
        const controls = [...toolbar.querySelectorAll('[data-tool], .correction-toolbar-recorder .icon-btn, .correction-toolbar-more')];
        const line = document.querySelector('.mushaf-lines [data-line="15"]').getBoundingClientRect();
        const frame = document.querySelector('.mushaf-lines').getBoundingClientRect();
        const bar = toolbar.getBoundingClientRect();
        return {
          controls: controls.map(control => control.getBoundingClientRect().toJSON()),
          bar: bar.toJSON(), lineBottom: line.bottom, frameBottom: frame.bottom,
          height: innerHeight, scrollHeight: document.documentElement.scrollHeight,
        };
      });
      const {controls, bar, lineBottom, frameBottom, height: viewportHeight, scrollHeight} = layout;
      assert.equal(controls.length,9);
      assert(controls.every(rect =>
        Math.abs(rect.top + rect.height / 2 - (controls[0].top + controls[0].height / 2)) <= 1 &&
        rect.left >= bar.left && rect.right <= bar.right), JSON.stringify(layout));
      assert(Math.abs(bar.bottom - viewportHeight) <= 1 && lineBottom <= frameBottom + 1 &&
        frameBottom <= bar.top && scrollHeight <= viewportHeight, JSON.stringify(layout));
    }
    await p.evaluate(()=>localStorage.removeItem('ghars:toolbars:t:session:id'));
    await p.setViewportSize(originalViewport);
    await mount('guest');
    await p.locator('[data-tool="addition"]').click();
    await p.locator('.qw').first().click({delay:520});
    await p.locator('.qw[data-before]').waitFor();
    await p.keyboard.press('ArrowLeft');
    await p.waitForFunction(()=>window.path.endsWith('583'));
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(()=>window.path.endsWith('582'));
    await p.locator('.qw[data-before]').waitFor();
    await mount('guest');
    await p.locator('.qw[data-before]').waitFor();
    assert.equal(await p.evaluate(()=>window.savedChanges),undefined);
    await p.getByLabel(ar.mushaf.settings).click();
    await click(ar.mushaf.guestSend);
    await p.getByText(ar.nav.guestBlockedTitle).waitFor();
    await mount('signed');
    await p.evaluate(()=>{
      window.path='/mushaf/580';
      window.unavailable=true;
      window.router.refresh=()=>{window.unavailable=false;window.render()};
      window.render();
    });
    await p.getByText(ar.mushaf.marksUnavailable,{exact:false}).first().waitFor();
    assert.equal(await p.locator('.mark-tools').count(),0);
    await click(f.retry);
    await p.getByText(ar.mushaf.marksUnavailable,{exact:false}).first().waitFor({state:'hidden'});
    await p.locator('.mark-tools').waitFor();
    assert.deepEqual(await p.locator('.mark-tools [data-tool]').evaluateAll(nodes=>nodes.map(n=>n.dataset.tool)),['talqeen','tanbeeh','harakat_errors','tajweed','addition']);
    assert.equal(await p.locator('.reader-dock').count(),0);
    await p.locator('[data-tool="addition"]').click();
    await p.locator('.qw').first().click({delay:520});
    await p.locator('.qw[data-before]').waitFor();
    await p.locator('.qw').first().click({delay:520});
    await p.locator('.qw[data-before]').waitFor({state:'detached'});
    await p.waitForFunction(()=>window.savedChanges?.some(c=>c.removeIds.length));
    const started=Date.now();
    await mount('signed');
    console.log('Mock reader to first word (ms)',Date.now()-started);
    for (const [width,height] of [[320,740],[375,812],[812,375],[430,740],[768,1024],[1024,768],[1440,900],[900,1440]]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(()=>document.documentElement.style.fontSize='125%');
      await p.waitForTimeout(120);
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if(process.env.GHARS_CAPTURE==='1') await p.screenshot({path:'docs/devices/'+width+'x'+height+'.png',scale:'css'});
      await p.evaluate(()=>document.documentElement.style.fontSize='');
    }
    await p.setViewportSize({ width: 375, height: 760 });
    await p.getByRole('button',{name:ar.nav.menu,exact:true}).focus();
    await p.keyboard.press('Enter');
    await p.locator('dialog nav').first().waitFor();
    await p.keyboard.press('Escape');
    await p.locator('dialog nav').first().waitFor({state:'hidden'});
    await p.getByRole('button',{name:ar.nav.menu,exact:true}).click();
    await p.locator('dialog nav').first().waitFor();
    assert.deepEqual(await p.locator('dialog nav').first().locator('.menu-item').allTextContents(),
      [ar.nav.mushaf, ar.nav.people, ar.nav.sessions]);
    assert.deepEqual(await p.locator('dialog nav a').evaluateAll(links=>links.map(link=>link.getAttribute('href'))),
      ['/', '/people', '/sessions', '/profile']);
    await p.getByRole('button',{name:ar.nav.logout}).waitFor();
    await p.keyboard.press('Escape');
    await options();
    await click(f.live);
    await p.getByLabel(f.searchStudent).fill('أحم');
    await click('أحمد');
    await p.waitForFunction(() => window.started?.personId === 't1');
    await p.keyboard.press('Escape');

    await p.getByLabel(ar.mushaf.settings).click();
    await click(f.week);
    await p.getByText('أحمد').click();
    await click(f.apply);
    if (!ios) {
    await options();
    await click(ar.sessions.audio.recordFromList);
    await click(f.pause);
    await p.context().setOffline(true);
    await click(f.resume);
    const pageJump = p.getByLabel(f.jump, { exact: true });
    assert.equal(await pageJump.innerText(), '٥٨٢');
    await pageJump.click();
    await p.getByPlaceholder(f.page).fill('٥٨٣');
    await p.waitForFunction(() => window.path.endsWith('583'));
    await p.waitForTimeout(1200);
    await click(f.stop);
    await p.locator('audio').waitFor();
    await p.locator('dialog').getByLabel(f.select).selectOption('t1');
    await click(f.sendTo + ' أحمد');
    await p.getByText(f.offline).waitFor();
    assert.equal(await p.evaluate(()=>window.sent),undefined);
    await p.context().setOffline(false);
    await mount('signed');
    await options();
    await click(f.pending);
    await p.locator('audio').waitFor();
    await click(f.other);
    await click(f.local);
    await p.setViewportSize({width:320,height:740});
    assert(await p.locator('.reader-dock').evaluate(el => el.scrollWidth <= el.clientWidth));
    await p.setViewportSize({width:375,height:760});
    await p.getByLabel(f.localLibrary).click();
    await p.locator('dialog .menu-item').first().click();
    await p.locator('audio').waitFor();
    assert.equal(await p.evaluate(() => window.sent), undefined);
    if (process.env.GHARS_SCREENSHOTS)
      await p.screenshot({ path: process.env.GHARS_SCREENSHOTS + '/ghars-save.png' });
    await click(f.other);
    await click(f.cloud);
    await p.waitForFunction(() => window.sent);
    assert.deepEqual(
      await p.evaluate(() => [window.sent.pages, window.sent.privateSave, window.sent.audio.size > 0]),
      ['582,583', 'true', true],
    );
    await p.locator('dialog').getByLabel(f.select).selectOption('code');
    await p.getByPlaceholder(f.code).fill('١٢٣٤٥٦');
    await p.locator('dialog .btn-primary').click();
    await p.waitForFunction(() => window.sent.teacherCode === '123456');
    assert.equal(await p.evaluate(() => window.sent.deliveryMode), 'direct');
    await p.locator('dialog').getByLabel(f.select).selectOption('public');
    await p.locator('dialog .btn-primary').click();
    await p.waitForFunction(
      () => window.sent.privateSave === 'false' && window.sent.deliveryMode === 'public',
    );
    }
    await mount('playback');
    const top=p.locator('.reader-top');
    await p.setViewportSize({width:320,height:740});
    assert(await top.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await top.getByLabel(f.play,{exact:true}).click();
    await p.waitForFunction(()=>document.querySelector('audio').currentTime>0.15);
    await top.getByLabel(f.pause,{exact:true}).click();
    const pausedAt=await p.evaluate(()=>document.querySelector('audio').currentTime);
    await p.waitForTimeout(120);
    assert.equal(await p.evaluate(()=>document.querySelector('audio').currentTime),pausedAt);
    await top.getByLabel(f.play,{exact:true}).click();
    await p.waitForFunction(t=>document.querySelector('audio').currentTime>t,pausedAt);
    await p.locator('.ayah.has-audio').first().tap();
    await p.waitForFunction(()=>window.segment?.currentTime>=1 && !window.segment.paused && document.querySelector('audio').paused);
    await p.waitForFunction(()=>window.segment.paused && window.segment.currentTime>=1.6);
    assert(await p.evaluate(()=>window.segment.currentTime<1.9));
    await p.locator('.qw').first().tap();
    await p.locator('dialog[open] button[aria-pressed]').first().waitFor();
    await p.keyboard.press('Escape');
    await p.setViewportSize({width:375,height:760});
    await mount('review');
    await p.setViewportSize({width:360,height:800});
    const sessionMenu = p.getByRole('button', { name: ar.nav.menu, exact: true });
    await sessionMenu.tap();
    const menu = p.getByRole('dialog').getByRole('link', { name: ar.nav.sessions, exact: true });
    assert.equal(await menu.getAttribute('href'), '/sessions');
    await p.keyboard.press('Escape');
    await p.locator('.hrow-name').tap();
    const tanbeeh = p.locator('.mark-tools [data-tool="tanbeeh"]');
    await tanbeeh.tap();
    assert.equal(await tanbeeh.getAttribute('aria-pressed'), 'true');
    await p.locator('.mark-tools [data-tool="talqeen"]').tap();
    if(!ios){
      const mic=p.locator('.teacher-tools button.touch-none');
      await mic.tap();
      await p.locator('.qw').first().tap();
      await p.evaluate(()=>{
        const devices=navigator.mediaDevices;
        window.realMic=devices.getUserMedia.bind(devices);
        devices.getUserMedia=()=>Promise.reject(new DOMException('denied','NotAllowedError'));
      });
      await mic.click();
      await p.getByText(f.micDenied).waitFor();
      await p.evaluate(()=>{
        navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{
          window.grantMic=async()=>{
            const stream=await window.realMic({audio:true});
            window.lateTrack=stream.getAudioTracks()[0];
            resolve(stream);
          };
        });
      });
      await mic.click({delay:450});
      await p.evaluate(()=>window.grantMic());
      await p.waitForFunction(()=>window.lateTrack.readyState==='ended');
      await p.evaluate(()=>{navigator.mediaDevices.getUserMedia=window.realMic});
      await mic.click();
      await p.getByLabel(f.micStop).waitFor();
      await click(ar.people.cancel);
      assert.equal(await p.evaluate(()=>window.voice),undefined);
      await mic.tap();
      await p.getByLabel(f.micStop).waitFor();
      await p.waitForTimeout(1000);
      await p.context().setOffline(true);
      await mic.tap();
      await p.getByText(f.retry,{exact:true}).waitFor();
      await click(f.finish);
      await click(f.send);
      await p.getByText(f.voicePending).waitFor();
      await p.keyboard.press('Escape');
      await p.context().setOffline(false);
      await mount('review');
      await click(f.retry);
      await p.waitForFunction(()=>window.voice?.audio.size>0);
      assert.equal(await p.evaluate(()=>window.voice.location),'78:1:1');
      await mount('review');
    }
    const pastWord=p.locator('.qw').last();
    await p.setViewportSize({width:320,height:740});
    await p.locator('.teacher-tools').waitFor();
    assert(await p.locator('.teacher-tools').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await click(f.tajweed);
    await click(f.generalTajweed);
    await click(f.addition);
    const boxes=()=>p.locator('.qw').evaluateAll(words=>words.map(w=>[w.offsetWidth,w.offsetLeft,w.textContent]));
    const before=await boxes();
    await p.locator('.qw').first().click({delay:520});
    await p.locator('.qw[data-before]').waitFor();
    assert.equal(await p.locator('dialog[open]').count(),0);
    if(process.env.GHARS_SCREENSHOTS) await p.screenshot({path:process.env.GHARS_SCREENSHOTS+'/gap.png'});
    assert.deepEqual(await boxes(),before);
    await eraseWordMark(p.locator('.qw').first());
    await click(f.addition);
    await pastWord.tap();
    await p.getByLabel(f.beforeLetter+' ٢').click();
    await p.getByLabel(f.markNote).fill('test');
    if(process.env.GHARS_SCREENSHOTS) await p.screenshot({path:process.env.GHARS_SCREENSHOTS+'/inside.png'});
    await p.locator('dialog').getByText(ar.people.save,{exact:true}).click();
    await p.locator('.qw[data-inner]').waitFor();
    assert.deepEqual(await boxes(),before);
    await eraseWordMark(pastWord);
    await p.setViewportSize({width:375,height:760});
    await p.locator('[data-tool="tanbeeh"]').click();
    const listen = p.getByRole('button',{name:ar.listening.mode,exact:true});
    await p.evaluate(() => {
      window.listenEvents = [];
      window.originalAudio = window.Audio;
      window.Audio = class {
        constructor(url) { this.url = url; }
        async play() { window.listenEvents.push(['play', this.url]); }
        pause() { window.listenEvents.push(['pause', this.url]); }
      };
    });
    await listen.tap();
    const word = p.locator('.qw').first();
    const verseEnd = p.locator('.ayah').first();
    await word.tap();
    assert.equal(await word.getAttribute('aria-pressed'), 'true');
    assert.equal(await p.getByRole('dialog').count(), 0);
    await verseEnd.tap();
    assert.equal(await verseEnd.getAttribute('aria-pressed'), 'true');
    const events = await p.evaluate(() => window.listenEvents);
    assert.match(events[0][1], /^https:\/\/audio\.qurancdn\.com\/wbw\//);
    assert.deepEqual(events[1], ['pause', events[0][1]]);
    assert.match(events[2][1], /mirrors\.quranicaudio\.com.*Husary_64kbps/);
    await p.locator('[data-tool="tanbeeh"]').click();
    assert.equal(await listen.getAttribute('aria-pressed'), 'false');
    await p.evaluate(() => { window.Audio = window.originalAudio; });
    console.log('Mushaf word and ayah listening passed');
    const beforeLetter = await boxes();
    await p.locator('.qw').first().tap();
    const letter = p.locator('dialog[open] button[aria-pressed]').first();
    await letter.tap();
    await p.locator('dialog[open] button[aria-pressed="true"]').first().waitFor();
    await p.touchscreen.tap(8, 8);
    await p.locator('dialog[open]').waitFor({state:'hidden'});
    const glyph = p.locator('.qw .marked-glyph').first();
    await glyph.waitFor();
    assert.match(await glyph.evaluate(el=>getComputedStyle(el).backgroundImage), /linear-gradient/);
    assert.deepEqual(await boxes(), beforeLetter);
    await eraseWordMark(p.locator('.qw').first());
    await pastWord.tap();
    await click(f.prior);
    await p.getByText('test reviewer',{exact:false}).waitFor();
    await p.keyboard.press('Escape');
    await p.evaluate(()=>sessionStorage.setItem('ghars:hide:review:t:id','1'));
    await pastWord.tap();
    await p.getByText(f.prior,{exact:true}).waitFor();
    await p.keyboard.press('Escape');
    await p.getByLabel(f.jump,{exact:true}).click();
    await click(f.verse);
    await p.getByLabel(f.verse,{exact:true}).selectOption('31');
    await click(f.go);
    await p.waitForFunction(()=>window.path.endsWith('583'));
    await p.getByLabel(f.jump,{exact:true}).click();
    await p.getByText(f.lastPosition,{exact:false}).click();
    await p.waitForFunction(()=>window.path.endsWith('582'));
    if (process.env.GHARS_SCREENSHOTS)
      await p.screenshot({ path: process.env.GHARS_SCREENSHOTS + '/ghars-teacher.png' });
    await p.locator('[data-tool="tanbeeh"]').click();
    await p.locator('.qw').first().click({delay:520});
    await eraseWordMark(p.locator('.qw').first());
    assert.equal(await p.locator('[data-tool="flag"]').count(),0);
    await p.locator('.qw').first().click({delay:520});
    await p.keyboard.press('ArrowLeft');
    await p.waitForFunction(()=>window.path.endsWith('583'));
    await p.keyboard.press('ArrowRight');
    await p.waitForFunction(()=>window.path.endsWith('582'));
    await click(f.finish);
    await click(f.moreSettings);
    await p.getByText(ar.peers.consent).waitFor();
    await p.locator('textarea').fill('ملاحظة');
    if (process.env.GHARS_SCREENSHOTS)
      await p.screenshot({ path: process.env.GHARS_SCREENSHOTS + '/ghars-notes.png' });
    await click(f.send);
    await p.waitForFunction(() => window.payload);
    assert.deepEqual(
      await p.evaluate(() => [
        window.payload.finishTarget,
        window.payload.notes,
        window.finalMarks(JSON.parse(window.payload.changes)),
      ]),
      ['student', 'ملاحظة', [['78:1:1', 1]]],
    );
    await p.evaluate(()=>window.ok=true);
    await click(f.sendNext);
    await p.waitForFunction(()=>window.redirect==='/sessions?sent=pending&next=1');
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('ghars:students:t')).t1.page),582);
    await p.evaluate(()=>window.follow());
    await p.waitForSelector('a[href="/mushaf/session/abc/583"]');
    assert.equal(await p.locator('a[href*="/review"]').count(),0);
    await click(ar.inbox.sent);
    await p.getByText('test contact').waitFor();
    await click(ar.inbox.received);
    await p.getByText(ar.inbox.open).waitFor();
    await p.evaluate(()=>window.info());
    await p.waitForTimeout(100);
    await p.evaluate(()=>window.dispatchEvent(new CustomEvent('ghars:settings')));
    await p.getByRole('dialog', { name: f.readerSettings }).waitFor();
    await click(f.markedWords);
    const list=p.getByRole('dialog',{name:f.markedWords});
    await list.getByText('غنة', { exact: true }).waitFor();
    assert.equal(await list.locator('li').count(), 3);
    assert.equal(await list.locator('li a').first().getAttribute('href'),'/mushaf/session/abc/582#word-78:1:1');
    await p.keyboard.press('Escape');
    await p.getByText('notes').waitFor();
    const listStart=Date.now();
    await p.evaluate(()=>window.many());
    await p.waitForFunction(()=>document.querySelectorAll('li').length===20);
    for(const n of [40,45]){
      await p.locator('li').last().scrollIntoViewIfNeeded();
      await p.waitForFunction(count=>document.querySelectorAll('li').length===count,n);
    }
    assert.equal(new Set(await p.locator('li strong').allTextContents()).size,45);
    console.log('Mock inbox through 45 rows (ms)',Date.now()-listStart);
    await p.getByRole('searchbox').fill('٤٥');
    await p.waitForFunction(()=>document.querySelectorAll('li').length===1);
    assert.equal(await p.locator('li strong').textContent(),'student 45');
    for(const admin of [false,true]){
      await p.evaluate(value=>window.shell(value),admin);
      await p.locator('.app-tabs').waitFor();
      assert.deepEqual(await p.locator('.app-tabs a').allTextContents(),[ar.nav.mushaf,ar.nav.people,ar.nav.sessions]);
      await p.getByRole('button',{name:ar.nav.menu,exact:true}).click();
      await p.locator('dialog nav').first().waitFor();
      assert.equal(await p.locator('dialog a[href="/admin"]').count(),admin ? 1 : 0);
      assert.equal(await p.locator('dialog a[href="/profile"]').count(),1);
      await p.getByRole('button',{name:ar.nav.logout}).waitFor();
      await p.keyboard.press('Escape');
    }
    if(!ios){
      await p.evaluate(()=>{window.SpeechRecognition=undefined;window.webkitSpeechRecognition=undefined;window.student(582)});
      await p.getByRole('button',{name:new RegExp(ar.sessions.audio.start)}).click();
      await p.getByRole('button',{name:new RegExp(ar.sessions.audio.stop)}).waitFor();
      await p.evaluate(()=>window.student(583));
      await p.waitForTimeout(1200);
      await p.getByRole('button',{name:new RegExp(ar.sessions.audio.stop)}).click();
      await p.getByRole('button', { name: ar.sessions.audio.uploadAndSend, exact: true }).click();
      await p.getByLabel(f.sessionTitle).fill('student session');
      await click(f.deliver);
      await p.waitForFunction(()=>window.studentClip);
      assert.equal(await p.evaluate(()=>window.studentClip.pages),'582,583');
      assert.equal(await p.evaluate(()=>JSON.parse(window.studentClip.settings).title),'student session');
      const id=await p.evaluate(()=>window.studentClip.uploadId);
      await mount('review');
      await p.evaluate(()=>window.student(583));
      await p.getByText(f.recover).waitFor();
      await click(ar.sessions.audio.uploadAndSend);
      assert.equal(await p.getByLabel(f.sessionTitle).inputValue(),'student session');
      await click(f.deliver);
      await p.waitForFunction(()=>window.studentClip);
      assert.equal(await p.evaluate(()=>window.studentClip.uploadId),id);
    }
    await p.evaluate(()=>window.counts());
    await p.locator('.app-tabs .mail-count').first().waitFor();
    assert.deepEqual(await p.locator('.app-tabs .mail-count').allTextContents(),['٣','١']);
    assert.deepEqual(await p.locator('main nav button .mail-count').allTextContents(),['٣','١']);
    await p.evaluate(()=>window.people());
    await p.setViewportSize({width:320,height:740});
    const search=p.getByRole('searchbox');
    await search.waitFor();
    assert.deepEqual(await p.locator('ol li').first().locator('a[href^="/sessions"]').allTextContents(),['٣','١']);
    assert.equal(await p.locator('ol a[href^="/watch/"]').count(),1);
    assert(await p.locator('ol').evaluate(el=>el.scrollWidth<=el.clientWidth));
    const people = ar.people;
    const share = p.getByRole('checkbox',{name:people.shareHistory});
    await p.getByRole('button',{name:new RegExp(people.add)}).click();
    assert(await share.isChecked());
    assert.equal(await p.locator('dialog [type=checkbox]').count(),3);
    assert.equal(await p.getByLabel(people.escalate).isChecked(),false);
    assert.equal(await p.getByLabel(people.auto).isChecked(),false);
    await p.getByLabel(people.code).fill('222222');
    await p.getByLabel(people.name).fill('مستخدم جديد');
    await click(people.save);
    await p.locator('dialog').waitFor({state:'hidden'});
    const savedRights = () => p.evaluate(() => [window.contactSave.p_errors,window.contactSave.p_history,window.contactSave.p_audio]);
    assert.deepEqual(await savedRights(),[true,true,true]);

    const ahmed = p.locator('ol li').first();
    const openAhmed = () => ahmed.getByRole('button',{name:new RegExp(people.more)}).click();
    await openAhmed();
    await click(people.edit);
    assert(await share.evaluate(input=>input.indeterminate));
    await click(people.save);
    await p.locator('dialog').waitFor({state:'hidden'});
    assert.deepEqual(await savedRights(),[true,false,false]);

    await openAhmed();
    await click(people.grantSharing);
    assert(await share.isChecked());
    await share.uncheck();
    await click(people.save);
    await p.locator('dialog').waitFor({state:'hidden'});
    assert.deepEqual(await savedRights(),[false,false,false]);
    const invited=p.locator('ol li').filter({hasText:'#987654'});
    await invited.getByText(ar.people.incoming).waitFor();
    await invited.getByLabel(ar.people.more+' #987654').click();
    await p.getByText(ar.people.incomingRights.audio).waitFor();
    await p.getByText(ar.people.revoke).waitFor();
    await p.getByText(ar.people.stopAuto).waitFor();
    await click(ar.profile.viewers.accept);
    await p.waitForFunction(()=>window.call?.p_id==='invite');
    await p.locator('dialog').waitFor({state:'hidden'});
    await search.fill('١٢٣');
    assert.equal(await p.locator('ol li').count(),1);
    await click(ar.people.start);
    await click(ar.people.recordRecitation);
    await p.getByText(ar.people.resume).waitFor();
    assert.equal(await p.evaluate(()=>window.call.p_flow),'reciter_review');
    await click(ar.people.fresh);
    await p.waitForFunction(()=>window.path==='/mushaf/session/example/582');
    await p.evaluate(()=>window.people());
    await search.fill('خالد');
    await click(ar.people.start);
    await click(ar.people.correctRecitation);
    await p.getByText(ar.people.resume).waitFor();
    assert.equal(await p.evaluate(()=>window.call.p_flow),'teacher_marks');
    await mount('settings');
    await click(f.finish);
    await p.getByLabel(f.sessionTitle).fill('test session');
    await p.getByLabel(f.manualRange).check();
    await p.getByLabel(f.fromVerse+' '+f.verse).selectOption('40');
    await p.getByLabel(f.toVerse+' '+f.verse).selectOption('1');
    await p.getByText(f.rangeWrong).waitFor();
    await p.getByLabel(f.toVerse+' '+f.surah).selectOption('79');
    await p.locator('textarea').fill('draft notes');
    await p.waitForFunction(()=>window.savedSettings?.notes==='draft notes');
    await click(f.markedWords);
    await p.getByRole('dialog',{name:f.markedWords}).getByText('غنة', { exact: true }).waitFor();
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('textarea').inputValue(),'draft notes');
    await mount('settings');
    await click(f.finish);
    assert.equal(await p.getByLabel(f.sessionTitle).inputValue(),'test session');
    assert.equal(await p.locator('textarea').inputValue(),'draft notes');
    await click(f.moreSettings);
    await p.getByLabel(ar.peers.enable).check();
    await p.getByLabel(ar.peers.choose).selectOption('100001');
    await p.getByPlaceholder(ar.peers.hint).fill('١٠٠٠٠١، 200002؛300003 000000');
    await p.getByText(ar.peers.invalid,{exact:false}).waitFor();
    assert(await p.getByRole('button',{name:f.deliver}).isDisabled());
    await p.getByPlaceholder(ar.peers.hint).fill('١٠٠٠٠١، 200002؛300003');
    await click(f.deliver);
    await p.waitForFunction(()=>window.payload?.settings);
    assert.deepEqual(await p.evaluate(()=>window.peers),['100001','200002','300003']);
    const metadata=await p.evaluate(()=>JSON.parse(window.payload.settings));
    assert.equal(metadata.from,'78:40');
    assert.equal(metadata.to,'79:1');
    await p.evaluate(()=>window.compare());
    await p.getByText(ar.inbox.pending,{exact:true}).waitFor();
    await p.getByRole('checkbox').nth(1).check();
    await p.getByRole('button',{name:ar.peers.select}).click();
    await p.getByText(ar.peers.done).waitFor();
    assert.deepEqual(await p.evaluate(()=>window.adopt),{p_review:'one',p_marks:[],p_voices:['voice']});

    const toolbars = ar.profile.toolbars;
    const toolsIn = selector => p.locator(selector + ' [data-tool]').evaluateAll(buttons => buttons.map(button => button.dataset.tool));
    const original = ['talqeen','tanbeeh','harakat_errors','tajweed','addition'];
    const tajweed = ['harakat_errors','ghunnah','tafkhim','tarqiq','qalqalah','madd','makhraj'];
    const custom = ['talqeen','tanbeeh','harakat_errors','tafkhim','tajweed'];
    await p.setViewportSize({width:320,height:740});
    await p.evaluate(()=>window.toolbarProfile());
    const presetPicker = p.getByLabel(toolbars.presets);
    await presetPicker.waitFor();
    assert.deepEqual(await toolsIn('.toolbar-preview'), original);
    await presetPicker.selectOption('tajweed');
    assert.deepEqual(await toolsIn('.toolbar-preview'), tajweed);
    assert(await p.getByRole('button',{name:'+ '+f.talqeen,exact:true}).isDisabled());
    await presetPicker.selectOption('recitation');
    await p.getByLabel(toolbars.remove+' · '+f.addition).tap();
    await p.getByRole('button',{name:'+ '+toolbars.tafkhim,exact:true}).tap();
    await p.getByLabel(toolbars.earlier+' · '+toolbars.tafkhim).tap();
    assert.deepEqual(await toolsIn('.toolbar-preview'), custom);
    await p.getByLabel(toolbars.name,{exact:true}).fill('شريط اختبار');
    await p.getByRole('button',{name:toolbars.copy}).tap();
    await p.getByText(toolbars.saved,{exact:true}).waitFor();
    const customId = await presetPicker.inputValue();
    await p.getByLabel(toolbars.defaultLabel).selectOption('tajweed');
    await mount('settings');
    await p.locator('.teacher-tools [data-tool="makhraj"]').waitFor();
    assert.deepEqual(await toolsIn('.teacher-tools'), tajweed);
    const more = p.getByRole('button',{name:toolbars.more,exact:true});
    assert((await more.boundingBox()).x < (await p.locator('[data-tool="makhraj"]').boundingBox()).x);
    assert(await p.locator('.teacher-tools').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await more.tap();
    await p.getByRole('dialog',{name:toolbars.more}).getByRole('button',{name:f.tanbeeh,exact:true}).tap();
    assert.equal(await more.getAttribute('data-active'), 'true');
    await more.tap();
    await p.getByLabel(toolbars.sessionLabel).selectOption(customId);
    await p.keyboard.press('Escape');
    assert.deepEqual(await toolsIn('.teacher-tools'), custom);
    await mount('settings');
    await p.locator('.teacher-tools [data-tool="tafkhim"]').waitFor();
    assert.deepEqual(await toolsIn('.teacher-tools'), custom);
    await p.locator('.teacher-tools [data-tool="tafkhim"]').tap();
    await p.locator('.qw').first().tap();
    assert.equal(await p.getByLabel(ar.mushaf.advancedErrors,{exact:true}).inputValue(),'12');
    await p.keyboard.press('Escape');
    assert.deepEqual(errors, []);
    console.log(
      ios ? 'WebKit mobile UI passed (audio capture skipped)' : 'Chrome mobile UI and offline audio passed',
    );
  } finally {
    await browser.close();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
