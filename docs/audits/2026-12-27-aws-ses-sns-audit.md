# AWS SES & SNS Architecture, Security, Deliverability & Cost Audit — Career141 Brevo Clone

- **Audit Date:** 2026-12-27 (UTC `2026-12-27T04:22Z`)
- **AWS Account:** `266235178551` (profile `career141-new`)
- **Scope Audited:** All 17 enabled AWS Regions for Amazon SES & Amazon SNS, CloudFormation (`us-east-1` + all regions), IAM (users, groups, roles, policies, keys, MFA), AWS Budgets & Budget Actions, AWS Cost Explorer (`2026-07-01` to `2026-12-28`), Cost Anomaly Detection, CloudWatch Alarms & 30-day SES/SNS metrics, CloudTrail, live DNS (`career141.com`, `premiumroles.com`), and Brevo Clone backend code (`server/` + `infra/aws-cost-guards.yaml`).
- **Audit Mode:** Strictly **read-only**. Zero live AWS resources modified, zero emails sent.

> **Overall Health Verdict: GOOD FOUNDATION, 5 HIGH-PRIORITY GAPS TO FIX BEFORE YOUR NEXT 50K SEND.**
> Your core SES sending setup in `ap-south-1` (Mumbai) is clean, healthy (`EnforcementStatus: HEALTHY`), out of sandbox (`50,000/day`, `14/sec`), and free of the paid add-ons (`VDM`, `Deliverability Dashboard`, `Dedicated IPs`) that caused your previous account's $1,794 bill. However, a **legacy $5 budget action** is still armed to kill sending early once credits expire, your **`root` account is still used day-to-day** (bypassing your cost-guard IAM deny policy), **`SEND` events on SNS double webhook load for zero value**, **SNS has only a 60s retry window with no DLQ**, and **DMARC reports still go to Brevo**.

---

## 1. Complete Live AWS Configuration Inventory

### 1.1 Multi-Region Scan (17 Enabled Regions Checked)

| Region | SES Access | Quota (24h / Rate) | Pricing Plan | Identities | Config Sets | SNS Topics | CFN Stacks |
|---|---|---:|---|---:|---:|---:|---:|
| **`ap-south-1` (Mumbai) — LIVE PROD** | Production (`GRANTED`, Case `179336612600993`) | 50,000 / 14/sec | `NONE` ($0.10/1k) | 2 domains | 1 (`career141-tracking`) | 1 (`ses-events`) | 0 |
| **`us-east-1` (N. Virginia) — GLOBAL/COST** | Sandbox (`ProductionAccessEnabled: false`) | 200 / 1/sec | `ESSENTIALS` | 0 | 0 | 0 | 1 (`career141-cost-guards`) |
| **Other 15 enabled regions** | Sandbox / unused | Default | Default | 0 | 0 | 0 | 0 |

### 1.2 Amazon SES (`ap-south-1` — Live Sending Region)

| Setting / Field | Live Verified Value | Assessment |
|---|---|---|
| `EnforcementStatus` | `HEALTHY` | Healthy |
| `SendingEnabled` | `true` | Active |
| `ProductionAccessEnabled` | `true` (`MailType: MARKETING`, `ReviewDetails.Status: GRANTED`) | Approved for 85k-contact marketing use case |
| `SendQuota` | `Max24HourSend: 50000`, `MaxSendRate: 14.0/sec`, `SentLast24Hours: 0` | App paces at `floor(14 * 0.9) = 12/sec` |
| `PricingAttributes.CurrentPlan` | `NONE` (standard $0.10 / 1,000 emails) | Optimal (37.5% cheaper than `ESSENTIALS` at $0.16/1k) |
| `VdmAttributes` | `null` (disabled) | Good — prevents VDM charges |
| `DeliverabilityDashboard.DashboardEnabled` | `false` | Good — prevents $1,250/mo charge |
| `DedicatedIpPools` / `DedicatedIps` | `[]` / `[]` | Good — prevents dedicated IP charges |
| `SuppressionAttributes.SuppressedReasons` | `["BOUNCE", "COMPLAINT"]` | Enabled at account level (0 suppressed rows currently) |
| `ActiveReceiptRuleSet` | None | Good — outbound only |
| 14-day `SendDataPoints` / 30-day CloudWatch | `Send: 21` (Dec 21: 6 sent, 4 delivered, 2 bounces; Dec 22: 15 sent, 15 delivered); `Reputation.BounceRate: 0.0`, `Reputation.ComplaintRate: 0.0` | Clean reputation baseline |

