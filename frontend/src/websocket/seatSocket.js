import { WS_BASE_URL } from "../config";

export function connectSeatSocket({ eventId, onSnapshot, onConnectionChange }) {
  let socket;
  let reconnectTimer;
  let closedByClient = false;

  const connect = () => {
    onConnectionChange?.("connecting");
    const connection = new WebSocket(new URL(`/ws/events/${eventId}`, WS_BASE_URL).href);
    socket = connection;

    connection.addEventListener("open", () => {
      if (!closedByClient) onConnectionChange?.("connected");
    });
    connection.addEventListener("message", (event) => {
      if (closedByClient) return;
      let snapshot;
      try {
        snapshot = JSON.parse(event.data);
      } catch {
        return;
      }
      if (snapshot?.event_id === eventId &&
          Number.isInteger(snapshot.version) && Array.isArray(snapshot.seats)) {
        onSnapshot?.(snapshot);
      }
    });
    connection.addEventListener("close", () => {
      if (closedByClient) return;
      onConnectionChange?.("disconnected");
      reconnectTimer = window.setTimeout(connect, 2000);
    });
    connection.addEventListener("error", () => connection.close());
  };

  connect();

  return () => {
    closedByClient = true;
    window.clearTimeout(reconnectTimer);
    socket?.close();
  };
}
