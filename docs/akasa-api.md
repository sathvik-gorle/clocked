# Akasa integration API (v1)

Lets the Akasa macOS app log completed focus sessions into clocked. and read the account's history back. It writes to the same `sessions` rows the website and the clocked. menu bar app use, so a session logged in either app appears in both.

It is opt-in: nothing is reachable for an account until that person creates a token in clocked. Settings.

Base URL: `https://clocked-navy.vercel.app`

| Method | URL | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/me` | Check a token; see which account it writes to |
| `PUT` | `/api/v1/sessions/{id}` | Create or edit one completed session |
| `DELETE` | `/api/v1/sessions/{id}` | Delete a session |
| `GET` | `/api/v1/changes?cursor={cursor}&limit={n}` | Changes since a cursor |

## Auth flow

1. In clocked., signed in, open **Settings → Akasa** and choose **Create Akasa token**.
2. The token (`clk_` followed by 64 hex characters) is shown once. Paste it into Akasa, which should keep it in the macOS Keychain.
3. Akasa sends it on every request: `Authorization: Bearer clk_…`
4. **Revoke** next to the token in Settings cuts Akasa off immediately. Up to 10 active tokens per person.

The token is generated in the browser; clocked. stores only its SHA-256. A token is bound to one person in one workspace and can only read and write that person's completed sessions there. The account is always derived from the token: no endpoint accepts a user or workspace id. Leaving the workspace invalidates the token.

## Session object

```json
{
  "id": "5b0f6d4e-8a53-4c0e-9a55-2f7f3f1c9a10",
  "revision": 42,
  "deleted": false,
  "started_at": "2026-12-09T14:05:00.000Z",
  "ended_at": "2026-12-09T14:50:00.000Z",
  "label": "Deep work",
  "updated_at": "2026-12-09T14:50:03.120Z"
}
```

- `id`: a UUID that never changes. For sessions Akasa creates, Akasa generates it (any random UUID) and keeps it; that is what makes retries safe.
- `started_at`, `ended_at`: UTC, ISO 8601 with a trailing `Z`.
- `label`: optional, up to 40 characters; `null` when absent. It is the session's category in clocked.
- `revision`: a server-assigned number that increases every time any session is created, edited or deleted. Higher means later.

## Write a session

```http
PUT /api/v1/sessions/5b0f6d4e-8a53-4c0e-9a55-2f7f3f1c9a10
Authorization: Bearer clk_…
Content-Type: application/json

{ "started_at": "2026-12-09T14:05:00Z", "ended_at": "2026-12-09T14:50:00Z", "label": "Deep work" }
```

Response (`201` when created, `200` otherwise):

```json
{ "status": "created", "session": { "id": "5b0f6d4e-…", "revision": 42, "deleted": false, "started_at": "2026-12-09T14:05:00.000Z", "ended_at": "2026-12-09T14:50:00.000Z", "label": "Deep work", "updated_at": "2026-12-09T14:50:03.120Z" } }
```

`status` is `created`, `updated` (same id, different content: an edit) or `unchanged` (same id, same content: a retry; the revision does not move). Send the whole session each time. Only completed sessions can be written; a running timer is started and stopped in clocked. itself.

## Delete a session

```http
DELETE /api/v1/sessions/5b0f6d4e-8a53-4c0e-9a55-2f7f3f1c9a10
Authorization: Bearer clk_…
```

```json
{ "id": "5b0f6d4e-…", "revision": 43, "deleted": true }
```

Repeating the delete returns the same answer. A deleted id cannot be reused.

## Change feed

```http
GET /api/v1/changes?cursor=0&limit=200
Authorization: Bearer clk_…
```

```json
{
  "changes": [
    { "id": "5b0f6d4e-…", "revision": 42, "deleted": false, "started_at": "2026-12-09T14:05:00.000Z", "ended_at": "2026-12-09T14:50:00.000Z", "label": "Deep work", "updated_at": "2026-12-09T14:50:03.120Z" },
    { "id": "0c9d2a71-…", "revision": 43, "deleted": true, "deleted_at": "2026-12-09T15:02:11.004Z" }
  ],
  "next_cursor": "43",
  "has_more": false
}
```

- Start with `cursor=0` (or leave it out) to get the full history. Store `next_cursor` and send it next time. Treat it as an opaque string.
- Changes are ordered oldest first. Each session appears at most once per response, in its latest state; an edit shows up as the session again with a higher revision, a deletion as a marker with `deleted: true`.
- If `has_more` is true, call again straight away with the new cursor. `limit` is 1 to 500, default 200.
- The feed includes sessions made on the website and in the menu bar app, and Akasa's own writes. Apply them by `id`; they are safe to apply twice.
- A running timer is not in the feed. It appears once it is stopped.
- There is no push: poll on demand (on launch, after a write, or every few minutes).

## Errors

```json
{ "error": { "code": "overlap", "message": "The session overlaps another session on this account." } }
```

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | `invalid` | Malformed id, cursor, limit or body |
| 401 | `unauthorized` | Token missing, wrong or revoked |
| 404 | `not_found` | Deleting a session that does not exist on this account |
| 409 | `overlap` | The times overlap another session of this person (clocked. never allows two at once, including a timer that is still running) |
| 409 | `conflict` | The id belongs to a session this token cannot write |
| 410 | `deleted` | The id was deleted; use a new id to record it again |
| 422 | `invalid` | Bad or future timestamps, `ended_at` not after `started_at`, label too long |
| 502, 503 | `upstream`, `unavailable` | Temporary; retry with the same id |

Retry `5xx` and network failures with the same request. Do not retry `4xx` without changing something.

## Example

```bash
curl -s https://clocked-navy.vercel.app/api/v1/me -H "Authorization: Bearer $CLOCKED_TOKEN"
```

## How it is built

The routes in `src/app/api/v1` are on-demand Vercel functions with no background work, so they fit Vercel Hobby and Supabase Free. Each one validates the request and calls a token-checking database function from `supabase/migrations/0004_akasa.sql`. `tests/akasa-db.test.ts` covers idempotent retries, edits and deletions in the feed, and isolation between two accounts.
