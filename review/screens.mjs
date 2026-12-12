/*
 * Text screens over the draft: a review AID, not a compliance determination.
 *
 * 1. Prohibited-basis screen. Credit decisions must not turn on characteristics
 *    such as race, religion, national origin, sex, marital status or age
 *    (the categories below follow the prohibited bases commonly cited for US
 *    credit, e.g. under the Equal Credit Opportunity Act). The screen looks for
 *    words that reference those characteristics
 *      - in the AI-written narrative (output) -- a human must remove or justify
 *        each one before accepting the draft, and
 *      - in borrower-derived text fields (input) -- so the reviewer knows such
 *        information is present and can make sure it did not shape the draft.
 *    Keyword matching produces false positives (a street called "Temple Ave")
 *    and misses paraphrases. It exists to make a human look, nothing more.
 *
 * 2. Decision-language screen. The system never approves, denies or recommends
 *    a loan; narrative wording that does is flagged.
 *
 * 3. Compliance-claim screen. The system makes no claim that a file complies
 *    with SBA rules or any regulation; narrative wording that does is flagged.
 *
 * Citizenship / immigration status is NOT on the prohibited list here: SBA
 * program eligibility asks about it, and the schema records it as an
 * eligibility check (principal_ownership[].us_citizen_or_permanent_resident).
 * The narrative screen still reports it (as `citizenship_immigration`) so a
 * reviewer confirms it is used only for that eligibility question.
 */

// Optional trailing 's' so plurals match too ("citizens", "immigrants", "spouses").
const W = (s) => new RegExp('\\b(?:' + s + ')s?\\b', 'i');

export const PROHIBITED_BASIS_PATTERNS = {
  race_color_ethnicity: W('race|racial|ethnicity|ethnic|hispanic|latin[oax]|african[- ]american|caucasian|asian[- ]american|skin colou?r'),
  religion: W('religion|religious|church|mosque|synagogue|temple|muslim|christian|jewish|hindu|sikh|buddhist|catholic'),
  national_origin: W('national origin|nationality|foreign[- ]born|immigrant|country of origin|ethnic origin|accent'),
  sex_gender: W('sex|gender|female|male|woman|women|pregnan(?:t|cy)|maternity|paternity'),
  marital_status: W('married|marital|spouse|spousal|wife|husband|divorc(?:e|ed|ing)|widow(?:ed|er)?|single (?:mother|father|parent)'),
  age: W('\\d{2}[- ]years?[- ]old|elderly|date of birth|dob|aged \\d{2}|senior citizen|too (?:old|young)|nearing retirement'),
  disability_health: W('disabilit(?:y|ies)|disabled|handicap(?:ped)?|wheelchair|illness|chronic (?:condition|illness)|medical condition|diagnos(?:is|ed)|mental health'),
  public_assistance: W('public assistance|welfare|food stamps|snap benefits|ssi|tanf|medicaid|housing assistance'),
  familial_status: W('children|kids|family size|number of dependents|childcare responsibilities'),
  sexual_orientation_gender_identity: W('sexual orientation|gender identity|transgender|gay|lesbian|bisexual'),
};

const CITIZENSHIP_PATTERN = W('citizen(?:ship)?|permanent resident|green card|immigration status|visa status');

export const DECISION_PATTERN = W(
  'approv(?:e|ed|al|ing)|den(?:y|ied|ial)|reject(?:ed|ion)?|ineligible|eligible|creditworthy|' +
    'recommend(?:s|ed|ing|ation)?|should (?:be )?(?:fund(?:ed)?|approv(?:e|ed)|declin(?:e|ed))|qualif(?:y|ies|ied) for (?:the |this )?loan',
);

export const COMPLIANCE_CLAIM_PATTERN = new RegExp(
  '\\b(?:compl(?:y|ies|iant|iance)|conform(?:s|ing)?|in accordance) (?:fully )?with (?:the )?(?:sba|sop|regulation|reg(?:ulation)? b|ecoa|fair lending|federal)|' +
    '\\bsba[- ]compliant\\b|\\bmeets (?:all )?(?:sba|regulatory) requirements\\b',
  'i',
);

