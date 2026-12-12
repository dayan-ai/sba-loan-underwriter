"""
Generates synthetic raw-borrower document sets for pipeline testing.

Entirely fictional. No real borrower data — safe to send to any API, which is
the point: it lets prompt iteration continue while client authorization for the
real files is still open (update-2/3).

Two cases, each in its own subfolder with its own ground-truth.json so a run can
be scored automatically:

  out/cypress-ridge/          — historical tax returns, DSCR after distributions
                                 FAILS the configured
                                 minimum while DSCR before
                                 distributions PASSES it. Exercises the two-DSCR
                                 formula (conventional EBITDA-based DSCR method) and a
                                 non-zero distributions figure.

  out/trailhead-projection/   — brand-new company, no business tax returns. A No
                                 Activity Letter plus a 3-year income projection
                                 instead. Exercises borrower_financial_basis =
                                 "projection_no_activity" (update-3 section 2), and
                                 a confirmed-zero (not null) distributions figure.

    python synthetic/generate.py
"""

import json
import os

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")

# --------------------------------------------------------------------------
# PDF helpers
# --------------------------------------------------------------------------

styles = getSampleStyleSheet()
H = ParagraphStyle("h", parent=styles["Heading1"], fontSize=13, spaceAfter=10, alignment=TA_CENTER)
H2 = ParagraphStyle("h2", parent=styles["Heading2"], fontSize=10.5, spaceBefore=12, spaceAfter=6)
P = ParagraphStyle("p", parent=styles["BodyText"], fontSize=8.8, leading=12)
SMALL = ParagraphStyle("s", parent=styles["BodyText"], fontSize=7.6, leading=10, textColor=colors.grey)

GRID = TableStyle([
    ("FONTSIZE", (0, 0), (-1, -1), 8.4),
    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#999999")),
    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8e8e8")),
    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
    ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ("LEFTPADDING", (0, 0), (-1, -1), 5),
    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ("TOPPADDING", (0, 0), (-1, -1), 3),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
])


def money(n):
    if n is None:
        return ""
    return ("(" + f"{abs(n):,}" + ")") if n < 0 else f"{n:,}"


def table(rows, widths):
    t = Table(rows, colWidths=widths, hAlign="LEFT")
    t.setStyle(GRID)
    return t


def build(case_dir, filename, flow):
    os.makedirs(case_dir, exist_ok=True)
    path = os.path.join(case_dir, filename)
    doc = SimpleDocTemplate(
        path, pagesize=LETTER,
        leftMargin=0.7 * inch, rightMargin=0.7 * inch,
        topMargin=0.6 * inch, bottomMargin=0.6 * inch,
        title=filename,
    )
    banner = Paragraph(
        "SYNTHETIC TEST DOCUMENT — fictional entity and figures, generated for "
        "pipeline testing. Not a real borrower, not a real tax filing.", SMALL)
    doc.build([banner, Spacer(1, 8)] + flow)
    print("  " + os.path.relpath(path, OUT))
    return path


def write_ground_truth(case_dir, data):
    path = os.path.join(case_dir, "ground-truth.json")
    with open(path, "w", encoding="utf8") as fh:
        json.dump(data, fh, indent=2)
    print("  " + os.path.relpath(path, OUT))


# ==========================================================================
# CASE 1: Cypress Ridge Dental — historical tax returns
# ==========================================================================

CASE1_DIR = os.path.join(OUT, "cypress-ridge")

BORROWER = "Cypress Ridge Dental, PLLC"
EIN = "00-3120977"  # "00" prefix is never issued by the IRS
PROPERTY = "8814 Winford Trace, Katy, TX 77494"
NAICS = "621210"
NAICS_DESC = "Offices of Dentists"

LOAN_AMOUNT = 1_160_000
PURCHASE_PRICE = 1_600_000
APPRAISED_VALUE = 1_675_000

REVENUE = 2_840_000
OPEX = 2_315_000
NET_INCOME = 525_000
DEPRECIATION = 96_000
AMORTIZATION = 0
INTEREST = 34_000

