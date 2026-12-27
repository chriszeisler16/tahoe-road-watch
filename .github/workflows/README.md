# Tahoe Road Watch — 60-second reopening monitor

Cloudflare Workers + D1 + ntfy for iPhone. It checks the official Caltrans I-80 written report and District 3 chain-control point feed every minute, keeps the last good state in D1, and sends an initial baseline notification followed by material changes only. A closure/hold release is reported only after both sources stop reporting it. A missing point, stale timestamp, unknown unclassified report wording, or delivery failure preserves the previous baseline. It is not an official emergency service and cannot guarantee instantaneous delivery or safe travel.

## iPhone setup
1. Install **ntfy**: https://apps.apple.com/us/app/ntfy/id1625396347
2. Allow notifications. Subscribe to a new, random 40-hex-character topic on the default server (ntfy.sh). Generate one on your Mac with `openssl rand -hex 20`. Save the same topic for the Worker secret.
3. Do not share the topic publicly. Free ntfy.sh topics are publicly readable/writable by anyone who knows their names; a random topic is not authentication. Messages contain only public highway data. If you want actual access control, use a reserved protected ntfy topic and set NTFY_TOKEN as a Worker secret.

## Deploy (Mac Terminal or another machine with Node.js installed)
Unzip the package, open Terminal in the extracted folder, then run:

```sh
node test.mjs
npx wrangler@latest login
npx wrangler@latest d1 create tahoe-road-watch
```

Copy the database UUID from the command output into wrangler.jsonc in place of REPLACE_WITH_DATABASE_ID. Then run:

```sh
npx wrangler@latest d1 execute tahoe-road-watch --remote --file=schema.sql
npx wrangler@latest deploy
npx wrangler@latest secret put NTFY_TOPIC
```

When prompted, paste the exact topic you subscribed to, not the full URL. If using an authenticated topic, also run `npx wrangler@latest secret put NTFY_TOKEN`. Do not put token values into source files or paste them into a chat.

The worker has no public endpoint; cron is `* * * * *` (every minute). Cloudflare may take up to 15 minutes to propagate a new cron configuration. The first successful check sends the initial baseline; subsequent unchanged checks are silent. There may be an initial logged error if the cron runs before the secret is added. It will retry automatically.

## Verify before relying on it
- Keep your existing hourly ChatGPT monitor active as a backup.
- Confirm the initial ntfy notification arrives after provisioning.
- View Worker logs in the Cloudflare dashboard or run `npx wrangler@latest tail`.
- Check persisted health:
```sh
npx wrangler@latest d1 execute tahoe-road-watch --remote --command="SELECT last_ok,last_error FROM monitor WHERE id=1"
```
`last_ok` should advance every minute on successful checks. A missing/stale last_ok or a non-null last_error is an outage, not proof the highway is open. Check the official source immediately if traveling.
- If no alert arrives, first check your notification permissions and exact topic, then the worker logs and persisted health. Do not deploy again blindly.

## Cost and caveats
At 1,440 invocations per day, the typical request and database usage should fit Cloudflare's free tier; free CPU and service limits are not guaranteed. The initial and change-triggered push messages normally fit ntfy's free public service limits. No SMS fees. A paid plan or alternative host may be needed if free limits are exceeded. Do not enable paid upgrades without review.
This code was unit-tested and exercised against actual Caltrans source responses; it has not been deployed or end-to-end tested with your account or phone. Neither cron timing, source freshness nor push delivery latency is guaranteed. The Worker skips updates if either source fails; it does not poll CHP, NWS, cameras or traffic speeds (the existing ChatGPT monitor complements this). Repeated failed deliveries retry; a database failure immediately after push could cause a duplicate. Free topic names are bearer-like identifiers, not private authenticated channels. Do not rely solely on this for critical travel decisions.

## Sources
- https://roads.dot.ca.gov/?roadnumber=I-80
- https://cwwp2.dot.ca.gov/data/d3/cc/ccStatusD03.json
- https://cwwp2.dot.ca.gov/documentation/cc/cc-chart.html
- https://quickmap.dot.ca.gov/
- https://developers.cloudflare.com/workers/configuration/cron-triggers/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://docs.ntfy.sh/

## Stop
Delete the cron trigger in the Cloudflare dashboard or set triggers.crons to [] and redeploy. The notification subscription can be removed separately.
