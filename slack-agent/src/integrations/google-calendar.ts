import { google, calendar_v3 } from 'googleapis';
import { prisma } from '../utils/db.js';
import { logger, createChildLogger } from '../utils/logger.js';
import { config } from '../config.js';
import { addDays, format, startOfDay, endOfDay, isToday, isTomorrow } from 'date-fns';

const log = createChildLogger({ module: 'google-calendar' });

let calendarClient: calendar_v3.Calendar | null = null;

// ============================================
// INITIALIZATION
// ============================================

export async function initializeGoogleCalendar(): Promise<void> {
  if (!config.features.enableGoogleCalendar) {
    log.info('Google Calendar integration disabled');
    return;
  }

  try {
    let auth;

    if (config.googleCalendar.credentialsBase64) {
      const credentials = JSON.parse(
        Buffer.from(config.googleCalendar.credentialsBase64, 'base64').toString()
      );
      auth = new google.auth.GoogleAuth({
        credentials,
        scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
      });
    } else if (config.googleCalendar.credentialsPath) {
      auth = new google.auth.GoogleAuth({
        keyFile: config.googleCalendar.credentialsPath,
        scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
      });
    } else {
      log.warn('No Google Calendar credentials configured');
      return;
    }

    calendarClient = google.calendar({ version: 'v3', auth });
    log.info('Google Calendar client initialized');
  } catch (error) {
    log.error({ error }, 'Failed to initialize Google Calendar client');
  }
}

// ============================================
// FETCH UPCOMING EVENTS
// ============================================

export interface CalendarEvent {
  id: string;
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  attendees: string[];
  meetingLink?: string;
  location?: string;
  isAllDay: boolean;
}

export async function getUpcomingEvents(
  calendarId: string = 'primary',
  daysAhead: number = 7
): Promise<CalendarEvent[]> {
  if (!calendarClient) {
    log.warn('Calendar client not initialized');
    return [];
  }

  const now = new Date();
  const timeMin = now.toISOString();
  const timeMax = addDays(now, daysAhead).toISOString();

  try {
    const response = await calendarClient.events.list({
      calendarId,
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 50,
    });

    const events = response.data.items || [];

    return events.map((event): CalendarEvent => {
      const isAllDay = !event.start?.dateTime;
      const start = new Date(event.start?.dateTime || event.start?.date || '');
      const end = new Date(event.end?.dateTime || event.end?.date || '');

      return {
        id: event.id || '',
        summary: event.summary || 'Untitled Event',
        description: event.description || undefined,
        start,
        end,
        attendees: (event.attendees || [])
          .map((a) => a.email || '')
          .filter(Boolean),
        meetingLink: event.hangoutLink || extractMeetingLink(event.description || ''),
        location: event.location || undefined,
        isAllDay,
      };
    });
  } catch (error) {
    log.error({ error, calendarId }, 'Failed to fetch calendar events');
    return [];
  }
}

function extractMeetingLink(description: string): string | undefined {
  // Look for Zoom, Google Meet, Teams links
  const patterns = [
    /https:\/\/[\w.-]*zoom\.us\/j\/\d+[^\s<]*/i,
    /https:\/\/meet\.google\.com\/[a-z-]+/i,
    /https:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s<]+/i,
  ];

  for (const pattern of patterns) {
    const match = description.match(pattern);
    if (match) return match[0];
  }
  return undefined;
}

// ============================================
// MATCH EVENTS TO CHANNELS
// ============================================

export interface ChannelEvent {
  channelId: string;
  channelSlackId: string;
  event: CalendarEvent;
  relevance: 'direct' | 'possible';
}

