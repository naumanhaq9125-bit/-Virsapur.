// Static interaction contract checks for sidebar destinations and homepage ordering.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const [html,js,css]=await Promise.all([
  readFile(new URL('../studio/index.html',import.meta.url),'utf8'),
  readFile(new URL('../studio/studio.js',import.meta.url),'utf8'),
  readFile(new URL('../studio/studio.css',import.meta.url),'utf8')
]);
const destinations=[...html.matchAll(/data-view="([^"]+)"/g)].map(match=>match[1]);
const groups=js.match(/const groups=\[([\s\S]*?)\n    \];/)?.[1]||'';
assert(destinations.length>0,'Studio sidebar has destinations');
for(const destination of destinations)assert(groups.includes(`'${destination}'`),`Sidebar destination ${destination} is assigned to a navigation group`);
const dispatch=js.match(/function render\(\)\{([\s\S]*?)\n  document\.querySelectorAll\("\[data-view\]"\)/)?.[1]||'';
const renderedViews=new Set([...dispatch.matchAll(/view==="([^"]+)"/g)].map(match=>match[1]));
for(const match of dispatch.matchAll(/\[([^\]]+)\]\.includes\(view\)/g))for(const view of match[1].matchAll(/"([^"]+)"/g))renderedViews.add(view[1]);
for(const destination of destinations)assert(renderedViews.has(destination),`Sidebar destination ${destination} renders a corresponding panel`);
assert(js.includes('button&&!button.hidden'),'Environment-hidden navigation items do not leave empty groups');
assert.match(js,/view=button\.dataset\.view;selected=null;render\(\);focusWorkspaceStart\(\)/,'Sidebar click renders its destination and focuses the top of the workspace');
assert.match(js,/function focusWorkspaceStart\(\).*?topbar\?\.scrollIntoView\(\{block:"start"\}\)/,'Navigation scrolls the page title into view');

for(const selector of ['data-pick-up','data-pick-down','data-up','data-down'])assert(js.includes(`querySelectorAll("[${selector}]")`),`${selector} order control is wired`);
assert(js.includes('VirsapurStudioTools.moveOrder(orderable,index,direction)')&&js.includes('container.insertBefore(item,current||null)'),'Move up/down applies the tested order to the rendered list');
assert(js.includes('rows.filter(item=>item.querySelector(\'input[type="checkbox"]\').checked)')&&js.includes('syncPickerRows(container)'),'Only featured cards are orderable and checkbox changes refresh the order controls');
assert(js.includes('data-home-modules] [data-module]')&&js.includes('map(row=>({...moduleById.get(row.dataset.module)'),'Module save reads the new DOM order');
assert(js.includes('map(row=>row.dataset.pickRow)'),'Homepage content save reads the new card order');
assert.match(js,/save\("homepage",page\)/,'Save homepage persists the captured order');
assert(js.includes('Select Save homepage to keep this order.'),'The UI explains that moving rows stages changes until save');
assert(css.includes('.sidebar nav button:focus-visible')&&css.includes('@media(max-width:760px){.sidebar nav'),'Sidebar has keyboard focus styling and a mobile layout');
assert(js.includes('class="record-flag-options" role="group" aria-label="Collaborator visibility"')&&css.includes('.record-flag-options input[type="checkbox"]'),'Collaborator visibility checkboxes share an aligned, responsive control group');
assert.match(js,/function announce\(message,kind="success"\)/,'Studio exposes a shared accessible action-feedback helper');
assert.match(js,/announce\("Saving "\+label\+.*"pending"\)/,'Save actions announce that work is in progress');
assert(js.includes('could not be saved: "+error.message'),'Save failures announce a useful error instead of a silent rerender');
assert(css.includes('.workspace .module-row>input[type="checkbox"]{justify-self:center;align-self:center}')&&css.includes('.workspace .field-grid label:has(input[type="checkbox"])'),'Standalone and labelled admin checkboxes are aligned consistently');
assert.match(js,/async function initialLoad\(\)[\s\S]*?buttons\.forEach\(button=>button\.disabled=true\)/,'Admin navigation is disabled while first loading its content data');
assert(js.includes('data-studio-retry')&&js.includes('addEventListener(\'click\',initialLoad)'),'A failed initial Studio load offers a working retry action');
assert(css.includes('.sidebar nav[aria-busy="true"] button'),'Loading admin navigation has a visible wait state');

console.log(`Admin navigation and homepage ordering contract checks passed (${destinations.length} sidebar destinations; all homepage move controls, order capture and save wiring).`);
