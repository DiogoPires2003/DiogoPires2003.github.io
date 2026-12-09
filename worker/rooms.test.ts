import { beforeEach, describe, expect, it } from "vitest";
import {
    HOST_GRACE_MS,
    PEER_SILENCE_MS,
    ROOM_ALPHABET,
    ROOM_IDLE_MS,
    RoomManager,
    SNAPSHOT_MAX_AGE_MS,
    type Peer,
    type SnapshotStore,
    type StoredRoom,
} from "./rooms";

class FakePeer implements Peer {
    inbox: Record<string, any>[] = [];
    closed = false;
    constructor(readonly id: string) {}
    send(text: string) {
        this.inbox.push(JSON.parse(text));
    }
    close() {
        this.closed = true;
    }
    last() {
        return this.inbox[this.inbox.length - 1];
    }
    types() {
        return this.inbox.map((m) => m.t);
    }
}

class MemoryStore implements SnapshotStore {
    rows = new Map<string, StoredRoom & { updatedAt: number }>();
    save(room: string, tokenHash: string, snapshot: string, now: number) {
        this.rows.set(room, { room, tokenHash, snapshot, updatedAt: now });
    }
    find(room: string) {
        return this.rows.get(room) ?? null;
    }
    deleteOlderThan(cutoff: number) {
        for (const [k, v] of this.rows) if (v.updatedAt < cutoff) this.rows.delete(k);
    }
}