# Deliberately chosen so DSCR *after* distributions fails the configured minimum while
# DSCR *before* distributions comfortably passes it — the exact scenario the
# bank's two-DSCR worksheet exists to surface, per update-3.
OTHER_INCOME_EXPENSES = -15_000  # one-time office-relocation cost, non-recurring
DISTRIBUTIONS = 180_000          # confirmed shareholder distributions, FY2025

# Debt schedule — monthly payments across ALL debt going forward (existing that
# remains outstanding + the proposed loan), matching the bank's own convention.
MONTHLY_PROPOSED = 9_660
MONTHLY_EQUIPMENT = 2_340
MONTHLY_PRACTICE = 28_000
MONTHLY_DEBT_TOTAL = MONTHLY_PROPOSED + MONTHLY_EQUIPMENT + MONTHLY_PRACTICE  # 40,000
ANNUAL_DEBT_SERVICE = MONTHLY_DEBT_TOTAL * 12  # 480,000

EBITDA_BEFORE = NET_INCOME + DEPRECIATION + INTEREST + AMORTIZATION + OTHER_INCOME_EXPENSES  # 640,000
EBITDA_AFTER = EBITDA_BEFORE - DISTRIBUTIONS  # 460,000
DSCR_BEFORE = round(EBITDA_BEFORE / ANNUAL_DEBT_SERVICE, 4)  # 1.3333
DSCR_AFTER = round(EBITDA_AFTER / ANNUAL_DEBT_SERVICE, 4)    # 0.9583

PRIOR_YEARS = {
    2023: {"revenue": 2_410_000, "opex": 2_012_000, "net_income": 398_000, "depreciation": 88_000, "interest": 41_000},
    2024: {"revenue": 2_655_000, "opex": 2_178_000, "net_income": 477_000, "depreciation": 92_000, "interest": 38_000},
    2025: {"revenue": REVENUE, "opex": OPEX, "net_income": NET_INCOME, "depreciation": DEPRECIATION, "interest": INTEREST},
}

GUARANTORS = [
    {
        "name": "Marcus T. Whitfield, DDS", "ownership_pct": 70,
        "liquidity": 412_000, "total_assets": 3_180_000, "total_liabilities": 1_090_000,
        "net_worth": 2_090_000, "contingent_debt": 0, "credit_score": 748, "affiliated": None,
    },
    {
        "name": "Priya Raghunathan, DDS", "ownership_pct": 30,
        "liquidity": 188_500, "total_assets": 1_240_000, "total_liabilities": 505_000,
        "net_worth": 735_000, "contingent_debt": 150_000, "credit_score": 715,
        "affiliated": "Raghunathan Ortho Partners, LLC (55% member interest)",
    },
]


def form_1120s(year):
    d = PRIOR_YEARS[year]
    flow = [
        Paragraph("Form 1120S — U.S. Income Tax Return for an S Corporation", H),
        Paragraph(f"Tax year January 1 – December 31, {year}", P),
        Spacer(1, 8),
        table([
            ["Name", BORROWER],
            ["Employer identification number", EIN],
            ["Business activity code", NAICS],
            ["Business activity", NAICS_DESC],
            ["Date incorporated", "03/14/2016"],
        ], [2.4 * inch, 4.0 * inch]),
        Paragraph("Income", H2),
        table([
            ["Line", "Description", "Amount"],
            ["1a", "Gross receipts or sales", money(d["revenue"])],
            ["1c", "Balance", money(d["revenue"])],
            ["3", "Gross profit", money(d["revenue"])],
            ["6", "Total income (loss)", money(d["revenue"])],
        ], [0.6 * inch, 4.2 * inch, 1.6 * inch]),
        Paragraph("Deductions", H2),
        table([
            ["Line", "Description", "Amount"],
            ["12", "Taxes and licenses", money(int(d["opex"] * 0.06))],
            ["13", "Interest expense", money(d["interest"])],
            ["14", "Depreciation", money(d["depreciation"])],
            ["19", "Other deductions (see statement)", money(
                d["opex"] - int(d["opex"] * 0.06) - d["interest"] - d["depreciation"])],
            ["20", "Total deductions", money(d["opex"])],
            ["21", "Ordinary business income (loss)", money(d["net_income"])],
        ], [0.6 * inch, 4.2 * inch, 1.6 * inch]),
        Paragraph("Schedule K-1 allocation of ordinary business income and distributions", H2),
        table(
            [["Shareholder", "Ownership %", "Ordinary income allocated", "Distributions (Box 16d)"]]
            + [[g["name"], f"{g['ownership_pct']}%",
                money(int(d["net_income"] * g["ownership_pct"] / 100)),
                money(int(DISTRIBUTIONS * g["ownership_pct"] / 100)) if year == 2025 else money(0)]
               for g in GUARANTORS],
            [2.6 * inch, 1.0 * inch, 1.7 * inch, 1.7 * inch]),
    ]
    return build(CASE1_DIR, f"{year}-form-1120s-cypress-ridge.pdf", flow)


