import type {
  BrowserDocumentDraft,
  DocumentMemo,
  EvidenceItem as ApiEvidenceItem,
  JobStatusResponse,
  Provenance,
  ReviewFlag,
  ReviewPacket,
  SourceReference,
} from "./api";
import {
  buildEvidence,
  recompute,
  thresholdObservations,
} from "../../../../review/evidence.mjs";
import { validateLoanData } from "../../../../review/validation.mjs";

type DocumentSource = SourceReference;

export const DOCUMENT_FIELDS = [
  { path: "loan_summary.borrower_legal_name", label: "Borrower legal name", kind: "text" },
  { path: "loan_summary.loan_amount_requested", label: "Loan amount requested", kind: "number" },
  { path: "financial_analysis.total_revenue", label: "Total revenue", kind: "number" },
  { path: "financial_analysis.net_income", label: "Net income", kind: "number" },
  { path: "financial_analysis.depreciation", label: "Depreciation add-back", kind: "number" },
  { path: "financial_analysis.interest_expense", label: "Interest expense add-back", kind: "number" },
  { path: "financial_analysis.amortization", label: "Amortization add-back", kind: "number" },
  { path: "financial_analysis.other_income_expenses", label: "Other income / (expense)", kind: "number" },
  { path: "financial_analysis.distributions", label: "Owner distributions", kind: "number" },
  { path: "financial_analysis.monthly_debt_payment_total", label: "Monthly debt payments", kind: "number" },
  { path: "financial_analysis.number_of_months", label: "Months covered", kind: "number" },
  { path: "collateral.purchase_price", label: "Purchase price", kind: "number" },
  { path: "collateral.appraised_value", label: "Appraised value", kind: "number" },
] as const;

type FieldPath = (typeof DOCUMENT_FIELDS)[number]["path"];
type FieldValue = string | number | null;
type PageText = { document: string; page: number; lines: string[]; year: number | null; yearColumns: number[] };
type Candidate = { value: FieldValue; source: DocumentSource; year: number | null };

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_PAGES_PER_FILE = 80;
const MAX_EXCERPT_LENGTH = 280;
const MAX_PROCESSING_MS = 60_000;

const YEARLY_FINANCIAL_PATHS = new Set<string>([
  "financial_analysis.total_revenue",
  "financial_analysis.net_income",
  "financial_analysis.depreciation",
  "financial_analysis.interest_expense",
  "financial_analysis.amortization",
  "financial_analysis.other_income_expenses",
  "financial_analysis.distributions",
]);

const NUMERIC_RULES: { path: FieldPath; label: RegExp }[] = [
  { path: "loan_summary.loan_amount_requested", label: /^Amount requested\s+(.+)$/i },
  { path: "financial_analysis.total_revenue", label: /^Total revenue\s+(.+)$/i },
  {
    path: "financial_analysis.net_income",
    label: /^(?:(?:\d{1,2})\s+)?(?:Net income|Ordinary business income(?:\s+\(loss\))?)\s+(.+)$/i,
  },
  { path: "financial_analysis.depreciation", label: /^(?:(?:\d{1,2})\s+)?Depreciation\s+(.+)$/i },
  { path: "financial_analysis.interest_expense", label: /^(?:(?:\d{1,2})\s+)?Interest expense\s+(.+)$/i },
  { path: "financial_analysis.amortization", label: /^Amortization(?: expense)?\s+(.+)$/i },
  {
    path: "financial_analysis.other_income_expenses",
    label: /^Other income\s*\/\s*\(expense\),?\s*net\s+(.+)$/i,
  },
  {
    path: "financial_analysis.distributions",
    label: /^(?:Shareholder distributions|Owner distributions)\s+(.+)$/i,
  },
  {
    path: "financial_analysis.monthly_debt_payment_total",
    label: /^Total monthly debt service\s+(.+)$/i,
  },
  { path: "financial_analysis.number_of_months", label: /^(?:Months covered|Period covered)\s+(.+)$/i },
  { path: "collateral.purchase_price", label: /^Contract purchase price\s+(.+)$/i },
  { path: "collateral.appraised_value", label: /^Appraised value\s+(.+)$/i },
];

