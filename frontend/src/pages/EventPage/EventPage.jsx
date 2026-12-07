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
const MAX_RESERVATION_SEATS = 6;

function reservationError(error, seats) {
  const prefix = "Orphan seat violation:";
  if (!error.message.startsWith(prefix)) return error.message;
  const ids = [...error.message.slice(prefix.length).matchAll(/\[([\d,\s]+)\]/g)]
    .flatMap(([, list]) => list.split(",").map(Number));
  const names = seats.filter((seat) => ids.includes(seat.id))
    .map((seat) => `${seat.row}${seat.number}`);
  const description = names.length
    ? `This selection would leave these seats isolated: ${names.join(", ")}.`
    : "This selection would leave an empty seat on its own.";
  return `${description} Include the isolated seat or choose another group.`;
}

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
    return <main className="app-shell purchase-shell">{error || "Loading events..."}</main>;
  }
  return <EventInventory key={eventId} {...{ events, eventId, setEventId }} />;
}

function EventInventory({ events, eventId, setEventId }) {
  const [snapshot, setSnapshot] = useState(null);
  const [seatError, setSeatError] = useState("");
  const [seatRetry, setSeatRetry] = useState(0);
  const [reservation, setReservation] = useState(null);
  const [draft, setDraft] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("connecting");
  const [purchaseResult, setPurchaseResult] = useState(null);
  const [nextEventId, setNextEventId] = useState(null);
  const pending = useRef(null);
  const confirmedOrder = useRef(null);
  const selectedIds = draft ?? reservation?.seat_ids ?? [];
  const reservedIds = reservation?.seat_ids ?? [];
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
    const tick = () => setRemainingSeconds(Math.max(0,
      Math.ceil((Date.parse(reservation.expires_at) - Date.now()) / 1000)));
    tick();
    const interval = window.setInterval(tick, 1000);
    const timeout = window.setTimeout(() => {
      setReservation(null);
      setDraft(null);
      setError("Your reservation expired. Select seats again to continue.");
      getSeats(eventId).then(applySnapshot).catch(() => {});
    }, Math.max(0, Date.parse(reservation.expires_at) - Date.now()));
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [eventId, reservation, busy]);

  const chooseSeat = (seat) => {
    if (!selectedIds.includes(seat.id) && selectedIds.length >= MAX_RESERVATION_SEATS) {
      setError(`Choose up to ${MAX_RESERVATION_SEATS} seats per reservation.`);
      return;
    }
    setDraft(selectedIds.includes(seat.id)
      ? selectedIds.filter((id) => id !== seat.id)
      : [...selectedIds, seat.id]);
    setError("");
  };

  const updateReservation = async (next, eventToOpen = null) => {
    if (!reservation && next.length === 0) {
      setDraft(null);
      setError("");
      if (eventToOpen !== null) setEventId(eventToOpen);
      return;
    }
    setBusy(true);
    setError("");
    try {
      setReservation(await saveReservation(eventId, reservation?.id, next));
      setDraft(null);
      if (eventToOpen !== null) setEventId(eventToOpen);
    } catch (err) {
      setError(reservationError(err, snapshot?.seats ?? []));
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
      const order = confirmedOrder.current ?? await purchaseReservation(eventId, reservation.id, pending.current);
      confirmedOrder.current = order;
      const details = await Promise.all(order.tickets.map((ticket) => getTicket(ticket.ticket_code)));
      setPurchaseResult({ ...order, tickets: details });
      setReservation(null);
      pending.current = null;
      confirmedOrder.current = null;
    } catch (err) {
      if (confirmedOrder.current) {
        setError("Purchase completed. Ticket details could not be loaded. Retry loading tickets.");
      } else {
        setError(reservationError(err, snapshot?.seats ?? []));
      }
      if (!confirmedOrder.current && [401, 403, 404, 409, 422].includes(err.status)) {
        pending.current = null;
        await getReservation(eventId).then(setReservation).catch(() => {});
      }
    } finally {
      await getSeats(eventId).then(applySnapshot).catch(() => {});
      setBusy(false);
    }
  };

  if (purchaseResult) {
    return <main className="app-shell purchase-shell">
      {Number.isInteger(purchaseResult.total_price_kurus) &&
        <p>Order total {formatPrice(purchaseResult.total_price_kurus)}</p>}
      {purchaseResult.id && <OrderDelivery orderId={purchaseResult.id} />}
      {purchaseResult.tickets.map((ticket) =>
        <Ticket key={ticket.id} ticket={ticket} onClose={() => setPurchaseResult(null)} />)}
    </main>;
  }

  const seats = snapshot?.seats ?? [];
  const visibleSelectedIds = seats.filter((seat) => selectedIds.includes(seat.id) &&
    (seat.status === "AVAILABLE" || (seat.status === "LOCKED" && reservedIds.includes(seat.id))))
    .map((seat) => seat.id);
  const draftUnavailable = draft !== null && visibleSelectedIds.length !== draft.length;
  const categories = new Map(seats.filter((seat) => seat.category_name).map((seat) => [
    `${seat.category_name} ${seat.price_kurus}`, seat,
  ]));
  const selectedSeats = seats.filter((seat) => visibleSelectedIds.includes(seat.id));
  return (
    <main className="app-shell">
      <header className="hero">
        <div>
          <label className="event-label" htmlFor="event">Event</label>
          <select id="event" value={eventId} disabled={loading || busy || Boolean(pending.current) || nextEventId !== null}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (reservation || draft?.length) setNextEventId(next);
              else setEventId(next);
            }}>
            {events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
          </select>
          <h1>Select seats</h1>
        </div>
        <span className={`connection connection--${connection}`} aria-live="polite">
          <span />{connection === "connected" ? "Live updates" : "Reconnecting"}
        </span>
      </header>

      {nextEventId !== null && (
        <section className="alert" aria-label="Confirm event change">
          <span>{reservation
            ? "Release your reservation before switching events?"
            : "Discard your draft before switching events?"}</span>
          <button className="alert__action" type="button" disabled={busy} onClick={() => {
            const next = nextEventId;
            setNextEventId(null);
            void updateReservation([], next);
          }}>Switch event</button>
          <button className="alert__action" type="button" onClick={() => setNextEventId(null)}>Stay here</button>
        </section>
      )}
      {seats.length > 0 && <StatusLegend />}
      {categories.size > 0 && <ul aria-label="Ticket prices" className="ticket-prices">
        {[...categories].map(([key, seat]) =>
          <li key={key}>{seat.category_name} · {formatPrice(seat.price_kurus)}</li>)}
      </ul>}
      {error && <div className="alert" role="alert">{error}</div>}
      {draftUnavailable && (
        <p role="status">A seat in your draft is no longer available. Clear the selection and try again.</p>
      )}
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
        <SeatMap seats={seats} selectedSeatIds={visibleSelectedIds}
          disabled={busy || !salesOpen || Boolean(pending.current) || nextEventId !== null} onSelect={chooseSeat} />
      )}

      {(seats.length > 0 || reservation) && <footer className="selection-bar">
        <div>
          <span>{draft !== null ? "Draft selection" : "Your reservation"}</span>
          <strong>{selectedSeats.map((seat) => `${seat.row}${seat.number}`).join(", ") || "No seat selected"}</strong>
          {reservation && remainingSeconds !== null && (
            <span role="timer" aria-label="Reservation time remaining">
              {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")}
            </span>
          )}
          {Number.isInteger(reservation?.total_price_kurus) &&
            <strong>Total {formatPrice(reservation.total_price_kurus)}</strong>}
        </div>
        {(reservation || draft !== null) && !pending.current && (
          <button type="button" disabled={busy || nextEventId !== null} onClick={() => updateReservation([])}>Clear selection</button>
        )}
        {draft !== null && (
          <button className="button" type="button" disabled={busy || !salesOpen || draft.length === 0 || draftUnavailable || nextEventId !== null}
            onClick={() => updateReservation(draft)}>Reserve seats</button>
        )}
        {reservation && <span>Simulated purchase. No payment will be collected.</span>}
        <button className="button" type="button" disabled={!reservation || busy || draft !== null || nextEventId !== null} onClick={purchase}>
          {busy ? "Processing..." : confirmedOrder.current ? "Retry loading tickets" : pending.current ? "Retry purchase" :
            reservation ? "Confirm purchase" : "Select seats to continue"}
        </button>
      </footer>}
    </main>
  );
}
