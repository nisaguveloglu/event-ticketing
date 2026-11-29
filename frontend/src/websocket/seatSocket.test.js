import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectSeatSocket } from "./seatSocket";

class FakeWebSocket {
  static instances = [];

  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    FakeWebSocket.instances.push(this);
  }

  addEventListener(eventName, listener) {
    const listeners = this.listeners.get(eventName) || [];
    listeners.push(listener);
    this.listeners.set(eventName, listeners);
  }

  emit(eventName, event = {}) {
    this.listeners.get(eventName)?.forEach((listener) => listener(event));
  }

  close() {
    this.emit("close");
  }
}

describe("connectSeatSocket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reports connection and forwards only snapshots for the subscribed event", () => {
    const onSnapshot = vi.fn();
    const onConnectionChange = vi.fn();
    const disconnect = connectSeatSocket({ eventId: 2, onSnapshot, onConnectionChange });
    const socket = FakeWebSocket.instances[0];

    expect(onConnectionChange).toHaveBeenCalledWith("connecting");
    socket.emit("open");
    expect(onConnectionChange).toHaveBeenCalledWith("connected");
    expect(new URL(socket.url).pathname).toBe("/ws/events/2");

    const snapshot = { event_id: 2, version: 7, seats: [{ id: 5, status: "LOCKED" }] };
    socket.emit("message", { data: JSON.stringify({ ...snapshot, event_id: 1 }) });
    socket.emit("message", { data: JSON.stringify(snapshot) });
    socket.emit("message", { data: "not-json" });
    expect(onSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot);
    disconnect();
  });

  it("reconnects after an unexpected close and stops after cleanup", () => {
    const onConnectionChange = vi.fn();
    const disconnect = connectSeatSocket({ eventId: 2, onConnectionChange });
    const firstSocket = FakeWebSocket.instances[0];

    firstSocket.emit("close");
    expect(onConnectionChange).toHaveBeenLastCalledWith("disconnected");

    vi.advanceTimersByTime(2000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(onConnectionChange).toHaveBeenLastCalledWith("connecting");

    disconnect();
    vi.advanceTimersByTime(2000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});
