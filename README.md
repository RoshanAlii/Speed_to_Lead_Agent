# Kirpa · Speed-to-Lead Agent

An agentic system that answers a property lead in **seconds** — it qualifies, scores, matches inventory, drafts a personalised WhatsApp reply, and then either **sends it automatically or escalates to a human**. Every decision is logged and auditable.

The executive console uses a Kirpa-inspired **black, white, and signature orange** visual system: high-contrast operational surfaces, restrained typography, and orange reserved for priority actions, live metrics, and decision emphasis.

Built as a working demo for the **AI Officer** role at Kirpa Properties. One agent core, many front doors (WhatsApp / Instagram DM / web form / Property Finder) — the same core generalises across the group's other businesses.

**Live demo:** https://roshanalii.github.io/Speed_to_Lead_Agent/
**Run it:** open `index.html` in any browser — fully self-contained (engine inlined), no server, no dependencies, no keys. Fonts fall back to system faces if offline.
**Test it:** `node test.js` — 62 assertions, zero dependencies, exits non-zero on failure (CI-ready).

---

## What it does

An inbound lead triggers a real decision loop, visible step by step in the console:

```
Read enquiry → Extract signals → Qualify & score → Match inventory
→ Draft reply → Governance check → Auto-send OR escalate → Write CRM record
```

- **Parse & extract** — pulls area, budget (AED, handles `2.5M` / `600k` / `4-5M`), intent, beds, financing, and timeline from free text.
- **Qualify & score** — weighted 0–100, banded hot / warm / cold, with the reasoning shown.
- **Match inventory safely** — treats area, property type, bedroom count, and stated budget as hard constraints. It never widens silently to an unsuitable or over-budget property.
- **Draft** — a personalised WhatsApp first response with correct AED formatting and a concrete next step.
- **Govern** — auto-sends clean, confident leads; **holds for human approval** on price/discount asks, yield/ROI guarantees, legal matters, VIP-value (≥ AED 10M) enquiries, and anything too thin to qualify.
- **Call summariser** — paste a call transcript, get property discussed, objections, sentiment, and next actions.
- **Decision log** — a timestamped governance ledger of every action, decision, and confidence score.
- **Broker routing** — routes by community, language, lead value, and risk, with a visible SLA and responsible owner written to the CRM.
- **CEO outcome dashboard** — shows SLA attainment, safe automation rate, booked viewings, influenced pipeline, time returned, and risk escalations. Demo estimates are labelled honestly until live CRM outcome data is connected.

- **Data governance (per lead)** — the console shows the lawful basis, PII captured, data minimisation, retention, and residency for every lead it handles. This is a live layer computed in code, not a policy PDF — mapped to UAE PDPL / GDPR principles.
- **Try your own lead** — beyond the eight canned scenarios, type any enquiry in your own words (pick a channel, add a name) and watch the agent process it live. This is the fastest way to satisfy yourself it isn't scripted.

The hero metric on screen is **time to first response** — the number this whole system exists to move.

### Repo layout

| File | What it is |
|------|------------|
| `index.html` | The full agent console — UI, orchestration, decision log, with the engine + CRM adapter inlined. Fully self-contained: open it or deploy it as one file. |
| `agent.js` | The reasoning engine — a pure, DOM-free module (extract → score → match → draft → govern). The same code is inlined into `index.html` for zero-setup deploy, and imported here so `test.js` can exercise it. |
| `crm.js` | The CRM adapter — LeadRat by default, with Property Finder CRM, PropSpace, HubSpot, and Zoho as drop-in providers. Mock mode for the demo; live mode POSTs through a serverless proxy. |
| `test.js` | 62 assertions over the engine: qualification bands, hard-constraint matching, every escalation trigger, routing, CRM mapping, governance, and deployed-demo integrity. |
| `inline.js` | Regenerates the self-contained browser engine from `agent.js` and `crm.js`, preventing the deployed copy from drifting away from the tested source. |

After changing `agent.js` or `crm.js`, run:

```bash
node inline.js
node test.js
```

---

## How the intelligence works

The public demo runs a **transparent, deterministic reasoning engine**. That's deliberate: it's free, instant, works offline, and never breaks when a founder opens it on a phone.

The architecture is **LLM-ready**. Every decision flows through a single dispatcher:

```js
async function reason(lead, autoSend){
  if (AI_CONFIG.mode === 'llm') return await reasonWithLLM(lead, autoSend);
  // deterministic path: extract → score → match → draft → govern
}
```

