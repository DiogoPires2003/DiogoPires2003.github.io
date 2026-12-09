// Hexterra relay: rooms of one host and up to three guests. The server only
// passes messages along; the host's browser stays the authority on the game.
// Plain TypeScript with no Cloudflare APIs, so it can be unit-tested in Node.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const ROOM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const MAX_GUESTS = 3;
export const HOST_GRACE_MS = 3 * 60_000;
export const ROOM_IDLE_MS = 2 * 60 * 60_000;
export const PEER_SILENCE_MS = 75_000;
export const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

export interface Peer {
    readonly id: string;
    send(text: string): void;
    close(): void;
}

export interface StoredRoom {
    room: string;
    tokenHash: string;
    snapshot: string;
}

export interface SnapshotStore {
    save(room: string, tokenHash: string, snapshot: string, now: number): void;
    find(room: string): StoredRoom | null;
    deleteOlderThan(cutoff: number): void;
}

interface Room {
    code: string;
    tokenHash: string;
    guests: Map<string, Peer>;
    host: Peer | null;
    hostAwaySince: number | null;
    lastActivity: number;
    snapshot: string | null;
}

interface Member {
    room: Room;
    /** null for the host. */
    clientId: string | null;
    peer: Peer;
    lastSeen: number;
}

type Msg = Record<string, unknown>;

export class RoomManager {
    private rooms = new Map<string, Room>();
    private members = new Map<string, Member>();

    constructor(
        private readonly store: SnapshotStore,
        private readonly clock: () => number = Date.now,
    ) {}

    get roomCount() {
        return this.rooms.size;
    }

    onMessage(peer: Peer, text: string) {
        const member = this.members.get(peer.id);
        const now = this.clock();
        let msg: unknown;
        try {
            msg = JSON.parse(text);
        } catch {
            return this.error(peer, "BAD_MESSAGE");
        }
        if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return this.error(peer, "BAD_MESSAGE");
        if (member) member.lastSeen = now;
        const m = msg as Msg;
        switch (m.t) {
            case "ping":
                return this.send(peer, { t: "pong" });
            case "create":
                return this.create(peer, member, now);
            case "resume":
                return this.resume(peer, member, m, now);
            case "join":
                return this.join(peer, member, m, now);
            case "toHost":
                return this.toHost(peer, member, m, now);
            case "toGuest":
                return this.toGuest(peer, member, m, now);
            case "snapshot":
                return this.snapshot(peer, member, m, now);
            default:
                return this.error(peer, "BAD_MESSAGE");
        }
    }

    onClose(peer: Peer) {
        const member = this.members.get(peer.id);
        if (!member) return;
        this.members.delete(peer.id);
        const room = member.room;
        if (member.clientId === null) {
            if (room.host !== peer) return;
            room.host = null;
            room.hostAwaySince = this.clock();
            this.broadcastToGuests(room, { t: "hostAway" });
        } else {
            room.guests.delete(member.clientId);
            if (room.host) this.send(room.host, { t: "guestLeft", id: member.clientId });
        }
    }

    /** Drops silent peers and closes abandoned rooms. Run every few seconds while rooms exist. */
    sweep() {
        const now = this.clock();
        for (const m of [...this.members.values()]) {
            if (m.lastSeen + PEER_SILENCE_MS <= now) {
                this.onClose(m.peer);
                m.peer.close();
            }
        }
        for (const room of [...this.rooms.values()]) {
            const hostGone = room.hostAwaySince !== null && room.hostAwaySince + HOST_GRACE_MS <= now;
            const idle = room.lastActivity + ROOM_IDLE_MS <= now;
            if (hostGone || idle) this.closeRoom(room);
        }
    }

    purgeSnapshots() {
        this.store.deleteOlderThan(this.clock() - SNAPSHOT_MAX_AGE_MS);
    }

    private create(peer: Peer, member: Member | undefined, now: number) {
        if (member) return this.error(peer, "BAD_MESSAGE");
        let code: string;
        do {
            code = newRoomCode();
        } while (this.rooms.has(code) || this.store.find(code));
        const token = randomBytes(32).toString("base64url");
        const room = newRoom(code, hash(token), null, now);
        room.host = peer;
        this.rooms.set(code, room);
        this.members.set(peer.id, { room, clientId: null, peer, lastSeen: now });
        this.send(peer, { t: "created", room: code, hostToken: token });
    }

