import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolveApiHandler} from '../api/[...path].js';
import {json} from '../api/_lib/http.js';
import {createLocalProvider} from '../src/cms/providers/local.mjs';
import {deriveHeritageAssignments} from '../src/heritage-spatial.mjs';
import {hostedDistrictCollections,hostedHeritageContext} from '../src/generated/hosted-heritage.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
execFileSync(process.execPath,['scripts/generate-hosted-heritage.mjs','--check'],{cwd:root,stdio:'pipe'});

const content=await createLocalProvider(root).loadAll();
content.heritagePlaces=deriveHeritageAssignments(content.heritagePlaces,hostedDistrictCollections).records;
content.heritageContext=hostedHeritageContext;
const response=json({ok:true,content,mode:'production',capabilities:{customTourQuotes:false},session:{email:'admin@example.test',role:'owner',displayName:'Owner'}});
const contentBytes=Buffer.byteLength(await response.text());
assert(contentBytes<4_500_000,`Admin content response exceeds Vercel's 4.5 MB function limit: ${contentBytes} bytes.`);

const routes=[
  '/api/activity','/api/admin-custom-tour-quotes','/api/admin/content-record-delete','/api/admin/trip-bookings','/api/admin/trip-bookings/VT-qa',
  '/api/auth/login','/api/auth/logout','/api/auth/profile','/api/auth/session','/api/auth/signup',
  '/api/auth-login','/api/auth-logout','/api/auth-session','/api/content','/api/custom-tour-quotes',
  '/api/export','/api/import','/api/media','/api/media-preview','/api/member/places',
  '/api/member/trip-bookings','/api/member/trips','/api/member/trips/qa-trip','/api/member/trips/qa-trip/submit',
  '/api/member-session','/api/preview','/api/publish','/api/publish-finalize','/api/publish-reconcile','/api/publish-status',
  '/api/revisions','/api/saved-articles','/api/saved-articles/qa-story','/api/safepay/webhook','/api/trip-bookings',
];
for(const route of routes)assert.equal(typeof resolveApiHandler(route),'function',`Route is not mapped: ${route}`);
assert.equal(resolveApiHandler('/api/not-a-route'),null);
assert.equal(resolveApiHandler('/api/member/trips/qa-trip/submit/'),resolveApiHandler('/api/member/trips/qa-trip/submit'));
console.log(JSON.stringify({ok:true,checks:routes.length+3,apiFunctionFiles:1,contentBytes,passed:true,syntheticOnly:true},null,2));
