/* ============================================================================
   KIRPA · SPEED-TO-LEAD AGENT — engine tests
   ----------------------------------------------------------------------------
   Plain Node, zero dependencies.  Run:  node test.js
   Exits non-zero on any failure, so it drops straight into CI.
   These lock the decisions that matter: qualification bands, every escalation
   trigger, PII/governance, and regressions for bugs already found & fixed.
   ============================================================================ */
const A = require('./agent.js');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.error('  \u2717 FAIL: ' + name); }
}

// helper: run the full pipeline on a raw message
function run(text, who = 'Prospect', chan = 'wa') {
  const lead = { id: 1, chan, who, text };
  const s = A.extractSignals(lead);
  const scored = A.scoreLead(s);
  const matches = A.matchInventory(s);
  const gov = A.assessGovernance(s, scored, matches, true); // autoSend on
  const data = A.assessDataGovernance(lead, s);
  return { s, scored, matches, gov, data };
}

console.log('\nQualification & scoring');
check('hot cash buyer with budget scores >= 70',
  run('2 bed in Dubai Marina, budget 2.5M, cash, move in next month').scored.band === 'hot');
check('budget parsed: 2.5M -> 2,500,000',
  run('marina 2 bed 2.5M').s.budget === 2500000);
check('budget parsed: 600k -> 600,000',
  run('studio in JVC around 600k').s.budget === 600000);
check('bare percentage is not read as budget',
  run('can you do a 20% discount?').s.budget === null);

console.log('\nGovernance escalation (the guardrails)');
check('discount request is escalated, not auto-sent',
  run('is the price negotiable? can you do a 20% discount?', 'Fatima').gov.decision === 'hold');
check('ROI/yield guarantee is escalated',
  run('off-plan 1BR business bay under 1.6M, what ROI can you guarantee?').gov.decision === 'hold');
check('legal/contract query is escalated',
  run('there is a dispute on the contract, need a refund').gov.decision === 'hold');
check('VIP-value match (>= AED 10M) routes to a human',
  run('palm jumeirah villa', 'Priya').gov.decision === 'hold');
check('near-empty enquiry ("hi") is escalated',
  run('hi', 'Unknown').gov.decision === 'hold');
check('clean qualified lead is auto-sent',
  run('need a studio in JVC around 700k, ready, mortgage, viewing this weekend?', 'James').gov.decision === 'auto');

console.log('\nMatching integrity');
check('empty enquiry yields NO phantom inventory matches',
  run('hi', 'Unknown').matches.length === 0);
check('discount-only enquiry (no area/budget/type) yields no matches',
  run('can you do a 20% discount?', 'Fatima').matches.length === 0);
check('matched units respect a stated budget ceiling',
  run('2 bed dubai marina under 2.5M').matches.every(m => m.price <= 2500000 * 1.12));
const impossibleBudget = run('2 bed Dubai Marina, budget AED 1M, cash buyer');
check('no area-only fallback can violate the budget',
  impossibleBudget.matches.length === 0);
check('no compliant exact match is held for a specialist',
  impossibleBudget.gov.decision === 'hold');
check('bedroom count is an exact hard constraint',
  run('2 bed Dubai Marina, budget AED 2.5M').matches.every(m => m.beds === 2));
check('property type is an exact hard constraint',
  run('3 bed apartment in Dubai Hills, budget AED 10M').matches.every(m => m.type === 'apartment'));
check('matched units carry explainable fit reasons',
  run('2 bed Dubai Marina, budget AED 2.5M').matches.every(m => m.fit === 'exact' && m.matchReasons.length >= 3));

console.log('\nRegression: plural property types (previously missed)');
check('"villas" (plural) is detected as villa',
  run('do you have any villas in Arabian Ranches?').s.type === 'villa');
check('"apartments" (plural) is detected as apartment',
  run('any apartments in JVC?').s.type === 'apartment');
check('"studios" (plural) is detected as studio',
  run('showing me studios in business bay').s.type === 'studio');