def pfs(g):
    cash = int(g["liquidity"] * 0.42)
    securities = g["liquidity"] - cash
    real_estate = int(g["total_assets"] * 0.55)
    retirement = int(g["total_assets"] * 0.18)
    other_assets = g["total_assets"] - g["liquidity"] - real_estate - retirement
    mortgages = int(g["total_liabilities"] * 0.78)
    installment = int(g["total_liabilities"] * 0.11)
    other_liab = g["total_liabilities"] - mortgages - installment
    surname = g["name"].split(",")[0].split()[-1].lower()

    flow = [
        Paragraph("Personal Financial Statement", H),
        Paragraph("SBA Form 413 (equivalent) — as of December 31, 2025", P),
        Spacer(1, 8),
        table([
            ["Name", g["name"]],
            ["Position", f"Shareholder, {BORROWER}"],
            ["Ownership in applicant", f"{g['ownership_pct']}%"],
        ], [2.0 * inch, 4.4 * inch]),
        Paragraph("Assets", H2),
        table([
            ["Description", "Amount"],
            ["Cash on hand and in banks", money(cash)],
            ["Marketable securities (non-retirement)", money(securities)],
            ["Real estate (see Section 4)", money(real_estate)],
            ["Retirement accounts", money(retirement)],
            ["Other personal property and assets", money(other_assets)],
            ["Total assets", money(g["total_assets"])],
        ], [4.6 * inch, 1.8 * inch]),
        Paragraph("Liabilities", H2),
        table([
            ["Description", "Amount"],
            ["Real estate mortgages payable", money(mortgages)],
            ["Installment accounts (auto and other)", money(installment)],
            ["Other liabilities", money(other_liab)],
            ["Total liabilities", money(g["total_liabilities"])],
            ["Net worth", money(g["net_worth"])],
        ], [4.6 * inch, 1.8 * inch]),
        Paragraph("Section 7 — Contingent liabilities", H2),
        table([["As endorser or co-maker", money(g["contingent_debt"])]], [4.6 * inch, 1.8 * inch]),
        Paragraph("Section 5 — Other business interests", H2),
        Paragraph(g["affiliated"] or "None reported.", P),
        Paragraph("Credit reference", H2),
        table([["Reported consumer credit score (Experian, 12/2025)", str(g["credit_score"])]], [4.6 * inch, 1.8 * inch]),
    ]
    return build(CASE1_DIR, f"pfs-{surname}.pdf", flow)


