import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket, fakeFactory } from "./fakeSocket";
import { BACKOFF_MS, HEARTBEAT_MS, SILENCE_MS, WsTransport, relayUrl } from "./transport";

describe("WsTransport", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        FakeSocket.all = [];
    });
    afterEach(() => vi.useRealTimers());

    it("builds the relay URL from the API URL", () => {
        expect(relayUrl("https://api.example.com/")).toBe("wss://api.example.com/ws/hexterra");
        expect(relayUrl("http://localhost:8080")).toBe("ws://localhost:8080/ws/hexterra");
    });

    it("opens, sends JSON and delivers messages except pongs", () => {
        const t = new WsTransport("ws://x", fakeFactory);
        const opened = vi.fn();
        const data = vi.fn();
        t.on("open", opened);
        t.on("data", data);
        expect(t.open).toBe(false);
        FakeSocket.latest().accept();
        expect(opened).toHaveBeenCalledOnce();
        t.send({ t: "create" });
        expect(FakeSocket.latest().sent).toEqual([{ t: "create" }]);
        FakeSocket.latest().push({ t: "pong" });
        FakeSocket.latest().push({ t: "hostAway" });
        expect(data).toHaveBeenCalledExactlyOnceWith({ t: "hostAway" });
    });

    it("sends a heartbeat every 25 s", () => {
        const t = new WsTransport("ws://x", fakeFactory);
        const s = FakeSocket.latest();
        s.accept();
        vi.advanceTimersByTime(HEARTBEAT_MS);
        expect(s.last()).toEqual({ t: "ping" });
        s.push({ t: "pong" });
        t.close();
    });

    it("reconnects with backoff and reports the drop", () => {
        const t = new WsTransport("ws://x", fakeFactory);
        const drop = vi.fn();
        const opened = vi.fn();
        t.on("drop", drop);
        t.on("open", opened);
        FakeSocket.latest().accept();
        FakeSocket.latest().drop();
        expect(drop).toHaveBeenCalledOnce();
        expect(FakeSocket.all).toHaveLength(1);
        vi.advanceTimersByTime(BACKOFF_MS[0]);
        expect(FakeSocket.all).toHaveLength(2);
        FakeSocket.latest().drop();
        expect(drop).toHaveBeenCalledOnce();
        vi.advanceTimersByTime(BACKOFF_MS[1] - 1);
        expect(FakeSocket.all).toHaveLength(2);
        vi.advanceTimersByTime(1);
        FakeSocket.latest().accept();
        expect(opened).toHaveBeenCalledTimes(2);
        expect(t.open).toBe(true);
    });

    it("gives up on a silent connection and opens a new one", () => {
        new WsTransport("ws://x", fakeFactory);
        const first = FakeSocket.latest();
        first.accept();
        vi.advanceTimersByTime(SILENCE_MS + HEARTBEAT_MS);
        expect(first.closed).toBe(true);
        vi.advanceTimersByTime(BACKOFF_MS[0]);
        expect(FakeSocket.all).toHaveLength(2);
    });

    it("stops reconnecting once closed", () => {
        const t = new WsTransport("ws://x", fakeFactory);
        FakeSocket.latest().accept();
        t.close();
        vi.advanceTimersByTime(60_000);
        expect(FakeSocket.all).toHaveLength(1);
        expect(FakeSocket.latest().closed).toBe(true);
    });
});
