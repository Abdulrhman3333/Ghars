import {readFileSync, existsSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {it, expect, vi} from 'vitest';

function worker() {
  const handlers: Record<string, (event:unknown)=>void> = {};
  const cache = {addAll:vi.fn(), put:vi.fn(),match:vi.fn()};
  const caches = {
    open:async()=>cache, match:vi.fn(async path=>path),
    keys:async()=>['ghars-pwa-v2','ghars-pwa-v3','ghars-pwa-v4','ghars-pwa-fonts-v1','other'],
    delete:vi.fn()
  };
  const origin='https://ghars.test';
  const self={location:{origin},clients:{claim:vi.fn()},skipWaiting:vi.fn(),
    addEventListener:(name:string,fn:(e:unknown)=>void)=>{handlers[name]=fn}};
  const fetch=vi.fn(async()=>new Response('private'));
  runInNewContext(readFileSync('public/sw.js','utf8'),{self,caches,fetch,URL});
  async function dispatch(type:string,path='',mode='navigate'){
    let result:Promise<unknown>|undefined;
    const accept=(p:Promise<unknown>)=>{result=p};
    handlers[type]({request:{method:'GET',url:origin+path,mode},waitUntil:accept,respondWith:accept});
    return result;
  }
  return {dispatch,cache,caches,fetch};
}

it('installs public assets and retires the old private page cache',async()=>{
  const {dispatch,cache,caches}=worker();
  await dispatch('install');
  for(const path of cache.addAll.mock.calls[0][0]) expect(existsSync('public'+path)).toBe(true);
  await dispatch('activate');
  expect(caches.delete.mock.calls).toEqual([['ghars-pwa-v2'],['ghars-pwa-v3']]);
});

it('never replays another account’s pages or server data offline',async()=>{
  const {dispatch,cache,caches,fetch}=worker();
  await dispatch('fetch','/people');
  expect(cache.put).not.toHaveBeenCalled();
  expect(await dispatch('fetch','/sessions?_rsc=abc','cors')).toBeUndefined();
  fetch.mockRejectedValueOnce(new Error('offline'));
  expect(await dispatch('fetch','/people')).toBe('/offline.html');
  expect(caches.match.mock.calls).toEqual([['/offline.html']]);
});