def business_financials():
    rows = [["", "FY2023", "FY2024", "FY2025"]]
    for label, key in [("Total revenue", "revenue"), ("Total operating expenses", "opex"),
                       ("Net income", "net_income"), ("Depreciation", "depreciation"),
                       ("Interest expense", "interest")]:
        rows.append([label] + [money(PRIOR_YEARS[y][key]) for y in (2023, 2024, 2025)])
    rows.append(["Amortization", money(0), money(0), money(AMORTIZATION)])
    rows.append(["Shareholder distributions", money(0), money(0), money(DISTRIBUTIONS)])
    rows.append(["Other income / (expense), net", money(0), money(0), money(OTHER_INCOME_EXPENSES)])

    flow = [
        Paragraph("Business Financial Statements", H),
        Paragraph(f"{BORROWER} — prepared by Halvorsen & Pike CPAs, reviewed basis", P),
        Spacer(1, 8),
        Paragraph("Statement of operations — comparative", H2),
        table(rows, [2.6 * inch, 1.3 * inch, 1.3 * inch, 1.3 * inch]),
        Paragraph(
            "Note 4 — Other income/(expense), net, FY2025 reflects a one-time, non-recurring cost "
            "of relocating clinical equipment to the subject property; it is not expected to recur.", P),
        Paragraph(
            "Note 5 — Shareholder distributions of " + money(DISTRIBUTIONS) + " were taken during "
            "FY2025, allocated 70% / 30% per ownership (see Schedule K-1s).", P),
        Paragraph("Balance sheet — as of December 31, 2025", H2),
        table([
            ["", "Amount"],
            ["Cash and equivalents", money(486_000)],
            ["Accounts receivable, net", money(311_000)],
            ["Dental equipment and leasehold improvements, net", money(1_142_000)],
            ["Total assets", money(1_939_000)],
            ["Accounts payable and accrued liabilities", money(198_000)],
            ["Notes payable — current portion", money(348_000)],
            ["Notes payable — long term", money(742_000)],
            ["Total liabilities", money(1_288_000)],
            ["Members' equity", money(651_000)],
        ], [4.6 * inch, 1.8 * inch]),
        Paragraph("Note 6 — Debt schedule, monthly payments (existing debt to remain outstanding, plus the "
                  "proposed loan)", H2),
        table([
            ["Obligation", "Lender", "Monthly P&I payment"],
            ["Proposed commercial real estate loan", "Example Community Lender (this request)", money(MONTHLY_PROPOSED)],
            ["Equipment note", "Bay Area Capital", money(MONTHLY_EQUIPMENT)],
            ["Practice acquisition note", "Frost Bank", money(MONTHLY_PRACTICE)],
            ["Total monthly debt service", "", money(MONTHLY_DEBT_TOTAL)],
        ], [2.9 * inch, 2.0 * inch, 1.6 * inch]),
    ]
    return build(CASE1_DIR, "business-financials-2023-2025.pdf", flow)


def loan_request_cypress():
    flow = [
        Paragraph("Loan Request Summary", H),
        Paragraph("Submitted to Example Community Lender — SBA Department", P),
        Spacer(1, 8),
        table([
            ["Applicant", BORROWER],
            ["Request type", "SBA 7(a) — purchase of existing commercial real estate"],
            ["Amount requested", "$" + money(LOAN_AMOUNT)],
            ["Use of proceeds", "Acquisition of the borrower's currently leased owner-occupied dental office"],
            ["Subject property", PROPERTY],
            ["Property description", "4,200 sf single-tenant dental office building, built 2004, "
                                     "100% owner-occupied on completion"],
            ["Contract purchase price", "$" + money(PURCHASE_PRICE)],
            ["Appraised value", "$" + money(APPRAISED_VALUE) + " (Colwell Valuation Group, 11/2025)"],
            ["NAICS", NAICS + " — " + NAICS_DESC],
        ], [1.8 * inch, 4.6 * inch]),
        Paragraph("Proposed structure", H2),
        table([
            ["Term", "Detail"],
            ["Maturity", "25 years"], ["Amortization", "25 years"],
            ["Interest rate basis", "WSJ Prime plus 2.75%"], ["Rate floor", "6.00%"],
            ["Rate at application", "8.50%"], ["Origination fee", "1.00%"],
            ["Repayment", "Monthly principal and interest, level payment"],
        ], [2.0 * inch, 4.4 * inch]),
        Paragraph("Guaranty", H2),
        table([["Guarantor", "Ownership", "Guaranty"]]
              + [[g["name"], f"{g['ownership_pct']}%", "Unlimited"] for g in GUARANTORS],
              [3.2 * inch, 1.2 * inch, 2.0 * inch]),
        Paragraph("Applicant representations", H2),
        Paragraph(
            "Both shareholders are U.S. citizens. The applicant reports 21 full-time equivalent "
            "employees and no affiliate concerns other than those disclosed on the individual "
            "personal financial statements. The applicant is not delinquent on any federal obligation.", P),
    ]
    return build(CASE1_DIR, "loan-request-summary.pdf", flow)