export async function matchEventsToChannels(
  events: CalendarEvent[]
): Promise<ChannelEvent[]> {
  const channels = await prisma.channel.findMany({
    where: { clientName: { not: null } },
    select: {
      id: true,
      slackChannelId: true,
      clientName: true,
      name: true,
    },
  });

  const matches: ChannelEvent[] = [];

  for (const event of events) {
    const eventText = `${event.summary} ${event.description || ''} ${event.attendees.join(' ')}`.toLowerCase();

    for (const channel of channels) {
      const clientName = channel.clientName?.toLowerCase() || '';
      const channelName = channel.name.toLowerCase();

      // Direct match: client name in event title/description/attendees
      if (clientName && eventText.includes(clientName)) {
        matches.push({
          channelId: channel.id,
          channelSlackId: channel.slackChannelId,
          event,
          relevance: 'direct',
        });
        continue;
      }

      // Check if any attendee email contains client name
      const attendeeMatch = event.attendees.some((email) =>
        email.toLowerCase().includes(clientName)
      );
      if (attendeeMatch) {
        matches.push({
          channelId: channel.id,
          channelSlackId: channel.slackChannelId,
          event,
          relevance: 'direct',
        });
      }
    }
  }

  return matches;
}

// ============================================
// FORMAT NOTIFICATIONS
// ============================================

export function formatEventNotification(event: CalendarEvent): string {
  const startTime = format(event.start, event.isAllDay ? 'EEEE, MMMM d' : 'EEEE, MMMM d \'at\' h:mm a');

  let timeContext = '';
  if (isToday(event.start)) {
    timeContext = ':rotating_light: *TODAY*';
  } else if (isTomorrow(event.start)) {
    timeContext = ':calendar: *Tomorrow*';
  } else {
    timeContext = `:calendar: ${format(event.start, 'EEEE')}`;
  }

  const lines = [
    `${timeContext} — ${event.summary}`,
    `> :clock1: ${startTime}`,
  ];

  if (event.location) {
    lines.push(`> :round_pushpin: ${event.location}`);
  }

  if (event.meetingLink) {
    lines.push(`> :link: <${event.meetingLink}|Join Meeting>`);
  }

  if (event.attendees.length > 0 && event.attendees.length <= 5) {
    lines.push(`> :busts_in_silhouette: ${event.attendees.join(', ')}`);
  } else if (event.attendees.length > 5) {
    lines.push(`> :busts_in_silhouette: ${event.attendees.length} attendees`);
  }

  return lines.join('\n');
}

export function formatDailyCalendarDigest(events: CalendarEvent[]): string {
  if (events.length === 0) {
    return ':calendar: No meetings scheduled for today.';
  }

  const lines = [':calendar: *Today\'s Meetings*', ''];

  for (const event of events) {
    const time = event.isAllDay
      ? 'All day'
      : format(event.start, 'h:mm a');

    let entry = `• *${time}* — ${event.summary}`;
    if (event.meetingLink) {
      entry += ` (<${event.meetingLink}|Join>)`;
    }
    lines.push(entry);
  }

  return lines.join('\n');
}

// ============================================
// GET TODAY'S EVENTS FOR A CHANNEL
// ============================================

export async function getTodaysEventsForChannel(
  channelId: string
): Promise<CalendarEvent[]> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { clientName: true },
  });

  if (!channel?.clientName) {
    return [];
  }

  const allEvents = await getUpcomingEvents('primary', 1);
  const today = new Date();

  return allEvents.filter((event) => {
    if (!isToday(event.start)) return false;

    const eventText = `${event.summary} ${event.description || ''} ${event.attendees.join(' ')}`.toLowerCase();
    return eventText.includes(channel.clientName!.toLowerCase());
  });
}

// ============================================
// GET UPCOMING WEEK FOR CHANNEL
// ============================================

export async function getWeekAheadForChannel(
  channelId: string
): Promise<CalendarEvent[]> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { clientName: true },
  });

  if (!channel?.clientName) {
    return [];
  }

  const allEvents = await getUpcomingEvents('primary', 7);

  return allEvents.filter((event) => {
    const eventText = `${event.summary} ${event.description || ''} ${event.attendees.join(' ')}`.toLowerCase();
    return eventText.includes(channel.clientName!.toLowerCase());
  });
}
