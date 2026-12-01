import assert from 'node:assert/strict';
import {glob,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveApiHandler} from '../api/[...path].js';
import {json} from '../api/_lib/http.js';
import {createLocalProvider} from '../src/cms/providers/local.mjs';
import {prepareHeritageRecords} from '../src/heritage-spatial.mjs';
import {loadHeritageContext} from '../src/heritage-context.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse(await readFile(join(root,'vercel.json'),'utf8'));
const includeFiles=config.functions?.['api/**/*.js']?.includeFiles;
assert.equal(typeof includeFiles,'string','The Vercel Function includeFiles setting must be one glob string.');
const included=new Set((await Array.fromAsync(glob(includeFiles,{cwd:root}))).map(path=>path.replaceAll('\\','/')));
const districtFiles=(await readdir(join(root,'assets','maps','runtime','districts'))).filter(name=>name.endsWith('.geojson'));
for(const file of [...districtFiles.map(name=>`assets/maps/runtime/districts/${name}`),'assets/maps/pakistan-admin-1.js','data/districts.js'])assert(included.has(file),`Vercel Function is missing runtime map asset: ${file}`);

const content=await createLocalProvider(root).loadAll();
content.heritagePlaces=(await prepareHeritageRecords(root,content.heritagePlaces)).records;
content.heritageContext=await loadHeritageContext(root);
const response=json({ok:true,content,mode:'production',capabilities:{customTourQuotes:false},session:{email:'admin@example.test',role:'owner',displayName:'Owner'}});
const contentBytes=Buffer.byteLength(await response.text());
assert(contentBytes<4_500_000,`Admin content response exceeds Vercel's 4.5 MB function limit: ${contentBytes} bytes.`);

const routes=[
  '/api/activity','/api/admin-custom-tour-quotes','/api/admin/trip-bookings','/api/admin/trip-bookings/VT-qa',
  '/api/auth/login','/api/auth/logout','/api/auth/profile','/api/auth/session','/api/auth/signup',
  '/api/auth-login','/api/auth-logout','/api/auth-session','/api/content','/api/custom-tour-quotes',
  '/api/export','/api/import','/api/media','/api/media-preview','/api/member/places',
  '/api/member/trip-bookings','/api/member/trips','/api/member/trips/qa-trip','/api/member/trips/qa-trip/submit',
  '/api/member-session','/api/preview','/api/publish','/api/publish-finalize','/api/publish-status',
  '/api/revisions','/api/saved-articles','/api/saved-articles/qa-story','/api/stripe/webhook','/api/trip-bookings',
];
for(const route of routes)assert.equal(typeof resolveApiHandler(route),'function',`Route is not mapped: ${route}`);
assert.equal(resolveApiHandler('/api/not-a-route'),null);
assert.equal(resolveApiHandler('/api/member/trips/qa-trip/submit/'),resolveApiHandler('/api/member/trips/qa-trip/submit'));
console.log(JSON.stringify({ok:true,checks:routes.length+2+districtFiles.length+3,apiFunctionFiles:1,contentBytes,passed:true,syntheticOnly:true},null,2));