### 1.3 Verified Identities & Live DNS Authentication

| Domain | DNS Provider | SES Verified | DKIM (2048-bit) | Custom MAIL FROM | Root SPF (`TXT`) | DMARC (`_dmarc`) | Feedback Forwarding | Default Config Set |
|---|---|---|---|---|---|---|---|---|
| **`career141.com`** | Cloudflare (`dom.ns.cloudflare.com`) | `SUCCESS` | `SUCCESS` (3 CNAMEs) | `mail.career141.com` (`SUCCESS`, MX `feedback-smtp.ap-south-1.amazonses.com`, SPF `include:amazonses.com ~all`) | `v=spf1 include:spf.protection.outlook.com include:amazonses.com ~all` | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` | `true` | `career141-tracking` |
| **`premiumroles.com`** | Azure DNS (`ns1.bdm.microsoftonline.com`) | `SUCCESS` | `SUCCESS` (3 CNAMEs) | `mail.premiumroles.com` (`SUCCESS`, MX `feedback-smtp.ap-south-1.amazonses.com`, SPF `include:amazonses.com ~all`) | `v=spf1 include:spf.protection.outlook.com -all` (**missing `amazonses.com`!**) | `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com` | `true` | `career141-tracking` |

- Both domains still carry a legacy `brevo-code:38a998d6e1e88550e3d10780e2402416` TXT record (harmless).
- Both domains set `BehaviorOnMxFailure: USE_DEFAULT_VALUE` on their custom MAIL FROM.

### 1.4 Configuration Set & Amazon SNS (`ap-south-1`)

- **Configuration Set:** `career141-tracking` (`SendingEnabled: true`, `ReputationMetricsEnabled: true`, `SharedPoolDeliveryMode: ACCOUNT`).
- **Event Destination:** `ses-events` (`Enabled: true`)
  - **Target:** `arn:aws:sns:ap-south-1:266235178551:ses-events`
  - **MatchingEventTypes:** `BOUNCE`, `COMPLAINT`, `DELIVERY`, `DELIVERY_DELAY`, `REJECT`, `RENDERING_FAILURE`, **`SEND`**
- **SNS Topic Policy:** Scoped cleanly to `ses.amazonaws.com` with both `AWS:SourceAccount = 266235178551` and `AWS:SourceArn = arn:aws:ses:ap-south-1:266235178551:configuration-set/career141-tracking`.
- **SNS Subscription:** `https://email.career141.com/api/webhooks/ses` (`PendingConfirmation: false`, `RawMessageDelivery: false`, `Protocol: https`).
  - **Delivery Policy:** `3 retries`, `20s` linear delay (**60 seconds total retry window**), **no Dead-Letter Queue (`RedrivePolicy`)**.
  - **30-day CloudWatch Metrics:** `54` published, `54` delivered, `0` failed (Dec 21: 24; Dec 22: 30 — confirming 15 sends generated 30 SNS events because of `SEND`).

### 1.5 IAM, Security & Cost Guards (`us-east-1` / Global)

