# Stage 1 frontend

The React client lists events, renders each event’s inventory and prices, and uses the guest session cookie for reservations and checkout. The server owns seat status. The UI displays `SELECTED` for seats belonging to the current reservation.

## API integration

- `GET /events` lists events and `GET /events/{event_id}/seats` loads an inventory snapshot.
- `POST /guest-sessions` creates a guest session when one is missing. The backend sets the HttpOnly cookie.
- Reservation POST, PATCH and DELETE create, replace or release seat selections. PATCH keeps the original reservation expiry. The displayed selection total comes from the reservation’s price snapshots.
- Checkout uses the event-scoped purchase endpoint. Retries reuse the same `Idempotency-Key`. The confirmation view offers QR codes, an order PDF and an email form.

See [the Stage 1 API contract](../contracts/s1.md) and [the ticket delivery contract](../contracts/s1-ticket-delivery.md).

## Live inventory and seating

The client subscribes to `/ws/events/{event_id}`. Each message contains `event_id`, `version` and `seats`, matching the REST snapshot. Older snapshots are ignored. A reconnection starts with a fresh snapshot for the event.

The seat map uses the hall’s seat coordinates to leave aisle columns empty. The inventory also provides seat categories and segment identifiers. Seat prices and availability come from the selected event.

Vite proxies `/events`, `/guest-sessions`, `/tickets`, `/orders` and `/ws` to the backend. See [the frontend run guide](../../frontend/README.md) for local configuration.
