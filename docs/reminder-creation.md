# Creating Apple Reminders

The Add Reminder sheet requires a title; time and notes are optional. New reminders are saved on the device first and synced to D1. They are due today in America/Los_Angeles and use the Reminders list. Without a time, the reminder is all-day.

## Queue

GET /api/queue/pending?kind=reminders returns reminder_create items along with reminder completion changes.

```json
{
  "kind": "reminder_create",
  "payload": {
    "title": "Return library book",
    "list": "Reminders",
    "due": "2026-12-31",
    "allDay": true,
    "notes": null,
    "clientId": "unique-client-id"
  }
}
```

A timed due value is an ISO timestamp with the Pacific offset, for example 2026-12-31T16:30:00-08:00. Editing a pending reminder cancels its old queue row and creates another; removing it cancels the row. The consumer should recheck that the row is still pending immediately before creating the Apple reminder.

## Acknowledge

POST /api/queue/ack

```json
{"ids": ["queue-id"], "state": "applied", "appleId": "optional-apple-reminder-id"}
```

For multiple items, use {"ids": ["q1", "q2"], "appleIds": {"q1": "apple-1", "q2": "apple-2"}}. state defaults to applied and may also be failed, conflict, or cancelled; error is optional.

## Deduplication

Apple reminder items in the snapshot optionally include createdAt and clientId. The app matches an acknowledged Apple id, then a clientId, then the same title and list when the Apple reminder was created after the queue row.

## Database

Both migrations have been applied to duo-hub-reminders:
- migrations/0001_reminders.sql
- migrations/0002_reminder_create.sql
