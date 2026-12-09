// Cloudflare Worker for diogo-pires.dev: serves the Astro build as static
// assets and runs the Hexterra relay at /ws/hexterra in a Durable Object.

import { DurableObject } from "cloudflare:workers";
import { RoomManager, type Peer, type SnapshotStore, type StoredRoom } from "./rooms";

interface Env {
    ASSETS: Fetcher;
    RELAY: DurableObjectNamespace<HexterraRelay>;
}

const RELAY_PATH = "/ws/hexterra";
/** Extra origins allowed to open the relay besides the site itself (local development). */
const DEV_ORIGINS = ["http://localhost:4321", "http://localhost:8787"];
const MAX_MESSAGE_CHARS = 512 * 1024;
const SWEEP_MS = 10_000;
const PURGE_MS = 6 * 60 * 60_000;

export default {
    async fetch(request, env): Promise<Response> {
        const url = new URL(request.url);
        if (url.pathname !== RELAY_PATH) return env.ASSETS.fetch(request);
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
            return new Response("Expected a WebSocket upgrade", { status: 426 });
        }
        const origin = request.headers.get("Origin");
        if (origin !== url.origin && !DEV_ORIGINS.includes(origin ?? "")) {
            return new Response("Origin not allowed", { status: 403 });
        }
        // A single relay instance holds every room, like the old server did.
        return env.RELAY.get(env.RELAY.idFromName("relay")).fetch(request);
    },
} satisfies ExportedHandler<Env>;

class SqlSnapshotStore implements SnapshotStore {
    constructor(private readonly sql: SqlStorage) {
        sql.exec(`CREATE TABLE IF NOT EXISTS room_snapshot (
            room TEXT PRIMARY KEY,
            host_token_hash TEXT NOT NULL,
            snapshot TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        )`);
        sql.exec("CREATE INDEX IF NOT EXISTS room_snapshot_updated_at_idx ON room_snapshot (updated_at)");
    }

    save(room: string, tokenHash: string, snapshot: string, now: number) {
        this.sql.exec(
            `INSERT INTO room_snapshot (room, host_token_hash, snapshot, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (room) DO UPDATE SET host_token_hash = excluded.host_token_hash,
                 snapshot = excluded.snapshot, updated_at = excluded.updated_at`,
            room,
            tokenHash,
            snapshot,
            now,
        );
    }

    find(room: string): StoredRoom | null {
        const rows = this.sql
            .exec<{ room: string; host_token_hash: string; snapshot: string }>(
                "SELECT room, host_token_hash, snapshot FROM room_snapshot WHERE room = ?",
                room,
            )
            .toArray();
        return rows.length ? { room: rows[0].room, tokenHash: rows[0].host_token_hash, snapshot: rows[0].snapshot } : null;
    }

    deleteOlderThan(cutoff: number) {
        this.sql.exec("DELETE FROM room_snapshot WHERE updated_at < ?", cutoff);
    }

    isEmpty() {
        return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM room_snapshot").one().n === 0;
    }
}

class SocketPeer implements Peer {
    readonly id = crypto.randomUUID();
    constructor(private readonly socket: WebSocket) {}

    send(text: string) {
        try {
            this.socket.send(text);
        } catch {
            this.close();
        }
    }

    close() {
        try {
            this.socket.close(1000);
        } catch {
            /* already closed */
        }
    }
}

export class HexterraRelay extends DurableObject<Env> {
    private readonly store: SqlSnapshotStore;
    private readonly rooms: RoomManager;
    private alarmAt: number | null = null;
    private lastPurge = 0;

    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        this.store = new SqlSnapshotStore(ctx.storage.sql);
        this.rooms = new RoomManager(this.store);
    }

    async fetch(): Promise<Response> {
        const [client, server] = Object.values(new WebSocketPair());
        const peer = new SocketPeer(server);
        let open = true;
        const closed = () => {
            if (!open) return;
            open = false;
            this.rooms.onClose(peer);
            peer.close();
        };
        server.accept();
        server.addEventListener("message", (ev) => {
            if (typeof ev.data !== "string" || ev.data.length > MAX_MESSAGE_CHARS) {
                try {
                    server.close(1009, "Message too big");
                } catch {
                    /* already closed */
                }
                return closed();
            }
            this.rooms.onMessage(peer, ev.data);
            void this.schedule();
        });
        server.addEventListener("close", closed);
        server.addEventListener("error", closed);
        return new Response(null, { status: 101, webSocket: client });
    }

    async alarm() {
        const now = Date.now();
        this.alarmAt = null;
        this.rooms.sweep();
        if (now - this.lastPurge >= PURGE_MS) {
            this.rooms.purgeSnapshots();
            this.lastPurge = now;
        }
        await this.schedule();
    }

    /** Sweeps every few seconds while rooms are open; otherwise only wakes up to purge old snapshots. */
    private async schedule() {
        const now = Date.now();
        let next: number | null = null;
        if (this.rooms.roomCount > 0) next = now + SWEEP_MS;
        else if (!this.store.isEmpty()) next = now + PURGE_MS;
        if (next === null || (this.alarmAt !== null && this.alarmAt <= next)) return;
        this.alarmAt = next;
        await this.ctx.storage.setAlarm(next);
    }
}
