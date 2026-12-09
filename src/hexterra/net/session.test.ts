import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket, fakeFactory } from "./fakeSocket";
import { GuestSession, HostSession, SNAPSHOT_DEBOUNCE_MS, type Snapshot, type View } from "./session";
import { WsTransport } from "./transport";

const store = new Map<string, string>();

function transport() {
    return new WsTransport("ws://relay", fakeFactory);
}

function watch(session: { subscribe(fn: (v: View) => void): unknown }) {
    const views: View[] = [];
    session.subscribe((v) => views.push(v));
    return () => views[views.length - 1];
}

describe("online sessions over the relay", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        FakeSocket.all = [];
        store.clear();
        vi.stubGlobal("window", globalThis);
        vi.stubGlobal("localStorage", {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => store.set(k, v),
            removeItem: (k: string) => store.delete(k),
        });
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("host creates a room, seats a guest and plays", () => {
        const host = new HostSession("Diogo", null, transport());
        const view = watch(host);
        const ws = FakeSocket.latest();
        let snap: Snapshot;
        expect(view().status).toBe("connecting");
        ws.accept();
        expect(ws.last()).toEqual({ t: "create" });
        ws.push({ t: "created", room: "ABCDE", hostToken: "secret" });
        expect(view()).toMatchObject({ status: "lobby", room: "ABCDE" });
        expect(store.get("hexterra:host:ABCDE")).toBe("secret");

        const lobbySeats = view().seats;
        ws.push({ t: "guestJoined", id: "g1" });
        ws.push({ t: "fromGuest", from: "g1", data: { t: "hello", name: "Ana" } });
        expect(view().seats.map((s) => s.name)).toEqual(["Diogo", "Ana"]);
        // The lobby redraws only when `seats` is a new array.
        expect(view().seats).not.toBe(lobbySeats);
        expect(ws.last()).toMatchObject({ t: "toGuest", to: "g1", data: { t: "lobby", you: 1 } });

        host.start(7);
        expect(view().status).toBe("playing");
        expect(ws.last()).toMatchObject({ t: "toGuest", to: "g1", data: { t: "state", you: 1 } });

        vi.advanceTimersByTime(SNAPSHOT_DEBOUNCE_MS);
        snap = (ws.last() as { t: "snapshot"; data: Snapshot }).data;
        expect(ws.last().t).toBe("snapshot");
        expect(snap.state?.seed).toBe(7);
        expect(snap.seats[1].peer).toBe("g1");
        host.dispose();
        expect(store.has("hexterra:host:ABCDE")).toBe(false);
    });

    it("host takes the room back after a reload", () => {
        const first = new HostSession("Diogo", null, transport());
        const ws1 = FakeSocket.latest();
        let snap: Snapshot;
        ws1.accept();
        ws1.push({ t: "created", room: "ABCDE", hostToken: "secret" });
        for (const [id, name] of [["g1", "Ana"], ["g2", "Luis"]]) {
            ws1.push({ t: "guestJoined", id });
            ws1.push({ t: "fromGuest", from: id, data: { t: "hello", name } });
        }
        first.start(7);
        vi.advanceTimersByTime(SNAPSHOT_DEBOUNCE_MS);
        snap = (ws1.last() as { t: "snapshot"; data: Snapshot }).data;

        const reloaded = new HostSession("Diogo", "ABCDE", transport());
        const view = watch(reloaded);
        const ws2 = FakeSocket.latest();
        ws2.accept();
        expect(ws2.last()).toEqual({ t: "resume", room: "ABCDE", hostToken: "secret" });
        ws2.push({ t: "resumed", room: "ABCDE", guests: ["g1"], snapshot: snap });
        expect(view().status).toBe("playing");
        expect(view().state?.seed).toBe(7);
        expect(view().seats.map((s) => s.online)).toEqual([true, true, false]);
        expect(ws2.sent.some((m) => m.t === "toGuest" && m.to === "g1")).toBe(true);
        expect(ws2.sent.some((m) => m.t === "toGuest" && m.to === "g2")).toBe(false);

        ws2.push({ t: "guestJoined", id: "g3" });
        ws2.push({ t: "fromGuest", from: "g3", data: { t: "hello", name: "Luis" } });
        expect(view().seats[2]).toMatchObject({ peer: "g3", online: true, kind: "human" });
        reloaded.dispose();
    });

    it("host forgets a room the relay no longer knows", () => {
        store.set("hexterra:host:ABCDE", "stale");
        const host = new HostSession("Diogo", "ABCDE", transport());
        const view = watch(host);
        FakeSocket.latest().accept();
        FakeSocket.latest().push({ t: "error", code: "BAD_TOKEN" });
        expect(view().status).toBe("error");
        expect(store.has("hexterra:host:ABCDE")).toBe(false);
    });

    it("guest joins, waits for an absent host and says hello again", () => {
        const guest = new GuestSession("ABCDE", "Ana", transport());
        const view = watch(guest);
        const ws = FakeSocket.latest();
        ws.accept();
        expect(ws.last()).toEqual({ t: "join", room: "ABCDE" });
        ws.push({ t: "joined", room: "ABCDE", you: "g1" });
        expect(ws.last()).toEqual({ t: "toHost", data: { t: "hello", name: "Ana" } });
        ws.push({ t: "fromHost", data: { t: "lobby", seats: [{ name: "Diogo", kind: "human" }, { name: "Ana", kind: "human" }], you: 1 } });
        expect(view()).toMatchObject({ status: "lobby", me: 1 });

        ws.push({ t: "hostAway" });
        expect(view().notice).toBe("El anfitrión se ha desconectado, esperando…");
        expect(view().status).toBe("lobby");
        ws.push({ t: "hostBack" });
        expect(view().notice).toBeUndefined();
        expect(ws.last()).toEqual({ t: "toHost", data: { t: "hello", name: "Ana" } });

        guest.act({ type: "endTurn" });
        expect(ws.last()).toEqual({ t: "toHost", data: { t: "act", action: { type: "endTurn" } } });
    });

    it("guest reconnects by itself and rejoins", () => {
        const guest = new GuestSession("ABCDE", "Ana", transport());
        const view = watch(guest);
        FakeSocket.latest().accept();
        FakeSocket.latest().push({ t: "joined", room: "ABCDE", you: "g1" });
        FakeSocket.latest().drop();
        expect(view().notice).toBe("Se perdió la conexión. Reconectando…");
        vi.advanceTimersByTime(1000);
        FakeSocket.latest().accept();
        expect(FakeSocket.latest().last()).toEqual({ t: "join", room: "ABCDE" });
        FakeSocket.latest().push({ t: "joined", room: "ABCDE", you: "g9" });
        expect(view().notice).toBeUndefined();
        expect(FakeSocket.latest().last()).toEqual({ t: "toHost", data: { t: "hello", name: "Ana" } });
    });

    it("guest reports a missing or full room", () => {
        const a = new GuestSession("ZZZZZ", "Ana", transport());
        const va = watch(a);
        FakeSocket.latest().accept();
        FakeSocket.latest().push({ t: "error", code: "NO_ROOM" });
        expect(va()).toMatchObject({ status: "error", error: "No existe ninguna sala con ese código." });

        const b = new GuestSession("ABCDE", "Ana", transport());
        const vb = watch(b);
        FakeSocket.latest().accept();
        FakeSocket.latest().push({ t: "error", code: "FULL" });
        expect(vb().status).toBe("error");
    });

    it("an in-game guest with a new connection takes back its seat by name", () => {
        const host = new HostSession("Diogo", null, transport());
        const view = watch(host);
        const ws = FakeSocket.latest();
        ws.accept();
        ws.push({ t: "created", room: "ABCDE", hostToken: "secret" });
        ws.push({ t: "guestJoined", id: "g1" });
        ws.push({ t: "fromGuest", from: "g1", data: { t: "hello", name: "Ana" } });
        host.start(3);
        ws.push({ t: "guestJoined", id: "g2" });
        ws.push({ t: "fromGuest", from: "g2", data: { t: "hello", name: "Ana" } });
        expect(view().seats[1]).toMatchObject({ peer: "g2", online: true });
        ws.push({ t: "guestLeft", id: "g1" });
        expect(view().seats[1]).toMatchObject({ peer: "g2", online: true });
        host.dispose();
    });
});
