/* ============================================================================
   KIRPA · SPEED-TO-LEAD AGENT — CRM adapter
   ----------------------------------------------------------------------------
   The agent's qualified lead is pushed to a CRM through ONE normalised
   interface. Bitrix24 is set as the active provider. Loaded by the browser 
   (window) and by test.js (module.exports).
   ============================================================================ */
(function (root) {
'use strict';

const CRM_CONFIG = {
  provider: 'bitrix24', // Options: 'bitrix24' | 'leadrat' | 'propertyfinder' | 'propspace' | 'hubspot' | 'zoho'
  mode: 'live',         // 'mock' = demo | 'live' = POST to your Bitrix24 inbound webhook endpoint
  
  // REPLACE THIS URL WITH YOUR INBOUND WEBHOOK ENDPOINT FROM BITRIX24
  // Format: https://YOUR_DOMAIN.bitrix24.com/rest/USER_ID/WEBHOOK_SECRET/crm.lead.add.json
  endpoint: 'https://kirpa.bitrix24.com/rest/1/YOUR_WEBHOOK_SECRET/crm.lead.add.json', 
};

const CHAN_SOURCE = { wa:'WhatsApp', ig:'Instagram', web:'Website', pf:'Property Finder' };

/* Normalise the agent's internal signals into one provider-neutral record. */
function baseRecord(lead, s, scored, matches, gov, firstResponseSec, routing=null){
  return {
    fullName: lead.who || 'New Lead',
    phone: lead.phone || null,
    email: lead.email || null,
    source: CHAN_SOURCE[lead.chan] || 'Other',
    area: s.area || null,
    budgetAED: s.budget || null,
    intent: s.intent || null,
    beds: (s.beds === null || s.beds === undefined) ? null : s.beds,
    financing: s.financing || null,
    stage: scored.band === 'hot' ? 'Qualified - Hot'
         : scored.band === 'warm' ? 'Qualified - Warm' : 'New',
    score: scored.score,
    matchedRefs: matches.map(m => m.ref),
    owner: routing?.broker?.name || (gov.decision === 'hold' ? 'Senior Broker (escalated)' : 'AI Agent (auto)'),
    ownerId: routing?.broker?.id || null,
    routingReason: routing?.reason || null,
    responseSlaMinutes: routing?.slaMinutes || null,
    firstResponseSec: (firstResponseSec == null) ? null : Number(firstResponseSec.toFixed(1)),
  };
}

/* Per-provider payload mappers. Add a provider = add one entry here. */
const ADAPTERS = {
  bitrix24: {
    label: 'Bitrix24',
    map(r){
      const comments = [
        `Area: ${r.area || 'N/A'}`,
        `Budget (AED): ${r.budgetAED || 'N/A'}`,
        `Intent: ${r.intent || 'N/A'}`,
        `Bedrooms: ${r.beds ?? 'N/A'}`,
        `Financing: ${r.financing || 'N/A'}`,
        `AI Score: ${r.score}`,
        `Matched Refs: ${r.matchedRefs.join(', ') || 'None'}`,
        r.routingReason ? `Routing: ${r.routingReason}` : null,
        r.firstResponseSec != null ? `First response speed: ${r.firstResponseSec}s` : null
      ].filter(Boolean).join('\n');

      const payload = {
        fields: {
          TITLE: `Lead: ${r.fullName} (${r.area || r.source})`,
          NAME: r.fullName,
          STATUS_ID: "NEW",
          OPENED: "Y",
          COMMENTS: comments,
          UTM_SOURCE: r.source,
        },
        params: { REGISTER_SONET_EVENT: "Y" }
      };

      if (r.phone) {
        payload.fields.PHONE = [{ VALUE: r.phone, VALUE_TYPE: "WORK" }];
      }
      if (r.email) {
        payload.fields.EMAIL = [{ VALUE: r.email, VALUE_TYPE: "WORK" }];
      }
      if (r.ownerId) {
        payload.fields.ASSIGNED_BY_ID = r.ownerId;
      }

      return payload;
    }
  },
  leadrat: {
    label: 'LeadRat',
    map(r){ return {
      LeadName: r.fullName,
      LeadSource: r.source,
      Requirement: { Community: r.area, Budget: r.budgetAED, PropertyType: r.intent, Bedrooms: r.beds },
      Financing: r.financing,
      Stage: r.stage,
      LeadScore: r.score,
      AssignedTo: r.owner,
      AssignedToId: r.ownerId,
      ResponseSLA: r.responseSlaMinutes,
      Notes: `Auto-qualified by AI (score ${r.score}). Matches: ${r.matchedRefs.join(', ') || '—'}.` +
             (r.routingReason ? ` Routed: ${r.routingReason}.` : '') +
             (r.firstResponseSec != null ? ` First response ${r.firstResponseSec}s.` : '')
    }; }
  },
  propertyfinder: {
    label: 'Property Finder CRM',
    map(r){ return {
      name: r.fullName, source: r.source, location: r.area, budget: r.budgetAED,
      category: r.intent, bedrooms: r.beds, status: r.stage, score: r.score, agent: r.owner
    }; }
  },
  propspace: {
    label: 'PropSpace',
    map(r){ return {
      contactName: r.fullName, leadSource: r.source, preferredArea: r.area, budget: r.budgetAED,
      requirementType: r.intent, bedrooms: r.beds, leadStage: r.stage, rating: r.score, assignedAgent: r.owner
    }; }
  },
  hubspot: {
    label: 'HubSpot',
    map(r){ return { properties: {
      firstname: r.fullName, hs_lead_source: r.source, city: r.area, budget: String(r.budgetAED ?? ''),
      deal_type: r.intent, num_bedrooms: r.beds,
      lifecyclestage: r.stage.startsWith('Qualified') ? 'salesqualifiedlead' : 'lead',
      hs_lead_status: r.stage
    } }; }
  },
  zoho: {
    label: 'Zoho CRM',
    map(r){ return {
      Last_Name: r.fullName, Lead_Source: r.source, Area: r.area, Budget: r.budgetAED,
      Requirement: r.intent, Bedrooms: r.beds, Lead_Status: r.stage, Lead_Score: r.score, Owner: r.owner
    }; }
  },
};

/* Push a lead to the configured CRM. Returns a normalised result the UI renders. */
async function pushToCRM(lead, s, scored, matches, gov, firstResponseSec, routing=null){
  const provider = CRM_CONFIG.provider;
  const adapter = ADAPTERS[provider] || ADAPTERS.bitrix24;
  const record = baseRecord(lead, s, scored, matches, gov, firstResponseSec, routing);
  const payload = adapter.map(record);

  if (CRM_CONFIG.mode === 'mock'){
    const id = provider.slice(0, 2).toUpperCase() + '-' + Math.floor(100000 + Math.random() * 899999);
    return { ok: true, provider: adapter.label, id, payload, simulated: true };
  }

  if (!CRM_CONFIG.endpoint)
    throw new Error("CRM live mode is on but CRM_CONFIG.endpoint is not set — point it at your Bitrix24 webhook URL or serverless proxy, or use mode:'mock'.");

  const res = await fetch(CRM_CONFIG.endpoint, {
    method: 'POST', 
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!res.ok) throw new Error('CRM endpoint returned HTTP ' + res.status);
  
  const data = await res.json();
  
  if (data.error) throw new Error(`Bitrix24 Error [${data.error}]: ${data.error_description}`);

  return { ok: true, provider: adapter.label, id: data.result, payload, simulated: false };
}

const API = { CRM_CONFIG, ADAPTERS, baseRecord, pushToCRM };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else Object.assign(root, API);

})(typeof window !== 'undefined' ? window : globalThis);