def cypress_ground_truth():
    return {
        "_note": "Expected extraction for the Cypress Ridge (historical tax returns) case.",
        "loan_type": "sba_7a_real_estate",
        "borrower_financial_basis": {"basis": "historical_tax_returns"},
        "loan_summary": {
            "borrower_legal_name": BORROWER,
            "loan_amount_requested": LOAN_AMOUNT,
            "property_address": PROPERTY,
            "naics_code": NAICS,
        },
        "financial_analysis": {
            "total_revenue": REVENUE,
            "total_operating_expenses": OPEX,
            "net_income": NET_INCOME,
            "depreciation": DEPRECIATION,
            "interest_expense": INTEREST,
            "amortization": AMORTIZATION,
            "other_income_expenses": OTHER_INCOME_EXPENSES,
            "distributions": DISTRIBUTIONS,
            "monthly_debt_payment_total": MONTHLY_DEBT_TOTAL,
            "annual_debt_service": ANNUAL_DEBT_SERVICE,
            "ebitda_before_distributions": EBITDA_BEFORE,
            "ebitda_after_distributions": EBITDA_AFTER,
            "dscr": DSCR_AFTER,
            "dscr_before_distributions": DSCR_BEFORE,
            "dscr_minimum_required": 1.2,
            "dscr_meets_minimum": DSCR_AFTER >= 1.2,
        },
        "collateral": {
            "appraised_value": APPRAISED_VALUE,
            "purchase_price": PURCHASE_PRICE,
            "ltv_pct": round(LOAN_AMOUNT / min(APPRAISED_VALUE, PURCHASE_PRICE) * 100, 2),
            "max_ltv_allowed_pct": None,
        },
        "guarantors": [
            {
                "name": g["name"], "liquidity": g["liquidity"], "total_assets": g["total_assets"],
                "total_liabilities": g["total_liabilities"], "net_worth": g["net_worth"],
                "contingent_debt": g["contingent_debt"], "credit_score": g["credit_score"],
                "has_affiliated_entities": g["affiliated"] is not None,
            }
            for g in GUARANTORS
        ],
    }


# ==========================================================================
# CASE 2: Trailhead Outfitters — new company, no tax returns, uses a projection
# ==========================================================================

CASE2_DIR = os.path.join(OUT, "trailhead-projection")

BORROWER_2 = "Trailhead Outfitters, LLC"
PROPERTY_2 = "220 Marigold Row, Georgetown, TX 78626"
NAICS_2 = "451110"
NAICS_DESC_2 = "Sporting Goods Stores"

LOAN_AMOUNT_2 = 650_000
PURCHASE_PRICE_2 = 820_000
APPRAISED_VALUE_2 = 800_000  # appraised BELOW purchase price — min() must pick this one

# Year-1 projection line items
PROJ_NET_INCOME_Y1 = 145_000
PROJ_DEPRECIATION_Y1 = 22_000
PROJ_INTEREST_Y1 = 18_000
# No amortization line at all in the projection — no intangible assets. Left null
# in ground truth, exercising "component genuinely absent, not a $0 confirmation."
MONTHLY_DEBT_TOTAL_2 = 4_200
ANNUAL_DEBT_SERVICE_2 = MONTHLY_DEBT_TOTAL_2 * 12  # 50,400

# Distributions are explicitly confirmed as none planned in year 1 — a real 0,
# not an absent figure. Exercises "use 0, not null, when the docs confirm none."
DISTRIBUTIONS_2 = 0