function isPositionedTextItem(item: unknown): item is { str: string; transform: number[] } {
  if (typeof item !== "object" || item === null) return false;
  const candidate = item as { str?: unknown; transform?: unknown };
  return typeof candidate.str === "string"
    && candidate.str.trim() !== ""
    && Array.isArray(candidate.transform)
    && candidate.transform.every((value) => typeof value === "number");
}

function pageLines(items: unknown[]): string[] {
  const positioned = items
    .filter(isPositionedTextItem)
    .map((item) => ({ text: item.str.trim(), x: item.transform[4], y: item.transform[5] }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: { y: number; parts: { x: number; text: string }[] }[] = [];
  for (const item of positioned) {
    let row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
    if (!row) {
      row = { y: item.y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x: item.x, text: item.text });
  }

  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => row.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const YEAR_PATTERN = /(?:^|[^\d])((?:19|20)\d{2})(?=$|[^\d])/g;
// Dates and years with explicit context ("FY2025", "for 2025", "11/2025") are periods, never amounts.
const DATE_PATTERN = /\b(?:\d{1,2}[/-]\d{1,2}[/-](?:\d{4}|\d{2})|\d{1,2}[/-](?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})\b/g;
const YEAR_CONTEXT_PATTERN = /\b(?:FY|fiscal(?:\s+year)?|tax\s+year|year|for|in|ended|ending|through|as\s+of|since|from|to)\s*'?((?:19|20)\d{2})\b/gi;
const CURRENCY = String.raw`(?:US\$|\$|USD|€|£|¥|₹|EUR|GBP|CAD|AUD|JPY|INR)`;
const AMOUNT_TOKEN = new RegExp(
  String.raw`(?<![\w.,])(?<cur1>${CURRENCY})?\s*(?<open>\()?\s*(?<neg>[-−])?\s*(?<cur2>${CURRENCY})?\s*` +
    String.raw`(?<num>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?!,?\d)` +
    String.raw`(?:\s*(?<suffix>thousand|million|billion|MM|mm|mn|bn|k|K|M|m|B|b|%|percent)(?![A-Za-z]))?\s*(?<close>\))?`,
  "g",
);
const SUFFIX_SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, mm: 1e6, mn: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };
const AMBIGUOUS_SUFFIXES = new Set(["M", "m", "B", "b"]);
const SCALED_STATEMENT = /\(\s*(?:\$|usd)?\s*in\s+(thousands|millions)\b|\b(?:in|\$)\s*(thousands|millions)\s+of\s+dollars\b|\$\s*000s?\b|\b000s?\s+omitted\b/i;

type AmountToken = { value: number; text: string; yearLike: boolean };
type AmountParse = { tokens: AmountToken[]; issue: string | null };

function contextYears(text: string): number[] {
  const years = [...text.matchAll(YEAR_CONTEXT_PATTERN)].map((match) => Number(match[1]));
  for (const date of text.match(DATE_PATTERN) ?? []) {
    years.push(...[...date.matchAll(YEAR_PATTERN)].map((match) => Number(match[1])));
  }
  return years;
}

function isLabelLine(line: string): boolean {
  return NUMERIC_RULES.some((rule) => rule.label.test(line));
}

function yearInLines(lines: string[]): number | null {
  // On a labelled value line only contextual years count; a bare "2050" there is an amount.
  const years = lines.flatMap((line) =>
    isLabelLine(line) ? contextYears(line) : [...line.matchAll(YEAR_PATTERN)].map((match) => Number(match[1])));
  return years.length ? Math.max(...years) : null;
}

function amountToken(groups: Record<string, string | undefined>, raw: string): AmountToken | string {
  const currency = groups.cur1 ?? groups.cur2;
  if (currency && !["$", "US$", "USD"].includes(currency)) return `currency "${currency}" is not supported (USD only)`;
  const suffix = groups.suffix;
  if (suffix && AMBIGUOUS_SUFFIXES.has(suffix)) return `ambiguous unit "${suffix}" (thousand or million)`;
  if (suffix === "%" || suffix === "percent") return "percentage";
  const scale = suffix ? SUFFIX_SCALE[suffix.toLowerCase()] : 1;
  const magnitude = Math.round(Number(groups.num!.replace(/,/g, "")) * scale * 100) / 100;
  const negative = Boolean(groups.neg) || (Boolean(groups.open) && Boolean(groups.close));
  const yearLike = !currency && !suffix && /^(?:19|20)\d{2}$/.test(groups.num!);
  return { value: negative ? -magnitude : magnitude, text: raw.trim(), yearLike };
}

/** Reads every amount in a value cell, or names the reason it cannot be read safely. */
function parseAmounts(text: string): AmountParse {
  const withoutPeriods = text.replace(DATE_PATTERN, " ").replace(YEAR_CONTEXT_PATTERN, " ");
  const tokens: AmountToken[] = [];
  let sawPercentage = false;
  for (const match of withoutPeriods.matchAll(AMOUNT_TOKEN)) {
    const token = amountToken(match.groups ?? {}, match[0]);
    if (token === "percentage") {
      sawPercentage = true;
      continue;
    }
    if (typeof token === "string") return { tokens: [], issue: token };
    tokens.push(token);
  }
  if (/\d/.test(withoutPeriods.replace(AMOUNT_TOKEN, " "))) return { tokens: [], issue: "unrecognized number format" };
  if (!tokens.length && sawPercentage) return { tokens: [], issue: "a percentage, not a dollar amount" };
  return { tokens, issue: null };
}

function yearColumnsInLines(lines: string[]): number[] {
  const sequences = lines.map((line) => {
    const years = [...line.matchAll(/(?:^|[^\d])((?:19|20)\d{2})(?=$|[^\d])/g)]
      .map((match) => Number(match[1]));
    const remainder = line
      .replace(/(?:19|20)\d{2}/g, "")
      .replace(/\b(?:FY|fiscal|year|years|ending|ended)\b/gi, "")
      .replace(/[\s|,/:–—-]/g, "");
    return remainder.length === 0 && years.length > 1 ? years : [];
  }).filter((years) => years.length > 1);
  const unique = new Map(sequences.map((years) => [years.join(","), years]));
  return unique.size === 1 ? [...unique.values()][0] : [];
}

async function extractPdf(file: File, documentName: string, signal?: AbortSignal): Promise<{ pages: PageText[]; warnings: string[] }> {
  if (file.size === 0) throw new Error(`"${file.name}" is empty.`);
  if (file.size > MAX_FILE_BYTES) throw new Error(`"${file.name}" exceeds the 15 MB per-PDF limit.`);
  if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
    throw new Error(`"${file.name}" is not a PDF.`);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new Error(`"${file.name}" is not a valid PDF file.`);
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const isNodeJS = typeof process !== "undefined" && Boolean(process.versions?.node);
  if (!isNodeJS) pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const loadingTask = pdfjs.getDocument({ data: bytes, useSystemFonts: true });
  let destroyPromise: Promise<void> | null = null;
  const destroy = () => {
    if (!destroyPromise) destroyPromise = loadingTask.destroy();
    return destroyPromise;
  };
  let timeout: ReturnType<typeof setTimeout>;
  let rejectCancellation: ((reason: Error) => void) | null = null;
  const cancelled = new Promise<never>((_resolve, reject) => {
    rejectCancellation = reject;
  });
  const onAbort = () => {
    void destroy();
    rejectCancellation?.(new Error(`"${file.name}" PDF processing was cancelled.`));
  };
  const timedOut = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      void destroy();
      reject(new Error(`"${file.name}" exceeded the 60-second PDF processing limit.`));
    }, MAX_PROCESSING_MS);
  });

  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([
      (async () => {
        const pdf = await loadingTask.promise;
        if (pdf.numPages > MAX_PAGES_PER_FILE) {
          throw new Error(`"${file.name}" has ${pdf.numPages} pages; the limit is ${MAX_PAGES_PER_FILE}.`);
        }

        const pages: PageText[] = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (signal?.aborted) throw new Error(`"${file.name}" PDF processing was cancelled.`);
          const page = await pdf.getPage(pageNumber);
          const text = await page.getTextContent();
          const lines = pageLines(text.items);
          pages.push({
            document: documentName,
            page: pageNumber,
            lines,
            year: yearInLines(lines),
            yearColumns: yearColumnsInLines(lines),
          });
        }
        return {
          pages,
          warnings: pages.every((page) => page.lines.length === 0)
            ? [`${file.name}: no selectable text found; scanned/image-only pages are not OCR-processed.`]
            : [],
        };
      })(),
      cancelled,
      timedOut,
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(`"${file.name}"`)) throw error;
    throw new Error(`Could not read "${file.name}" as a PDF: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timeout!);
    signal?.removeEventListener("abort", onAbort);
    await destroy();
  }
}

function sourceFor(page: PageText, excerpt: string): DocumentSource {
  return { document: page.document, page: page.page, excerpt: excerpt.slice(0, MAX_EXCERPT_LENGTH) };
}

function collectCandidates(pages: PageText[], warnings: string[]): Record<FieldPath, Candidate[]> {
  const candidates: Record<string, Candidate[]> = Object.fromEntries(
    DOCUMENT_FIELDS.map((field) => [field.path, []]),
  );

  for (const page of pages) {
    const scaled = page.lines.join("\n").match(SCALED_STATEMENT);
    for (const line of page.lines) {
      const borrowerName = borrowerNameFrom(line);
      if (borrowerName) {
        candidates["loan_summary.borrower_legal_name"].push({ value: borrowerName, source: sourceFor(page, line), year: page.year });
      }

      for (const rule of NUMERIC_RULES) {
        const match = line.match(rule.label);
        if (!match) continue;
        if (rule.path === "financial_analysis.amortization" && /\byears?\b/i.test(match[1])) continue;
        if (rule.path === "financial_analysis.number_of_months") {
          const months = match[1].match(/^\s*(\d{1,2})(?:\s+months?)?\s*$/i);
          if (!months || Number(months[1]) < 1 || Number(months[1]) > 60) {
            warnings.push(`${rule.path}: period text was not a simple month count; left blank for human review.`);
            continue;
          }
          candidates[rule.path].push({ value: Number(months[1]), source: sourceFor(page, line), year: null });
          continue;
        }
        if (scaled) {
          warnings.push(`${rule.path}: ${page.document} p.${page.page} is stated in ${(scaled[1] ?? scaled[2] ?? "thousands").toLowerCase()}; scaled statements are not converted automatically; left blank for human review.`);
          continue;
        }
        candidates[rule.path].push(...numericCandidates(rule.path, match[1], page, line, warnings));
      }
    }
  }
  return candidates;
}

const ENTITY_MARKER = /\b(?:L\.?L\.?C|P\.?L\.?L\.?C|L\.?L\.?P|L\.?P|Inc|Incorporated|Corp|Corporation|Company|Co|Ltd|Limited|P\.?C|P\.?A|DBA|d\/b\/a)\b\.?/i;
const PLACEHOLDER_VALUE = /^(?:n\/?a|none|tbd|unknown|not\s+provided|[-–—\s]+)$/i;

/**
 * "Applicant: X", "Applicant legal name: X", "Borrower legal name: X" are labels. The colon-less
 * table form "Applicant X" is accepted only when X carries a legal-entity marker, so headings such
 * as "Applicant Summary" or a bare "Applicant legal name" never become candidate names.
 */
function borrowerNameFrom(line: string): string | null {
  const labelled = line.match(/^(?:Applicant|Borrower)(?:'s)?(?:\s+(?:legal\s+)?(?:business\s+)?name)?\s*:\s*(.+)$/i);
  const value = labelled?.[1].trim()
    ?? line.match(/^Applicant\s+([^:]+)$/i)?.[1].trim();
  if (!value || PLACEHOLDER_VALUE.test(value) || !/[A-Za-z]/.test(value)) return null;
  if (!labelled && !ENTITY_MARKER.test(value)) return null;
  return value;
}

function numericCandidates(path: FieldPath, text: string, page: PageText, line: string, warnings: string[]): Candidate[] {
  const parsed = parseAmounts(text);
  if (parsed.issue) {
    warnings.push(`${path}: "${text.trim().slice(0, 60)}" uses ${parsed.issue}; left blank for human review.`);
    return [];
  }
  const source = sourceFor(page, line);
  const amounts = parsed.tokens.filter((token) => !token.yearLike);
  if (YEARLY_FINANCIAL_PATHS.has(path) && page.yearColumns.length > 1) {
    return yearColumnCandidates(path, text, parsed.tokens, amounts, page, source, warnings);
  }
  if (amounts.length) return [{ value: amounts[0].value, source, year: page.year }];
  if (parsed.tokens.length === 1) {
    // A lone 4-digit figure after a financial label is an amount; say so rather than guess silently.
    warnings.push(`${path}: "${parsed.tokens[0].text}" was read as a dollar amount, not a year; confirm against the source.`);
    return [{ value: parsed.tokens[0].value, source, year: page.year }];
  }
  return [];
}

function yearColumnCandidates(
  path: FieldPath,
  text: string,
  tokens: AmountToken[],
  amounts: AmountToken[],
  page: PageText,
  source: DocumentSource,
  warnings: string[],
): Candidate[] {
  const columns = page.yearColumns;
  if (tokens.length && tokens.every((token) => token.yearLike && columns.includes(token.value))) return [];
  const aligned = amounts.length === columns.length ? amounts : tokens.length === columns.length ? tokens : null;
  if (aligned) return aligned.map((token, index) => ({ value: token.value, source, year: columns[index] }));
  const years = contextYears(text);
  if (amounts.length === 1 && years.length === 1) return [{ value: amounts[0].value, source, year: years[0] }];
  if (amounts.length || tokens.length) {
    warnings.push(`${path}: multiple reporting periods could not be mapped safely; left blank for human review.`);
  }
  return [];
}

function resolveCandidates(candidates: Candidate[], yearly: boolean): { value: FieldValue; sources: DocumentSource[]; conflict: boolean } {
  if (!candidates.length) return { value: null, sources: [], conflict: false };
  let selected = candidates;
  if (yearly) {
    const withYear = candidates.filter((candidate) => candidate.year !== null);
    if (withYear.length === candidates.length) {
      const latestYear = Math.max(...withYear.map((candidate) => candidate.year!));
      selected = withYear.filter((candidate) => candidate.year === latestYear);
    }
  }

  const byValue = new Map<string, Candidate>();
  for (const candidate of selected) {
    const key = typeof candidate.value === "string"
      ? candidate.value.toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ").trim()
      : String(candidate.value);
    if (!byValue.has(key)) byValue.set(key, candidate);
  }
  const conflict = byValue.size > 1;
  return {
    value: conflict ? null : selected[0].value,
    sources: selected.map((candidate) => candidate.source),
    conflict,
  };
}

function assignField(memo: DocumentMemo, path: FieldPath, value: FieldValue): void {
  if (path === "loan_summary.borrower_legal_name") {
    memo.loan_summary.borrower_legal_name = typeof value === "string" ? value : null;
  } else if (path === "loan_summary.loan_amount_requested") {
    memo.loan_summary.loan_amount_requested = typeof value === "number" ? value : null;
  } else if (path.startsWith("financial_analysis.")) {
    const key = path.slice("financial_analysis.".length);
    memo.financial_analysis[key] = typeof value === "number" ? value : null;
  } else if (path === "collateral.purchase_price") {
    memo.collateral.purchase_price = typeof value === "number" ? value : null;
  } else if (path === "collateral.appraised_value") {
    memo.collateral.appraised_value = typeof value === "number" ? value : null;
  }
}

export async function extractDocuments(
  files: File[],
  onProgress: (completed: number, total: number, filename: string) => void,
  signal?: AbortSignal,
): Promise<BrowserDocumentDraft> {
  if (files.length === 0) throw new Error("Choose at least one PDF.");
  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  if (totalBytes > MAX_TOTAL_BYTES) throw new Error("Selected PDFs exceed the 30 MB total limit.");

  const pages: PageText[] = [];
  const warnings: string[] = [];
  const nameCounts = new Map<string, number>();
  for (const file of files) nameCounts.set(file.name, (nameCounts.get(file.name) ?? 0) + 1);
  for (const [index, file] of files.entries()) {
    if (signal?.aborted) throw new Error("PDF processing was cancelled.");
    const duplicateName = (nameCounts.get(file.name) ?? 0) > 1;
    const documentName = duplicateName ? `${file.name} (${index + 1})` : file.name;
    const parsed = await extractPdf(file, documentName, signal);
    pages.push(...parsed.pages);
    warnings.push(...parsed.warnings);
    onProgress(index + 1, files.length, file.name);
  }

  if (!pages.some((page) => page.lines.length > 0)) {
    throw new Error("No selectable text was found in the selected PDFs. Scanned/image-only documents are not supported; no OCR or synthetic results are substituted.");
  }

  const candidates = collectCandidates(pages, warnings);
  const sourceEvidence: Record<string, DocumentSource[]> = {};
  const originalValues: Record<string, FieldValue> = {};
  const fieldsNeedingReview: string[] = [];
  const memo: DocumentMemo = {
    loan_type: "sba_7a_real_estate",
    extraction_meta: {
      source_documents: files.map((file, index) =>
        (nameCounts.get(file.name) ?? 0) > 1 ? `${file.name} (${index + 1})` : file.name),
      extraction_date: new Date().toISOString(),
      overall_confidence: "low",
      fields_needing_review: fieldsNeedingReview,
    },
    loan_summary: { borrower_legal_name: null, loan_amount_requested: null },
    financial_analysis: {
      total_revenue: null,
      net_income: null,
      depreciation: null,
      interest_expense: null,
      amortization: null,
      other_income_expenses: null,
      distributions: null,
      monthly_debt_payment_total: null,
      number_of_months: null,
      annual_debt_service: null,
      ebitda_before_distributions: null,
      ebitda_after_distributions: null,
      dscr_before_distributions: null,
      dscr: null,
      dscr_minimum_required: null,
    },
    collateral: { purchase_price: null, appraised_value: null, ltv_pct: null, max_ltv_allowed_pct: null },
    guarantors: [],
    narrative_support: {
      regarding_summary: "",
      strengths: [],
      weaknesses: [],
    },
  };

  let extractedCount = 0;
  for (const field of DOCUMENT_FIELDS) {
    const result = resolveCandidates(candidates[field.path], YEARLY_FINANCIAL_PATHS.has(field.path));
    assignField(memo, field.path, result.value);
    sourceEvidence[field.path] = result.sources;
    originalValues[field.path] = result.value;
    fieldsNeedingReview.push(field.path);
    if (result.value !== null) extractedCount += 1;
    if (result.conflict) warnings.push(`${field.label}: conflicting values in the latest available source text; left blank for human review.`);
  }

  if (extractedCount === 0) {
    warnings.push("No supported financial labels were recognized. Enter figures only after checking the source PDFs.");
  }

  return { memo, sourceEvidence, originalValues, warnings };
}

function evidenceUnit(unit: string): ApiEvidenceItem["unit"] {
  switch (unit) {
    case "usd":
    case "ratio":
    case "percent":
    case "count":
    case "score":
      return unit;
    default:
      throw new Error(`Unsupported evidence unit "${unit}".`);
  }
}

function evidenceProvenance(value: string): Provenance {
  switch (value) {
    case "extracted":
    case "parsed":
    case "edited":
    case "computed":
    case "configured":
    case "missing":
      return value;
    default:
      throw new Error(`Unsupported evidence provenance "${value}".`);
  }
}

function getMemoValue(memo: DocumentMemo, path: string): FieldValue {
  if (path === "loan_summary.borrower_legal_name") return memo.loan_summary.borrower_legal_name;
  if (path === "loan_summary.loan_amount_requested") return memo.loan_summary.loan_amount_requested;
  if (path.startsWith("financial_analysis.")) return memo.financial_analysis[path.slice("financial_analysis.".length)] ?? null;
  if (path === "collateral.purchase_price") return memo.collateral.purchase_price;
  if (path === "collateral.appraised_value") return memo.collateral.appraised_value;
  return null;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

async function fingerprint(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Secure browser cryptography is unavailable; the review packet cannot be verified.");
  }
  const bytes = new TextEncoder().encode(stableJson(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function buildDocumentJob(
  draft: BrowserDocumentDraft,
  jobId: string,
  processedAt = new Date().toISOString(),
): Promise<JobStatusResponse> {
  const memo: DocumentMemo = structuredClone(draft.memo);
  const calculations = recompute(memo);
  memo.financial_analysis.annual_debt_service = calculations["financial_analysis.annual_debt_service"];
  memo.financial_analysis.ebitda_before_distributions = calculations["financial_analysis.ebitda_before_distributions"];
  memo.financial_analysis.ebitda_after_distributions = calculations["financial_analysis.ebitda_after_distributions"];
  memo.financial_analysis.dscr_before_distributions = calculations["financial_analysis.dscr_before_distributions"];
  memo.financial_analysis.dscr = calculations["financial_analysis.dscr"];
  memo.collateral.ltv_pct = calculations["collateral.ltv_pct"];

  const evidence = buildEvidence(memo, null).map((item) => {
    const sourceReferences = draft.sourceEvidence[item.id] ?? [];
    const hasOriginalValue = Object.prototype.hasOwnProperty.call(draft.originalValues, item.id);
    const originalValue = draft.originalValues[item.id] ?? null;
    const value = getMemoValue(memo, item.id);
    const edited = hasOriginalValue && value !== originalValue;
    return {
      ...item,
      unit: evidenceUnit(item.unit),
      provenance: edited ? "edited" : item.provenance === "extracted" ? "parsed" : evidenceProvenance(item.provenance),
      edited,
      original_value: edited ? originalValue : undefined,
      source_references: sourceReferences,
    } satisfies ApiEvidenceItem;
  });

  const flags: ReviewFlag[] = memo.extraction_meta.fields_needing_review.map((field) => {
    const label = DOCUMENT_FIELDS.find((entry) => entry.path === field)?.label ?? field;
    return {
      id: `field:${field}`,
      severity: "warning",
      category: "field_review",
      message: `${label} requires a human check against its cited source. The browser parser does not infer missing values.`,
      requires_acknowledgement: true,
    };
  });
  for (const issue of validateLoanData(memo)) {
    flags.push({
      id: issue.id,
      severity: issue.severity,
      category: "validation",
      message: issue.message,
      requires_acknowledgement: issue.severity !== "info",
    });
  }
  for (const [index, warning] of draft.warnings.entries()) {
    flags.push({
      id: `document-warning:${index}`,
      severity: "warning",
      category: "document_processing",
      message: warning,
      requires_acknowledgement: true,
    });
  }

  const blockers = flags.filter((flag) => flag.severity === "blocker").map((flag) => flag.id);
  const requiredAcknowledgements = flags.filter((flag) => flag.requires_acknowledgement).map((flag) => flag.id);
  const missingCount = memo.extraction_meta.fields_needing_review.filter((field) => getMemoValue(memo, field) === null).length;
  const uncertaintyScore = Math.min(10, 1 + missingCount + draft.warnings.length * 2);
  const packetWithoutFingerprint: Omit<ReviewPacket, "fingerprint"> = {
    packet_version: 1,
    status: "draft_pending_human_review",
    automated_credit_decision: null,
    notice: "Browser-processed draft for qualified human review only. This system does not approve, deny, or recommend credit decisions.",
    source_documents: memo.extraction_meta.source_documents,
    evidence,
    threshold_observations: thresholdObservations(evidence),
    uncertainty: {
      level: uncertaintyScore > 4 ? "high" : uncertaintyScore > 1 ? "medium" : "low",
      score: uncertaintyScore,
      reasons: [
        `${missingCount} supported fields remain missing and require review`,
        "Text extraction uses explicit labels only; no OCR, AI, or inferred values are used",
      ],
      note: "Review-priority heuristic, not a probability of error. Confirm every figure against the cited source page.",
    },
    flags,
    review_requirements: {
      required_acknowledgements: requiredAcknowledgements,
      blockers,
      can_accept_draft: blockers.length === 0,
      allowed_outcomes: ["draft_accepted", "changes_requested", "draft_rejected"],
    },
  };
  const packet: ReviewPacket = {
    ...packetWithoutFingerprint,
    fingerprint: await fingerprint([memo, packetWithoutFingerprint]),
  };

  return {
    review_packet: packet,
    review: null,
    review_error: null,
    job_id: jobId,
    status: "done",
    error_message: null,
    error_code: null,
    output_sheet_url: null,
    output_doc_url: null,
    output_doc_pdf_url: null,
    processed_at: processedAt,
    result: {
      borrower: memo.loan_summary.borrower_legal_name,
      loan_amount: memo.loan_summary.loan_amount_requested,
      dscr: memo.financial_analysis.dscr,
      dscr_before_distributions: memo.financial_analysis.dscr_before_distributions,
      dscr_meets_minimum: null,
      ltv_pct: memo.collateral.ltv_pct,
      narrative_summary: null,
      guarantors: [],
    },
    document_draft: { ...draft, memo },
  };
}

export function copyMemoWithFieldValue(memo: DocumentMemo, path: FieldPath, value: FieldValue): DocumentMemo {
  const next = structuredClone(memo);
  assignField(next, path, value);
  return next;
}

export function isDocumentFieldPath(path: string): path is FieldPath {
  return DOCUMENT_FIELDS.some((field) => field.path === path);
}

export function parseDocumentNumber(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}