| Component | Live State | Notes |
|---|---|---|
| **Root Account** | MFA enabled (`AccountMFAEnabled: 1`), `AccountAccessKeysPresent: 0` | Good MFA hygiene, **but still used for daily CLI/Console/MCP (`arn:aws:iam::266235178551:root`)** |
| **IAM Group `career141-admins`** | Managed by CFN `career141-cost-guards`; policies: `AdministratorAccess` + `career141-no-costly-switches` | **`Users: []` (EMPTY!)** — nobody is in this group yet |
| **IAM User `brevo-sender`** | Attached: `brevo-sender-policy` (10 SES actions, `Resource: "*"`); Inline: `read-costs-for-billing-page` (`ce:GetCostAndUsage`) | Least-privilege for SES/CE; cannot enable VDM or paid add-ons |
| **Access Keys on `brevo-sender`** | 1 Active: `AKIAT37G2NY32SRMLNXL` (created `2026-10-30`, **58 days old**, last used `2026-12-22` in `ses`/`ap-south-1`); 1 Inactive: `AKIAT37G2NY3ZYCJMP24` (never used) | Delete inactive key to free the 2-key rotation slot |
| **Policy `block-sending`** | `Deny` `ses:SendEmail`, `ses:SendRawEmail` (`AttachmentCount: 0`) | Attached automatically by Budgets when monthly cap hits 100% |
| **Role `budgets-block-sending-role`** | Trust: `budgets.amazonaws.com` (no `aws:SourceAccount` condition); Inline policy: `iam:AttachUserPolicy` / `DetachUserPolicy` strictly scoped to `user/brevo-sender` + `policy/block-sending` | Working & tightly scoped on target |
| **CloudFormation `career141-cost-guards`** | Status `UPDATE_COMPLETE` (`2026-12-22T05:37:55Z`), `MonthlyLimitUsd=10`, `DailyAlertUsd=3`, alerts to `sanjeev@career141.com` & `uzmaan@career141.com` | Matches `infra/aws-cost-guards.yaml` |
| **CloudWatch Alarms / CloudTrail** | `0` alarms in `ap-south-1` and `us-east-1`; `0` custom CloudTrail trails (`describe_trails: []`) | No AWS-native reputation or webhook-failure alerting |
| **S3 Buckets** | `0` buckets | Attachments live in Cloudflare R2 (no stray S3 spend) |

### 1.6 Live Budgets & Actual 3-Month Spend (`Oct–Dec 2026`)

