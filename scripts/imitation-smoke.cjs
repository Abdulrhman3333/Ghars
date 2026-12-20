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
import {SendSessionButton} from './src/app/(app)/sessions/send-session-button';
import {SessionAudioRecorder} from './src/components/mushaf/session-audio-recorder';
import {MushafView} from './src/components/mushaf/mushaf-view';
window.FontFace=class{async load(){}};
document.fonts.add=()=>{};
document.fonts.delete=()=>true;
const root=createRoot(document.querySelector('main'));
const contacts=[{personId:'t1',code:'100001',name:'أحمد'}];
const names={78:'النبأ',79:'النازعات'};
const settings={names,student:false,canEscalate:true,partner:'t1',reply:false,recording:[],base:[],revision:0,
  initial:{title:'',notes:'',manual:false,from:'78:1',to:'78:1',pages:[]}};
window.router={replace:path=>window.redirect=path,refresh(){},prefetch(){}};
window.path='/mushaf/582';
root.render(<>
  <SendSessionButton ctx={{...settings,student:true}} sessionId="demo" owner="student"
    initialGeneralNotes="" contacts={contacts} activePeerReviewId={null}/>
  {window.testRecorder && <div className="session-reader">
    <SessionAudioRecorder settingsPanel canSubmitToTeacher sessionId="demo"
      owner="student" initialPage={582} chapters={[]}/>
    <MushafView page={582} sessionSettings sessionId="demo" chapterNames={names} canEdit={false}
      types={[]} subtypes={[]} initialMarks={[]} lines={[[1,{kind:'header',chapterId:78}],
        [2,{kind:'words',markers:[],items:[{kind:'word',location:'78:1:1',text:'عَمَّ',codeV2:'عَمَّ'},
        {kind:'badge',verseKey:'78:1',verseNumber:1}]}]]}/>
  </div>}
</>);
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
export const createClient=()=>({from:()=>({select(){return this},eq(){return this},order(){return this},
 range:async()=>({data:[]}),abortSignal:async()=>({data:[{page:582,text_uthmani:'test',code_v2:'test'}]})}),
 rpc:async()=>({data:true})});
export const finishCorrection=async()=>({});
export const removeRecitationTake=async()=>({});
export const savePersonalMarks=async()=>({});
export const deleteWordCorrection=async()=>({});
export const uploadWordCorrection=async()=>({});
export const logout=async()=>({});
export const uploadSessionRecording=async form=>{window.studentClip=Object.fromEntries(form);return {submitted:true}};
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
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  try {
    const p = await browser.newPage(require('playwright').devices['Pixel 5']);
    p.setDefaultTimeout(4000);
    const errors = [];
    p.on('pageerror', (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    await p.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<html dir="rtl" lang="ar"><meta name="viewport" content="width=device-width, initial-scale=1"><main></main></html>' }),
    );
    async function mount(testRecorder = false) {
      await p.goto('https://ghars.test');
      await p.evaluate((testRecorder) => {
          window.testRecorder=testRecorder;
          if (testRecorder) {
            window.SpeechRecognition=undefined;
            window.webkitSpeechRecognition=undefined;
            window.addEventListener('ghars:live-segments',event=>{window.liveClip=event.detail});
          }
          // Silent PCM exercises the browser's real player without recording a user.
          const wav=new Uint8Array(44+8000*5*2);
          const view=new DataView(wav.buffer);
          const write=(at,text)=>wav.set(new TextEncoder().encode(text),at);
          write(0,'RIFF');write(8,'WAVEfmt ');write(36,'data');
          for(const [at,value] of [[4,wav.length-8],[16,16],[24,8000],[28,16000],[40,wav.length-44]])view.setUint32(at,value,true);
          for(const [at,value] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(at,value,true);
          window.audioTest=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));
          const original=window.fetch;
          window.fetch=url=>original(String(url).includes('/everyayah/')?window.audioTest:url);
      }, testRecorder);
      await p.addStyleTag({
        content: style.css + fs.readFileSync('src/components/mushaf/mushaf.css', 'utf8'),
      });
      await p.addScriptTag({ content: bundle.outputFiles[0].text });
      await p.getByText(f.sessionReady).waitFor();
    }
    await p.setViewportSize({width:320,height:640});
    await mount(true);
    const dock=p.getByRole('group',{name:ar.sessions.audio.controls});
    assert.equal(await p.getByText(ar.sessions.audio.title,{exact:true}).count(),0);
    await dock.getByRole('button',{name:ar.sessions.audio.start,exact:true}).click();
    await dock.getByRole('button',{name:ar.sessions.audio.stop,exact:true}).waitFor();
    await p.waitForTimeout(450);
    await dock.getByRole('button',{name:ar.sessions.audio.stop,exact:true}).click();
    await p.waitForFunction(()=>window.liveClip?.audioUrl?.startsWith('blob:'));
    assert.equal(await p.evaluate(()=>window.liveClip.sessionId),'demo');
    await p.locator('.reader-top').getByRole('button',{name:f.play,exact:true}).click();
    await p.waitForFunction(()=>document.querySelector('audio')?.currentTime>0);
    const bounds=await dock.boundingBox();
    assert.ok(bounds && bounds.height<70 && bounds.y+bounds.height===640);
    await dock.getByRole('button',{name:ar.flow.moreSettings}).click();
    await p.getByRole('button',{name:ar.sessions.audio.upload,exact:true}).waitFor();
    await p.keyboard.press('Escape');
    await dock.getByRole('button',{name:ar.sessions.audio.uploadAndSend,exact:true}).click();
    await p.getByRole('dialog',{name:f.readerSettings}).waitFor();
    const click = (t) => p.getByText(t, { exact: true }).first().click();
    {
      const t=ar.imitation;
      await mount();
      await click(f.sessionReady);
      await p.getByLabel(t.type).selectOption('imitation');
      await p.getByLabel(f.fromVerse+' '+f.surah).selectOption('79');
      assert.equal(await p.getByLabel(f.toVerse+' '+f.surah).inputValue(),'79');
      assert.equal(await p.getByLabel(f.toVerse+' '+f.verse).inputValue(),'46');
      await p.getByLabel(f.toVerse+' '+f.verse).selectOption('2');
      await click(t.start);
      const listen=p.getByRole('button',{name:t.listen,exact:true});
      const record=async()=>{
        await click(t.record);
        await p.locator('dialog svg').last().locator('path[stroke-width]').first().waitFor();
        await p.waitForTimeout(420);
        await click(t.stop);
        await p.getByRole('button',{name:t.record,exact:true}).waitFor();
      };
      await listen.first().click();
      await p.waitForTimeout(220);
      await click(t.stop);
      await record();
      await record();
      await click(t.next);
      await record();
      await click(t.previous);
      await listen.last().click();
      await click(t.next);
      await click(t.finish);
      await click(t.leave);
      assert.deepEqual(await p.evaluate(()=>[window.redirect,!!window.studentClip]),['/sessions',false]);
      // The test router captures navigation without unmounting the summary.
      await click(t.send);
      await p.waitForFunction(()=>window.redirect==='/sessions?sent=submitted');
      const parts=await p.evaluate(()=>JSON.parse(window.studentClip.segments));
      assert.deepEqual(parts.map(s=>[s.verseKey,s.imitation.listened]),[['79:1',true],['79:2',false]]);
      assert.equal(parts[0].endMs,parts[1].startMs);
    }
    assert.deepEqual(errors,[]);
    console.log('Imitation playback, recording, navigation and delivery passed');
  } finally { await browser.close(); }
}
smoke().catch(e=>{console.error(e);process.exitCode=1});
