export const API_URL: string = import.meta.env.PUBLIC_API_URL ?? "http://localhost:8080";

export function relayUrl(api = API_URL) {
    return api.replace(/^http/, "ws").replace(/\/$/, "") + "/ws/hexterra";
}

/** Wakes the backend up (Render Free sleeps after 15 minutes). */
export function wakeBackend(api = API_URL) {
    fetch(api.replace(/\/$/, "") + "/healthz").catch(() => {});
}

export type RelayError = "NO_ROOM" | "FULL" | "BAD_TOKEN" | "BAD_MESSAGE";

export type RelayIn =
    | { t: "created"; room: string; hostToken: string }
    | { t: "resumed"; room: string; guests: string[]; snapshot: unknown }
    | { t: "joined"; room: string; you: string }
    | { t: "guestJoined"; id: string }
    | { t: "guestLeft"; id: string }
    | { t: "fromGuest"; from: string; data: unknown }
    | { t: "fromHost"; data: unknown }
    | { t: "hostAway" }
    | { t: "hostBack" }
    | { t: "error"; code: RelayError }
    | { t: "pong" };

export type RelayOut =
    | { t: "create" }
    | { t: "resume"; room: string; hostToken: string }
    | { t: "join"; room: string }
    | { t: "toHost"; data: unknown }
    | { t: "toGuest"; to: string; data: unknown }
    | { t: "snapshot"; data: unknown }
    | { t: "ping" };

type Events = {
    /** Connected (again): the session must (re)introduce itself. */
    open: () => void;
    data: (msg: RelayIn) => void;
    /** Connection lost; a reconnection is under way. */
    drop: () => void;
};

/** A message channel to the relay, in the spirit of PeerJS's DataConnection. */
export interface Transport {
    readonly open: boolean;
    on<E extends keyof Events>(event: E, fn: Events[E]): void;
    send(msg: RelayOut): void;
    close(): void;
}

export interface SocketLike {
    readyState: number;
    onopen: ((ev: unknown) => void) | null;
    onmessage: ((ev: { data: unknown }) => void) | null;
    onclose: ((ev: unknown) => void) | null;
    onerror: ((ev: unknown) => void) | null;
    send(data: string): void;
    close(): void;
}

export type SocketFactory = (url: string) => SocketLike;

export const HEARTBEAT_MS = 25_000;
/** Two heartbeats without any answer: the connection is dead. */
export const SILENCE_MS = 2 * HEARTBEAT_MS + 5_000;
export const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

const OPEN = 1;

export class WsTransport implements Transport {
    private socket: SocketLike | null = null;
    private handlers: { [E in keyof Events]: Events[E][] } = { open: [], data: [], drop: [] };
    private attempt = 0;
    private closed = false;
    private retryTimer: ReturnType<typeof setTimeout> | undefined;
    private heartbeat: ReturnType<typeof setInterval> | undefined;
    private lastHeard = 0;

    constructor(
        private readonly url = relayUrl(),
        private readonly factory: SocketFactory = (u) => new WebSocket(u) as unknown as SocketLike,
    ) {
        this.connect();
    }

    get open() {
        return this.socket?.readyState === OPEN;
    }

    on<E extends keyof Events>(event: E, fn: Events[E]) {
        this.handlers[event].push(fn);
    }

    send(msg: RelayOut) {
        if (this.open) this.socket!.send(JSON.stringify(msg));
    }

    close() {
        this.closed = true;
        clearTimeout(this.retryTimer);
        this.stopHeartbeat();
        this.detach()?.close();
    }

    private connect() {
        let socket: SocketLike;
        try {
            socket = this.factory(this.url);
        } catch {
            this.retry();
            return;
        }
        this.socket = socket;
        socket.onopen = () => {
            this.attempt = 0;
            this.lastHeard = Date.now();
            this.startHeartbeat();
            for (const fn of this.handlers.open) fn();
        };
        socket.onmessage = (ev) => {
            let msg: RelayIn;
            this.lastHeard = Date.now();
            try {
                msg = JSON.parse(String(ev.data));
            } catch {
                return;
            }
            if (msg.t === "pong") return;
            for (const fn of this.handlers.data) fn(msg);
        };
        socket.onclose = () => this.lost(socket);
        socket.onerror = () => this.lost(socket);
    }

    private lost(socket: SocketLike) {
        let wasOpen: boolean;
        if (socket !== this.socket || this.closed) return;
        wasOpen = this.lastHeard > 0;
        this.detach();
        try {
            socket.close();
        } catch {
            /* already closed */
        }
        this.stopHeartbeat();
        if (wasOpen) for (const fn of this.handlers.drop) fn();
        this.lastHeard = 0;
        this.retry();
    }

    private retry() {
        let delay: number;
        if (this.closed) return;
        delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
        this.attempt++;
        this.retryTimer = setTimeout(() => this.connect(), delay);
    }

    private detach() {
        const s = this.socket;
        if (s) s.onopen = s.onmessage = s.onclose = s.onerror = null;
        this.socket = null;
        return s;
    }

    private startHeartbeat() {
        this.stopHeartbeat();
        this.heartbeat = setInterval(() => {
            const s = this.socket;
            if (!s) return;
            if (Date.now() - this.lastHeard > SILENCE_MS) return this.lost(s);
            this.send({ t: "ping" });
        }, HEARTBEAT_MS);
    }

    private stopHeartbeat() {
        clearInterval(this.heartbeat);
    }
}
