import assert from 'node:assert/strict';
import { isValidDateOnly, isValidDateTime, isValidEmailAddress, isValidPersonName, isValidOptionalPhone } from '../src/input-validation.mjs';
import { validateCollection, validateForPublish } from '../src/cms/validation.mjs';
import { validateQuoteInput } from '../src/tour-contract.mjs';

const checks = [];
const check = (name, run) => { run(); checks.push(name); };

check('calendar dates reject impossible and non-date values', () => {
  assert.equal(isValidDateOnly('2024-02-29'), true);
  assert.equal(isValidDateOnly('2026-02-29'), false);
  assert.equal(isValidDateOnly('2026-13-01'), false);
  assert.equal(isValidDateOnly('2026-2-01'), false);
});

check('scheduled date-times reject invalid dates and clock values', () => {
  assert.equal(isValidDateTime('2026-11-25T18:18'), true);
  assert.equal(isValidDateTime('2026-11-25T18:18:00Z'), true);
  assert.equal(isValidDateTime('2026-02-31T18:18'), false);
  assert.equal(isValidDateTime('2026-11-25T25:18'), false);
  assert.equal(isValidDateTime('2026-11-25'), false);
});

check('account names allow international letters and reject punctuation-only names', () => {
  assert.equal(isValidPersonName('Hanan Javed'), true);
  assert.equal(isValidPersonName('O’Connor'), true);
  assert.equal(isValidPersonName('محمد علی'), true);
  assert.equal(isValidPersonName('---'), false);
  assert.equal(isValidPersonName('Name<script>'), false);
});

check('optional booking phone numbers require 7 to 15 digits and accept international formatting', () => {
  assert.equal(isValidOptionalPhone(''), true);
  assert.equal(isValidOptionalPhone('   '), true);
  assert.equal(isValidOptionalPhone('+92 (300) 123-4567'), true);
  assert.equal(isValidOptionalPhone('0300.123.4567'), true);
  assert.equal(isValidOptionalPhone('0092 300 1234567'), true);
  assert.equal(isValidOptionalPhone('123'), false);
  assert.equal(isValidOptionalPhone('+++++++++'), false);
  assert.equal(isValidOptionalPhone('+92 300 CALL ME'), false);
  assert.equal(isValidOptionalPhone('+9230012345678901'), false);
});

check('email validation rejects malformed domains and whitespace', () => {
  assert.equal(isValidEmailAddress('visitor@example.com'), true);
  assert.equal(isValidEmailAddress('name+heritage@example.co.uk'), true);
  assert.equal(isValidEmailAddress('visitor@-example.com'), false);
  assert.equal(isValidEmailAddress('visitor@example'), false);
  assert.equal(isValidEmailAddress('visitor @example.com'), false);
  assert.equal(isValidEmailAddress('visitor@example..com'), false);
});

check('custom quote validation checks contact identity, phone digits and transport choice', () => {
  const place = { id: 'place-one', status: 'published', recordType: 'place', heritageDomain: 'cultural-tangible' };
  const input = { requestedDate: '', groupSize: 2, durationPreference: 'Two days', heritagePlaceIds: ['place-one'], customerName: 'Amina Khan', email: 'amina@example.com', phone: '+92 (300) 123-4567', transportPreference: 'Own transport' };
  assert.deepEqual(validateQuoteInput(input, [place]).errors, []);
  assert.match(validateQuoteInput({ ...input, phone: '123' }, [place]).errors.join(' '), /7 to 15 digits/);
  assert.match(validateQuoteInput({ ...input, customerName: '12345' }, [place]).errors.join(' '), /valid contact name/);
  assert.match(validateQuoteInput({ ...input, email: 'visitor@example' }, [place]).errors.join(' '), /valid email/);
  assert.match(validateQuoteInput({ ...input, transportPreference: 'free helicopter' }, [place]).errors.join(' '), /transport preference/);
});

check('official trip content blocks invalid state, date and reversed schedule', () => {
  const base = { id: 'qa-trip', scheduleType: 'heritage-trip', registrationState: 'open', start: '2026-11-25T10:00', end: '2026-11-26T10:00', capacity: 12, officialTrip: {} };
  assert.deepEqual(validateCollection('events', [{ ...base, start: '2026-02-31T10:00' }]).some(error => error.includes('start must be a valid date and time')), true);
  assert.deepEqual(validateCollection('events', [{ ...base, registrationState: 'available-ish' }]).some(error => error.includes('invalid trip registration state')), true);
  assert.deepEqual(validateCollection('events', [{ ...base, end: '2026-11-24T10:00' }]).some(error => error.includes('trip end must be after trip start')), true);
  assert.deepEqual(validateCollection('events', [{ ...base, status: 'draft', start: '', end: '' }]), []);
});

check('basic editorial records can publish without manually filling SEO or optional body fields', () => {
  const basic={id:'qa-editorial',title:'Living heritage',slug:'living-heritage',summary:'An introduction to living heritage.'};
  assert.deepEqual(validateForPublish('programmes',basic),[]);
  assert.deepEqual(validateForPublish('projects',basic),[]);
  assert.deepEqual(validateForPublish('stories',{...basic,primaryCategoryId:'category-one',categoryIds:['category-one'],body:[]}),[]);
  assert.deepEqual(validateForPublish('archiveCategories',{...basic,featuredImage:{src:'assets/example.webp',alt:'Heritage detail'}}),[]);
  assert.match(validateForPublish('archiveCategories',basic).join(' '),/cover image/i);
  assert.match(validateForPublish('stories',basic).join(' '),/category/i);
  assert.match(validateForPublish('programmes',{...basic,featuredImage:{src:'assets/example.webp'}}).join(' '),/alt text/i);
});

check('CMS database writes reject mistyped numbers, checkbox values, and project date ranges', () => {
  const common={id:'qa-field-validation',title:'Field validation',slug:'field-validation',summary:'Testing record fields.',status:'draft'};
  assert.match(validateCollection('projects',[{...common,dates:{start:'2026-12-20',end:'2026-12-19'}}]).join(' '),/end date must be on or after/i);
  assert.match(validateCollection('events',[{...common,scheduleType:'heritage-trip',capacity:1.5}]).join(' '),/whole number/);
  assert.match(validateCollection('stories',[{...common,featured:'yes'}]).join(' '),/checkbox value/);
  assert.deepEqual(validateCollection('projects',[{...common,dates:{start:'2026-12-20',end:'2026-12-22'},featured:false}]),[]);
});

console.log(JSON.stringify({ ok: true, checks: checks.length, passed: checks }, null, 2));
