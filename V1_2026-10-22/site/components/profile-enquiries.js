const host=document.querySelector('[data-member-enquiries]');
if(host){
  const status=host.querySelector('[data-member-enquiries-status]');
  const list=host.querySelector('[data-member-enquiries-list]');
  const session=window.virsapurAuthReady?await window.virsapurAuthReady:await fetch('/api/auth/session',{credentials:'same-origin',cache:'no-store'}).then(response=>response.ok?response.json():null).then(result=>result?.user||null);
  if(!session)window.location.replace(host.dataset.loginUrl||'/login/');
  else try{
    const items=[];
    for(let page=0;page<1000;page++){
      const response=await fetch(`/api/member/contact-enquiries?page=${page}`,{credentials:'same-origin',cache:'no-store'});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Your enquiries could not be loaded.');
      items.push(...data.items||[]);
      if(data.nextPage===null)break;
    }
    document.querySelectorAll('[data-member-enquiries-count]').forEach(node=>node.textContent=items.length);
    const labels={new:'Received',reviewing:'Under review',replied:'Replied',closed:'Closed'};
    list.innerHTML=items.length?items.map(item=>`<article class="member-enquiry-card"><div class="member-enquiry-heading"><div><p class="overline">${esc(item.enquiryType)}</p><h2>${esc(item.subject||'Enquiry')}</h2></div><span class="member-booking-status member-booking-status--${esc(item.status)}">${labels[item.status]||esc(item.status)}</span></div><p class="member-enquiry-meta">Sent ${esc(new Date(item.createdAt).toLocaleString())} · Reference ${esc(item.id)}</p><p class="member-enquiry-message">${esc(item.message)}</p>${item.reply?`<div class="member-enquiry-reply"><strong>Virsapur’s reply</strong><p>${esc(item.reply)}</p>${item.repliedAt?`<small>${esc(new Date(item.repliedAt).toLocaleString())}</small>`:''}</div>`:'<p class="form-note">A reply will appear here when the team responds.</p>'}</article>`).join(''):`<div class="profile-empty"><h2>No enquiries yet</h2><p>Messages you send through Contact will appear here with their status and any reply.</p><a class="button primary" href="${esc(host.dataset.contactUrl||'/contact/')}">Send an enquiry</a></div>`;
    status.textContent=items.length?`${items.length} ${items.length===1?'enquiry':'enquiries'} on your account.`:'';
  }catch(error){status.textContent=error.message;list.innerHTML='<div class="profile-empty"><p>Refresh this page to try again.</p></div>';}
}
function esc(value){return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char]));}