EBITDA_BEFORE_2 = PROJ_NET_INCOME_Y1 + PROJ_DEPRECIATION_Y1 + PROJ_INTEREST_Y1  # 185,000
EBITDA_AFTER_2 = EBITDA_BEFORE_2 - DISTRIBUTIONS_2  # 185,000 — equals before, since distributions is 0
DSCR_BEFORE_2 = round(EBITDA_BEFORE_2 / ANNUAL_DEBT_SERVICE_2, 4)
DSCR_AFTER_2 = round(EBITDA_AFTER_2 / ANNUAL_DEBT_SERVICE_2, 4)

GUARANTOR_2 = {
    "name": "Renata Cole", "ownership_pct": 100,
    "liquidity": 96_000, "total_assets": 540_000, "total_liabilities": 210_000,
    "net_worth": 330_000, "contingent_debt": 0, "credit_score": 761, "affiliated": None,
}


def no_activity_letter():
    flow = [
        Paragraph("Department of the Treasury — Internal Revenue Service", H),
        Paragraph("Verification of Non-Filing / No Business Activity", P),
        Spacer(1, 8),
        table([
            ["Entity name", BORROWER_2],
            ["EIN", "00-2847710"],
            ["Date of incorporation", "06/02/2025"],
            ["Tax periods covered", "Since date of incorporation"],
        ], [2.2 * inch, 4.2 * inch]),
        Paragraph(
            "This letter confirms that the above-named entity has not filed a business income tax "
            "return with the Internal Revenue Service, and our records show no business tax return "
            "filing requirement has yet come due. This entity has been in existence for less than "
            "one full tax year as of the date of this letter.", P),
    ]
    return build(CASE2_DIR, "no-activity-letter.pdf", flow)


def income_projection():
    y2 = int(PROJ_NET_INCOME_Y1 * 1.28)
    y3 = int(PROJ_NET_INCOME_Y1 * 1.55)
    y2_dep = int(PROJ_DEPRECIATION_Y1 * 1.05)
    y3_dep = int(PROJ_DEPRECIATION_Y1 * 1.05)
    y2_int = int(PROJ_INTEREST_Y1 * 0.97)
    y3_int = int(PROJ_INTEREST_Y1 * 0.94)

    flow = [
        Paragraph("3-Year Income Projection", H),
        Paragraph(f"{BORROWER_2} — prepared by owner, reviewed by Halvorsen & Pike CPAs", P),
        Spacer(1, 8),
        Paragraph(
            "New entity with no operating history and no filed business tax returns (see accompanying "
            "No Activity Letter). This projection is submitted in lieu of historical tax returns per "
            "the bank's underwriting requirements for a first-year operation.", P),
        Paragraph("Projected results", H2),
        table([
            ["", "Year 1", "Year 2", "Year 3"],
            ["Projected net income", money(PROJ_NET_INCOME_Y1), money(y2), money(y3)],
            ["Projected depreciation", money(PROJ_DEPRECIATION_Y1), money(y2_dep), money(y3_dep)],
            ["Projected interest expense", money(PROJ_INTEREST_Y1), money(y2_int), money(y3_int)],
        ], [2.6 * inch, 1.4 * inch, 1.4 * inch, 1.4 * inch]),
        Paragraph(
            "No shareholder or member distributions are projected during the startup phase (Years "
            "1-2); the owner intends to retain all earnings to build working capital.", P),
        Paragraph(
            "Assumptions: retail sporting-goods store, 3,100 sf, opening concurrent with the subject "
            "property purchase. Revenue build based on comparable-store performance data for similar "
            "independent outdoor retailers in the Georgetown/Round Rock trade area.", P),
    ]
    return build(CASE2_DIR, "3-year-income-projection.pdf", flow)