describe("RoomManager", () => {
    let now: number;
    let store: MemoryStore;
    let manager: RoomManager;
    let host: FakePeer;
    const clock = () => now;
    const send = (peer: Peer, msg: unknown, m = manager) => m.onMessage(peer, JSON.stringify(msg));

    beforeEach(() => {
        now = 1_000_000;
        store = new MemoryStore();
        manager = new RoomManager(store, clock);
        host = new FakePeer("host");
    });

    function create(): string {
        send(host, { t: "create" });
        return host.last().room;
    }

    function join(room: string, id: string) {
        const guest = new FakePeer(id);
        send(guest, { t: "join", room });
        return guest;
    }

    it("assigns a room code and a host token on create", () => {
        send(host, { t: "create" });
        const created = host.last();
        expect(created.t).toBe("created");
        expect(created.room).toMatch(new RegExp(`^[${ROOM_ALPHABET}]{5}$`));
        expect(created.hostToken.length).toBeGreaterThan(20);
    });

    it("notifies both sides on join", () => {
        const room = create();
        const guest = join(room, "g1");
        expect(guest.last()).toMatchObject({ t: "joined", room });
        expect(host.last()).toEqual({ t: "guestJoined", id: guest.last().you });
    });

    it("rejects joining an unknown room", () => {
        expect(join("ZZZZZ", "g1").last()).toEqual({ t: "error", code: "NO_ROOM" });
    });

    it("holds at most three guests", () => {
        const room = create();
        join(room, "g1");
        join(room, "g2");
        join(room, "g3");
        expect(join(room, "g4").last()).toEqual({ t: "error", code: "FULL" });
    });

    it("routes messages between host and guests", () => {
        const room = create();
        const a = join(room, "a");
        const b = join(room, "b");
        const aId = a.last().you;
        send(a, { t: "toHost", data: { t: "hello", name: "Ana" } });
        expect(host.last()).toEqual({ t: "fromGuest", from: aId, data: { t: "hello", name: "Ana" } });

        send(host, { t: "toGuest", to: aId, data: { t: "full" } });
        expect(a.last()).toEqual({ t: "fromHost", data: { t: "full" } });
        expect(b.types()).toEqual(["joined"]);
    });

    it("reports a guest leaving", () => {
        const room = create();
        const a = join(room, "a");
        manager.onClose(a);
        expect(host.last()).toEqual({ t: "guestLeft", id: a.inbox[0].you });
    });

    it("lets the host resume within the grace period", () => {
        const room = create();
        const token = host.last().hostToken;
        const guest = join(room, "g1");
        const guestId = guest.last().you;
        const back = new FakePeer("host2");
        send(host, { t: "snapshot", data: { state: { turn: 3 }, seats: [] } });
        manager.onClose(host);
        expect(guest.last().t).toBe("hostAway");

        now += 60_000;
        send(guest, { t: "ping" });
        now += 60_000;
        send(guest, { t: "ping" });
        manager.sweep();
        send(back, { t: "resume", room, hostToken: token });
        expect(back.last()).toEqual({
            t: "resumed",
            room,
            guests: [guestId],
            snapshot: { state: { turn: 3 }, seats: [] },
        });
        expect(guest.last().t).toBe("hostBack");
    });

    it("closes the room when the host misses the grace period", () => {
        const room = create();
        const guest = join(room, "g1");
        manager.onClose(host);
        now += HOST_GRACE_MS;
        send(guest, { t: "ping" });
        manager.sweep();
        expect(guest.last()).toEqual({ t: "error", code: "NO_ROOM" });
        expect(guest.closed).toBe(true);
        expect(manager.roomCount).toBe(0);
    });

    it("rejects resume with a wrong token", () => {
        const room = create();
        const intruder = new FakePeer("x");
        send(intruder, { t: "resume", room, hostToken: "nope" });
        expect(intruder.last()).toEqual({ t: "error", code: "BAD_TOKEN" });
    });

    it("restores a room from the store after a restart", () => {
        const room = create();
        const token = host.last().hostToken;
        const restarted = new RoomManager(store, clock);
        const back = new FakePeer("host2");
        send(host, { t: "snapshot", data: { state: null, seats: [{ name: "Diogo" }] } });
        send(back, { t: "resume", room, hostToken: token }, restarted);
        expect(back.last().t).toBe("resumed");
        expect(back.last().snapshot.seats[0].name).toBe("Diogo");
        expect(store.rows.get(room)!.tokenHash).not.toBe(token);
    });

    it("lets a guest join a restored room before the host returns", () => {
        const room = create();
        const restarted = new RoomManager(store, clock);
        const guest = new FakePeer("g1");
        send(host, { t: "snapshot", data: { state: null, seats: [] } });
        send(guest, { t: "join", room }, restarted);
        expect(guest.types()).toEqual(["joined", "hostAway"]);
    });

    it("expires idle rooms", () => {
        create();
        now += ROOM_IDLE_MS - 60_000;
        send(host, { t: "ping" });
        manager.sweep();
        expect(manager.roomCount).toBe(1);
        now += 60_000;
        send(host, { t: "ping" });
        manager.sweep();
        expect(manager.roomCount).toBe(0);
        expect(host.closed).toBe(true);
    });

    it("drops silent peers", () => {
        const room = create();
        const guest = join(room, "g1");
        now += PEER_SILENCE_MS - 10_000;
        send(host, { t: "ping" });
        now += 10_000;
        manager.sweep();
        expect(guest.closed).toBe(true);
        expect(host.closed).toBe(false);
        expect(host.last().t).toBe("guestLeft");
    });

    it("answers ping with pong", () => {
        const peer = new FakePeer("p");
        send(peer, { t: "ping" });
        expect(peer.last()).toEqual({ t: "pong" });
    });

    it("rejects malformed messages", () => {
        const peer = new FakePeer("p");
        manager.onMessage(peer, "not json");
        expect(peer.last()).toEqual({ t: "error", code: "BAD_MESSAGE" });
        manager.onMessage(peer, "[1]");
        expect(peer.last()).toEqual({ t: "error", code: "BAD_MESSAGE" });
        send(peer, { t: "toHost", data: 1 });
        expect(peer.last()).toEqual({ t: "error", code: "BAD_MESSAGE" });
    });

    it("purges snapshots older than seven days", () => {
        const room = create();
        send(host, { t: "snapshot", data: { state: null, seats: [] } });
        now += SNAPSHOT_MAX_AGE_MS - 1;
        manager.purgeSnapshots();
        expect(store.find(room)).not.toBeNull();
        now += 2;
        manager.purgeSnapshots();
        expect(store.find(room)).toBeNull();
    });
});
