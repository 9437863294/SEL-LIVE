# Server Monitoring

How the servers of SEL Live and the app on them are doing, at `/server-monitoring`, read from Google
Cloud and from the app itself. It reads and never changes anything in Google Cloud.

| Group | Screens |
| --- | --- |
| Overview | Dashboard, with a full-screen wall display at `/server-monitoring/noc` |
| Servers | Infrastructure, Load & Peak Times, Network, Database Usage, Uptime & SLA |
| Application | Pages & APIs, Page Speed, Module Analytics, User Sessions, External Integrations |
| Investigate | Errors, Logs, Traces |
| Operations | Alerts, Incidents, Scheduled Jobs, Deployments, Security & Audit |
| Cost & Planning | Cloud Billing, System Insights, Capacity Planning, Reports |
| Administration | Settings |

**Contents:** [1 Setting it up](#1-setting-it-up) · [2 After the deployment](#2-after-the-deployment) ·
[3 Taking it back](#3-taking-it-back) · [4 How it is built](#4-how-it-is-built) ·
[5 What is stored](#5-what-is-stored) · [6 Who may do what](#6-who-may-do-what) ·
[7 Reading the figures](#7-reading-the-figures) · [8 Where each figure comes from](#8-where-each-figure-comes-from) ·
[9 Cost](#9-cost) · [10 Limits](#10-limits) · [11 When something is wrong](#11-when-something-is-wrong) ·
[12 Tests](#12-tests)

---

## 1. Setting it up

Nothing below has been done by the code. An administrator of the Google Cloud project does it, **in this
order**. Until then every screen says "Not connected to Google Cloud". Server Monitoring › Settings ›
**Go through the steps** shows how far it has come.

The commands are for Bash (Cloud Shell will do). They use:

```bash
PROJECT=module-hub-uc7tw
RUNTIME=firebase-app-hosting-compute@$PROJECT.iam.gserviceaccount.com
```

### Step A. Inspect only (changes nothing)

```bash
# The account the app really runs as. If it is not $RUNTIME, set RUNTIME to it.
gcloud run services list --project $PROJECT --format="table(metadata.name,spec.template.spec.serviceAccountName)"

# Which of the APIs are on already.
gcloud services list --enabled --project $PROJECT --filter="config.name:(monitoring.googleapis.com run.googleapis.com logging.googleapis.com cloudtrace.googleapis.com cloudscheduler.googleapis.com cloudbuild.googleapis.com firebaseapphosting.googleapis.com firestore.googleapis.com bigquery.googleapis.com)"

# The roles the account has now.
gcloud projects get-iam-policy $PROJECT --flatten="bindings[].members" --filter="bindings.members:$RUNTIME" --format="table(bindings.role)"

# Whether requests are logged, and for how long the log is kept.
gcloud logging read 'logName:"run.googleapis.com%2Frequests"' --project $PROJECT --limit 1 --freshness 1h
gcloud logging buckets list --project $PROJECT --location global

# The scheduler jobs, the secret, the backups and the uptime checks there are.
gcloud scheduler jobs list --location asia-south1 --project $PROJECT
gcloud secrets describe cron-secret --project $PROJECT
gcloud firestore backups schedules list --database='(default)' --project $PROJECT
gcloud monitoring uptime list-configs --project $PROJECT
```

### Step B. Enable APIs

```bash
gcloud services enable monitoring.googleapis.com run.googleapis.com logging.googleapis.com cloudtrace.googleapis.com --project $PROJECT
gcloud services enable cloudscheduler.googleapis.com cloudbuild.googleapis.com firebaseapphosting.googleapis.com firestore.googleapis.com --project $PROJECT
# Only for Cloud Billing:
gcloud services enable bigquery.googleapis.com --project $PROJECT
```

### Step C. Modify IAM

All of these only read. No key file is made: the app uses the identity it runs with. Never give the
account Owner or Editor for this.

```bash
give() { gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$RUNTIME" --role "$1" --condition=None; }

# The module does not work without the first two.
give roles/monitoring.viewer            # figures of servers and database
give roles/run.viewer                   # limits, versions, traffic
give roles/logging.viewer               # Pages & APIs, Errors, Logs, Scheduled Jobs, Security & Audit
give roles/cloudtrace.user              # Google's part of a trace
give roles/cloudscheduler.viewer        # Scheduled Jobs: schedule, last and next run
give roles/firebaseapphosting.viewer    # Deployments: commit and message
give roles/cloudbuild.builds.viewer     # Deployments: how long a build took, failed builds
give roles/datastore.backupsViewer      # Database Usage: the newest backup
give roles/datastore.backupSchedulesViewer
```

Logs Viewer lets the app read the project's whole log, so give `Logs › View` in SEL Live with care:
entries are redacted, but they are still the log. A role left out only leaves its part empty, with the
reason on the screen.

### Step D. The scheduler secret

The six jobs are refused unless the app has `CRON_SECRET`. If the app does not have it yet:

1. Create the secret, unless step A showed it. If a value was ever written into a file or a message, do
   not use it again: make a new one.

   ```bash
   openssl rand -hex 32 | tr -d '\n' | gcloud secrets create cron-secret --project $PROJECT --data-file=- --replication-policy=automatic
   ```

2. Let the app read it:

   ```bash
   gcloud secrets add-iam-policy-binding cron-secret --project $PROJECT --member "serviceAccount:$RUNTIME" --role roles/secretmanager.secretAccessor
   ```

3. In `apphosting.yaml`, uncomment the four lines at the end of the file, which name the secret. The
   **value never goes into the file**: it is in git, and a `NAME=value` line is not YAML and fails the
   build. A reference to a secret that does not exist fails the deployment too, so do this after 1 and 2.

   ```yaml
     - variable: CRON_SECRET
       secret: cron-secret
       availability:
         - RUNTIME
   ```

**Everybody who calls a scheduled address must then send the same value.** Seven addresses of other
modules let anybody in while the secret is not set, and ask for it from that deployment on. Besides
Cloud Scheduler, three GitHub workflows call them (`greythr-sync.yml`, `recurring-payments-automation.yml`,
`reporting-copy.yml`) and send the repository secret `CRON_SECRET`: set it to the same value in GitHub ›
Settings › Secrets and variables › Actions **before** the deployment.

### Step E. Publish database configuration

Fourteen `serverMonitoring…` names were added to `serverOnly()` in `firestore.rules`. They keep browsers
away from these collections; until they are published, any signed-in person could read them. **Do not
publish the repository's rules file whole**: it is not the same as the live one. Open the live rules in
the Firebase console, add these names to the list in `serverOnly()`, and publish:

```
'serverMonitoringAlerts', 'serverMonitoringCopies', 'serverMonitoringIncidents',
'serverMonitoringPreferences', 'serverMonitoringSecurity',
'serverMonitoringAppDaily', 'serverMonitoringAppHourly', 'serverMonitoringCheckpoints',
'serverMonitoringDaily', 'serverMonitoringErrors', 'serverMonitoringHourly',
'serverMonitoringResources', 'serverMonitoringSearches', 'serverMonitoringSettings'
```

Do this before the first collection. **No Firestore index is needed** beyond the automatic ones.

### Step F. Deploy

Deploy the app in the usual way. The new files add no package. A build of App Hosting is the first real
proof of a production build: watch it to the end.

Then, in SEL Live › Settings › Access Management, give the people concerned `Server Monitoring · View
Module` and the screens they need ([section 6](#6-who-may-do-what)). Nobody has access before this. Open
Server Monitoring › Settings and press **Check now**: each line says what is ready, and what to do about
what is not.

### Step G. Create scheduler jobs

Last, once the check shows Cloud Monitoring as ready.

```bash
SECRET=$(gcloud secrets versions access latest --secret cron-secret --project $PROJECT)
job() {
  gcloud scheduler jobs create http "server-monitoring-$1" --project $PROJECT --location asia-south1 \
    --schedule "$3" --time-zone Asia/Kolkata --uri "https://seltech.store/api/server-monitoring/cron/$2" \
    --http-method GET --headers "Authorization=Bearer $SECRET" --attempt-deadline 600s --max-retry-attempts 3 --min-backoff 30s
}
job hourly    hourly-summary "10 * * * *"
job daily     daily-summary  "40 0 * * *"
job resources resource-sync  "25 */6 * * *"
job cleanup   cleanup        "30 2 * * *"
job alerts    alerts         "*/5 * * * *"
job reports   daily-report   "0 7 * * *"
```

The same six are in `scripts/setup-cloud-scheduler.sh`, which creates or updates the jobs of **every**
module. Use it only if that is what you want.

### Step H. The first collection

To collect at once instead of waiting for ten past the hour:

```bash
gcloud scheduler jobs run server-monitoring-hourly    --location asia-south1 --project $PROJECT
gcloud scheduler jobs run server-monitoring-resources --location asia-south1 --project $PROJECT
```

The first hourly run also goes back through what Google still holds: about six weeks of server metrics
and thirty days of the log. The log is read slowly on purpose, so that others can use it too, and may take
a day or more of hourly runs. The screens say so while it lasts. Nothing has to be repeated by hand: a
run that breaks off is taken up by the next.

These cannot be collected backwards and begin with the deployment: page speed, failed sign-ins, calls to
outside services, database calls and collections, request timelines. Sessions begin with the first hourly
run, security events a day before it, cost with the day the export was switched on.

### Step I. Watch the site from outside, without SEL Live

An app that is down cannot report itself. Google can, and sends the email on its own. This is also what
Uptime & SLA is measured from.

1. Google Cloud console › **Monitoring › Uptime checks › Create uptime check**.
2. Protocol HTTPS, resource type URL, hostname `seltech.store`, path `/login`, check every 5 minutes or
   more often.
3. Leave the regions as they are, so that the site is asked from several places.
4. Under *Alert & notification* keep "Create an alert" on, let it last 5 minutes, and add an **email**
   notification channel for at least two people who read email outside SEL Live.
5. Press **Test**, then **Create**.

The check alone can also be made with a command. The alert and its email channel still need steps 4
and 5 in the console:

```bash
gcloud monitoring uptime create "SEL Live sign-in page" --project $PROJECT \
  --resource-type=uptime-url --resource-labels=host=seltech.store,project_id=$PROJECT --protocol=https --path=/login
```

Compare the options with `gcloud monitoring uptime create --help` first: only the resource options were
confirmed in Google's reference. The check is found by the next hourly collection.

### Step J. Cloud Billing (optional)

1. Google Cloud console › **Billing › Billing export › BigQuery export › Standard usage cost** › Edit
   settings. Choose the project and a dataset, and save. This needs Billing Account Administrator. Google
   fills the table from that day on, within a few hours, and not for the months before.
2. Let the app ask BigQuery and read that dataset only:

   ```bash
   DATASET=billing    # the dataset chosen above
   gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$RUNTIME" --role roles/bigquery.jobUser --condition=None
   bq query --project_id=$PROJECT --use_legacy_sql=false "GRANT \`roles/bigquery.dataViewer\` ON SCHEMA \`$PROJECT\`.$DATASET TO \"serviceAccount:$RUNTIME\""
   bq ls $PROJECT:$DATASET    # shows the name of the table
   ```

3. In Settings › **Cost and service levels** enter the table as
   `project.dataset.gcp_billing_export_v1_XXXXXX_XXXXXX_XXXXXX`, and the monthly budget. It is read with
   the next daily collection.

The table is read once a day. The query names the days it needs, and Google refuses it before it costs
anything if it would read more than the gigabytes set.

### Step K. Alerts and reports

1. Alerts › **Rules and channels**: choose who is told, look through the rules, and add Microsoft Teams,
   Slack or another webhook if wanted. Nobody is told of anything before this.
2. Settings › **Scheduled reports**: choose reports and receivers.

### Environment variables

| Variable | Needed for | Where |
| --- | --- | --- |
| `CRON_SECRET` | the six jobs | Secret Manager, named in `apphosting.yaml` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME` | emails of alerts and reports; the app has them already for its other emails | `apphosting.yaml` |
| `APP_BASE_URL` | links in emails; `https://seltech.store` without it | `apphosting.yaml` |
| `K_SERVICE`, `K_REVISION`, `GOOGLE_CLOUD_PROJECT` | which service and version this is | set by Google Cloud |

## 2. After the deployment

Go through this once the first hourly run is over.

1. Settings › **Check now**: every line but the optional ones says Ready.
2. Settings › Collection: the newest runs say Complete.
3. Dashboard: "Live", and figures of the last 15 minutes. Compare Requests with Cloud Run › Metrics in
   the Google console for the same hour.
4. Scheduled Jobs: the list is complete, and nothing you know to be running is shown as missed.
5. Deployments: the newest version is Live, with the right commit.
6. Alerts: "Last looked at" is less than ten minutes old. To see a message arrive, set the threshold of
   one rule low for a few minutes, and put it back.
7. Sign in as somebody without any Server Monitoring permission: the card is missing, and
   `/server-monitoring` is refused.
8. The next morning: Cloud Billing shows the days up to yesterday, and the scheduled report has arrived.

## 3. Taking it back

Nothing else in SEL Live depends on the module, so each step can be taken alone:

1. **Stop collecting and alerting:** `gcloud scheduler jobs pause server-monitoring-hourly --location asia-south1 --project $PROJECT`,
   and the same for the other five.
2. **Stop measuring in the app:** set both shares in Settings › Application to 0. To take the tracker out
   altogether, delete `src/instrumentation.ts` and the `BrowserTelemetry` line in `src/app/layout.tsx`, and
   deploy.
3. **Close the screens:** take the permissions away in Access Management.
4. **Go back to the version before:** Firebase console › App Hosting › Rollouts. The collections stay
   where they are and harm nothing.
5. **Take the roles away:** the commands of step C with `remove-iam-policy-binding`. First make sure that
   nothing else of the app uses them.

Leave `CRON_SECRET` and the names in `serverOnly()` in place: both protect more than this module.

## 4. How it is built

```mermaid
flowchart LR
  subgraph Google Cloud
    M[Cloud Monitoring] & L[Cloud Logging] & R[Cloud Run, App Hosting, Cloud Build] & S[Cloud Scheduler] & B[BigQuery billing export] & T[Cloud Trace]
  end
  W[Browsers: page speed] --> A
  A[SEL Live server, tracker] -->|one-line JSON| L
  S -->|six jobs, CRON_SECRET| J[/cron/job/]
  M & L & R & S & B --> J
  J --> F[(Firestore: 14 collections)]
  F --> P[/api/server-monitoring/section/]
  M & L & T -->|last hours, log searches, traces| P
  P -->|right checked for every request| U[Screens]
  J -->|alerts, reports| N[App, email, Teams, Slack, webhook]
```

| Part | Where |
| --- | --- |
| Screens | `src/components/server-monitoring`, thin pages in `src/app/(protected)/server-monitoring` |
| Rules without I/O (time, sums, percentiles, peaks, health, settings, rights) | `src/lib/server-monitoring` |
| The app itself: routes, modules, redaction, totals, log searches | `src/lib/server-monitoring/app` |
| Alerts, incidents, cost, uptime, capacity, insights, reports: the rules | `src/lib/server-monitoring/ops` |
| Server (Google, storage, jobs, answers) | `src/lib/server-monitoring/server` |
| API of the screens; `routes.ts` lists every request with the right it needs | `src/app/api/server-monitoring/[section]/route.ts` |
| Scheduled jobs | `src/app/api/server-monitoring/cron/[job]/route.ts` |
| Tracker in the server | `src/instrumentation.ts`, `src/lib/server-monitoring/server/instrument.ts` |
| Page speed in browsers | `src/components/telemetry`, received by `src/app/api/server-monitoring/vitals` |

**Pages:** `/server-monitoring` and below it `infrastructure`, `peak-load`, `network`, `database`, `uptime`,
`performance`, `page-speed`, `modules`, `sessions`, `integrations`, `errors`, `logs`, `traces`, `alerts`,
`alerts/rules`, `incidents`, `incidents/print`, `jobs`, `deployments`, `security`, `billing`, `insights`,
`capacity`, `reports`, `reports/print`, `noc`, `settings`. A detail opens on the same page with its ID in
the address (`?incident=…`), so a copied link opens the same view.

A screen joins two sources. Past hours come from Firestore. The last hours come straight from Google,
are kept in memory for a minute, and are about four minutes behind. Schedules, deployments, backups, cost
and security events are read by the jobs and kept as copies, so opening those screens asks Google nothing.

### Metrics

Each name was checked in Google's reference. Add none from memory; they are listed in `metrics.ts`.

| Metric | Used for |
| --- | --- |
| `run.googleapis.com/request_count` | requests, by class of answer |
| `run.googleapis.com/request_latencies` | response time |
| `run.googleapis.com/container/cpu/utilizations`, `…/memory/utilizations` | CPU, memory |
| `run.googleapis.com/container/instance_count`, `…/max_request_concurrencies`, `…/startup_latencies` | instances, requests at once, cold starts |
| `run.googleapis.com/container/billable_instance_time`, `…/cpu/allocation_time`, `…/memory/allocation_time` | what is billed |
| `run.googleapis.com/container/network/sent_bytes_count`, `…/received_bytes_count` | network |
| `firestore.googleapis.com/document/read_ops_count`, `…/write_ops_count`, `…/delete_ops_count` | reads, writes, deletes |
| `firestore.googleapis.com/api/request_count`, `firestore.googleapis.com/network/active_connections` | answers by code, connections |
| `monitoring.googleapis.com/uptime_check/check_passed` | availability |

The size of the database and the number of snapshot listeners are not shown: no metric for them could be
confirmed.

### Where the figures about the app come from

- **Requests** (Pages & APIs, Module Analytics, Scheduled Jobs): Cloud Run's own log of every request. An
  address becomes the route that answers it, so `/expenses/12345?x=1` is `/expenses/[id]`; what no route
  answers is one line, "(no such page)".
- **Page speed and visits**: browsers send the addresses opened and five measures when a tab is left and
  every five minutes. No text, no input, no query of an address. The receiving address is open without
  sign-in, so it checks every field, takes at most 8 KB, and limits each caller.
- **Outside services, database calls, collections, timelines**: the tracker listens to what Node announces
  about outgoing calls, and counts the documents the Firestore library hands to the app. It reads host,
  collection, status and time, never a header, address, key, body or document. It runs only on Cloud Run
  and changes no module.
- **Errors**: errors nobody caught, errors modules wrote to the log with `console.error`, requests that
  failed without a reason in the log, and errors of Google Cloud itself.
- **Sessions**: the app's own `userSessions`, counted after each hour ends.
- **Security events**: Google Cloud's Admin Activity audit log, and what is done in this module: exports,
  looks at names, changes of settings, rules and incidents.

What the app writes for this is single lines of JSON in its own log, marked `selMonitoring`. Nothing is
written to the database for a request, a page or a measure.

There is no middleware in SEL Live, so there is no time of it to show. OpenTelemetry is not used: it
would add packages to a build that is already short of memory, and the tracker gives the same timelines.
No task or ticket module of SEL Live was suited to take incidents over, so they are not linked to one.

### How the log is asked

Browsers never send a query. A search is a set of fields; the server checks each, builds the filter
itself, and always adds the project, the service and a stretch of at most seven days. Answers are
redacted before they leave the server. The collection reads the log in pages of 1,000, with a pause in
between, and asks for at most half of the 60 questions a minute Google allows a project.

### Scheduled jobs

Times are India time. Every job may be run again safely, and only one collection runs at a time.

| Job | When | What it does |
| --- | --- | --- |
| `hourly-summary` | 10 minutes past every hour | Counts sessions of the hour just ended; collects the hours since the last run, of servers, of the app and of the audit log, and some before them again for late figures; then goes back through older days; reads versions and builds |
| `daily-summary` | 00:40 | Collects yesterday once more, works the day out again, and reads the bill |
| `resource-sync` | every 6 hours, at :25 | Reads the configuration and revisions of each service, the schedules, builds and backups. The alerts read the schedules every 5 minutes |
| `cleanup` | 02:30 | Removes what is older than Settings says |
| `alerts` | every 5 minutes | Looks at the rules, opens and clears alerts, sends what is waiting |
| `daily-report` | 07:00 | Sends the reports due that day, and for two days more a weekly or monthly one that could not go out |

Every address under `cron/` refuses a call without the secret, also when `CRON_SECRET` is not set. A
development server refuses to run them, because it is usually connected to the production database.
**Never call these addresses from a local server.**

`npm run server-monitoring:jobs` writes the list of jobs and of unprotected addresses again after
`scripts/setup-cloud-scheduler.sh` or a scheduled route has changed. A test fails when that was forgotten.

### Alerts

An alert opens when its figure was over the threshold for the whole time set, with enough samples. It
stays one alert however long it lasts, and clears by itself when the figure was at least a tenth below the
threshold for the time set. Figures that cannot be read neither open nor clear anything. When its subject
is gone, because a job was paused, a limit taken away or a service deleted, it is closed and says why; a
service counts as gone after a day without figures.

Each person and channel is told once when it opens, once if nobody acknowledged it in time, and once when
it is over; what cannot be sent is tried up to five times, after 1, 5, 15 and 60 minutes. Whoever may not
open Alerts any more is not told. In a maintenance window, and when the same alert comes back within the
pause set, nobody is told until that time is over; if it is still there then, they are. A message can
arrive twice only if the server stops between sending it and writing that down.

A job is missed from the first run it did not make. Messages never hold amounts of money: those are only on
the alert itself, for who may see Cloud Billing. With more than one Google Cloud project, each is watched,
and the alert says which it is about.

A webhook address must begin with `https://`, may not lead into the company's or Google's internal
network, and is never shown again after it was added.

## 5. What is stored

| Collection | Document | Holds | Kept |
| --- | --- | --- | --- |
| `serverMonitoringHourly` | one per resource and hour | twelve five-minute slots | 100 days* |
| `serverMonitoringDaily` | one per resource and India-time day | the day, its hours and its slots | 800 days* |
| `serverMonitoringAppHourly` | one per service, part and hour | totals of requests, page speed, use, outside services, collections, jobs, errors; sessions | 100 days* |
| `serverMonitoringAppDaily` | the same per India-time day | the day, worked out from its hours | 800 days* |
| `serverMonitoringErrors` | one per kind of error | what it looks like, how often, status, assignee, notes | 180 days after it was last seen* |
| `serverMonitoringAlerts` | one per alert | figures, owner, who was told and how it went | as long as daily figures, after it cleared |
| `serverMonitoringIncidents` | one per incident | the whole story | not removed |
| `serverMonitoringSecurity` | one per event | what, where, who, and what came of it | 400 days |
| `serverMonitoringCopies` | one per kind and project, one per month of cost, one per report sent | what Google was asked for | not removed |
| `serverMonitoringCheckpoints` | one per project, and the leases | how far collection has got, the last runs | not removed |
| `serverMonitoringResources` | one per service, database or uptime check | what it is and how it is configured | not removed |
| `serverMonitoringSettings` | the settings, and the webhook addresses apart from them | what is set | not removed |
| `serverMonitoringSearches`, `serverMonitoringPreferences` | one per person | saved log searches; their Dashboard | not removed |

\* Changed in Settings › Refresh and history.

Figures are totals: no request, address, person or log line is stored for them. People are counted by
marks that several persons can share, so a number can be told from them and a name cannot. An error keeps
its text and code lines without secrets, email addresses, phone numbers or IP addresses. Names are stored
only where somebody is responsible: owners, assignees, receivers, who wrote a note, and who did what a
security event tells of. Document names follow from what they describe, so collecting an hour twice writes
the same document. Times are stored in UTC and shown in India time. The collections are left out of the
MongoDB reporting copy.

**Sampling.** Every request is counted, from the log. Browsers report page speed for the share of sessions
set, 100% unless changed. A timeline is kept for every slow or failed request and for 2% of the others,
unless changed.

## 6. Who may do what

| Permission | Opens |
| --- | --- |
| `Server Monitoring · View Module` | the card on the home page |
| `Dashboard · View` | Dashboard and the wall display. Alerts, incidents, spending and deployments on it still need their own permission |
| `Infrastructure`, `Load & Peak Times`, `Network`, `Database Usage`, `Uptime & SLA` `· View` | the screen of that name |
| `Pages & APIs`, `Page Speed`, `Module Analytics`, `User Sessions`, `External Integrations` `· View` | the screen of that name |
| `Errors · View` / `Manage` | Errors, also inside other screens / their status, assignee and notes |
| `Logs · View` / `Export` | Logs, also inside a trace / CSV and JSON of up to 1,000 entries |
| `Traces · View` | Traces |
| `Alerts · View` / `Acknowledge` / `Manage` | Alerts / taking them on and giving them to somebody / rules, receivers, channels, maintenance |
| `Incidents · View` / `Manage` | Incidents and their print / opening, changing and resolving them |
| `Scheduled Jobs`, `Deployments`, `Security & Audit` `· View` | the screen of that name; Security & Audit includes marking events as reviewed |
| `Cloud Billing · View` | Cloud Billing, and amounts on every other screen |
| `System Insights`, `Capacity Planning` `· View` | the screen of that name |
| `Reports · View` / `Export` | Reports, with the parts whose own screens the person may open / print, Excel, CSV, and receiving them by email |
| `View Sensitive` | IP addresses, user IDs and names, after pressing the button for them |
| `Settings · View` / `Manage` | Settings, read-only, and the checks / changing them |

The server checks the permission on every request. Refused requests get no figures at all. Every look at
names, every export and every change is in the audit trail of Application Update Status, and on Security &
Audit.

**Suggested groups**, to be made as roles in Access Management:

| Group | Permissions |
| --- | --- |
| IT Administrators | all |
| IT Operations | every View but Cloud Billing; Errors · Manage, Alerts · Acknowledge, Incidents · Manage |
| Infrastructure Viewers | Dashboard, Infrastructure, Load & Peak Times, Network, Database Usage, Uptime & SLA |
| Security Auditors | Security & Audit, Logs · View, Scheduled Jobs, Deployments, View Sensitive |
| Finance Cost Viewers | Cloud Billing, Capacity Planning, Reports · View and Export |
| Management Report Viewers | Dashboard, Uptime & SLA, Cloud Billing, Reports · View and Export |

## 7. Reading the figures

- **No data is not zero.** "No data" means nothing was measured. 0 means it was measured and there was none.
- **P95 and P99 are estimates.** Google gives response times in buckets, so a percentile is right only to
  the width of its bucket. Percentiles of a longer period come from the added buckets, never from an
  average of percentiles.
- **CPU and memory** are what the containers used of what they were given, at the 95th percentile.
- **Against the period before** appears only when all of that period was measured.
- **System health** judges the last 15 minutes against the levels in Settings. Response time and errors
  are judged only with enough requests, 50 unless changed.
- **Busiest hour, business hours and recurring peaks** use whole hours only.
- **Spikes** on Network and Database Usage are whole hours with at least three times the usual. Usual is
  the middle of the same hour on the 14 days before, so at least five days of history are needed.
- **What people wait for** on Pages & APIs is pages, in-app navigation and API requests. Files, health
  checks and background work are one choice away.
- **Page speed** is at the 75th percentile, as Google judges pages. Look at the samples first: under 20
  say little.
- **People** are estimates, usually right to a few per cent.
- **An outside service** is degraded from the critical level of server errors in Settings and failing
  from half of its calls, judged on ten calls or more. "Not found" is an answer, not a failure.
- **Collections** on Database Usage are an estimate of the app's own tracker. They hold what the server
  read, not what browsers and phones read directly. Google's figures above them hold both.
- **Scheduled Jobs:** a job is missed when its last start is older than its schedule says. It has failed
  when it was answered with an error. A job that answers "fine" with a problem in its text counts as fine.
- **Before and after a deployment** compares the same length of time on either side, up to a day, without
  the hour of the change. Under a day, morning may stand against night; the alert therefore also asks
  whether the same hours of the day before were better. Other things happen at the same time: it does not
  show the cause.
- **Uptime** counts checks from outside. An outage is a stretch with more than half of them failing. That
  requests were answered never counts as uptime.
- **Cost** is what Google reported, credits taken off. Google adds to a day for up to two days. "Month end,
  estimated" is a guess of this module from the last seven whole days.
- **System Insights** follow fixed rules. "Measured" is a fact; "Possible explanation" has to be looked
  into. Nothing is sent to an AI service.
- **Capacity Planning** gives a range from the busiest minutes seen, with its assumptions beside it. Only a
  load test shows what really happens.
- **Together is not because.** Errors beside a service or a deployment happened at the same time; that
  does not show that one caused the other.

## 8. Where each figure comes from

| Screen | Source | Reaches back to | How fresh |
| --- | --- | --- | --- |
| Infrastructure, Load, Network, Database Usage (Google's part) | Cloud Monitoring | about six weeks before the first collection | about 4 minutes |
| Uptime & SLA | uptime checks | when the check was made, at most six weeks | about 4 minutes |
| Pages & APIs, Module Analytics, Scheduled Jobs (runs) | request log | up to 30 days before the first collection | minutes; whole after the hour |
| Page Speed, External Integrations, collections, timelines | the app itself | the first deployment with this module | about 5 minutes |
| User Sessions | SEL Live's sessions | the first hourly run | whole after the hour |
| Errors | log | up to 30 days before the first collection | minutes; whole after the hour |
| Scheduled Jobs (schedule) | Cloud Scheduler | what Google lists now | 5 minutes, with the alerts running |
| Deployments | Cloud Run, App Hosting, Cloud Build | what Google lists now | an hour |
| Backups | Firestore | what Google lists now | up to 6 hours |
| Security & Audit | audit log | a day before the first collection | up to an hour |
| Cloud Billing | billing export | the day the export was switched on | a day; Google reports with a delay |
| Alerts | all of the above | the first run | 5 minutes |

## 9. Cost

Estimated extra cost a month, with the prices Google listed in December 2026 and a guess of 1.5 million
requests a month. The real figure is on Cloud Billing, under "Monitoring itself, at most".

| Item | Low | Expected | High |
| --- | --- | --- | --- |
| Cloud Monitoring reads | $0 | $0 | $1.50 |
| Log lines of the tracker | $0 | $0 | $10.00 |
| Cloud Trace | $0 | $0 | $1.00 |
| BigQuery | $0 | $0 | $0.50 |
| Firestore | $0.05 | $0.30 | $3.00 |
| Cloud Scheduler, 6 jobs | $0.60 | $0.60 | $0.60 |
| Cloud Run for jobs and screens | $0.30 | $1.50 | $8.00 |
| **Total** | **about $1** | **about $2.40** | **about $25** |

The low figures rest on Google's free allowances for logs, metrics and BigQuery. If the project uses them
up already, the log lines cost $0.50 a GiB.

## 10. Limits

- **It lives in the app it watches.** When SEL Live is down, no alert comes from here. That is what step I
  is for.
- Google keeps server metrics for about six weeks and logs for thirty days unless the project says
  otherwise. Anything older than that when collection starts is lost.
- Server figures have no address in them, so what browsers read from Firestore directly is not in Module
  Analytics or External Integrations; Database Usage counts all of it.
- An hour with more than 25,000 requests is counted up to there, and so is the hour still running from
  5,000 on. The screens say so.
- Google Cloud answers 60 log questions a minute for the whole project. Collection uses at most half.
- One period covers 92 days at most.
- At most five Google Cloud projects are watched. Another project must give the same account the same
  roles. The billing export is asked for once, from the first project.
- The lists show the newest 300 alerts, 500 incidents and 300 security events of the period.
- Google's log does not always say what a permission change added. Then only access for everybody counts as
  critical, and not on Cloud Run, where a website is open to everybody.
- Denied reads in browsers are in Google's count of answers only; which page asked is not known.
- Reading metrics is billed by Google by the number of time series returned. Fewer people with Auto
  refresh on, or a longer interval in Settings, means less of it.

## 11. When something is wrong

| What you see | Why, and what to do |
| --- | --- |
| "Not connected to Google Cloud" | Steps B and C are missing, or this is a development server. Press Check now in Settings. |
| "Google Cloud unavailable" or "could not be read" | Google refused or did not answer; the reason is shown. Stored hours stay visible. |
| "No hourly collection was complete since…" | No complete run for two and a half hours. Look at `server-monitoring-hourly` in Cloud Scheduler: 401 means the secret differs from the app's. |
| "The last collection was not complete" | The next run fetches what is missing. If it stays, the reason is in Settings › Collection. |
| Less than 100% complete | Some hours have no figures yet. Collection may still be going back, or was stopped for longer than Google keeps metrics. |
| A service has no CPU, memory or limits | `roles/run.viewer` is missing. Metrics alone do not show the configuration. |
| Pages & APIs is empty but Infrastructure is not | `roles/logging.viewer` is missing, or request logs are excluded in Cloud Logging. Press Check now. |
| Page Speed or External Integrations is empty | They begin with the first deployment, and a share of 0 in Settings turns page speed off. |
| A trace has no timeline | Only slow and failed requests and a sample of the others keep one. |
| Every page is `/[id]` or "(no such page)" | The list of routes was not found beside the server; look for `app-paths-manifest.json` in `.next/server`. |
| Every job is "Not created" | The region in Settings › Cost and service levels is not the one of the jobs. |
| Jobs of other modules answer 401 since a deployment | `CRON_SECRET` is set now, and whoever calls them does not send it: see step D. |
| "Alerts were last looked at … ago", or "No data" for alerts on the Dashboard | `server-monitoring-alerts` is paused or refused. |
| "Its calls were turned away" on an alert | The job sends another secret than the app has: see step D. |
| An alert says "Will be tried again" or "Given up" | The reason stands beside it: a mail account that is not set, a person without an email address, or a webhook that refuses. |
| Cloud Billing says the export has not been read yet | It is read at 00:40. Google needs some hours to fill a new export. |
| Cloud Billing could not be read | The reason is shown. Too much to read: raise the gigabytes in Settings. No access: check the table and the two BigQuery roles of step J. |
| The build fails with "Invalid apphosting.yaml" | A line in `apphosting.yaml` is not YAML, such as `NAME=value`. See step D. |
| The card is missing from the home page | `View Module` is not given, or the published home page groups place it under Other. |

## 12. Tests

```bash
npm run test:server-monitoring        # rules, collection, API, rights, alerts, reports: in memory, about 10 seconds
npm run typecheck:server-monitoring
npx eslint src/lib/server-monitoring src/components/server-monitoring "src/app/(protected)/server-monitoring" src/app/api/server-monitoring
# The rules of the 14 collections, against a local emulator only:
cd tests/firestore-rules && FIRESTORE_EMULATOR_HOST=127.0.0.1:8088 node --test stage2-audit.test.mjs
```

No test talks to Google or to the production database: Google is made up, and the database is in memory.