| Budget Name | Managed By | Limit / Period | Credits Included? | Actual Spend (Dec) | Auto-Stop Action |
|---|---|---:|---|---:|---|
| `career141-monthly-usage` | CFN (`career141-cost-guards`) | $10.00 / Monthly | `false` (sees real usage) | $0.033 (forecast $0.046) | `STANDBY` — attaches `block-sending` at 100% ($10) |
| `career141-daily-usage` | CFN (`career141-cost-guards`) | $3.00 / Daily | `false` (sees real usage) | $0.00 | Alert only (Budgets doesn't support daily actions) |
| **`monthly-5-usd`** | **Manual / Legacy** | **$5.00 / Monthly** | **`true` (net after credits)** | $0.00 (forecast $0.012) | **`STANDBY` — attaches `block-sending` at 100% ($5 net)!** |

**Actual Cost Explorer Spend (`2026-10-01` to `2026-12-28`, `UnblendedCost`):**

| Month | Gross Usage (Excl. Credits) | Top Drivers | Credits Applied | Net Billed |
|---|---:|---|---:|---:|
| **Oct 2026** | $0.003405 | SES $0.00336 (`21` emails on `APS3-Essentials-Outbound-Email` = $0.16/1k), S3 $0.000035, Secrets $0.00001 | -$0.003405 | **$0.00** |
| **Nov 2026** | $0.060055 | Cost Explorer $0.06 (6 API calls), S3 $0.000045, Secrets $0.00001 | -$0.060055 | **$0.00** |
| **Dec 2026** *(to Dec 27)* | $0.033315 | Cost Explorer $0.03, SES $0.00246 (`6` Essentials @ $0.16/1k + `15` Standard `APS3-Recipients` @ $0.10/1k), Payment Cryptography $0.0008, S3 $0.000045 | -$0.033315 | **$0.00** |
| **3-Month Total** | **$0.096775** | Mostly Cost Explorer API queries + 42 test emails | **-$0.096775** | **$0.00** |

- **Cost Anomaly Detection:** `Default-Services-Monitor` is active with confirmed daily subscription `Default-Services-Subscription` (`sanjeev@career141.com`), **but threshold is `ANOMALY_TOTAL_IMPACT_ABSOLUTE >= $100.0` AND `>= 40%`** — far too high for a $10/month budget.

---

## 2. Past Issues You Faced — Audit Verification

| Past Issue You Raised | What Caused It | Verified Fixes Already Live | Remaining Gaps Confirmed Today |
|---|---|---|---|
| **1. Payment / Billing Issue** (Old account's $1,794 VirtDelivMgr bill & runaway Cost Explorer spend) | Paid SES add-ons (`VDM` / `Deliverability Dashboard` / `Dedicated IPs`) + app polling Cost Explorer every 5 minutes (~$86/mo) | **Confirmed fixed:** VDM is `null` (OFF), Deliverability Dashboard is `false`, Dedicated IPs = `0`, `ap-south-1` switched from `ESSENTIALS` ($0.16/1k) to `NONE` ($0.10/1k — **37.5% cheaper**), `career141-cost-guards` CFN deployed ($10/mo stop, $3/day alert, `IncludeCredit: false`), `server/routes/billing.ts` caches Cost Explorer for 24 hours. | **3 gaps remain:** (1) Legacy `monthly-5-usd` budget still armed to kill sending at $5 once credits expire; (2) `career141-admins` has 0 users so `root` bypasses `career141-no-costly-switches`; (3) Cost Anomaly threshold is $100. |
| **2. Slow Sending Issue** (Old ~2-hour sends for 10k, UI spinning on Send) | Sequential sends, Railway DB latency, unshared campaign throttling, synchronous audience snapshot blocking UI | **Confirmed fixed:** SES `MaxSendRate` is `14/sec` → app sends at `12/sec` via global `takeSendSlot` (`server/lib/campaign-sender.ts`), 5,000-row parallel audience snapshots, background DB writes, VPS migration, instant progress page (`src/pages/campaigns/progress.tsx`). | **2 gaps remain:** (1) `SEND` on SNS doubles webhook traffic on your VPS (100k POSTs per 50k campaign); (2) default `DAILY_SEND_LIMIT=10,000` spreads a 50k campaign across **5 days** unless intentionally raised on the VPS. |
| **3. Spam / Deliverability Issue** (Aug 2026 campaign landed in spam) | `r2.dev` links flagged as phishing, pasted data-URI images, missing plain-text part, missing strict link checks, unverified suppression on re-imports | **Confirmed fixed:** Both `career141.com` and `premiumroles.com` pass SES verification, 2048-bit DKIM, and Custom MAIL FROM (`mail.*`); SES account suppression enabled (`BOUNCE`, `COMPLAINT`); `server/lib/content-check.ts` blocks `r2.dev`, shorteners, bare IPs, unapproved domains, disguised links, `/draft/` & `/preview/`; multipart plain-text + RFC 8058 `List-Unsubscribe-Post` added; in-app 4% bounce / 0.1% complaint auto-pause; all 12 new Talent Pulse templates pass `checkEmailContent()`. | **4 gaps remain:** (1) DMARC `rua` still points to Brevo (`rua@dmarc.brevo.com`) with `p=none`; (2) `premiumroles.com` root SPF has `-all` without `include:amazonses.com`; (3) `FeedbackForwardingStatus: true` will flood sender inboxes on bounce spikes; (4) `events.ts` drops soft bounces silently and has no CloudWatch reputation alarms. |

### Deterministic Send Speed, Duration & Cost Projections (`ap-south-1` at 12 emails/sec)

| Campaign Size | Active Sending Time (12/s) | Days @ 10k/day (app default) | Days @ 20k/day (3-day plan) | Days @ 50k/day (SES max) | SES Cost @ $0.10/1k | SNS Webhooks (Current w/ `SEND`) | SNS Webhooks (After Removing `SEND`) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| **10,000** | 13.9 min | 1 day | 1 day | 1 day | $1.00 | 20,000 | 10,000 |
| **30,000** | 41.7 min | 3 days | 2 days | 1 day | $3.00 | 60,000 | 30,000 |
| **50,000** | 69.5 min | 5 days | 3 days | 1 day | $5.00 | 100,000 *(hits SNS free tier)* | 50,000 |
| **85,000** | 118.1 min | 9 days | 5 days | 2 days | $8.50 | 170,000 *(exceeds free tier)* | 85,000 |

---

## 3. Future Issues & Prioritized Risk Register

### Critical / High Priority

#### [H1] Legacy `monthly-5-usd` Budget Will Cut Off Sending at $5 Once Credits Expire
- **Evidence:** `budgets.describe_budgets` (`us-east-1`) shows unmanaged budget `monthly-5-usd` (`BudgetLimit: 5.0 USD`, `IncludeCredit: true`) with active automatic action `6a3bacae-3f76-42f8-98df-9421a13b0ed6` (`Status: STANDBY`) applying `policy/block-sending` to `brevo-sender`.
- **Future Impact:** Even though you raised `career141-monthly-usage` to $10 for your 50,000-email campaign ($5.00 SES + small Cost Explorer/SNS/tax), as soon as your Free Tier credits finish, `monthly-5-usd` will breach at $5.00 and **automatically revoke `ses:SendEmail` mid-campaign**.
- **Fix:** Delete the legacy `monthly-5-usd` budget so `career141-monthly-usage` ($10, managed by CloudFormation) is the single source of truth.

#### [H2] Daily Operations Run as `root`, Completely Bypassing `career141-no-costly-switches`
- **Evidence:** `iam.get_group(GroupName="career141-admins")` has `Users: []`, while your CLI/MCP profile `career141-new` authenticates as `arn:aws:iam::266235178551:root`.
- **Future Impact:** IAM policies cannot restrict the root user. If anyone clicks a VDM, Deliverability Dashboard ($1,250/mo), Dedicated IP, or Support Plan upgrade button while logged in as root, `career141-no-costly-switches` will **not** stop it.
- **Fix:** Create personal IAM user(s) (e.g., `sanjeev-admin`, `uzmaan-admin`) with MFA, add them to `career141-admins`, switch `career141-new` profile to your IAM user via `aws login`, and lock `root` away for emergencies only.

#### [H3] `SEND` Event on `career141-tracking` Doubles SNS Webhook Load for Zero Benefit
- **Evidence:** `sesv2.get_configuration_set_event_destinations(ConfigurationSetName="career141-tracking")` includes `"SEND"` in `MatchingEventTypes`. `server/routes/events.ts` ignores `Send` notifications completely (sent events are written directly by `campaign-sender.ts`). CloudWatch confirmed 15 emails on Dec 22 produced 30 SNS HTTP deliveries.
- **Future Impact:** A 50k campaign triggers **100,000 HTTPS POSTs** (at ~24 req/s) to your VPS, doubling RSA signature verification CPU and burning through the 100k/month SNS HTTP free tier.
- **Fix:** Remove `SEND` from `career141-tracking` event destination `ses-events`, keeping `BOUNCE`, `COMPLAINT`, `DELIVERY`, `DELIVERY_DELAY`, `REJECT`, `RENDERING_FAILURE`.

#### [H4] SNS Webhook Has a 60-Second Retry Window and No Dead-Letter Queue (DLQ)
- **Evidence:** Subscription `ses-events:a0c1c295-...` (`EffectiveDeliveryPolicy`) has `numRetries: 3`, `minDelayTarget: 20`, `maxDelayTarget: 20` (**60s total**) and no `RedrivePolicy`.
- **Future Impact:** If you run `deploy.sh` (which rebuilds/restarts Docker for 1–2 minutes) or the VPS has a brief outage while a campaign is sending or receiving delayed bounces, **SNS silently discards all Bounce, Complaint, and Delivery events** after 60 seconds. Analytics will undercount and your Brevo DB will miss bounce/complaint suppressions.
- **Fix:** Increase the SNS subscription HTTP retry policy (e.g., exponential backoff over 15–30 minutes) and attach a low-cost **SQS Dead-Letter Queue** (covered by SQS 1M free requests/month) + CloudWatch alarm on DLQ depth > 0.

#### [H5] Zero CloudWatch Alarms for SES Reputation or SNS Webhook Failures
- **Evidence:** `cloudwatch.describe_alarms` returned `0` MetricAlarms and `0` CompositeAlarms in both `ap-south-1` and `us-east-1`.
- **Future Impact:** If bounce rate climbs toward AWS's 5% review threshold (or complaint rate toward 0.1%) due to delayed bounces after a send finishes — or if SNS deliveries to `email.career141.com` start failing — AWS will not alert you. Your in-app `reputationAlarm()` only runs while a campaign loop is active and only sees events that successfully reached the webhook.
- **Fix:** Add 3 free-tier CloudWatch Alarms in `ap-south-1` (first 10 alarms are free) notifying an ops email/SNS topic:
  1. `AWS/SES Reputation.BounceRate > 0.03` (3% early warning, before your 4% app stop & AWS's 5% review)
  2. `AWS/SES Reputation.ComplaintRate > 0.0008` (0.08% early warning, before AWS's 0.1% review)
  3. `AWS/SNS NumberOfNotificationsFailed > 0` on topic `ses-events`

---

### Medium Priority

#### [M1] DMARC Reports Still Go to Brevo (`rua@dmarc.brevo.com`) on Both Domains
- **Evidence:** Live DNS `_dmarc.career141.com` and `_dmarc.premiumroles.com` both resolve to `v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com`.
- **Future Impact:** You receive zero DMARC aggregate reports, cannot see if SPF/DKIM alignment fails at Gmail/Outlook, and `p=none` allows domain spoofing.
- **Fix:** Update `rua` on both domains to your own mailbox/monitoring address (e.g., `rua=mailto:dmarc@career141.com` or a free DMARC aggregator). After 2–4 weeks of clean 100% alignment reports, tighten `p=none` → `p=quarantine; pct=25` → `p=quarantine` → `p=reject`.

#### [M2] `premiumroles.com` Root SPF Missing `include:amazonses.com` with Hard Fail (`-all`)
- **Evidence:** Live DNS `TXT premiumroles.com` is `v=spf1 include:spf.protection.outlook.com -all` (whereas `career141.com` includes `include:amazonses.com ~all`). Both identities have `BehaviorOnMxFailure: USE_DEFAULT_VALUE`.
- **Future Impact:** Normally `mail.premiumroles.com` handles SPF cleanly, but if custom MAIL FROM ever falls back or a mail server checks root SPF, `-all` causes an immediate **SPF Hard Fail** (spam/reject).
- **Fix:** Update Azure DNS TXT for `premiumroles.com` to `v=spf1 include:spf.protection.outlook.com include:amazonses.com ~all` (or `-all` once verified).

#### [M3] `FeedbackForwardingStatus: true` Can Flood Sender Inboxes
- **Evidence:** Both `career141.com` and `premiumroles.com` have `FeedbackForwardingStatus: true` while routing events via configuration set `career141-tracking` (not identity-level SNS).
- **Future Impact:** During a 50k campaign, even a healthy 0.5%–1% bounce rate sends 250–500 raw bounce emails straight into the `From`/Return-Path inbox.
- **Fix:** Verify SNS Bounce/Complaint webhook delivery is solid (after H4), then disable email feedback forwarding on both identities (`put-email-identity-feedback-attributes --email-forwarding-enabled false`) so bounces are handled cleanly by SNS + Brevo DB.

#### [M4] Soft (`Transient`) Bounces Ignored by Webhook Handler
- **Evidence:** `server/routes/events.ts` only handles `type === "Bounce" && msg.bounce?.bounceType === "Permanent"`. On Dec 21, CloudWatch recorded `2` SES bounces while SES suppression list remained `0` (consistent with transient/soft bounces).
- **Future Impact:** Contacts with permanently full mailboxes or broken servers that return transient bounces every campaign are never tracked or suppressed, hurting deliverability over time.
- **Fix:** Log transient bounces in `email_events` and suppress contacts after N consecutive soft bounces (e.g., 3 across campaigns).

#### [M5] Region Mismatch Hazard (`us-east-1` vs `ap-south-1`) in Repo Config
- **Evidence:** Production SES/SNS live in `ap-south-1`, while `us-east-1` is **sandboxed** (200/day, 1/sec, 0 identities, `PricingAttributes.CurrentPlan: ESSENTIALS`). However, `.env.example` still defaults to `AWS_REGION="us-east-1"`, and your old local clone (`work/Brevo_Clone/.env`) also had `AWS_REGION=us-east-1`.
- **Future Impact:** Any new developer or fresh VPS deploy copying `.env.example` will point SES at the sandboxed `us-east-1` account and fail every send.
- **Fix:** Update `.env.example` to `AWS_REGION="ap-south-1"` (and note `SNS_TOPIC_ARN="arn:aws:sns:ap-south-1:266235178551:ses-events"`). Optionally switch `us-east-1` SES pricing plan from `ESSENTIALS` to `NONE` for consistency.

---

### Low Priority / Hardening

#### [L1] Cost Anomaly Subscription Threshold Is Too High ($100)
- **Evidence:** `Default-Services-Subscription` triggers only when impact is `>= $100.0` AND `>= 40%`.
- **Fix:** Lower `ANOMALY_TOTAL_IMPACT_ABSOLUTE` to `$5.0` (or `$3.0`) so AWS Cost Anomaly Detection catches unexpected charges well before $100.

#### [L2] IAM Hygiene & Defense-in-Depth
- **Unused Inactive Key:** Delete `AKIAT37G2NY3ZYCJMP24` (`Inactive`, never used) on `brevo-sender` so you have a free slot for zero-downtime rotation of active key `AKIAT37G2NY32SRMLNXL` (currently 58 days old; rotate every 90–180 days).
- **`block-sending` Policy:** Add `ses:SendBulkEmail` and `ses:SendBulkTemplatedEmail` alongside `ses:SendEmail` and `ses:SendRawEmail`.
- **`budgets-block-sending-role` Trust Policy:** Add `"Condition": {"StringEquals": {"aws:SourceAccount": "266235178551"}}` for confused-deputy protection.
- **Scope `brevo-sender-policy`:** Optionally restrict `ses:SendEmail` / `ses:SendRawEmail` with a condition on `aws:RequestedRegion = ap-south-1` so `brevo-sender` can never accidentally send in another region.
- **CloudTrail:** Consider enabling a single free management-event trail (first copy of management events is free; only S3 log storage applies) for >90-day audit history.

#### [L3] Unverified Item (Outside AWS Account Scope)
- **VPS `/opt/brevo/.env` Runtime Values:** Live AWS and local repo files were audited, but the VPS filesystem was **not** accessed. Verify directly in `/opt/brevo/.env`:
  1. `AWS_REGION=ap-south-1`
  2. `SNS_TOPIC_ARN=arn:aws:sns:ap-south-1:266235178551:ses-events`
  3. `DAILY_SEND_LIMIT` and `MONTHLY_SEND_LIMIT` match your intended 3-day / 50k plan (code defaults are `10000` / `50000`, which takes **5 days** for 50k; a 3-day 50k send needs `DAILY_SEND_LIMIT=17000`–`20000`)
  4. `ENABLE_SENDER_SWEEP=on`
  5. `R2_PUBLIC_URL` uses your custom domain (not `r2.dev`)

---

## 4. Recommended Fix Order

1. **Immediate (10 min — AWS via IaC / CLI):**
   - Delete legacy `monthly-5-usd` budget (**H1**).
   - Remove `SEND` from `career141-tracking` → `ses-events` event destination (**H3**).
   - Delete inactive access key `AKIAT37G2NY3ZYCJMP24` on `brevo-sender` (**L2**).
   - Lower Cost Anomaly Detection threshold from $100 to $5 (**L1**).
2. **Before Your Next 50k Campaign (30 min — AWS + CloudFormation + DNS):**
   - Create IAM admin user(s) in `career141-admins` with MFA and stop using `root` day-to-day (**H2**).
   - Add SQS DLQ + extended retry policy to SNS `ses-events` subscription (**H4**).
   - Add CloudFormation-managed CloudWatch Alarms in `ap-south-1` for Bounce Rate (>3%), Complaint Rate (>0.08%), and SNS delivery failures (**H5**).
   - Update `_dmarc` `rua` on `career141.com` & `premiumroles.com` away from Brevo (**M1**), and add `include:amazonses.com` to `premiumroles.com` root SPF (**M2**).
   - Update `.env.example` default `AWS_REGION` to `ap-south-1` (**M5**) and confirm `/opt/brevo/.env` on the VPS (**L3**).
3. **Ongoing Hygiene:**
   - Warm up gradually on your new `ap-south-1` account (2k → 5k → 10k → 20k/day rather than 50k on Day 1, since `ap-south-1` only has 21 emails sent so far).
   - Keep `Talent Pulse – Sales & Marketing` (#240012, 94.1 KB) under 102 KB after click-tracking injection so Gmail never clips the unsubscribe link.
   - Rotate `brevo-sender` access key every 90–180 days.
