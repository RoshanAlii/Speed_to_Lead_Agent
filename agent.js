/* ============================================================================
   KIRPA · SPEED-TO-LEAD AGENT — reasoning engine
   ----------------------------------------------------------------------------
   Single source of truth for all decisioning. Loaded by index.html in the
   browser (attaches to window) and required by test.js in Node (module.exports).
   No DOM, no side effects — pure functions, so every decision is testable.
   ============================================================================ */
(function (root) {
'use strict';

const AI_CONFIG = {
  mode: 'heuristic',           // 'heuristic' (default, free) | 'llm'
  // provider: 'groq',         // e.g. free Llama endpoint, or 'anthropic' via proxy
  // endpoint: '/api/reason',  // your serverless proxy — never expose keys client-side
};

/* ---- Reference data: Dubai inventory (representative sample) --------------- */
const INVENTORY = [
  {ref:'KP-1042', area:'Dubai Marina',    type:'apartment', beds:2, price:2350000,  status:'ready',    handover:null},
  {ref:'KP-1077', area:'Dubai Marina',    type:'apartment', beds:1, price:1650000,  status:'ready',    handover:null},
  {ref:'KP-2210', area:'JVC',             type:'studio',    beds:0, price:640000,   status:'ready',    handover:null},
  {ref:'KP-2255', area:'JVC',             type:'apartment', beds:1, price:890000,   status:'ready',    handover:null},
  {ref:'KP-3300', area:'Arabian Ranches', type:'villa',     beds:4, price:6800000,  status:'ready',    handover:null},
  {ref:'KP-3318', area:'Arabian Ranches', type:'villa',     beds:5, price:8900000,  status:'ready',    handover:null},
  {ref:'KP-4401', area:'Business Bay',    type:'apartment', beds:1, price:1550000,  status:'off-plan', handover:'Q4 2026'},
  {ref:'KP-4420', area:'Business Bay',    type:'studio',    beds:0, price:850000,   status:'off-plan', handover:'Q2 2026'},
  {ref:'KP-5500', area:'Downtown Dubai',  type:'apartment', beds:2, price:3400000,  status:'ready',    handover:null},
  {ref:'KP-6600', area:'Palm Jumeirah',   type:'villa',     beds:5, price:22000000, status:'ready',    handover:null},
  {ref:'KP-7700', area:'Dubai Hills Estate', type:'apartment', beds:3, price:4200000, status:'ready', handover:null},
  {ref:'KP-7715', area:'Dubai Hills Estate', type:'villa',   beds:4, price:9500000, status:'off-plan', handover:'2027'},
  {ref:'KP-8800', area:'Emaar Beachfront', type:'apartment', beds:1, price:2900000, status:'off-plan', handover:'2027'},
  {ref:'KP-9900', area:'JBR',             type:'apartment', beds:2, price:2700000,  status:'ready',    handover:null},
];

const AGENT_NAME = 'Layla';
const BROKERS = [
  {id:'BR-01', name:'Layla', areas:['Dubai Marina','JBR','Emaar Beachfront'], languages:['English','Arabic'], tier:'standard'},
  {id:'BR-02', name:'Omar', areas:['Dubai Hills Estate','Arabian Ranches','JVC'], languages:['English','Arabic'], tier:'standard'},
  {id:'BR-03', name:'Maya', areas:['Business Bay','Downtown Dubai','JLT'], languages:['English','Hindi'], tier:'standard'},
  {id:'BR-04', name:'Nadia', areas:['Palm Jumeirah','Jumeirah'], languages:['English','Arabic','Russian'], tier:'senior'},
];

/* ============================================================================
   REASONING ENGINE  (deterministic; swap-in point for a live LLM)
   ============================================================================ */

function fmtAED(n){ return 'AED ' + n.toLocaleString('en-US'); }
function shortAED(n){
  if(n>=1000000){ const v=(n/1000000).toFixed(2).replace(/\.?0+$/,''); return 'AED ' + v + 'M'; }
  if(n>=1000)    return 'AED ' + Math.round(n/1000) + 'K';
  return fmtAED(n);
}

/* 1 — Parse raw message into structured signals */
function extractSignals(lead){
  const t = ' ' + lead.text.toLowerCase() + ' ';
  const s = {name:null, area:null, intent:null, type:null, beds:null,
             budget:null, financing:null, timeline:null, urgency:false,
             redFlags:[], missing:[]};

  // name (from lead label, first token)
  if(lead.who && lead.who !== 'Unknown') s.name = lead.who.split(' ')[0];

  // area
  const areaMap = [
    ['Dubai Marina',['marina']], ['Arabian Ranches',['arabian ranch','ranches']],
    ['Business Bay',['business bay']], ['Downtown Dubai',['downtown']],
    ['Palm Jumeirah',['palm']], ['JVC',['jvc','jumeirah village circle','jumeirah village']],
    ['Dubai Hills Estate',['dubai hills','hills estate']], ['JBR',['jbr']],
    ['Emaar Beachfront',['beachfront','emaar beach']], ['DAMAC Hills',['damac']],
    ['Dubai Creek Harbour',['creek harbour','creek harbor']], ['JLT',['jlt','jumeirah lake']],
    ['Meydan',['meydan']], ['Al Furjan',['al furjan','furjan']], ['Tilal Al Ghaf',['tilal','al ghaf']],
    ['Jumeirah',['jumeirah beach','umm suqeim','jumeirah 1','jumeirah one']],
    ['Dubai Land',['dubailand','dubai land']], ['Mudon',['mudon']], ['The Valley',['the valley']],
  ];
  for(const [canon,keys] of areaMap){ if(keys.some(k=>t.includes(k))){ s.area=canon; break; } }

  // intent
  if(/\b(invest|investor|rental yield|roi|yield)\b/.test(t)) s.intent='invest';
  else if(/\b(rent|renting|lease|tenant)\b/.test(t)) s.intent='rent';
  else if(/\b(buy|buying|purchase|move in|looking for|need|villa|apartment|studio|bedroom|br\b)/.test(t)) s.intent='buy';

  // property type (plurals handled: "villas", "studios", "apartments")
  if(/\bvillas?\b/.test(t)) s.type='villa';
  else if(/\bstudios?\b/.test(t)) s.type='studio';
  else if(/\b(townhouses?|town\s?houses?)\b/.test(t)) s.type='townhouse';
  else if(/\b(apartments?|flats?|bedrooms?|br\b|beds?\b)/.test(t)) s.type='apartment';

  // beds
  let bm = t.match(/(\d)\s*(?:-\s*\d\s*)?(?:bed|bedroom|br)\b/);
  if(bm) s.beds = parseInt(bm[1],10);
  else if(s.type==='studio') s.beds = 0;

  // budget — only accept a number backed by a MONETARY signal, so phone numbers
  // and reference IDs ("call 5012345", "ref 2024567") are never read as prices.
  // Accepted forms: a unit (2.5m / 600k), comma-grouped (2,500,000),
  // or a currency/budget cue (aed 3000000 / budget 2500000 / under 1.6m).
  // Strip phone-like sequences first so their digits can't leak in.
  const cues = [];
  const bt = t.replace(/\+?\d[\d()\s-]{7,}\d/g, ' ');   // drop 9+ char digit/sep runs (phones)
  let mm;
  // 1) number + unit (m / million / k)
  const reUnit = /(\d+(?:\.\d+)?)\s*(m(?:illion)?|k)\b/gi;
  while((mm = reUnit.exec(bt))){
    let n = parseFloat(mm[1]);
    n *= mm[2][0].toLowerCase() === 'm' ? 1e6 : 1e3;
    cues.push(n);
  }
  // 2) comma-grouped price (2,500,000)
  const reGrouped = /\b\d{1,3}(?:,\d{3})+\b/g;
  while((mm = reGrouped.exec(bt))) cues.push(parseFloat(mm[0].replace(/,/g,'')));
  // 3) plain integer immediately preceded by a currency / budget cue
  const reCued = /(?:aed|dhs?|budget(?:\s*(?:of|is|around|about))?|price|around|under|upto|up to|max(?:imum)?)\s*(\d[\d,]*)/gi;
  while((mm = reCued.exec(bt))) cues.push(parseFloat(mm[1].replace(/,/g,'')));

  const valid = cues.filter(n => !isNaN(n) && n >= 30000 && n <= 100000000);
  if(valid.length) s.budget = Math.max(...valid);   // take the ceiling of a stated range

  // financing
  if(/\bcash\b/.test(t)) s.financing='cash';
  else if(/\bmortgage\b/.test(t)) s.financing='mortgage';

  // timeline / urgency
  if(/\b(next month|this weekend|asap|urgent|immediately|this week|now)\b/.test(t)){ s.timeline='near-term'; s.urgency=true; }
  else if(/\b(\d+\s*(month|months|weeks))\b/.test(t)){ s.timeline='mid-term'; }

  // red flags → route to human
  if(/\b(discount|negotiab|reduce the price|lower price|best price)\b/.test(t))
    s.redFlags.push('Price / discount negotiation — needs agent authority');
  if(/\b(guarantee|guaranteed|roi|yield)\b/.test(t))
    s.redFlags.push('Return / yield question — no figures to be committed by agent');
  if(/\b(contract|legal|lawyer|dispute|refund)\b/.test(t))
    s.redFlags.push('Legal / contractual matter — escalate');

  // what's missing
  if(!s.area) s.missing.push('area');
  if(!s.budget) s.missing.push('budget');
  if(!s.intent) s.missing.push('intent');
  if(s.beds===null && s.type!=='studio') s.missing.push('size');

  return s;
}

/* 2 — Score the lead */
function scoreLead(s){
  let score=0; const reasons=[];
  if(s.budget){ score+=28; reasons.push(`Budget stated (${shortAED(s.budget)})`); }
  else reasons.push('No budget yet — key gap');
  if(s.area){ score+=20; reasons.push(`Clear area: ${s.area}`); }
  if(s.intent){ score+=14; reasons.push(`Intent: ${s.intent}`); }
  if(s.beds!==null || s.type){ score+=10; reasons.push('Property type/size specified'); }
  if(s.financing==='cash'){ score+=14; reasons.push('Cash buyer'); }
  else if(s.financing==='mortgage'){ score+=8; reasons.push('Mortgage buyer'); }
  if(s.urgency){ score+=14; reasons.push('Near-term timeline — acting now'); }
  else if(s.timeline==='mid-term'){ score+=6; reasons.push('Defined timeframe'); }

  score = Math.min(100, score);
  let band = score>=70 ? 'hot' : score>=40 ? 'warm' : 'cold';
  return {score, band, reasons};
}

/* 3 — Match inventory
   Requires a real basis to match on. If the lead gave us no area, no budget,
   and no property type, we deliberately return NOTHING — matching random cheap
   units to a blank enquiry is worse than asking a qualifying question. */
function matchInventory(s){
  if(!s.area && !s.budget && !s.type) return [];
  // this sample catalogue is sale inventory only — never quote sale units to a
  // renter. Rent leads are still captured and answered (see draftReply), just
  // not matched against for-sale prices.
  if(s.intent === 'rent') return [];

  let pool = INVENTORY.slice();
  if(s.area) pool = pool.filter(i=>i.area===s.area);
  if(s.type) pool = pool.filter(i=>i.type===s.type);
  if(s.beds!==null) pool = pool.filter(i=>i.beds===s.beds);
  if(s.budget) pool = pool.filter(i=>i.price <= s.budget);
  if(s.intent==='invest') pool = pool.filter(i=>i.status==='off-plan' || i.price < 2000000);

  pool.sort((a,b)=>{
    const da = s.budget ? Math.abs(a.price-s.budget) : a.price;
    const db = s.budget ? Math.abs(b.price-s.budget) : b.price;
    return da-db;
  });
  return pool.slice(0,3).map(i=>({
    ...i,
    fit:'exact',
    matchReasons:[
      s.area ? `Exact community: ${s.area}` : null,
      s.type ? `Exact property type: ${s.type}` : null,
      s.beds!==null ? `Exact size: ${s.beds===0?'studio':s.beds+' bed'}` : null,
      s.budget ? `Within budget (${shortAED(i.price)} ≤ ${shortAED(s.budget)})` : null,
    ].filter(Boolean)
  }));
}

/* 4 — Draft the WhatsApp first response */
function draftReply(s, matches){
  const hi = s.name ? `Hi ${s.name},` : 'Hi there,';
  let ack;
  if(s.area && (s.type||s.beds!==null)){
    const size = s.beds>0 ? `${s.beds}-bed ` : (s.type==='studio'?'studio ':'');
    ack = `thanks for reaching out about a ${size}${s.type||'home'} in ${s.area}.`;
  } else if(s.area){
    ack = `thanks for your interest in ${s.area}.`;
  } else {
    ack = `thanks for getting in touch with Kirpa Properties.`;
  }

  let mid;
  if(matches.length){
    const lines = matches.map(m=>{
      const bd = m.beds>0 ? `${m.beds}-bed ` : '';
      const st = m.status==='off-plan' ? ` (off-plan, handover ${m.handover})` : '';
      return `• ${bd}${m.type} in ${m.area} — ${shortAED(m.price)}${st}  [${m.ref}]`;
    }).join('\n');
    mid = `I've got a few that fit:\n${lines}`;
  } else if(s.intent === 'rent'){
    mid = `I'll pull our current rental options${s.area?` in ${s.area}`:''} and send them across shortly.`;
  } else if(s.area && s.budget && (s.type || s.beds!==null)){
    mid = `I don't want to send you an unsuitable option. I couldn't verify an exact live match within those requirements, so I've routed this to our ${s.area} specialist to check fresh and off-market availability.`;
  } else if(s.missing.includes('budget') || s.missing.includes('area')){
    mid = `To line up the right options, could you share your budget${s.area?'':' and preferred area'}? I'll send a shortlist straight away.`;
  } else {
    mid = `Let me pull a tailored shortlist for you.`;
  }

  const cta = s.urgency
    ? `Are you free for a viewing this week? I can hold a slot tomorrow evening.`
    : `Would you like me to send full details and floor plans, or set up a viewing?`;

  return `${hi} ${ack}\n\n${mid}\n\n${cta}\n\n— ${AGENT_NAME}, Kirpa Properties`;
}

/* 5 — Governance: send automatically, or hold for a human */
function assessGovernance(s, scored, matches, autoSend){
  const reasons=[]; let hold=false;
  if(s.redFlags.length){ hold=true; s.redFlags.forEach(r=>reasons.push(r)); }
  if(scored.band==='cold' && s.missing.length>=3){ hold=true; reasons.push('Too little to qualify — human nudge needed'); }
  if(s.budget>=10000000 || matches.some(m=>m.price>=10000000)){ hold=true; reasons.push('VIP-value enquiry (≥ AED 10M) — route to senior broker'); }
  if(s.intent==='rent'){ hold=true; reasons.push('Rental inventory is not connected — route to a leasing specialist'); }
  if(s.area && s.budget && (s.type || s.beds!==null) && matches.length===0){
    hold=true; reasons.push('No exact compliant inventory match — specialist verification required');
  }
  if(!autoSend){ hold=true; reasons.push('Auto-send is off — awaiting human approval'); }

  // confidence: extraction completeness × match quality
  const filled = ['area','budget','intent'].filter(k=>s[k]).length;
  let confidence = Math.round((filled/3)*55 + (matches.length?35:0) + (s.redFlags.length?0:10));
  confidence = Math.max(20, Math.min(98, confidence));
  if(confidence < 75 && !hold){ hold=true; reasons.push(`Confidence ${confidence}% is below the 75% auto-send threshold`); }

  return {decision: hold?'hold':'auto', reasons, confidence};
}

/* 6 — Route to the best available broker. Production availability comes from
   the CRM/calendar; this deterministic roster keeps the demo explainable. */
function routeLead(lead, s, gov){
  const language = /[\u0600-\u06FF]/.test(lead.text) ? 'Arabic' : 'English';
  const vip = (s.budget||0) >= 10000000;
  let candidates = BROKERS.filter(b=>
    (!s.area || b.areas.includes(s.area)) &&
    b.languages.includes(language) &&
    (!vip || b.tier==='senior')
  );
  if(!candidates.length) candidates = BROKERS.filter(b=>b.languages.includes(language) && (!vip || b.tier==='senior'));
  const broker = candidates[0] || BROKERS[0];
  return {
    broker,
    language,
    priority: vip ? 'VIP' : gov.decision==='hold' ? 'Review' : 'Standard',
    slaMinutes: vip ? 2 : gov.decision==='hold' ? 5 : 15,
    reason: s.area && broker.areas.includes(s.area)
      ? `${s.area} specialist · ${language}`
      : `${language} coverage · next available`
  };
}

/* 6 — Data governance: what PII did we just handle, and under what basis?
   Maps to UAE PDPL / GDPR principles — lawful basis, minimisation, retention,
   residency. Computed per lead so it's a live layer, not a policy PDF. */
function assessDataGovernance(lead, s){
  const t = lead.text;
  const pii = [];
  if(/\+?\d[\d\s-]{7,}\d/.test(t)) pii.push('phone number');
  if(/[\w.+-]+@[\w-]+\.[\w.-]+/.test(t)) pii.push('email address');
  if(s.name) pii.push('name');
  pii.push('channel handle');   // WhatsApp/IG identity always present on inbound

  // lawful basis: replying to a lead-initiated enquiry is defensible as legitimate
  // interest / implied consent. Any OUTBOUND marketing would need explicit opt-in.
  const basis = 'Purpose: respond to a customer-initiated property enquiry. Confirm the organisation’s applicable UAE PDPL lawful basis before production.';

  return {
    pii,
    basis,
    minimisation: 'Only enquiry fields captured (area, budget, intent, size). No ID or financial documents.',
    retention: 'Active lead: 24 months, then anonymised for analytics.',
    residency: 'Demo: processed in-browser, no egress. Production: data stays in your chosen region via the serverless proxy.',
    masking: pii.length ? 'Contact details (phone/email) redacted in the decision log; name and handle shown.'
                        : 'No direct contact PII in the message body.',
    rights: 'Production workflow must support access, correction, deletion, opt-out, and human review of automated decisions.',
    status: 'PDPL-aware demo controls — legal and security review required before production.'
  };
}

/* 7 — Call summariser (deterministic extraction) */
function summarizeCall(text){
  const t = text.toLowerCase();
  const ref = (text.match(/KP-\d{4}/i)||[])[0] || null;
  const budget = (()=>{ const m=t.match(/([\d.,]+)\s*(m(?:illion)?|k)/i);
    if(!m) return null; let n=parseFloat(m[1].replace(/,/g,'')); n*= m[2][0].toLowerCase()==='m'?1e6:1e3; return shortAED(n); })();
  const objections=[];
  if(/parking/.test(t)) objections.push('Parking / covered bays');
  if(/service charge/.test(t)) objections.push('Service charge clarity');
  if(/price|expensive|budget/.test(t)) objections.push('Price sensitivity');
  const nexts=[];
  const view = t.match(/(saturday|sunday|monday|tuesday|wednesday|thursday|friday|weekend)[^.]*?(\d{1,2}\s?(?:am|pm))?/);
  if(view) nexts.push('Schedule viewing: ' + view[0].trim());
  if(/floor plan/.test(t)) nexts.push('Send floor plan');
  if(/payment|breakdown/.test(t)) nexts.push('Send payment breakdown');
  if(/service charge/.test(t)) nexts.push('Confirm exact service charge');
  const positive = /(sounds good|great|perfect|let'?s do|works|okay)/.test(t);
  const sentiment = positive ? 'Positive — ready to progress' : 'Neutral — needs follow-up';

  return {property:ref, budget, objections, nexts, sentiment};
}

/* AI dispatcher — the single seam a live model plugs into ------------------- */
async function reason(lead, autoSend){
  if(AI_CONFIG.mode === 'llm') return await reasonWithLLM(lead, autoSend);
  const signals = extractSignals(lead);
  const scored  = scoreLead(signals);
  const matches = matchInventory(signals);
  const reply   = draftReply(signals, matches);
  const gov     = assessGovernance(signals, scored, matches, autoSend);
  const data    = assessDataGovernance(lead, signals);
  const routing = routeLead(lead, signals, gov);
  return {signals, scored, matches, reply, gov, data, routing};
}

/* Going live: point AI_CONFIG.endpoint at a serverless proxy (keys stay server-
   side) and set AI_CONFIG.mode = 'llm'. The proxy must return the SAME shape as
   the heuristic path: { signals, scored, matches, reply, gov, data }.
   This is defined (not commented) so flipping the switch fails loudly and clearly
   if it isn't configured yet — never a silent ReferenceError. */
async function reasonWithLLM(lead, autoSend){
  if(!AI_CONFIG.endpoint)
    throw new Error("llm mode is on but AI_CONFIG.endpoint is not set — configure your serverless proxy first, or use mode:'heuristic'.");
  const r = await fetch(AI_CONFIG.endpoint, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ lead, inventory: INVENTORY, autoSend })
  });
  if(!r.ok) throw new Error('reason proxy returned HTTP ' + r.status);
  return await r.json();
}

const API = { AI_CONFIG, INVENTORY, BROKERS, AGENT_NAME, fmtAED, shortAED,
  extractSignals, scoreLead, matchInventory, draftReply,
  assessGovernance, routeLead, assessDataGovernance, summarizeCall, reason, reasonWithLLM };

if (typeof module !== 'undefined' && module.exports) module.exports = API;
else Object.assign(root, API);

})(typeof window !== 'undefined' ? window : globalThis);
