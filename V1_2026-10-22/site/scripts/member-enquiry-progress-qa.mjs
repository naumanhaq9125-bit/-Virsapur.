import assert from 'node:assert/strict';
import { enquiryProgress } from '../components/profile-enquiries.js';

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

console.log('Member enquiry Closed progress checks passed.');
