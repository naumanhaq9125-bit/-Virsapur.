import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadDistrictCollections} from '../src/heritage-spatial.mjs';
import {loadHeritageContext} from '../src/heritage-context.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const output=join(root,'src','generated','hosted-heritage.mjs');
const districts=await loadDistrictCollections(root);
const context=await loadHeritageContext(root);
const serialized=value=>JSON.stringify(value).replaceAll('\u2028','\\u2028').replaceAll('\u2029','\\u2029');
const source=`// Generated from assets/maps/runtime/districts, data/districts.js, and assets/maps/pakistan-admin-1.js.\n// Run: node scripts/generate-hosted-heritage.mjs\nexport const hostedDistrictCollections=${serialized(districts)};\nexport const hostedHeritageContext=${serialized(context)};\n`;

if(process.argv.includes('--check')){
  const existing=await readFile(output,'utf8').catch(()=>null);
  if(existing?.replaceAll('\r\n','\n')!==source)throw new Error('Hosted heritage module is missing or stale. Run node scripts/generate-hosted-heritage.mjs and commit the result.');
  console.log('Hosted heritage module matches the source map data.');
}else{
  await mkdir(dirname(output),{recursive:true});
  await writeFile(output,source,'utf8');
  console.log(`Generated ${output} (${Buffer.byteLength(source)} bytes).`);
}
