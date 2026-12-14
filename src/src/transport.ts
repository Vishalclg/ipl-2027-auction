export type Wire = { id: string; time: number; ev: unknown };

const HTTP = 'https://ntfy.sh';

/**
 * A room is a public pub/sub topic on ntfy.sh. Every client subscribes to the same topic and
 * publishes its own actions to it; the server stamps and orders every message, so all clients
 * replay the same log in the same order. No account or key is needed.
 *
 * Delivery is a server-sent-event stream (an ordinary HTTPS GET, which the page's security policy
 * allows); if the stream cannot be opened, it falls back to polling the same topic.
 */
export class RoomClient {
    readonly topic: string;
    onWire: (w: Wire) => void = () => {};
    onStatus: (s: 'connecting' | 'live' | 'offline') => void = () => {};

    private es: EventSource | null = null;
    private lastId: string | null = null;
    private seen = new Set<string>();
    private stopped = false;
    private retry = 0;
    private timer: number | null = null;
    private pollTimer: number | null = null;
    private failures = 0;

    constructor(code: string) {
        this.topic = `ipl27auction-${code.toLowerCase()}`;
    }

    start() {
        this.connect();
    }

    stop() {
        this.stopped = true;
        if (this.timer) clearTimeout(this.timer);
        if (this.pollTimer) clearTimeout(this.pollTimer);
        const es = this.es;
        this.es = null;
        if (es) {
            try { es.close(); } catch { /* already closed */ }
        }
    }

    private connect() {
        if (this.stopped) return;
        this.onStatus('connecting');
        const since = this.lastId ?? 'all';
        let es: EventSource;
        try {
            es = new EventSource(`${HTTP}/${this.topic}/sse?since=${encodeURIComponent(since)}`);
        } catch {
            this.scheduleRetry();
            return;
        }
        this.es = es;
        es.onopen = () => {
            this.retry = 0;
            this.failures = 0;
            this.onStatus('live');
        };
        es.onmessage = (event: MessageEvent) => this.receive(String(event.data));
        es.onerror = () => {
            if (this.es === es) this.es = null;
            try { es.close(); } catch { /* already closed */ }
            if (this.stopped) return;
            this.failures += 1;
            this.onStatus('offline');
            if (this.failures >= 4) this.startPolling();
            else this.scheduleRetry();
        };
    }

    private receive(data: string) {
        let envelope: { id?: string; time?: number; event?: string; message?: string };
        try {
            envelope = JSON.parse(data);
        } catch {
            return;
        }
        if (envelope.event !== 'message' || !envelope.id) return;
        if (this.seen.has(envelope.id)) return;
        this.seen.add(envelope.id);
        if (this.seen.size > 4000) this.seen = new Set(Array.from(this.seen).slice(-1500));
        this.lastId = envelope.id;
        let body: unknown;
        try {
            body = JSON.parse(String(envelope.message ?? ''));
        } catch {
            return;
        }
        this.onWire({ id: envelope.id, time: Number(envelope.time ?? Math.floor(Date.now() / 1000)), ev: body });
    }

    private scheduleRetry() {
        if (this.stopped) return;
        const wait = Math.min(800 * 2 ** this.retry, 8000);
        this.retry += 1;
        if (this.timer) clearTimeout(this.timer);
        this.timer = window.setTimeout(() => this.connect(), wait);
    }

    private startPolling() {
        if (this.stopped || this.pollTimer) return;
        const run = async () => {
            if (this.stopped) return;
            try {
                const since = this.lastId ?? 'all';
                const res = await fetch(`${HTTP}/${this.topic}/json?poll=1&since=${encodeURIComponent(since)}`);
                if (res.ok) {
                    const text = await res.text();
                    for (const line of text.split('\n')) if (line.trim()) this.receive(line);
                    this.onStatus('live');
                }
            } catch {
                this.onStatus('offline');
            }
            if (!this.stopped) this.pollTimer = window.setTimeout(run, 2500);
        };
        void run();
    }

    async publish(ev: unknown): Promise<void> {
        const res = await fetch(`${HTTP}/${this.topic}`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify(ev),
        });
        if (!res.ok) throw new Error(`Send failed (${res.status})`);
    }
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newRoomCode(): string {
    let out = '';
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
    return out;
}

export function newPlayerId(): string {
    const bytes = new Uint8Array(5);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(36)).join('');
}