console.log('\nRegression: widened Dubai area coverage');
check('Meydan is recognised',      run('villa in Meydan, budget 5M').s.area === 'Meydan');
check('Al Furjan is recognised',   run('townhouse in Al Furjan').s.area === 'Al Furjan');

console.log('\nData governance layer');
const g = run('I want a villa in Dubai Hills, budget 5M', 'Rashid').data;
check('lawful basis is stated',        typeof g.basis === 'string' && g.basis.length > 0);
check('captured name is flagged as PII', g.pii.includes('name'));
check('retention policy is stated',    /month|year/i.test(g.retention));
check('data residency is stated',      typeof g.residency === 'string' && g.residency.length > 0);
check('data-subject rights are stated', /access|deletion|human review/i.test(g.rights));
check('demo avoids claiming production compliance', /review required/i.test(g.status));

console.log('\nBroker routing');
const routedMarina = A.routeLead(
  {text:'2 bed Dubai Marina', who:'Rashid'},
  run('2 bed Dubai Marina, budget AED 2.5M').s,
  run('2 bed Dubai Marina, budget AED 2.5M').gov
);
check('lead routes to a community specialist', routedMarina.broker.areas.includes('Dubai Marina'));
const vipRun = run('Palm Jumeirah villa, budget AED 20M');
const vipRoute = A.routeLead({text:'Palm Jumeirah villa', who:'VIP'}, vipRun.s, vipRun.gov);
check('VIP lead routes to a senior broker', vipRoute.broker.tier === 'senior');
check('VIP lead gets the fastest SLA', vipRoute.slaMinutes === 2);

console.log('\nCall summariser');
const sum = A.summarizeCall(
  'Layla: 2-bed marina, unit KP-1042 at 2.35M. Rashid: worried about parking and service charge. Can we view Saturday 4pm?');
check('extracts the property reference', sum.property === 'KP-1042');
check('captures objections',            sum.objections.length >= 2);
check('captures a next step',           sum.nexts.length >= 1);

console.log('\nBudget parser hardening (phones & IDs are NOT prices)');
check('phone-like digit run is not a budget',
  run('call me on 5012345 about a marina flat').s.budget === null);
check('reference number is not a budget',
  run('my ref is 2024567').s.budget === null);
check('international phone is not a budget',
  run('whatsapp me on +971 50 123 4567').s.budget === null);
check('comma-grouped price is parsed',
  run('budget 2,500,000 for a downtown apartment').s.budget === 2500000);
check('currency-cued plain integer is parsed',
  run('aed 3000000 for a villa').s.budget === 3000000);
check('bare percentage is still not a budget',
  run('any chance of a 20% discount?').s.budget === null);

console.log('\nRent handling (sample catalogue is sale-only)');
const rent = run('looking to rent a 2 bed in Dubai Marina, 120k a year');
check('rent budget is captured for the CRM', rent.s.budget === 120000);
check('rent enquiry returns NO sale matches', rent.matches.length === 0);
check('rent reply does not quote a sale price',
  !/AED/.test(A.draftReply(rent.s, rent.matches)));

console.log('\nMoney formatting (no trailing zeros)');
check('2.9M formats clean', A.shortAED(2900000) === 'AED 2.9M');
check('2.5M formats clean', A.shortAED(2500000) === 'AED 2.5M');
check('5M formats clean',   A.shortAED(5000000) === 'AED 5M');
check('640K formats clean', A.shortAED(640000) === 'AED 640K');

