# Server Monitoring

How the servers of SEL Live and the app on them are doing, at `/server-monitoring`, read from Google
Cloud and from the app itself.

| Group | Screens |
| --- | --- |
| Servers (Phase 1) | Dashboard, Infrastructure, Load & Peak Times, Network |
| Application (Phase 2) | Pages & APIs, Page Speed, Module Analytics, User Sessions, External Integrations |
| Investigate (Phase 2) | Errors, Logs, Traces |
| Administration | Settings |

Database usage, scheduled jobs, deployments, uptime and SLA, spending, security, alerts, incidents,
insights, capacity and reports are Phase 3 and not built. The Dashboard says "Not set up yet" where one
of them will go.

## Setting it up

Nothing below has been done by the code. An administrator of the Google Cloud project does it, in this
order. Until then every screen says "Not connected to Google Cloud".

The commands are for Bash (Cloud Shell will do). They use:

```bash
PROJECT=module-hub-uc7tw
RUNTIME=firebase-app-hosting-compute@$PROJECT.iam.gserviceaccount.com
```

### 1. Look first (changes nothing)

```bash
# The account the app really runs as. If it is not $RUNTIME, set RUNTIME to it.
gcloud run services list --project $PROJECT --format="table(metadata.name,spec.template.spec.serviceAccountName)"

# Which of the four APIs are on already.
gcloud services list --enabled --project $PROJECT --filter="config.name:(monitoring.googleapis.com run.googleapis.com logging.googleapis.com cloudtrace.googleapis.com)"

# Whether requests are logged, and for how long the log is kept.
gcloud logging read 'logName:"run.googleapis.com%2Frequests"' --project $PROJECT --limit 1 --freshness 1h
gcloud logging buckets list --project $PROJECT --location global

# The scheduler jobs and the secret there are.
gcloud scheduler jobs list --location asia-south1 --project $PROJECT
gcloud secrets describe cron-secret --project $PROJECT
```

### 2. Enable the APIs

```bash
gcloud services enable monitoring.googleapis.com run.googleapis.com logging.googleapis.com cloudtrace.googleapis.com --project $PROJECT
```

### 3. Give the app four reading roles

They only read. Logs Viewer lets the app read the project's whole log, so give `Logs › View` in SEL
Live with care: entries are redacted, but they are still the log. No key file is made: the app uses the identity it runs with.

```bash
gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$RUNTIME" --role roles/monitoring.viewer --condition=None
gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$RUNTIME" --role roles/run.viewer --condition=None
gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$RUNTIME" --role roles/logging.viewer --condition=None
gcloud projects add-iam-policy-binding $PROJECT --member "serviceAccount:$RUNTIME" --role roles/cloudtrace.user --condition=None
```

### 4. The scheduler secret

The four jobs are refused unless the app has `CRON_SECRET`. If the app does not have it yet:

1. Create the secret, unless step 1 showed it:

   ```bash
   openssl rand -hex 32 | tr -d '\n' | gcloud secrets create cron-secret --project $PROJECT --data-file=- --replication-policy=automatic
   ```

2. Let the app read it:

   ```bash
   gcloud secrets add-iam-policy-binding cron-secret --project $PROJECT --member "serviceAccount:$RUNTIME" --role roles/secretmanager.secretAccessor
   ```

3. Add it to `apphosting.yaml` under `env:`. Do this after the secret exists: a reference to a missing
   secret fails the whole deployment.

   ```yaml
   - variable: CRON_SECRET
     secret: cron-secret
     availability:
       - RUNTIME
   ```

Setting `CRON_SECRET` also closes other modules' scheduled routes that are open without it. Any job
that already calls them must send the same secret.

### 5. Firestore rules

The nine `serverMonitoring…` names added to `serverOnly()` in `firestore.rules` keep browsers away from
these collections. **Do not publish the repository's rules file whole**: it is not the same as the live
one. Open the live rules in the Firebase console, add these nine names to the list in `serverOnly()`,
and publish:

```
'serverMonitoringAppDaily', 'serverMonitoringAppHourly', 'serverMonitoringCheckpoints',
'serverMonitoringDaily', 'serverMonitoringErrors', 'serverMonitoringHourly',
'serverMonitoringResources', 'serverMonitoringSearches', 'serverMonitoringSettings'
```

Do this before the first collection. No Firestore index is needed beyond the automatic ones.

### 6. Deploy the app, then check

Deploy in the usual way. Then:

1. In Settings › Access Management, give the people concerned `Server Monitoring · View Module` and the
   screens they need. Nobody has access before this.
2. Open Server Monitoring › Settings and press **Check now**. Each line says what is ready, and what to
   do about what is not.

