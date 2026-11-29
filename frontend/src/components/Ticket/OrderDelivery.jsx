import { useState } from "react";
import { orderPdfUrl, requestOrderEmail } from "../../services/ticketApi";

export default function OrderDelivery({ orderId }) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event) {
    event.preventDefault();
    setSending(true);
    setMessage("");
    try {
      await requestOrderEmail(orderId, email);
      setMessage("Ticket email queued.");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="order-delivery" aria-label="Ticket delivery">
      <a href={orderPdfUrl(orderId)} download>Download ticket PDF</a>
      <form onSubmit={submit}>
        <label htmlFor="ticket-email">Email address</label>
        <input id="ticket-email" type="email" value={email} required maxLength={255}
          onChange={(event) => setEmail(event.target.value)} />
        <button className="button" type="submit" disabled={sending}>Email tickets</button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
