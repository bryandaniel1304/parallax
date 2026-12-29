import type { Branch, Model } from '../../engine/types';
import { at, lever, n } from './builder';

export type WorldKey = 'indie-saas' | 'operator' | 'seed-startup' | 'blank';

export interface World {
  key: WorldKey;
  name: string;
  blurb: string;
  model: Model;
  branches: Branch[];
}

const BRANCH_COLORS = ['#FF9F1C', '#B18CFF', '#3DDC97', '#FF6B8A', '#5AA9FF'];
export function branchColor(i: number): string {
  return BRANCH_COLORS[i % BRANCH_COLORS.length];
}

/* ───────────────────────── Indie SaaS Studio ───────────────────────── */

function indieSaas(): World {
  const model: Model = {
    id: 'indie-saas',
    name: 'Indie SaaS Studio',
    startMonth: '2027-01',
    horizon: 60,
    outputs: { primary: 'cash', cash: 'cash', target: { slug: 'mrr', value: 30000, label: 'MRR reaches $30k' } },
    correlations: [
      { a: 'churn', b: 'organic_growth', rho: -0.45 },
      { a: 'cac', b: 'organic_growth', rho: -0.3 },
    ],
    nodes: [
      lever('price', 'Price per seat', 39, [9, 149, 1], '$', at(0, 0)),
      lever('ad_spend', 'Ad spend', 3000, [0, 20000, 250], '$', at(0, 1)),
      lever('contractor', 'Contractor budget', 0, [0, 15000, 500], '$', at(0, 2)),
      lever('founder_pay', 'Founder pay', 10500, [0, 25000, 250], '$', at(0, 3)),
      lever('tax_rate', 'Tax reserve rate', 0.28, [0, 0.5, 0.01], '%', at(0, 4)),
      n('organic_growth', 'Organic growth', 'Formula', '', at(1, 0), { dist: { type: 'Normal', mean: 0.035, stdDev: 0.015 }, sampling: 'path', note: 'Structural monthly word-of-mouth growth; uncertain but persistent.' }),
      n('growth_noise', 'Monthly noise', 'Formula', '', at(1, 1), { dist: { type: 'Normal', mean: 0, stdDev: 0.02 }, sampling: 'step' }),
      n('cac', 'Customer acquisition cost', 'Formula', '', at(1, 2), { dist: { type: 'LogNormal', mu: Math.log(180), sigma: 0.25 }, sampling: 'path' }),
      n('churn', 'Logo churn', 'Formula', '', at(1, 3), { dist: { type: 'Triangular', min: 0.02, mode: 0.035, max: 0.07 }, sampling: 'path' }),
      n('ai_cost_index', 'AI compute price index', 'Formula', '', at(1, 4), { dist: { type: 'LogNormal', mu: 0, sigma: 0.18 }, sampling: 'path' }),
      n('incident', 'Incident / chargeback', 'ShockEvent', '', at(1, 5), { dist: { type: 'Shock', annualProb: 0.25, impactMin: 3000, impactMax: 15000 }, sampling: 'step' }),
      n(
        'customers',
        'Paying customers',
        'Formula',
        'max(0, prev(customers) * (1 + organic_growth + growth_noise + contractor / 1m - churn * (price / 39) ^ 0.6) + ad_spend / cac * (39 / price) ^ 0.9)',
        at(2, 1),
        { initial: 420, tags: ['revenue-stock'], note: 'Price raises churn (elasticity 0.6) and lowers paid conversion (0.9).' },
      ),
      n('mrr', 'MRR', 'Revenue', 'customers * price', at(3, 0), { tags: ['revenue-flow'] }),
      n('stripe_fees', 'Stripe fees', 'Cost', 'mrr * 2.9% + customers * 0.30', at(3, 1)),
      n('compute', 'Cloud + AI compute', 'Cost', '450 + customers * 1.8 * ai_cost_index', at(3, 2), { tags: ['expense'] }),
      n('tools', 'Tools & services', 'Cost', '600 * compound(3%, t / 12)', at(3, 3), { tags: ['expense'] }),
      n('opex', 'Operating costs', 'Formula', 'stripe_fees + compute + tools + ad_spend + contractor + founder_pay', at(4, 1)),
      n('profit', 'Operating profit', 'Formula', 'mrr - opex', at(4, 2)),
      n('tax', 'Tax reserve', 'TaxRule', 'max(0, profit) * tax_rate', at(4, 3)),
      n('cash', 'Cash', 'Asset', 'prev(cash) + profit - tax - incident', at(5, 2), { initial: 85000, tags: ['cash'] }),
    ],
  };
  const branches: Branch[] = [
    { id: 'saas-price', name: 'Raise prices +25%', color: branchColor(0), createdAt: 1, patches: [{ op: 'set', slug: 'price', field: 'lever', value: 49 }] },
    {
      id: 'saas-eng',
      name: 'Hire senior eng',
      color: branchColor(1),
      createdAt: 2,
      patches: [
        { op: 'set', slug: 'contractor', field: 'lever', value: 12000 },
        { op: 'set', slug: 'ad_spend', field: 'lever', value: 1500 },
      ],
    },
  ];
  return { key: 'indie-saas', name: model.name, blurb: 'MRR growth, churn, Stripe fees, compute scaling, tax reserve.', model, branches };
}