/** Fields that are pipeline bookkeeping or model output, not borrower-derived input text. */
const NON_INPUT_KEYS = new Set(['narrative_support', 'calculation_notes', '_narrative_fact_check', '_narrative_issues', '_drafting', '_pipeline', '_review', 'extraction_meta']);

const EXCERPT_RADIUS = 40;

function excerpt(text, index, length) {
  const start = Math.max(0, index - EXCERPT_RADIUS);
  const end = Math.min(text.length, index + length + EXCERPT_RADIUS);
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
}

function matchAll(text, patterns) {
  const hits = [];
  for (const [category, re] of Object.entries(patterns)) {
    const m = re.exec(text);
    if (m) hits.push({ category, term: m[0], excerpt: excerpt(text, m.index, m[0].length) });
  }
  return hits;
}

/** Every narrative text block with a stable location label. */
export function narrativeBlocks(memo) {
  const n = (memo && memo.narrative_support) || {};
  const blocks = [];
  if (typeof n.regarding_summary === 'string' && n.regarding_summary) blocks.push({ location: 'narrative.regarding_summary', text: n.regarding_summary });
  (Array.isArray(n.strengths) ? n.strengths : []).forEach((t, i) => typeof t === 'string' && blocks.push({ location: `narrative.strengths.${i}`, text: t }));
  (Array.isArray(n.weaknesses) ? n.weaknesses : []).forEach((t, i) => typeof t === 'string' && blocks.push({ location: `narrative.weaknesses.${i}`, text: t }));
  return blocks;
}

/** Every borrower-derived string leaf, with its JSON path. */
export function inputTextFields(memo) {
  const out = [];
  const walk = (v, path) => {
    if (typeof v === 'string') { if (v.trim()) out.push({ location: path, text: v }); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, path + '.' + i)); return; }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (!path && NON_INPUT_KEYS.has(k)) continue;
        walk(x, path ? path + '.' + k : k);
      }
    }
  };
  walk(memo, '');
  return out;
}

export function screenNarrativeForProhibitedBases(memo) {
  const patterns = { ...PROHIBITED_BASIS_PATTERNS, citizenship_immigration: CITIZENSHIP_PATTERN };
  return narrativeBlocks(memo).flatMap((b) => matchAll(b.text, patterns).map((h) => ({ ...h, location: b.location })));
}

export function screenInputsForProhibitedBases(memo) {
  return inputTextFields(memo).flatMap((f) => matchAll(f.text, PROHIBITED_BASIS_PATTERNS).map((h) => ({ ...h, location: f.location })));
}

export function screenDecisionLanguage(memo) {
  return narrativeBlocks(memo).flatMap((b) => {
    const m = DECISION_PATTERN.exec(b.text);
    return m ? [{ location: b.location, term: m[0], excerpt: excerpt(b.text, m.index, m[0].length) }] : [];
  });
}

export function screenComplianceClaims(memo) {
  return narrativeBlocks(memo).flatMap((b) => {
    const m = COMPLIANCE_CLAIM_PATTERN.exec(b.text);
    return m ? [{ location: b.location, term: m[0], excerpt: excerpt(b.text, m.index, m[0].length) }] : [];
  });
}

/**
 * Schema guard: the extraction schema must not ask the model to capture a
 * prohibited-basis characteristic. Returns offending property paths.
 * (Citizenship is an SBA eligibility item and is allowed; see header.)
 */
export function schemaProhibitedFields(schema) {
  const fieldPattern = /(^|_)(race|ethnicity|religion|national_origin|nationality|sex|gender|marital|spouse|age|birth|dob|disability|handicap|public_assistance|welfare|children|dependents|sexual_orientation)(_|$)/i;
  const hits = [];
  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (node.properties) {
      for (const [k, v] of Object.entries(node.properties)) {
        const p = path ? path + '.' + k : k;
        if (fieldPattern.test(k)) hits.push(p);
        walk(v, p);
      }
    }
    if (node.items) walk(node.items, path + '[]');
  };
  walk(schema, '');
  return hits;
}
