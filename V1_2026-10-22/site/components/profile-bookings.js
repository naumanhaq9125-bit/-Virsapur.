const host=document.querySelector('[data-member-bookings]');
if(host){
  const loginUrl=host.dataset.loginUrl||'/login/';
  const whatsOnUrl=host.dataset.whatsOnUrl||'/whats-on/';
  const session=window.virsapurAuthReady?await window.virsapurAuthReady:await fetch('/api/auth/session',{credentials:'same-origin',cache:'no-store'}).then(response=>response.ok?response.json():null).then(result=>result?.user||null);
  if(!session){window.location.replace(loginUrl);}
  else{
    const status=host.querySelector('[data-member-bookings-status]'),list=host.querySelector('[data-member-bookings-list]');
    const labels={pending:'Awaiting review',pending_payment:'Checkout pending',confirmed:'Confirmed',payment_review:'Payment under review',declined:'Declined',cancelled:'Cancelled'};
    const paymentLabels={checkout_pending:'Checkout pending',paid:'Paid',paid_needs_review:'Under review',failed:'Payment failed',expired:'Checkout expired'};
    try{
      const checkoutReturned=new URLSearchParams(window.location.search).get('checkout')==='success';
      let data;
      for(let attempt=0;;attempt++){
        const response=await fetch('/api/member/trip-bookings',{credentials:'same-origin',cache:'no-store'});
        data=await response.json();
        if(!response.ok)throw Error(data.error||'Your booking requests could not be loaded.');
        const checkoutPending=checkoutReturned&&(data.items||[]).some(item=>item.paymentStatus==='checkout_pending');
        if(!checkoutPending||attempt>=5)break;
        status.textContent='Checking Safepay for the latest payment status…';
        await new Promise(resolve=>window.setTimeout(resolve,2000));
      }
      const items=data.items||[];
      document.querySelectorAll('[data-member-bookings-count]').forEach(node=>node.textContent=items.length);
      list.innerHTML=items.length?items.map(item=>{
        const paid=item.paymentStatus==='paid',paymentPending=item.paymentStatus==='checkout_pending',needsReview=item.paymentStatus==='paid_needs_review',verifying=item.verificationPending;
        const failed=['failed','expired'].includes(item.paymentStatus);
        const paidTotal=(paid||needsReview)&&item.paymentAmount?new Intl.NumberFormat('en-PK',{style:'currency',currency:item.paymentCurrency||'PKR',maximumFractionDigits:2}).format(item.paymentAmount/100):'';
        const paymentText=verifying?'Verification pending':paid?`Paid${paidTotal?` · ${esc(paidTotal)}`:''}`:needsReview?`Under review${paidTotal?` · ${esc(paidTotal)}`:''}`:paymentLabels[item.paymentStatus]||esc(item.paymentStatus);
        const note=verifying?'Safepay verification is temporarily unavailable. This booking is not confirmed yet; refresh shortly.':paid?'Your payment is confirmed and your seats are reserved. Keep this reference for your trip.':needsReview?'Payment was received and the Virsapur team is checking your booking.':paymentPending?'Checkout is still awaiting confirmation from Safepay. Your seat hold lasts up to one hour.':failed?'Payment was not confirmed. You can start a fresh checkout from the trip page.':item.status==='pending'?'Your request is saved. The Virsapur team will review it and update the status here.':item.status==='confirmed'?'Your seats are confirmed. Keep this reference for your trip.':item.status==='declined'?'This request was declined. Contact Virsapur if you need help.':'This booking request was cancelled.';
        const retryLink=failed&&item.tripSlug?`<a class="button secondary" href="/trips/${encodeURIComponent(item.tripSlug)}/?retry=1#reserve">Try booking again</a>`:'';
        return `<article class="member-booking-card"><div class="member-booking-heading"><div><p class="overline">OFFICIAL HERITAGE TRIP</p><h2>${esc(item.tripTitle)}</h2></div><span class="member-booking-status member-booking-status--${verifying?'payment_review':esc(item.status)}">${verifying?'Checking payment':labels[item.status]||esc(item.status)}</span></div><dl><div><dt>Booking reference</dt><dd><code>${esc(item.id)}</code></dd></div><div><dt>Travelers</dt><dd>${Number(item.seats)} ${Number(item.seats)===1?'seat':'seats'}</dd></div>${item.paymentStatus&&item.paymentStatus!=='not_required'?`<div><dt>Payment</dt><dd>${paymentText}</dd></div>`:''}<div><dt>Request sent</dt><dd>${esc(new Date(item.createdAt).toLocaleString())}</dd></div></dl><p class="member-booking-note">${note}</p><div class="member-booking-card-actions">${retryLink}<a class="text-action" href="${esc(whatsOnUrl)}">Browse official trips</a></div></article>`;
      }).join(''):`<div class="profile-empty"><h2>No booking requests yet</h2><p>Your official trip bookings and payment updates will appear here.</p><a class="button primary" href="${esc(whatsOnUrl)}">Explore official trips</a></div>`;
      status.textContent=checkoutReturned?(items.some(item=>item.paymentStatus==='paid')?'Payment confirmed. Your seats are reserved.':items.some(item=>item.paymentStatus==='paid_needs_review')?'Payment received. The trip team is checking your booking.':items.some(item=>item.verificationPending)?'Safepay verification is temporarily unavailable. Refresh shortly.':items.some(item=>item.paymentStatus==='checkout_pending')?'Payment return received. The booking will update when Safepay confirms the result.':items.some(item=>['failed','expired'].includes(item.paymentStatus))?'Safepay did not confirm this payment. You can try booking again.':'No active Safepay checkout was found for this account.'):(items.length?`${items.length} booking ${items.length===1?'request':'requests'} on your account.`:'');
    }catch(error){status.textContent=error.message;list.innerHTML='<div class="profile-empty"><h2>Bookings are temporarily unavailable</h2><p>Please refresh this page to try again.</p></div>';}
  }
}
function esc(value){return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));}