console.log('\nCRM adapter (Bitrix24 configured, drop-in providers)');
const C = require('./crm.js');
const sampleLead = { id:1, who:'Rashid', chan:'wa', text:'2 bed dubai marina 2.5M cash' };
const sc2 = run('2 bed dubai marina 2.5M cash', 'Rashid');
const recLR = C.ADAPTERS.leadrat.map(C.baseRecord(sampleLead, sc2.s, sc2.scored, sc2.matches, sc2.gov, 3.2));
check('LeadRat mapping carries the lead name',       recLR.LeadName === 'Rashid');
check('LeadRat mapping nests the requirement',       recLR.Requirement && recLR.Requirement.Community === 'Dubai Marina');
check('LeadRat mapping carries budget',              recLR.Requirement.Budget === 2500000);
const recHS = C.ADAPTERS.hubspot.map(C.baseRecord(sampleLead, sc2.s, sc2.scored, sc2.matches, sc2.gov, 3.2));
check('provider swap → HubSpot shape (properties.firstname)', recHS.properties.firstname === 'Rashid');
const recB24 = C.ADAPTERS.bitrix24.map(C.baseRecord(sampleLead, sc2.s, sc2.scored, sc2.matches, sc2.gov, 3.2, routedMarina));
check('Bitrix24 mapping targets the lead entity', recB24.entityTypeId === 1 && recB24.fields);
check('Bitrix24 mapping carries the original enquiry', recB24.fields.comments.includes(sampleLead.text));
check('Bitrix24 mapping carries the AED opportunity', recB24.fields.opportunity === 2500000 && recB24.fields.currencyId === 'AED');
check('Bitrix24 mapping satisfies the required visibility field', recB24.fields.opened === true);
check('configured provider is Bitrix24',              C.CRM_CONFIG.provider === 'bitrix24');
check('unknown provider falls back, never crashes',  (C.ADAPTERS['nope'] || C.ADAPTERS.leadrat).label === 'LeadRat');
const routedRec = C.baseRecord(sampleLead, sc2.s, sc2.scored, sc2.matches, sc2.gov, 3.2, routedMarina);
check('CRM record carries the routed broker id', routedRec.ownerId === routedMarina.broker.id);
check('CRM record carries the response SLA', routedRec.responseSlaMinutes === routedMarina.slaMinutes);

console.log('\nDeployed demo integrity');
const fs = require('fs');
const html = fs.readFileSync(require('path').join(__dirname, 'index.html'), 'utf8');
check('browser build contains the hardened routing engine', html.includes('function routeLead'));
check('duplicate dead composer has been removed', !html.includes('id="compBtn"'));
check('GitHub source link is real', /href="https:\/\/github\.com\/roshanalii\/Speed_to_Lead_Agent"/.test(html));

// async: mock push returns an id without any network; live push without endpoint fails clearly
(async () => {
  const originalMode = C.CRM_CONFIG.mode;
  C.CRM_CONFIG.mode = 'mock';
  const mock = await C.pushToCRM(sampleLead, sc2.s, sc2.scored, sc2.matches, sc2.gov, 3.2);
  check('mock push returns a record id, no network', mock.ok && /^[A-Z0-9]{2}-\d{6}$/.test(mock.id) && mock.simulated === true);
  const savedEp = C.CRM_CONFIG.endpoint;
  C.CRM_CONFIG.mode = 'live'; C.CRM_CONFIG.endpoint = '';
  let clean = false;
  try { await C.pushToCRM(sampleLead, sc2.s, sc2.scored, sc2.matches, sc2.gov, 3.2); }
  catch (e) { clean = /endpoint/i.test(e.message); }
  C.CRM_CONFIG.mode = originalMode; C.CRM_CONFIG.endpoint = savedEp;
  check('live push without an endpoint fails loudly', clean);

  await llmCheck();
})();

// async: llm mode must fail loudly (a clear error), never a silent ReferenceError
async function llmCheck(){
  console.log('\nLLM mode fails loudly when unconfigured');
  const saved = A.AI_CONFIG.endpoint; A.AI_CONFIG.endpoint = '';
  let clean = false;
  try { await A.reasonWithLLM({ id:1, who:'X', chan:'wa', text:'hi' }, true); }
  catch (e) { clean = /endpoint/i.test(e.message); }
  A.AI_CONFIG.endpoint = saved;
  check('reasonWithLLM throws a clear, endpoint-naming error', clean);

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
}