    private resume(peer: Peer, member: Member | undefined, msg: Msg, now: number) {
        if (member) return this.error(peer, "BAD_MESSAGE");
        const code = text(msg.room);
        const room = this.findOrRestore(code, now);
        if (!room) return this.error(peer, "NO_ROOM");
        if (!sameHash(room.tokenHash, hash(text(msg.hostToken)))) return this.error(peer, "BAD_TOKEN");
        const previous = room.host;
        if (previous) {
            this.members.delete(previous.id);
            previous.close();
        }
        const wasAway = room.hostAwaySince !== null;
        room.host = peer;
        room.hostAwaySince = null;
        room.lastActivity = now;
        this.rooms.set(code, room);
        this.members.set(peer.id, { room, clientId: null, peer, lastSeen: now });
        this.send(peer, {
            t: "resumed",
            room: code,
            guests: [...room.guests.keys()],
            snapshot: room.snapshot === null ? null : JSON.parse(room.snapshot),
        });
        if (wasAway) this.broadcastToGuests(room, { t: "hostBack" });
    }

    private join(peer: Peer, member: Member | undefined, msg: Msg, now: number) {
        if (member) return this.error(peer, "BAD_MESSAGE");
        const code = text(msg.room);
        const room = this.findOrRestore(code, now);
        if (!room) return this.error(peer, "NO_ROOM");
        if (room.guests.size >= MAX_GUESTS) return this.error(peer, "FULL");
        if (!this.rooms.has(code)) this.rooms.set(code, room);
        const clientId = randomBytes(9).toString("base64url");
        room.guests.set(clientId, peer);
        room.lastActivity = now;
        this.members.set(peer.id, { room, clientId, peer, lastSeen: now });
        this.send(peer, { t: "joined", room: code, you: clientId });
        if (room.host) this.send(room.host, { t: "guestJoined", id: clientId });
        else this.send(peer, { t: "hostAway" });
    }

    private toHost(peer: Peer, member: Member | undefined, msg: Msg, now: number) {
        if (!member || member.clientId === null || !("data" in msg)) return this.error(peer, "BAD_MESSAGE");
        const room = member.room;
        room.lastActivity = now;
        if (room.host) this.send(room.host, { t: "fromGuest", from: member.clientId, data: msg.data });
    }

    private toGuest(peer: Peer, member: Member | undefined, msg: Msg, now: number) {
        if (!member || member.clientId !== null || !("data" in msg)) return this.error(peer, "BAD_MESSAGE");
        const room = member.room;
        room.lastActivity = now;
        const target = room.guests.get(text(msg.to));
        if (target) this.send(target, { t: "fromHost", data: msg.data });
    }

    private snapshot(peer: Peer, member: Member | undefined, msg: Msg, now: number) {
        if (!member || member.clientId !== null || !("data" in msg)) return this.error(peer, "BAD_MESSAGE");
        const room = member.room;
        room.lastActivity = now;
        room.snapshot = JSON.stringify(msg.data ?? null);
        this.store.save(room.code, room.tokenHash, room.snapshot, now);
    }

    private findOrRestore(code: string, now: number): Room | null {
        const room = this.rooms.get(code);
        if (room) return room;
        const stored = this.store.find(code);
        if (!stored) return null;
        const restored = newRoom(stored.room, stored.tokenHash, stored.snapshot, now);
        restored.hostAwaySince = now;
        return restored;
    }

    private closeRoom(room: Room) {
        const peers = [...room.guests.values()];
        this.rooms.delete(room.code);
        if (room.host) peers.push(room.host);
        for (const p of peers) {
            this.members.delete(p.id);
            this.error(p, "NO_ROOM");
            p.close();
        }
    }

    private broadcastToGuests(room: Room, msg: Msg) {
        for (const guest of room.guests.values()) this.send(guest, msg);
    }

    private error(peer: Peer, code: string) {
        this.send(peer, { t: "error", code });
    }

    private send(peer: Peer, msg: Msg) {
        peer.send(JSON.stringify(msg));
    }
}

export function hash(token: string) {
    return createHash("sha256").update(token, "utf8").digest("hex");
}

function sameHash(a: string, b: string) {
    const x = Buffer.from(a, "ascii");
    const y = Buffer.from(b, "ascii");
    return x.length === y.length && timingSafeEqual(x, y);
}

function newRoom(code: string, tokenHash: string, snapshot: string | null, now: number): Room {
    return { code, tokenHash, guests: new Map(), host: null, hostAwaySince: null, lastActivity: now, snapshot };
}

function newRoomCode() {
    // Rejection sampling keeps every letter equally likely (256 is not a multiple of 31).
    const limit = 256 - (256 % ROOM_ALPHABET.length);
    let code = "";
    while (code.length < 5) {
        for (const byte of randomBytes(8)) {
            if (byte < limit && code.length < 5) code += ROOM_ALPHABET[byte % ROOM_ALPHABET.length];
        }
    }
    return code;
}

function text(value: unknown) {
    return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}
