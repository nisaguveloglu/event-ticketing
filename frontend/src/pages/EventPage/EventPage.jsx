import { useEffect, useRef, useState } from "react";
import SeatMap from "../../components/SeatMap/SeatMap";
import StatusLegend from "../../components/StatusLegend/StatusLegend";
import OrderDelivery from "../../components/Ticket/OrderDelivery";
import Ticket from "../../components/Ticket/Ticket";
import {
  ensureGuestSession, getEvents, getReservation, getSeats,
  purchaseReservation, saveReservation,
} from "../../services/seatApi";
import { getTicket } from "../../services/ticketApi";
import { connectSeatSocket } from "../../websocket/seatSocket";

const formatPrice = (kurus) => new Intl.NumberFormat("tr-TR", {
  style: "currency", currency: "TRY",
}).format(kurus / 100);

export default function EventPage() {
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getEvents().then((items) => {
      if (!active) return;
      setEvents(items);
      setEventId(items.find((item) => item.sales_open)?.id ?? items[0]?.id ?? null);
      if (!items.length) setError("No events are available.");
    }).catch((err) => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, []);

  if (eventId === null) {
    return <main className="app-shell">{error || "Loading events..."}</main>;
  }
  return <EventInventory key={eventId} {...{ events, eventId, setEventId }} />;
}

function EventInventory({ events, eventId, setEventId }) {
  const [snapshot, setSnapshot] = useState(null);
  const [seatError, setSeatError] = useState("");
  const [seatRetry, setSeatRetry] = useState(0);
  const [reservation, setReservation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("connecting");
  const [purchaseResult, setPurchaseResult] = useState(null);
  const pending = useRef(null);
  const selectedIds = reservation?.seat_ids ?? [];
  const salesOpen = events.find((item) => item.id === eventId).sales_open;
  const applySnapshot = (next) => {
    setSnapshot((current) => !current || next.version >= current.version ? next : current);
  };

  useEffect(() => {
    let active = true;
    getSeats(eventId).then((next) => {
      if (active) applySnapshot(next);
    }).catch((err) => {
      if (active) setSeatError(err.message);
    });
    ensureGuestSession().then(() => getReservation(eventId)).then((result) => {
      if (active) setReservation(result);
    }).catch((err) => {
      if (active) setError(err.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    const close = connectSeatSocket({ eventId, onSnapshot: applySnapshot, onConnectionChange: setConnection });
    return () => {
      active = false;
      close();
    };
  }, [eventId, seatRetry]);

  useEffect(() => {
    if (!reservation || busy || pending.current) return undefined;
    const timeout = window.setTimeout(() => {
      setReservation(null);
      getSeats(eventId).then(applySnapshot).catch(() => {});
    }, Math.max(0, Date.parse(reservation.expires_at) - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [eventId, reservation, busy]);

  const chooseSeat = async (seat) => {
    const next = selectedIds.includes(seat.id)
      ? selectedIds.filter((id) => id !== seat.id)
      : [...selectedIds, seat.id];
    setBusy(true);
    setError("");
    try {
      setReservation(await saveReservation(eventId, reservation?.id, next));
    } catch (err) {
      setError(err.message);
      if (err.status === 409 || err.status === 404) {
        await getReservation(eventId).then(setReservation).catch(() => {});
      }
    } finally {
      await getSeats(eventId).then(applySnapshot).catch(() => {});
      setBusy(false);
    }
  };

  const purchase = async () => {
    if (!reservation) return;
    pending.current ??= crypto.randomUUID();
    setBusy(true);
    setError("");
    try {
      const order = await purchaseReservation(eventId, reservation.id, pending.current);
      const details = await Promise.all(order.tickets.map((ticket) => getTicket(ticket.ticket_code)));
      setPurchaseResult({ ...order, tickets: details });
      setReservation(null);
      pending.current = null;
    } catch (err) {
      setError(err.message);
      if ([401, 403, 404, 409, 422].includes(err.status)) {
        pending.current = null;
        await getReservation(eventId).then(setReservation).catch(() => {});
      }
    } finally {
      await getSeats(eventId).then(applySnapshot).catch(() => {});
      setBusy(false);
    }
  };

  if (purchaseResult) {
    return <main className="app-shell">
      {Number.isInteger(purchaseResult.total_price_kurus) &&
        <p>Order total {formatPrice(purchaseResult.total_price_kurus)}</p>}
      {purchaseResult.id && <OrderDelivery orderId={purchaseResult.id} />}
      {purchaseResult.tickets.map((ticket) =>
        <Ticket key={ticket.id} ticket={ticket} onClose={() => setPurchaseResult(null)} />)}
    </main>;
  }

  const seats = snapshot?.seats ?? [];
  const categories = new Map(seats.filter((seat) => seat.category_name).map((seat) => [
    `${seat.category_name} ${seat.price_kurus}`, seat,
  ]));
  const selectedSeats = seats.filter((seat) => selectedIds.includes(seat.id));
  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <label htmlFor="event">Event</label>
          <select id="event" value={eventId} disabled={loading || busy || Boolean(reservation)}
            onChange={(event) => setEventId(Number(event.target.value))}>
            {events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
          </select>
          <h1>Select seats</h1>
        </div>
        <span className={`connection connection--${connection}`} aria-live="polite">
          <span />{connection === "connected" ? "Live updates" : "Reconnecting"}
        </span>
      </header>

      {seats.length > 0 && <StatusLegend />}
      {categories.size > 0 && <ul aria-label="Ticket prices" className="ticket-prices">
        {[...categories].map(([key, seat]) =>
          <li key={key}>{seat.category_name} · {formatPrice(seat.price_kurus)}</li>)}
      </ul>}
      {error && <div className="alert" role="alert">{error}</div>}
      {!snapshot && seatError && (
        <div className="alert" role="alert">
          <span>Could not load seats. {seatError}</span>
          <button className="alert__action" type="button" onClick={() => {
            setSeatError("");
            setLoading(true);
            setSeatRetry((attempt) => attempt + 1);
          }}>Retry seats</button>
        </div>
      )}
      {loading || (!snapshot && !seatError) ? <div className="loading">Loading seats...</div> : !snapshot ? null : seats.length === 0 ? (
        <div className="empty-state">No seats are available for this event.</div>
      ) : (
        <SeatMap seats={seats} selectedSeatIds={selectedIds}
          disabled={busy || !salesOpen || Boolean(pending.current)} onSelect={chooseSeat} />
      )}

      {(seats.length > 0 || reservation) && <footer className="selection-bar">
        <div>
          <span>Your selection</span>
          <strong>{selectedSeats.map((seat) => `${seat.row}${seat.number}`).join(", ") || "No seat selected"}</strong>
          {Number.isInteger(reservation?.total_price_kurus) &&
            <strong>Total {formatPrice(reservation.total_price_kurus)}</strong>}
        </div>
        <button className="button" type="button" disabled={!reservation || busy} onClick={purchase}>
          {busy ? "Processing..." : pending.current ? "Retry purchase" :
            reservation ? "Confirm purchase" : "Select seats to continue"}
        </button>
      </footer>}
    </main>
  );
}
