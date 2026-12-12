/*
 * Renders a review packet as Markdown: the human-readable "underwriting
 * review report" -- what was extracted, what was computed and how, what is
 * uncertain, and what a reviewer must check. Pure function, no I/O.
 */

const cell = (v) => String(v === null || v === undefined ? '—' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function formatValue(value, unit) {
  if (value === null || value === undefined) return '—';
  if (typeof value !== 'number') return String(value);
  switch (unit) {
    case 'usd': return (value < 0 ? '-$' : '$') + Math.abs(Math.round(value)).toLocaleString('en-US');
    case 'ratio': return value.toFixed(4);
    case 'percent': return value.toFixed(2) + '%';
    default: return String(value);
  }
}

const PROVENANCE_LABEL = {
  extracted: 'Extracted (AI, from documents)',
  computed: 'Computed (code)',
  configured: 'Configured threshold',
  missing: 'Missing',
};

const INTEGRITY_LABEL = {
  consistent: 'recomputed ✓',
  mismatch: '**MISMATCH**',
  not_computable: 'not computable',
  stated_not_recomputable: 'stated, not recomputable',
  missing_stored_value: 'not stored',
};

function evidenceTable(evidence) {
  const rows = evidence.map((e) => {
    const how = e.formula
      ? e.formula + (e.integrity ? ` — ${INTEGRITY_LABEL[e.integrity] || e.integrity}` : '')
      : e.provenance === 'configured'
        ? `status: ${e.threshold_status}`
        : e.provenance === 'extracted' ? `${e.source_documents.length} source document(s)` : '';
    const review = e.needs_review ? '⚠ ' + e.review_reasons.join('; ') : '';
    return `| ${cell(e.label)} | ${cell(formatValue(e.value, e.unit))} | ${cell(PROVENANCE_LABEL[e.provenance] || e.provenance)} | ${cell(how)} | ${cell(review)} |`;
  });
  return ['| Figure | Value | Provenance | How / integrity | Review |', '|---|---|---|---|---|', ...rows].join('\n');
}

function flagList(flags, severity) {
  const list = flags.filter((f) => f.severity === severity);
  if (!list.length) return '_None._';
  return list.map((f) => `- ${f.requires_acknowledgement ? '☐' : '·'} \`${f.id}\` — ${f.message}`).join('\n');
}

function narrativeSection(memo) {
  const n = (memo && memo.narrative_support) || {};
  const bullets = (arr) => (Array.isArray(arr) && arr.length ? arr.map((s) => '- ' + s).join('\n') : '_None._');
  return [
    '> AI-drafted prose. Every figure in it should appear in the evidence table above; the fact-check flags any that do not.',
    '',
    '**Regarding:** ' + (n.regarding_summary || '—'),
    '',
    '**Strengths**',
    bullets(n.strengths),
    '',
    '**Weaknesses**',
    bullets(n.weaknesses),
  ].join('\n');
}

/**
 * @param {Record<string, any>} packet  a buildReviewPacket() result
 * @param {{ title?: string, memo?: Record<string, any>, provenanceNote?: string }} [options]
 * @returns {string}
 */
export function renderReviewMarkdown(packet, { title, memo, provenanceNote } = {}) {
  const summary = (memo && memo.loan_summary) || {};
  const req = packet.review_requirements;
  return [
    `# ${title || 'Underwriting review report'}`,
    '',
    `> **${packet.notice}**`,
    '',
    provenanceNote ? provenanceNote + '\n' : '',
    `- **Borrower:** ${summary.borrower_legal_name || '—'}`,
    `- **Loan amount requested:** ${formatValue(summary.loan_amount_requested, 'usd')}`,
    `- **Status:** \`${packet.status}\` · automated credit decision: \`${packet.automated_credit_decision}\``,
    `- **Review priority (uncertainty):** ${packet.uncertainty.level.toUpperCase()} (score ${packet.uncertainty.score}) — ${packet.uncertainty.reasons.join('; ') || 'no signals'}`,
    `- **Items requiring acknowledgement:** ${req.required_acknowledgements.length} · **Blockers:** ${req.blockers.length} · can accept draft: ${req.can_accept_draft ? 'yes, after acknowledgements' : 'no'}`,
    `- **Packet fingerprint:** \`${packet.fingerprint}\``,
    '',
    `_${packet.uncertainty.note}_`,
    '',
    '## Threshold observations',
    '',
    packet.threshold_observations.map((o) => '- ' + o.observation).join('\n'),
    '',
    '## Evidence ledger',
    '',
    evidenceTable(packet.evidence),
    '',
    `Source documents (${packet.source_documents.length}): ${packet.source_documents.map((d) => '`' + d + '`').join(', ') || '—'}`,
    '',
    '## Flags for the reviewer',
    '',
    '### Blockers',
    flagList(packet.flags, 'blocker'),
    '',
    '### Warnings (acknowledge each)',
    flagList(packet.flags, 'warning'),
    '',
    '### Information',
    flagList(packet.flags, 'info'),
    '',
    '## Drafted narrative',
    '',
    narrativeSection(memo),
    '',
  ].join('\n');
}