def pfs_trailhead():
    g = GUARANTOR_2
    cash = int(g["liquidity"] * 0.5)
    securities = g["liquidity"] - cash
    other_assets = g["total_assets"] - g["liquidity"]
    flow = [
        Paragraph("Personal Financial Statement", H),
        Paragraph("SBA Form 413 (equivalent) — as of December 31, 2025", P),
        Spacer(1, 8),
        table([
            ["Name", g["name"]],
            ["Position", f"Sole member, {BORROWER_2}"],
            ["Ownership in applicant", f"{g['ownership_pct']}%"],
        ], [2.0 * inch, 4.4 * inch]),
        Paragraph("Assets", H2),
        table([
            ["Description", "Amount"],
            ["Cash on hand and in banks", money(cash)],
            ["Marketable securities (non-retirement)", money(securities)],
            ["Other personal property and assets", money(other_assets)],
            ["Total assets", money(g["total_assets"])],
        ], [4.6 * inch, 1.8 * inch]),
        Paragraph("Liabilities", H2),
        table([
            ["Description", "Amount"],
            ["Total liabilities", money(g["total_liabilities"])],
            ["Net worth", money(g["net_worth"])],
        ], [4.6 * inch, 1.8 * inch]),
        Paragraph("Section 5 — Other business interests", H2),
        Paragraph("None reported.", P),
        Paragraph("Credit reference", H2),
        table([["Reported consumer credit score (Experian, 12/2025)", str(g["credit_score"])]],
              [4.6 * inch, 1.8 * inch]),
    ]
    return build(CASE2_DIR, "pfs-cole.pdf", flow)


def loan_request_trailhead():
    flow = [
        Paragraph("Loan Request Summary", H),
        Paragraph("Submitted to Example Community Lender — SBA Department", P),
        Spacer(1, 8),
        table([
            ["Applicant", BORROWER_2],
            ["Request type", "SBA 7(a) — purchase of existing commercial real estate"],
            ["Amount requested", "$" + money(LOAN_AMOUNT_2)],
            ["Use of proceeds", "Acquisition of an existing retail building for a new sporting-goods store"],
            ["Subject property", PROPERTY_2],
            ["Property description", "3,400 sf freestanding retail building, built 1998, purchased vacant"],
            ["Contract purchase price", "$" + money(PURCHASE_PRICE_2)],
            ["Appraised value", "$" + money(APPRAISED_VALUE_2) + " (Colwell Valuation Group, 12/2025)"],
            ["NAICS", NAICS_2 + " — " + NAICS_DESC_2],
        ], [1.8 * inch, 4.6 * inch]),
        Paragraph("Proposed structure", H2),
        table([
            ["Term", "Detail"],
            ["Maturity", "25 years"], ["Amortization", "25 years"],
            ["Interest rate basis", "WSJ Prime plus 3.00%"], ["Rate floor", "6.25%"],
            ["Rate at application", "8.75%"], ["Origination fee", "1.00%"],
        ], [2.0 * inch, 4.4 * inch]),
        Paragraph("Guaranty", H2),
        table([["Guarantor", "Ownership", "Guaranty"], [GUARANTOR_2["name"], "100%", "Unlimited"]],
              [3.2 * inch, 1.2 * inch, 2.0 * inch]),
        Paragraph("Applicant representations", H2),
        Paragraph(
            "The member is a U.S. citizen. This is a newly formed entity with no operating history; "
            "see the accompanying No Activity Letter and 3-Year Income Projection in lieu of business "
            "tax returns. Not delinquent on any federal obligation.", P),
    ]
    return build(CASE2_DIR, "loan-request-summary.pdf", flow)


