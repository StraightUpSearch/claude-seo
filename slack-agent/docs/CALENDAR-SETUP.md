# Google Calendar Integration

Automatically notify channels about upcoming client meetings.

## What It Does

1. **Morning Digest (8 AM)**: Posts today's meetings to each client channel
2. **1-Hour Alerts**: Notifies channel when a meeting is starting soon
3. **Meeting Links**: Includes Zoom/Meet/Teams links if found

## Example Notifications

### Morning Digest
```
📅 *Today's Meetings*

• *10:00 AM* — Acme SEO Strategy Call (Join)
• *2:30 PM* — Acme Monthly Review
```

### Meeting Alert
```
🔔 *Meeting starting soon*

📅 *Today* — Acme SEO Strategy Call
> 🕐 Friday, June 14 at 10:00 AM
> 🔗 Join Meeting
> 👥 jamie@straightupsearch.com, john@acme.com
```

## How It Matches Meetings to Channels

The bot looks for the **client name** in:
- Event title
- Event description
- Attendee email addresses

If `#client-acme` has `clientName="Acme"`, any calendar event containing "Acme" will be posted there.

---

## Setup Options

### Option A: Share Jamie's Calendar (Simplest)

This uses OAuth to access Jamie's personal Google Calendar.

1. **Create OAuth Credentials**
   - Go to [Google Cloud Console](https://console.cloud.google.com)
   - Create a new project (or use existing)
   - Enable **Google Calendar API**
   - Go to **Credentials** → **Create Credentials** → **OAuth client ID**
   - Application type: **Desktop app**
   - Download the JSON file

2. **First-Time Authorization**
   ```bash
   # You'll need to run this once locally to authorize
   npx ts-node scripts/authorize-calendar.ts
   ```
   This opens a browser, you log in as Jamie, and it saves a refresh token.

3. **Set Environment Variables**
   ```bash
   ENABLE_GOOGLE_CALENDAR=true
   GOOGLE_OAUTH_CLIENT_ID=your-client-id
   GOOGLE_OAUTH_CLIENT_SECRET=your-client-secret
   GOOGLE_OAUTH_REFRESH_TOKEN=<from authorization step>
   ```

### Option B: Service Account with Calendar Sharing (Recommended for Teams)

This uses a service account that Jamie shares their calendar with.

1. **Create Service Account**
   - Go to [Google Cloud Console](https://console.cloud.google.com)
   - Create a new project
   - Enable **Google Calendar API**
   - Go to **Credentials** → **Create Credentials** → **Service Account**
   - Name it `slack-agent-calendar`
   - Download the JSON key file

2. **Share Calendar with Service Account**
   - Open Google Calendar (as Jamie)
   - Click the calendar → **Settings**
   - **Share with specific people** → Add the service account email
     (looks like `slack-agent@project.iam.gserviceaccount.com`)
   - Permission: **See all event details**

3. **Set Environment Variables**
   ```bash
   ENABLE_GOOGLE_CALENDAR=true
   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
   # Or base64 encoded:
   GOOGLE_CREDENTIALS_BASE64=<base64 of JSON file>
   
   # Use Jamie's calendar ID (usually their email)
   GOOGLE_CALENDAR_ID=jamie@straightupsearch.com
   ```

### Option C: Use a Shared Team Calendar

If you have a shared "Client Meetings" calendar:

1. Create service account (same as Option B)
2. Share the team calendar with the service account
3. Set `GOOGLE_CALENDAR_ID` to the shared calendar's ID

---

## Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `ENABLE_GOOGLE_CALENDAR` | `false` | Enable calendar integration |
| `GOOGLE_CALENDAR_ID` | `primary` | Calendar to read from |
| `ENABLE_CALENDAR_NOTIFICATIONS` | `true` | Post meeting alerts |

### Timing

- **Morning digest**: 8 AM in the configured timezone
- **Meeting alerts**: 30-60 minutes before meeting starts
- **Timezone**: Set via `TZ` environment variable

---

## Channel Matching

For a meeting to appear in a channel, the channel must have `clientName` set:

```
/agent setup client="Acme Corp" industry="SaaS" goal="..."
```

The bot then looks for "Acme Corp" (case-insensitive) in:
- Event title: "Acme Corp Monthly Review" ✅
- Event description: "Call with Acme team about SEO" ✅
- Attendees: `john@acmecorp.com` ✅

### Tips for Better Matching

- Use consistent client names in your calendar events
- Include client name in meeting titles
- The match is substring-based: "Acme" matches "Acme Corp", "AcmeCo", etc.

---

## Troubleshooting

### No meetings showing up

1. Check `ENABLE_GOOGLE_CALENDAR=true`
2. Verify calendar is shared with service account
3. Check `GOOGLE_CALENDAR_ID` is correct
4. Ensure channel has `clientName` set
5. Check event title/description contains client name

### Wrong calendar

- `primary` = the main calendar of the authenticated user
- For shared calendars, use the calendar ID from Calendar settings

### Permission errors

- Service account needs "See all event details" permission
- Make sure Google Calendar API is enabled in Cloud Console

---

## Privacy Notes

- The bot only reads event title, time, attendees, and description
- It does not modify any calendar events
- Meeting details are only posted to the matched client channel
- No cross-channel leakage of meeting information
