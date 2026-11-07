# Barakah Suite v2: Milestone 1 Sign-off Pack

| | |
|---|---|
| **Client** | MTECH Noble Hub International Ltd. |
| **Developer** | Yusuf Abdullahi Temidayo |
| **Milestone** | 1: Discovery and documentation |
| **Date** | 7 November 2026 |

## 1. What is being delivered

| Deliverable | File | Version |
|---|---|---|
| Product Requirements Document (includes module list, phase plan, open questions) | `Barakah_Suite_PRD.md` | 1.1 |
| Technical Requirements Document (includes database design) | `Barakah_Suite_TRD.md` | 1.1 |
| Milestone Plan | `Barakah_Suite_Milestones.md` | 1.0 |

Changes since the first draft are listed in the PRD change log (section 19.6) and the TRD document control (section 20). In short, the three documents now agree on scope: appraisals are a later phase, Paystack is the only payment provider at launch, plan upgrades charge the price difference, and quick sale, requisitions and waybills are included in Milestone 3.

## 2. What we need from you

Reply to each question below, or tell us to use the stated default. **Anything not answered by the end of the review period is treated as the default.**

### 2.1 Decisions that change scope or cost (please answer these first)

| # | Question | Default if unanswered |
|---|---|---|
| Q1 | Is this a full rebuild (v2) with data migration from v1? | Yes, rebuild with migration |
| Q2 | Does settlement with the distribution partner (Proxynet) stay in the product, and on what basis? | Yes; partner price stored per plan (one third of the Mtech price at launch) |
| Q5 | At launch, is "payments" subscriptions only, or also virtual accounts and wallets? | Subscriptions only |
| Q8 | Are the 16 modules fixed, and does the plan matrix in PRD section 7.3 match your intent? | The matrix as written |
| Q12 | **Who is the scholar or Shariah advisor who will review zakah in Milestone 5, and on what date?** | You name them before Milestone 5 starts |

### 2.2 Commercial and product settings

| # | Question | Default if unanswered |
|---|---|---|
| Q4 | Which institutions take funding and investment applications, and how (email, portal, API)? | Our reviewer forwards applications manually |
| Q6 | Is the default role set in PRD Appendix 19.2 acceptable? | Yes, with custom roles |
| Q7 | Trial length, grace period and renewal rules | 14-day trial, 7-day grace, yearly price stored on the plan |
| Q10 | Do agents get a self-service portal at launch? | No, managed by staff |
| Q11 | Primary payment provider | Paystack |
| Q15 | Is the Naira the only currency at launch? | Yes |
| Q17 | Is Hausa needed at launch? | English only |

### 2.3 Information and access we need

| # | Item | Needed by |
|---|---|---|
| Q13 / TQ1 | Read-only access to the v1 database, or an export | Before Milestone 4 |
| Q14 / TQ2 / TQ7 | Domain and DNS access, brand assets, and AWS, Paystack and email-sending accounts (or authority to create them in your name) | Milestone 3 |
| TQ3 | KYC provider choice (Smile ID, Dojah, Prembly or similar) and sandbox credentials | Milestone 3 |
| TQ4 | Any data-residency requirement from institutional customers | Now |
| TQ5 / Q16 / TQ6 | Bank payroll file formats, and a named person to validate payroll tax tables | Milestone 4 |
| TQ8 | Expected number of businesses and users in the first 12 months | Milestone 3 |
| TQ9 | Is a third-party penetration test budgeted? | Milestone 6 |
| TQ10 | Who pays for hosting and third-party services, and where the billing accounts are held | Now |
| Q9 | Status of compliance reviews already done (NDPA, SEC, CBN, PenCom, NAICOM, tax adviser) | Before launch |

### 2.4 People

Please give us the name and email of:

- the person who approves each milestone, and
- the scholar or Shariah advisor (Q12).

## 3. Acceptance checklist for Milestone 1

- [ ] PRD and TRD reviewed by the Client and signed off.
- [ ] Open questions are answered, or each has a named owner and a date.
- [ ] The module list for the six milestones is agreed in writing.
- [ ] The Client confirms the plan and module matrix (which plan gets which module).
- [ ] The Client names the scholar or Shariah advisor who will review zakah in Milestone 5, with an agreed review date.

## 4. Review period

The Client has **5 working days** from delivery to accept or send written feedback. If feedback changes the agreed scope, it is handled through change control (Milestone Plan, section 10). Each milestone includes two rounds of feedback.

## 5. Sign-off

| Role | Name | Signature | Date |
|---|---|---|---|
| Client representative | | | |
| Shariah advisor (for Q12 only) | | | |
| Developer | Yusuf Abdullahi Temidayo | | |
