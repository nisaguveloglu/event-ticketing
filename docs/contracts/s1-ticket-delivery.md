# Stage 1 check-in and ticket delivery API

See [the Stage 1 API contract](s1.md) for guest sessions and purchase.

## Staff check-in

`POST /check-ins` accepts `{"event_id": 1, "ticket_code": "…" }`. Send the staff credential in the `Authorization: Bearer …` header. Operators configure a shared `CHECKIN_STAFF_TOKEN` and provide it only to authorized staff via a secure channel. Serve this API over HTTPS outside local development. The endpoint is unavailable with `503` when no credential is configured and rejects missing or wrong credentials with `401`.

Successful check-in returns `200` with `result: "ACCEPTED"`, `ticket_code`, `event_id`, `seat_id`, and `checked_in_at`. The ticket transitions to `USED` atomically. The error envelope includes `error.code` and `error.message`.

- `404 TICKET_NOT_FOUND` for unknown codes.
- `409 WRONG_EVENT` for tickets issued for another event.
- `409 TICKET_ALREADY_USED` for repeat scans. When available, `error.checked_in_at` gives the first scan time.

## Order PDF

`GET /orders/{order_id}/tickets.pdf` returns the order’s tickets and QR codes as a PDF attachment with `Cache-Control: private, no-store`. The guest cookie identifies the purchaser. An unauthenticated request returns `401`. An absent or foreign order returns `404`.

## Order email

`POST /orders/{order_id}/email-deliveries` requires the purchaser’s guest cookie and allowed Origin. Send `{"email": "guest@example.com"}`. A successful request returns `202` with the delivery ID, `PENDING` status, and attempt count. This confirms that the request was queued.

The endpoint returns `401` for unauthenticated requests, `403` for disallowed origins, `404` for absent or foreign orders, `422` for invalid addresses, and `429 RATE_LIMITED` for a repeat request to the same address for the same order within 60 seconds.

The backend worker processes due deliveries using row locks and retries failed deliveries up to three total attempts, with delays of 10 and 30 seconds. Supply `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, and, where needed, `SMTP_USERNAME` and `SMTP_PASSWORD` in the backend process environment. With no overrides, SMTP points to the local test port `127.0.0.1:1025`.
