# Data Processing Agreement — DRAFT (lawyer review required)

Between **the School** (Data Fiduciary) and **[COMPANY LEGAL NAME]** (Data Processor).

1. **Instructions.** We process personal data only to provide ScholaOS and on the School's documented
   instructions (including its use of the product). We tell the School if an instruction seems unlawful.
2. **Children's data.** School confirms it has a lawful basis and verifiable parental/guardian consent
   where required. We apply no tracking, behavioural monitoring or targeted advertising to children.
3. **Confidentiality.** Our staff with access are bound by confidentiality and get access only as needed.
4. **Security measures.** As listed in Annex 1 (encryption in transit, tenant isolation, access control,
   audit logging, encrypted backups, vulnerability management).
5. **Sub-processors.** The School authorises those in Annex 2. We give [30] days' notice of changes;
   the School may object and, if unresolved, terminate.
6. **Assistance.** We help the School answer rights requests and security/impact assessments.
7. **Breach.** We notify the School without undue delay and within [72] hours after becoming aware.
8. **Return and deletion.** On termination we provide a full export, then delete School data within
   [90] days and from backups within [35] further days, unless the law requires retention.
9. **Audit.** The School may request security documentation once a year; on-site audits by agreement.
10. **Transfers.** Data is hosted in Singapore; [LAWYER: safeguards/consent wording].

**Annex 1 — Security measures:** TLS everywhere; PostgreSQL row-level security per school; role-based
permissions; session binding to IP; password hashing (Argon2id); optional MFA; audit log of changes;
nightly encrypted backups with periodic restore tests.
**Annex 2 — Sub-processors:** see Privacy Policy.