def trailhead_ground_truth():
    return {
        "_note": "Expected extraction for the Trailhead Outfitters (new company, projection) case.",
        "loan_type": "sba_7a_real_estate",
        "borrower_financial_basis": {
            "basis": "projection_no_activity",
            "no_activity_letter_present": True,
            "projection_years_provided": 3,
            "projected_first_year_net_income": PROJ_NET_INCOME_Y1,
        },
        "loan_summary": {
            "borrower_legal_name": BORROWER_2,
            "loan_amount_requested": LOAN_AMOUNT_2,
            "property_address": PROPERTY_2,
            "naics_code": NAICS_2,
        },
        "financial_analysis": {
            "net_income": PROJ_NET_INCOME_Y1,
            "depreciation": PROJ_DEPRECIATION_Y1,
            "interest_expense": PROJ_INTEREST_Y1,
            "amortization": None,
            "distributions": DISTRIBUTIONS_2,
            "monthly_debt_payment_total": MONTHLY_DEBT_TOTAL_2,
            "annual_debt_service": ANNUAL_DEBT_SERVICE_2,
            "ebitda_before_distributions": EBITDA_BEFORE_2,
            "ebitda_after_distributions": EBITDA_AFTER_2,
            "dscr": DSCR_AFTER_2,
            "dscr_before_distributions": DSCR_BEFORE_2,
            "dscr_minimum_required": 1.2,
            "dscr_meets_minimum": DSCR_AFTER_2 >= 1.2,
        },
        "collateral": {
            "appraised_value": APPRAISED_VALUE_2,
            "purchase_price": PURCHASE_PRICE_2,
            "ltv_pct": round(LOAN_AMOUNT_2 / min(APPRAISED_VALUE_2, PURCHASE_PRICE_2) * 100, 2),
            "max_ltv_allowed_pct": None,
        },
        "guarantors": [{
            "name": GUARANTOR_2["name"], "liquidity": GUARANTOR_2["liquidity"],
            "total_assets": GUARANTOR_2["total_assets"], "total_liabilities": GUARANTOR_2["total_liabilities"],
            "net_worth": GUARANTOR_2["net_worth"], "contingent_debt": GUARANTOR_2["contingent_debt"],
            "credit_score": GUARANTOR_2["credit_score"], "has_affiliated_entities": False,
        }],
    }


def main():
    os.makedirs(OUT, exist_ok=True)

    print("case 1: cypress-ridge (historical tax returns) ->", CASE1_DIR)
    for year in (2023, 2024, 2025):
        form_1120s(year)
    for g in GUARANTORS:
        pfs(g)
    business_financials()
    loan_request_cypress()
    write_ground_truth(CASE1_DIR, cypress_ground_truth())
    print(f"  EBITDA before dist {money(EBITDA_BEFORE)} / ADS {money(ANNUAL_DEBT_SERVICE)} = "
          f"DSCR before {DSCR_BEFORE}  (min 1.20 -> {'meets' if DSCR_BEFORE >= 1.2 else 'FAILS'})")
    print(f"  EBITDA after dist  {money(EBITDA_AFTER)} / ADS {money(ANNUAL_DEBT_SERVICE)} = "
          f"DSCR after  {DSCR_AFTER}  (min 1.20 -> {'meets' if DSCR_AFTER >= 1.2 else 'FAILS'})")
    print(f"  LTV {money(LOAN_AMOUNT)} / {money(min(APPRAISED_VALUE, PURCHASE_PRICE))} = "
          f"{LOAN_AMOUNT / min(APPRAISED_VALUE, PURCHASE_PRICE) * 100:.2f}%")

    print("\ncase 2: trailhead-projection (new company, no tax returns) ->", CASE2_DIR)
    no_activity_letter()
    income_projection()
    pfs_trailhead()
    loan_request_trailhead()
    write_ground_truth(CASE2_DIR, trailhead_ground_truth())
    print(f"  EBITDA before/after dist {money(EBITDA_BEFORE_2)} (distributions=0, so before==after) / "
          f"ADS {money(ANNUAL_DEBT_SERVICE_2)} = DSCR {DSCR_AFTER_2}  (min 1.20 -> "
          f"{'meets' if DSCR_AFTER_2 >= 1.2 else 'FAILS'})")
    print(f"  LTV {money(LOAN_AMOUNT_2)} / {money(min(APPRAISED_VALUE_2, PURCHASE_PRICE_2))} = "
          f"{LOAN_AMOUNT_2 / min(APPRAISED_VALUE_2, PURCHASE_PRICE_2) * 100:.2f}%")


if __name__ == "__main__":
    main()
