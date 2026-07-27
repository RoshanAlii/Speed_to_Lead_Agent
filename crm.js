/* ============================================================================
   KIRPA · SPEED-TO-LEAD AGENT — CRM adapter
   ----------------------------------------------------------------------------
   The agent's qualified lead is pushed to a CRM through ONE normalised
   interface. Bitrix24 is the configured CRM, while the other adapters remain
   provider is a one-line swap — a wrong guess costs a mapping function, never a
   rewrite. Loaded by the browser (window) and by test.js (module.exports).

   Field names in each adapter are best-effort mappings — confirm them against
   the provider's own API docs before going live. The demo runs in 'mock' mode
   (no network, no keys), so it never breaks in front of anyone.
   ============================================================================ */
(function (root) {
'use strict';

const CRM_CONFIG = {
  provider: 'bitrix24', // one-line swap: 'leadrat' | 'propertyfinder' | 'propspace' | 'hubspot' | 'zoho'
  mode: 'live',         // qualified leads are written to Bitrix24 through the secure relay
  endpoint: 'https://kirpa-bitrix-lead-relay.ahamedroshanali.chatgpt.site/api/lead',
  transport: 'direct',  // the relay accepts the validated Bitrix24 payload as-is
};

const CHAN_SOURCE = { wa:'WhatsApp', ig:'Instagram', web:'Website', pf:'Property Finder' };

/* Normalise the agent's internal signals into one provider-neutral record. */
function baseRecord(lead, s, scored, matches, gov, firstResponseSec, routing=null){
  return {
    externalId: lead.id,
    fullName: lead.who,
    enquiry: lead.text || '',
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
      const parts = String(r.fullName || 'Unknown').trim().split(/\s+/);
      const name = parts.shift() || 'Unknown';
      const lastName = parts.join(' ');
      const details = [
        `Original enquiry: ${r.enquiry || '—'}`,
        `Source: ${r.source}`,
        `Qualification: ${r.stage} (${r.score}/100)`,
        `Area: ${r.area || '—'}`,
        `Intent: ${r.intent || '—'}`,
        `Bedrooms: ${r.beds == null ? '—' : r.beds}`,
        `Financing: ${r.financing || '—'}`,
        `Matched units: ${r.matchedRefs.join(', ') || '—'}`,
        `Routed to: ${r.owner}`,
        `Routing reason: ${r.routingReason || '—'}`,
        `Response SLA: ${r.responseSlaMinutes == null ? '—' : `${r.responseSlaMinutes} minutes`}`,
        `First response: ${r.firstResponseSec == null ? 'held for approval' : `${r.firstResponseSec}s`}`,
      ];
      const fields = {
        title: `${r.fullName || 'Unknown'} · ${r.intent || 'Property enquiry'}`,
        name,
        lastName,
        sourceId: r.source === 'Website' ? 'WEB' : 'OTHER',
        sourceDescription: r.source,
        stageId: 'NEW',
        statusDescription: `${r.stage} · AI score ${r.score}/100`,
        opened: true,
        comments: details.join('\n'),
        originatorId: 'speed-to-lead-agent',
        originId: String(r.externalId),
      };
      if (r.budgetAED != null){
        fields.opportunity = r.budgetAED;
        fields.currencyId = 'AED';
        fields.isManualOpportunity = true;
      }
      return { entityTypeId: 1, fields };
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
  const adapter = ADAPTERS[provider] || ADAPTERS.leadrat;
  const record = baseRecord(lead, s, scored, matches, gov, firstResponseSec, routing);
  const payload = adapter.map(record);

  if (CRM_CONFIG.mode === 'mock'){
    const id = provider.slice(0, 2).toUpperCase() + '-' + Math.floor(100000 + Math.random() * 899999);
    return { ok: true, provider: adapter.label, id, payload, simulated: true };
  }

  // live: POST to the serverless relay, which injects the CRM key server-side
  if (!CRM_CONFIG.endpoint)
    throw new Error("CRM live mode is on but CRM_CONFIG.endpoint is not set — point it at your serverless proxy, or use mode:'mock'.");
  const res = await fetch(CRM_CONFIG.endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(CRM_CONFIG.transport === 'direct' ? payload : { provider, payload })
  });
  if (!res.ok) throw new Error('CRM proxy returned HTTP ' + res.status);
  const data = await res.json();
  if (data.error) throw new Error(data.error_description || data.error);
  const id = data.id ?? data.result?.item?.id ?? data.result;
  return { ok: true, provider: adapter.label, id, url: data.url || null, payload, simulated: false };
}

const API = { CRM_CONFIG, ADAPTERS, baseRecord, pushToCRM };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else Object.assign(root, API);

})(typeof window !== 'undefined' ? window : globalThis);