### 7. Create the scheduler jobs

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
```

The same four jobs are in `scripts/setup-cloud-scheduler.sh`, which creates or updates the jobs of
**every** module. Use it only if that is what you want.

To collect at once instead of waiting for ten past the hour:

```bash
gcloud scheduler jobs run server-monitoring-hourly --location asia-south1 --project $PROJECT
```

The first run also goes back through what Google still holds: about six weeks of server metrics and
thirty days of the log. The log is read slowly on purpose, so that others can use it too, and may take a
day or more of hourly runs. The screens say so while it lasts.

Page speed, failed sign-ins, calls to outside services, database calls and request timelines are
measured by the app itself, so they begin with the first deployment that holds Phase 2. Sessions begin
with the first hourly run: the app keeps only when somebody was last active.

### 8. Uptime (optional)

The Dashboard shows availability only if the project has an uptime check on the site. Make one in Google
Cloud console › Monitoring › Uptime checks. It is found by the next collection.

### Taking it back

Pause or delete the four jobs, and remove the four roles. Nothing else in SEL Live depends on
them. To stop measuring as well, set both shares in Settings › Application to 0; to take the tracker out
altogether, delete `src/instrumentation.ts` and the `BrowserTelemetry` line in `src/app/layout.tsx`.

## How it is built

| Part | Where |
| --- | --- |
| Screens | `src/components/server-monitoring`, thin pages in `src/app/(protected)/server-monitoring` |
| Rules without I/O (time, sums, percentiles, peaks, health, settings, rights) | `src/lib/server-monitoring` |
| Server (Google, storage, jobs, answers) | `src/lib/server-monitoring/server` |
| API of the screens | `src/app/api/server-monitoring/[section]/route.ts` |
| Scheduled jobs | `src/app/api/server-monitoring/cron/[job]/route.ts` |
| The app itself: routes, modules, redaction, totals, log searches | `src/lib/server-monitoring/app` |
| Tracker in the server | `src/instrumentation.ts`, `src/lib/server-monitoring/server/instrument.ts` |
| Page speed in browsers | `src/components/telemetry`, received by `src/app/api/server-monitoring/vitals` |
| Tests | `npm run test:server-monitoring`, `npm run typecheck:server-monitoring` |

The metrics are listed in `metrics.ts`, each checked against Google's reference. Add none from memory.

A screen joins two sources. Past hours come from Firestore. The last hours come straight from Google,
are kept in memory for a minute, and are about four minutes behind.

### Where the figures about the app come from

- **Requests** (Pages & APIs, Module Analytics): Cloud Run's own log of every request. An address
  becomes the route that answers it, so `/expenses/12345?x=1` is `/expenses/[id]`; what no route
  answers is one line, "(no such page)".
- **Page speed and visits**: browsers send the addresses opened and five measures when a tab is left and
  every five minutes. No text, no input, no query of an address. The receiving address is open without
  sign-in, so it checks every field, takes at most 8 KB, and limits each caller.
- **Outside services, database calls, timelines**: the tracker listens to what Node announces about
  outgoing calls. It reads host, status and time, never a header, address, key or body. It runs only on
  Cloud Run and changes no module.
- **Errors**: errors nobody caught, errors modules wrote to the log with `console.error`, requests that
  failed without a reason in the log, and errors of Google Cloud itself.
- **Sessions**: the app's own `userSessions`, counted after each hour ends.

What the app writes for this is single lines of JSON in its own log, marked `selMonitoring`. Nothing is
written to the database for a request, a page or a measure.

There is no middleware in SEL Live, so there is no time of it to show. OpenTelemetry is not used: it
would add packages to a build that is already short of memory, and the tracker gives the same timelines.

### What is stored

| Collection | Document | Holds |
| --- | --- | --- |
| `serverMonitoringHourly` | one per resource and hour | twelve five-minute slots |
| `serverMonitoringDaily` | one per resource and India-time day | the day, its hours and its slots |
| `serverMonitoringCheckpoints` | one per project, and the leases | how far collection has got, the last runs |
| `serverMonitoringResources` | one per service, database or uptime check | what it is and how it is configured |
| `serverMonitoringSettings` | one | what Settings saves |
| `serverMonitoringAppHourly` | one per service, part and hour | totals of requests, page speed, use, outside services, errors; sessions |
| `serverMonitoringAppDaily` | the same per India-time day | the day, worked out from its hours |
| `serverMonitoringErrors` | one per kind of error | what it looks like, how often, status, assignee, notes |
| `serverMonitoringSearches` | one per person | their saved log searches |

Only totals are stored: no request, address, person or log line. People are counted by marks that
several persons can share, so a number can be told from them and a name cannot. An error keeps its text
and code lines without secrets, email addresses, phone numbers or IP addresses. Document names follow from what they
describe, so collecting an hour twice writes the same document. Times are stored in UTC and shown in
India time. The collections are left out of the MongoDB reporting copy.

### Scheduled jobs

Times are India time. Every job may be run again safely, and only one collection runs at a time.

| Job | When | What it does |
| --- | --- | --- |
| `hourly-summary` | 10 minutes past every hour | Counts sessions of the hour just ended; collects the hours since the last run, of servers and of the app, and some before them again for late figures; then goes back through older days |
| `daily-summary` | 00:40 | Collects yesterday once more and works the day out again |
| `resource-sync` | every 6 hours, at :25 | Reads the configuration and revisions of each service |
| `cleanup` | 02:30 | Removes figures older than Settings says: 100 days of hours, 800 of days, and errors not seen for 180 days, unless changed |

A development server refuses to run them, because it is usually connected to the production database.
Never call these addresses from a local server.

## Who may do what

| Permission | Opens |
| --- | --- |
| `Server Monitoring · View Module` | the card on the home page |
| `Dashboard · View` | Dashboard |
| `Infrastructure · View` | Infrastructure and its detail pages |
| `Load & Peak Times · View` | Load & Peak Times |
| `Network · View` | Network |
| `Pages & APIs · View`, `Page Speed · View`, `Module Analytics · View`, `User Sessions · View`, `External Integrations · View` | the screen of that name |
| `Errors · View` | Errors, and errors shown inside other screens |
| `Errors · Manage` | status, assignee and notes of errors |
| `Logs · View` | Logs, and log lines shown inside a trace |
| `Logs · Export` | CSV and JSON of up to 1,000 entries; each export is audited |
| `Traces · View` | Traces |
| `View Sensitive` | IP addresses, user IDs and names, after pressing the button for them; each look is audited |
| `Settings · View` | Settings, read-only, and the connection check |
| `Settings · Manage` | changing Settings |

The server checks the permission on every request. Refused requests get no figures at all.

## Reading the figures

- **No data is not zero.** "No data" means nothing was measured. 0 means it was measured and there was none.
- **P95 and P99 are estimates.** Google gives response times in buckets, so a percentile is right only to
  the width of its bucket. Percentiles of a longer period come from the added buckets, never from an
  average of percentiles.
- **CPU and memory** are what the containers used of what they were given, at the 95th percentile.
- **Against the period before** appears only when all of that period was measured.
- **System health** judges the last 15 minutes against the levels in Settings. Response time and errors
  are judged only with enough requests, 50 unless changed.
- **Busiest hour, business hours and recurring peaks** use whole hours only.
- **Spikes** on Network are whole hours with at least three times the usual traffic. Usual is the middle
  of the same hour on the 14 days before, so at least five days of history are needed.
- **What people wait for** on Pages & APIs is pages, in-app navigation and API requests. Files, health
  checks and background work are one choice away.
- **Page speed** is at the 75th percentile, as Google judges pages. Look at the samples first: under 20
  say little.
- **People** are estimates, usually right to a few per cent.
- **An outside service** is degraded from the critical level of server errors in Settings and failing
  from half of its calls, judged on ten calls or more. "Not found" is an answer, not a failure.
- **Together is not because.** Errors beside a service or a deployment happened at the same time; that
  does not show that one caused the other.

## Limits

- Google keeps server metrics for about six weeks and logs for thirty days unless the project says
  otherwise. Anything older than that when collection starts is lost.
- Server figures have no address in them, so what browsers read from Firestore directly is not in Module
  Analytics or External Integrations; the Dashboard counts all of it.
- An hour with more than 25,000 requests is counted up to there, and so is the hour still running from
  5,000 on. The screens say so.
- Google Cloud answers 60 log questions a minute for the whole project. Collection uses at most half.
- One period covers 92 days at most.
- At most five Google Cloud projects are watched. Another project must give the same account the same four
  roles.
- Reading metrics is billed by Google by the number of time series returned. Fewer people with Auto
  refresh on, or a longer interval in Settings, means less of it.

## When something is wrong

| What you see | Why, and what to do |
| --- | --- |
| "Not connected to Google Cloud" | Steps 2 and 3 are missing, or this is a development server. Press Check now in Settings. |
| "Google Cloud unavailable" or "could not be read" | Google refused or did not answer; the reason is shown. Stored hours stay visible. |
| "No hourly collection was complete since…" | No complete run for two and a half hours. Look at `server-monitoring-hourly` in Cloud Scheduler: 401 means the secret differs from the app's. |
| "The last collection was not complete" | The next run fetches what is missing. If it stays, the reason is in Settings › Collection. |
| Less than 100% complete | Some hours have no figures yet. Collection may still be going back, or was stopped for longer than Google keeps metrics. |
| A service has no CPU, memory or limits | `roles/run.viewer` is missing. Metrics alone do not show the configuration. |
| Pages & APIs is empty but Infrastructure is not | `roles/logging.viewer` is missing, or request logs are excluded in Cloud Logging. Press Check now. |
| Page Speed or External Integrations is empty | They begin with the first deployment of Phase 2, and a share of 0 in Settings turns page speed off. |
| A trace has no timeline | Only slow and failed requests and a sample of the others keep one. |
| Every page is `/[id]` or "(no such page)" | The list of routes was not found beside the server; look for `app-paths-manifest.json` in `.next/server`. |
| The card is missing from the home page | `View Module` is not given, or the published home page groups place it under Other. |