Going live with a real model is a **one-function change** — implement `reasonWithLLM()` against your provider and flip `AI_CONFIG.mode`. Nothing else in the app changes. See `AI_CONFIG` and the `reasonWithLLM()` stub in `index.html`.

**One honest stub:** message *drafting* is real. The WhatsApp *send* is simulated. A production send needs a verified WhatsApp Business number (Meta / Twilio), which is a few days of provisioning — wiring sketched below.

---

## Deploy free (GitHub Pages)

1. Create a new public repo, e.g. `kirpa-speed-to-lead`.
2. Add `index.html` to the root (self-contained — this one file is the whole app). Add `agent.js`, `crm.js`, `test.js`, and this README too, so the repo carries the tested engine. Commit, push.
3. Repo **Settings → Pages → Source: `main` / root → Save**.
4. Live in ~1 minute at `https://<your-username>.github.io/kirpa-speed-to-lead/`.
5. Paste that URL into the "Live demo" line above, and into the `repoLink` in `index.html`.

That gives you a public link anyone can open on any device with no login — exactly what the job post asks for ("links, demos, repos").

---

## Going live with real inference

Two clean paths, both keep API keys **server-side** (never in the browser):

**A. Serverless proxy (recommended for production).**
Deploy a function (Vercel / Cloudflare Workers) at `/api/reason` that receives the lead, calls your LLM with an inventory-grounded prompt, and returns the same JSON shape the heuristic path produces. Point `AI_CONFIG.endpoint` at it. This proxy pattern is itself the "APIs, webhooks, secure keys" competence the role asks for.

**B. Free model for a live-inference demo.**
A free Llama endpoint (e.g. Groq's free tier) behind the same proxy gives real LLM reasoning at zero cost — useful for showing genuine generative drafting without a paid account.

**WhatsApp send (the stub):**
Twilio WhatsApp Business API or Meta Cloud API. On `decision === 'auto'`, POST the drafted body to the messaging endpoint instead of rendering it in the phone frame. ~2–3 days including number verification.

---

## CRM integration

The qualified lead is written to a CRM through one normalised adapter (`crm.js`). **The default provider is LeadRat** — a best guess at Kirpa's stack, based on the profile (young, social-first, WhatsApp/Instagram lead-driven, speed-to-lead focused). It's a guess, so it's built to be cheap if it's wrong:

- **One-line swap.** `CRM_CONFIG.provider` → `'propertyfinder' | 'propspace' | 'hubspot' | 'zoho'`. Each provider is a single mapping function; adding one is a few lines.
- **Mock by default.** The demo runs `mode: 'mock'` — it returns a record id instantly, no network, no keys, so the link never breaks. Flip to `mode: 'live'` and point `CRM_CONFIG.endpoint` at a serverless proxy that holds the CRM key **server-side**.
- **Field names are best-effort** and flagged in the code to confirm against each provider's API docs before going live.

So the honest ask for the interview is simply: *"What CRM are you on? I'll point the adapter at it — the mapping is the only thing that changes."*

## Production-readiness boundary

This repository is an executive demo, not a claim of production deployment. The interface labels simulated channel sends, mock CRM writes, estimated pipeline, and PDPL-aware controls. A live rollout still requires:

- verified WhatsApp Business / Meta or Twilio provisioning, inbound webhooks, delivery receipts, retries, and approved follow-up templates;
- the confirmed Kirpa CRM schema, authentication, idempotent writes, and error recovery;
- live inventory availability and exact listing permissions;
- calendar availability and a real viewing-booking workflow;
- role-based access, durable audit storage, retention/deletion automation, monitoring, and legal/security review.

---

## Why this shape

The role wants a *builder* who ships and *owns* systems in production — and, explicitly, data governance, responsible AI, and ROI reporting. So this demo doesn't just show the happy path:

- the **human-approval gate** and **decision log** are the responsible-AI layer, in code;
- the **time-to-first-response** metric is the ROI story, on screen;
- the **one agent core / many channels** design is the scalability story that extends to Kirpa's retail, media, and development arms.

Speed-to-lead is the group's stated first-90-days win. This is that system, built.

---

## Stack

Vanilla HTML / CSS / JavaScript — zero dependencies, zero build. The reasoning engine is split into a pure `agent.js` module so it's testable in isolation (the browser and the test runner share one source of truth); the console stays a single deployable `index.html`. Deliberate: auditable at a glance, deploys anywhere free, and proves the engineering without a framework doing the talking. Fonts (Fraunces / Manrope / IBM Plex Mono) load from Google Fonts with system fallbacks.

Built by **Roshan Ali** for Kirpa Properties.
