import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { enquiryProgress } from '../components/profile-enquiries.js';

const stylesheet=await readFile(new URL('../styles.css',import.meta.url),'utf8');
assert.match(stylesheet,/\.member-enquiry-progress li\.is-complete span,\.member-enquiry-progress li\.is-current span\{background:var\(--terracotta\)\}/);

const received=enquiryProgress({status:'new'});
assert.match(received,/--enquiry-steps:4/);
assert.match(received,/class="is-current" aria-current="step"><span aria-hidden="true"><\/span>Received/);
assert.equal((received.match(/class="is-complete"/g)||[]).length,0);

const underReview=enquiryProgress({status:'reviewing'});
assert.match(underReview,/class="is-complete"><span aria-hidden="true"><\/span>Received/);
assert.match(underReview,/class="is-current" aria-current="step"><span aria-hidden="true"><\/span>Under review/);

const repliedStatus=enquiryProgress({status:'replied',reply:'Thank you'});
assert.equal((repliedStatus.match(/class="is-complete"/g)||[]).length,2);
assert.match(repliedStatus,/class="is-current" aria-current="step"><span aria-hidden="true"><\/span>Replied/);
assert.match(repliedStatus,/class=""><span aria-hidden="true"><\/span>Closed/);

const closedWithoutReply=enquiryProgress({status:'closed',reply:''});
assert.match(closedWithoutReply,/--enquiry-steps:3/);
assert.doesNotMatch(closedWithoutReply,/Replied/);
assert.match(closedWithoutReply,/class="is-current is-complete" aria-current="step"><span aria-hidden="true"><\/span>Closed/);
assert.equal((closedWithoutReply.match(/class="is-complete"/g)||[]).length,2);

const closedWithReply=enquiryProgress({status:'closed',reply:'Thank you'});
assert.match(closedWithReply,/--enquiry-steps:4/);
assert.match(closedWithReply,/Replied<\/li>/);
assert.equal((closedWithReply.match(/class="is-complete"/g)||[]).length,3);
assert.match(closedWithReply,/class="is-current is-complete" aria-current="step"><span aria-hidden="true"><\/span>Closed/);

console.log('Member enquiry progress checks passed: Received, Under review, Replied, Closed, and completed terracotta bars.');
