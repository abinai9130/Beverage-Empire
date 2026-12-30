# Operations: Monitoring, Backups & Live Razorpay Setup

## 1. Scheduled health checks
- **GitHub Actions Health Monitor:** [`.github/workflows/health-monitor.yml`](../.github/workflows/health-monitor.yml) checks both:
  - Cloud Run API: `GET /api/health` and `GET /api/config` (`https://beverage-empire-1077813548759.asia-east1.run.app`)
  - GitHub Pages storefront: `https://abinai9130.github.io/Beverage-Empire/`
- Runs daily at **06:00 UTC (11:30 AM IST)** and on demand via `workflow_dispatch`. Delivery of failure alerts depends on GitHub notification settings.
- Verified scheduled runs: [`52541022871`](https://github.com/abinai9130/Beverage-Empire/actions/runs/52541022871) (Dec 29, 2026) and [`52760701910`](https://github.com/abinai9130/Beverage-Empire/actions/runs/52760701910) (Dec 30, 2026) — both `success`.

To verify the schedule, open **Actions**, select the health monitor and check the latest scheduled run. If it failed, inspect the failed step to identify the affected service. After recovery, rerun the workflow and confirm both services pass. A daily check can miss shorter outages.

## 2. Cloud Monitoring Alerts (Requires Upgraded GCP Billing)
When project `primordial-airship-34flp` is upgraded off Starter Tier, enable Cloud Monitoring and add:
- **Uptime check** on `/api/health` every 5 minutes with email alert.
- **Error-rate alert** for Cloud Run HTTP `5xx` responses (> 2% over 5 min).
- **Latency alert** for p95 request latency > 2 s.

## 3. Firestore Backups

**Current verified state (2026-12-29):**
- Database: `projects/primordial-airship-34flp/databases/beverage-empire-db` (`asia-east1`, `freeTier: true`)
- Managed backup schedules: **Not accessible / not active** (`gcloud firestore backups schedules list` returned `PERMISSION_DENIED` on Starter Tier token)
- Point-in-Time Recovery (PITR): **`POINT_IN_TIME_RECOVERY_DISABLED`**
- Delete protection: **`DELETE_PROTECTION_DISABLED`**
- GCS backup bucket: **None created** (only the internal Cloud Run source bucket `gs://run-sources-1077813548759-ift-asia-east1/` exists)

Once billing is upgraded on `primordial-airship-34flp`, enable PITR, delete protection, and run a daily backup schedule or export to a dedicated GCS bucket:
```sh
gcloud firestore backups schedules create \
  --database=beverage-empire-db \
  --project=primordial-airship-34flp \
  --recurrence=daily \
  --retention=14d

gcloud firestore export gs://<backup-bucket>/beverage-empire-$(date +%Y%m%d) \
  --database=beverage-empire-db \
  --project=primordial-airship-34flp
```
Recommended: daily export with a 30-day retention lifecycle rule, plus periodic restore testing into a staging database.

### Restore drill

1. Record the source database, backup timestamp and expected recovery point.
2. Restore to a separate test database with restricted access. Keep production traffic on the original database.
3. Compare sample order totals, inventory and reward balances against records from the backup period. Keep personal data out of the drill report.
4. Record elapsed recovery time and discrepancies. Follow the retention policy for the restored copy.

## 4. Enabling Deployed Razorpay Test Mode on Cloud Run
The current Cloud Run project is on **Starter Tier**, where Secret Manager is disabled, so the deployed backend runs safely in `sandbox` payment mode (`razorpayKeyId: null`). Never store Razorpay secrets in plaintext environment variables.

Once billing/Secret Manager is enabled on `primordial-airship-34flp`:
1. Rotate `RAZORPAY_KEY_SECRET` in the Razorpay Dashboard.
2. Create secrets in Secret Manager: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`.
3. Configure the Razorpay webhook URL:
   `https://beverage-empire-dxla7iqyya-de.a.run.app/api/webhooks/razorpay`
4. Redeploy Cloud Run with `--set-secrets` referencing those secrets, then run one live Test Mode checkout and refund check.

## 5. Fast Rollback
```sh
gcloud run revisions list --service=beverage-empire --region=asia-east1 --project=primordial-airship-34flp
gcloud run services update-traffic beverage-empire --to-revisions=<PREVIOUS_REV>=100 --region=asia-east1 --project=primordial-airship-34flp
```