/* ───────────────────────── High-Earning Operator ───────────────────────── */

const FED_TAX =
  '(0.10 * min(taxable, 11600) + 0.12 * clamp(taxable - 11600, 0, 35550) + 0.22 * clamp(taxable - 47150, 0, 53375) + 0.24 * clamp(taxable - 100525, 0, 91425) + 0.32 * clamp(taxable - 191950, 0, 51775) + 0.35 * clamp(taxable - 243725, 0, 365625) + 0.37 * max(0, taxable - 609350)) / 12 + bonus * 0.37';

function operator(): World {
  const model: Model = {
    id: 'operator',
    name: 'High-Earning Operator',
    startMonth: '2027-01',
    horizon: 120,
    outputs: { primary: 'net_worth', cash: 'cash', target: { slug: 'net_worth', value: 2_000_000, label: 'Net worth reaches $2M' } },
    correlations: [
      { a: 'raise', b: 'inflation', rho: 0.5 },
      { a: 'mkt', b: 'bonus_pct', rho: 0.35 },
    ],
    nodes: [
      lever('salary', 'Base salary / mo', 21500, [0, 50000, 500], '$', at(0, 0)),
      lever('living_burn', 'Living burn / mo', 7000, [2000, 25000, 250], '$', at(0, 1)),
      lever('invest_pct', 'Surplus invested', 0.8, [0, 1, 0.05], '%', at(0, 2)),
      lever('state_rate', 'State tax rate', 0.06, [0, 0.133, 0.005], '%', at(0, 3), false),
      lever('mortgage_rate', 'Mortgage rate', 0.065, [0.02, 0.12, 0.0025], '%', at(0, 4), true, { tags: ['rate'] }),
      n('raise', 'Annual raise', 'Formula', '', at(1, 0), { dist: { type: 'Normal', mean: 0.04, stdDev: 0.02 }, sampling: 'path' }),
      n('bonus_pct', 'Bonus % of base', 'Formula', '', at(1, 1), { dist: { type: 'Triangular', min: 0, mode: 0.15, max: 0.3 }, sampling: 'step' }),
      n('inflation', 'Inflation', 'Formula', '', at(1, 2), { dist: { type: 'Normal', mean: 0.03, stdDev: 0.01 }, sampling: 'path' }),
      n('mkt', 'Index return (monthly)', 'Formula', '', at(1, 3), { dist: { type: 'LogNormal', mu: 0.0058, sigma: 0.045 }, sampling: 'step', note: '≈8.5%/yr expected, ≈15.6% vol.' }),
      n('home_appreciation', 'Home appreciation', 'Formula', '', at(1, 4), { dist: { type: 'Normal', mean: 0.04, stdDev: 0.03 }, sampling: 'path' }),
      n('layoff', 'Layoff / income gap', 'ShockEvent', '', at(1, 5), { dist: { type: 'Shock', annualProb: 0.06, impactMin: 40000, impactMax: 110000 }, sampling: 'step' }),
      n('comp', 'Base pay', 'Revenue', 'salary * compound(raise, floor((t - 1) / 12))', at(2, 0), { tags: ['revenue-flow'] }),
      n('bonus', 'Bonus (March)', 'Revenue', 'every(12, 3) * comp * 12 * bonus_pct', at(2, 1)),
      n('taxable', 'Taxable base (annual)', 'Formula', 'max(0, comp * 12 - 14600)', at(2, 2)),
      n('loan_amount', 'Mortgage principal', 'Formula', '0', at(2, 4)),
      n('home_value', 'Home value', 'Asset', 'prev(home_value) * (1 + home_appreciation / 12)', at(2, 5), { initial: 0 }),
      n('fed_tax', 'Federal tax', 'TaxRule', FED_TAX, at(3, 0)),
      n('state_tax', 'State tax', 'TaxRule', '(comp + bonus) * state_rate', at(3, 1)),
      n('fica', 'FICA', 'TaxRule', 'min(comp, 168600 / 12) * 6.2% + (comp + bonus) * 1.45%', at(3, 2)),
      n('living', 'Living costs', 'Cost', 'living_burn * compound(inflation, t / 12)', at(3, 3), { tags: ['expense'] }),
      n('rent', 'Rent', 'Cost', 'if(home_value > 0, 0, 3800 * compound(inflation, floor((t - 1) / 12)))', at(3, 4), { tags: ['expense'] }),
      n('mortgage_pi', 'Mortgage P&I', 'Cost', 'if(prev(mortgage) > 1, pmt(mortgage_rate / 12, 360, loan_amount), 0)', at(3, 5)),
      n('property_cost', 'Property tax & upkeep', 'Cost', 'home_value * 1.5% / 12', at(3, 6), { tags: ['expense'] }),
      n('mortgage', 'Mortgage balance', 'Liability', 'max(0, prev(mortgage) * (1 + mortgage_rate / 12) - mortgage_pi)', at(4, 5), { initial: 0 }),
      n('surplus', 'Monthly surplus', 'Formula', 'comp + bonus - fed_tax - state_tax - fica - living - rent - mortgage_pi - property_cost - layoff', at(4, 2)),
      n('portfolio', 'Index portfolio', 'Asset', 'prev(portfolio) * mkt + max(0, surplus) * invest_pct', at(5, 1), { initial: 420000, tags: ['market'] }),
      n('cash', 'Cash', 'Asset', 'prev(cash) + surplus - max(0, surplus) * invest_pct', at(5, 3), { initial: 60000, tags: ['cash'] }),
      n('net_worth', 'Net worth', 'Formula', 'cash + portfolio + home_value - mortgage', at(6, 2)),
    ],
  };
  const branches: Branch[] = [
    {
      id: 'op-home',
      name: 'Buy $1.1M home',
      color: branchColor(0),
      createdAt: 1,
      patches: [
        { op: 'set', slug: 'home_value', field: 'initial', value: 1_100_000 },
        { op: 'set', slug: 'loan_amount', field: 'formula', value: '880000' },
        { op: 'set', slug: 'mortgage', field: 'initial', value: 880_000 },
        { op: 'set', slug: 'portfolio', field: 'initial', value: 170_000 },
      ],
    },
    {
      id: 'op-sabbatical',
      name: '6-mo sabbatical',
      color: branchColor(1),
      createdAt: 2,
      patches: [
        { op: 'set', slug: 'comp', field: 'formula', value: 'if(between(7, 12), 0, salary * compound(raise, floor((t - 1) / 12)))' },
        { op: 'set', slug: 'living', field: 'formula', value: 'living_burn * compound(inflation, t / 12) + between(7, 12) * 3500' },
      ],
    },
  ];
  return { key: 'operator', name: model.name, blurb: 'Comp, bonus variance, tax brackets, index returns, home & sabbatical branches.', model, branches };
}

