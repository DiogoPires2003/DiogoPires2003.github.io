import type { RelayIn, RelayOut, SocketLike } from "./transport";

/** A WebSocket stand-in for tests: the test plays the server. */
export class FakeSocket implements SocketLike {
    static all: FakeSocket[] = [];
    readyState = 0;
    onopen: ((ev: unknown) => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onclose: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    sent: RelayOut[] = [];
    closed = false;

    constructor(readonly url: string) {
        FakeSocket.all.push(this);
    }

    static latest() {
        return FakeSocket.all[FakeSocket.all.length - 1];
    }

    send(data: string) {
        this.sent.push(JSON.parse(data));
    }

    close() {
        this.closed = true;
        this.readyState = 3;
    }

    accept() {
        this.readyState = 1;
        this.onopen?.({});
    }

    push(msg: RelayIn) {
        this.onmessage?.({ data: JSON.stringify(msg) });
    }

    /** The server side goes away. */
    drop() {
        this.readyState = 3;
        this.onclose?.({});
    }

    last() {
        return this.sent[this.sent.length - 1];
    }
}

export const fakeFactory = (url: string) => new FakeSocket(url);