/* ───────────────────────── Seed-Stage Startup ───────────────────────── */

function seedStartup(): World {
  const model: Model = {
    id: 'seed-startup',
    name: 'Seed-Stage Startup',
    startMonth: '2027-01',
    horizon: 36,
    outputs: { primary: 'cash', cash: 'cash', target: { slug: 'mrr', value: 166_667, label: 'ARR reaches $2M' } },
    correlations: [{ a: 'arr_growth', b: 'gross_churn', rho: -0.35 }],
    nodes: [
      lever('hire_month', 'Hiring wave month', 4, [1, 24, 1], 'mo', at(0, 0)),
      lever('new_hires', 'Hires in wave', 4, [0, 12, 1], '#', at(0, 1)),
      lever('loaded_cost', 'Loaded cost / head', 16500, [9000, 30000, 500], '$', at(0, 2)),
      lever('gna_spend', 'G&A / mo', 22000, [5000, 60000, 1000], '$', at(0, 3)),
      n('arr_growth', 'MRR growth (monthly)', 'Formula', '', at(1, 0), { dist: { type: 'Triangular', min: 0.05, mode: 0.1, max: 0.18 }, sampling: 'path' }),
      n('gross_churn', 'Gross churn', 'Formula', '', at(1, 1), { dist: { type: 'Uniform', min: 0.01, max: 0.03 }, sampling: 'path' }),
      n('mrr_noise', 'Monthly noise', 'Formula', '', at(1, 2), { dist: { type: 'Normal', mean: 0, stdDev: 0.03 }, sampling: 'step' }),
      n('mrr', 'MRR', 'Revenue', 'max(0, prev(mrr) * (1 + arr_growth - gross_churn + mrr_noise))', at(2, 0), { initial: 42000, tags: ['revenue-stock'] }),
      n('collected', 'Collected revenue', 'Revenue', 'mrr', at(2, 1), { tags: ['revenue-flow'] }),
      n('headcount', 'Headcount', 'Formula', '9 + if(t >= hire_month, new_hires, 0) + if(t >= 13, 3, 0)', at(2, 2)),
      n('payroll', 'Payroll', 'Cost', 'headcount * loaded_cost', at(3, 2), { tags: ['expense'] }),
      n('infra', 'Infrastructure', 'Cost', '9000 + collected * 12%', at(3, 1), { tags: ['expense'] }),
      n('gna', 'G&A', 'Cost', 'gna_spend', at(3, 3), { tags: ['expense'] }),
      n('burn', 'Net burn', 'Formula', 'payroll + infra + gna - collected', at(4, 2)),
      n('burn_multiple', 'Burn multiple', 'Formula', 'clamp(if(mrr > prev(mrr), burn / ((mrr - prev(mrr)) * 12), 20), 0, 20)', at(4, 0)),
      n('fundraise', 'Series A', 'ShockEvent', 'if(t >= 9 && mrr >= 75k && prev(raised) == 0, draw, 0)', at(3, 4), {
        dist: { type: 'Shock', annualProb: 0.55, impactMin: 6_000_000, impactMax: 12_000_000 },
        sampling: 'step',
        note: 'Can close from month 9 once MRR ≥ $75k; at most once.',
      }),
      n('raised', 'Series A closed', 'Formula', 'max(prev(raised), if(fundraise > 0, 1, 0))', at(4, 4)),
      n('founder_stake', 'Founder stake', 'Formula', '0.68 * (1 - if(raised > 0, 0.22, 0))', at(5, 4)),
      n('cash', 'Cash in bank', 'Asset', 'prev(cash) - burn + fundraise', at(5, 2), { initial: 3_200_000, tags: ['cash'] }),
      n('runway_months', 'Runway at current burn', 'Formula', 'if(burn > 0, cash / burn, 99)', at(6, 2)),
    ],
  };
  const branches: Branch[] = [
    { id: 'seed-delay', name: 'Delay hiring to month 10', color: branchColor(0), createdAt: 1, patches: [{ op: 'set', slug: 'hire_month', field: 'lever', value: 10 }] },
    {
      id: 'seed-lean',
      name: 'Lean: 2 hires, G&A −30%',
      color: branchColor(1),
      createdAt: 2,
      patches: [
        { op: 'set', slug: 'new_hires', field: 'lever', value: 2 },
        { op: 'set', slug: 'gna_spend', field: 'lever', value: 15000 },
      ],
    },
  ];
  return { key: 'seed-startup', name: model.name, blurb: 'Cash runway, hiring roadmap, ARR ramp, fundraising timing & dilution.', model, branches };
}

/* ───────────────────────── Blank ───────────────────────── */

function blank(): World {
  const model: Model = {
    id: 'blank',
    name: 'Blank instrument',
    startMonth: '2027-01',
    horizon: 36,
    outputs: { primary: 'cash', cash: 'cash', target: null },
    correlations: [],
    nodes: [
      lever('income', 'Monthly income', 8000, [0, 50000, 250], '$', at(0, 0)),
      lever('spend', 'Monthly spend', 6500, [0, 50000, 250], '$', at(0, 1)),
      n('variance', 'Spending variance', 'Formula', '', at(1, 1), { dist: { type: 'Normal', mean: 1, stdDev: 0.08 }, sampling: 'step' }),
      n('cash', 'Cash', 'Asset', 'prev(cash) + income - spend * variance', at(2, 0), { initial: 20000, tags: ['cash'] }),
    ],
  };
  return { key: 'blank', name: model.name, blurb: 'Income, spend and cash. Build from here.', model, branches: [] };
}

export const WORLD_BUILDERS: Record<WorldKey, () => World> = {
  'indie-saas': indieSaas,
  operator,
  'seed-startup': seedStartup,
  blank,
};

export const WORLD_ORDER: WorldKey[] = ['indie-saas', 'operator', 'seed-startup', 'blank'];
