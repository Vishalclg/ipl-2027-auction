import { PLAYERS, Player } from './data';

export const MAX_SQUAD = 25;
export const MAX_OVERSEAS = 8;
export const BID_MS = 12000;
export const OPEN_MS = 16000;

export type Team = {
    id: string; name: string; color: string; ink: string;
    purse: number; squad: number; overseas: number;
};

// Remaining auction purse and squad size for each franchise.
// Source: https://www.iplt20.com/auction/2027/teams (checked 14 Dec 2026).
export const TEAMS: Team[] = [
    { id: 'CSK', name: 'Chennai Super Kings', color: '#F5C518', ink: '#141414', purse: 2805, squad: 19, overseas: 6 },
    { id: 'DC', name: 'Delhi Capitals', color: '#2C6BED', ink: '#ffffff', purse: 3950, squad: 16, overseas: 4 },
    { id: 'GT', name: 'Gujarat Titans', color: '#1B2A4A', ink: '#ffffff', purse: 875, squad: 22, overseas: 6 },
    { id: 'KKR', name: 'Kolkata Knight Riders', color: '#5A2D8C', ink: '#ffffff', purse: 4165, squad: 17, overseas: 5 },
    { id: 'LSG', name: 'Lucknow Super Giants', color: '#00A3A1', ink: '#062a2a', purse: 4745, squad: 18, overseas: 5 },
    { id: 'MI', name: 'Mumbai Indians', color: '#0B4DA2', ink: '#ffffff', purse: 3025, squad: 16, overseas: 6 },
    { id: 'PBKS', name: 'Punjab Kings', color: '#D31F2E', ink: '#ffffff', purse: 1860, squad: 19, overseas: 6 },
    { id: 'RR', name: 'Rajasthan Royals', color: '#E31E73', ink: '#ffffff', purse: 2705, squad: 19, overseas: 5 },
    { id: 'RCB', name: 'Royal Challengers Bengaluru', color: '#C8102E', ink: '#ffffff', purse: 1415, squad: 20, overseas: 7 },
    { id: 'SRH', name: 'Sunrisers Hyderabad', color: '#F26522', ink: '#141414', purse: 4015, squad: 18, overseas: 5 },
];

export const TEAM_BY_ID: Record<string, Team> = Object.fromEntries(TEAMS.map((t) => [t.id, t]));

export type Member = { name: string; team: string };
export type Buy = { id: number; price: number };
export type TeamState = { purse: number; buys: Buy[] };
export type LogEntry = { k: 'sold' | 'unsold' | 'start' | 'reset' | 'note'; pid?: number; team?: string; price?: number; at: number };

export type State = {
    host: string | null;
    members: Record<string, Member>;
    started: boolean;
    paused: boolean;
    finished: boolean;
    idx: number;
    bid: number;
    leader: string | null;
    deadline: number | null;
    teams: Record<string, TeamState>;
    log: LogEntry[];
};

export function initial(): State {
    const teams: Record<string, TeamState> = {};
    for (const t of TEAMS) teams[t.id] = { purse: t.purse, buys: [] };
    return {
        host: null, members: {}, started: false, paused: false, finished: false,
        idx: 0, bid: 0, leader: null, deadline: null, teams, log: [],
    };
}

export function current(s: State): Player | null {
    return s.idx < PLAYERS.length ? PLAYERS[s.idx] : null;
}

export function slotsLeft(s: State, teamId: string): number {
    const base = TEAM_BY_ID[teamId];
    const t = s.teams[teamId];
    if (!base || !t) return 0;
    return MAX_SQUAD - base.squad - t.buys.length;
}

export function overseasLeft(s: State, teamId: string): number {
    const base = TEAM_BY_ID[teamId];
    const t = s.teams[teamId];
    if (!base || !t) return 0;
    const extra = t.buys.filter((b) => PLAYERS[b.id - 1]?.overseas).length;
    return MAX_OVERSEAS - base.overseas - extra;
}

export function step(bid: number): number {
    if (bid < 100) return 5;
    if (bid < 200) return 10;
    if (bid < 300) return 20;
    return 25;
}

export function nextBid(s: State): number {
    const p = current(s);
    if (!p) return 0;
    return s.bid === 0 ? p.price : s.bid + step(s.bid);
}

export function blockReason(s: State, teamId: string, amount: number): string | null {
    const t = s.teams[teamId];
    const p = current(s);
    if (!t || !p) return 'Not in the auction';
    if (s.leader === teamId) return 'You hold the top bid';
    if (slotsLeft(s, teamId) <= 0) return 'Squad full at 25';
    if (p.overseas && overseasLeft(s, teamId) <= 0) return 'Overseas slots full at 8';
    if (amount > t.purse) return 'Not enough purse left';
    return null;
}

export function canAward(s: State, teamId: string, amount: number): boolean {
    const t = s.teams[teamId];
    const p = current(s);
    if (!t || !p) return false;
    if (slotsLeft(s, teamId) <= 0) return false;
    if (p.overseas && overseasLeft(s, teamId) <= 0) return false;
    if (amount > t.purse) return false;
    return true;
}

function advance(s: State, now: number, entry: LogEntry): State {
    const log = [...s.log, entry].slice(-160);
    const next = s.idx + 1;
    const full = TEAMS.every((t) => slotsLeft(s, t.id) <= 0);
    if (next >= PLAYERS.length || full) {
        return { ...s, finished: true, bid: 0, leader: null, deadline: null, log };
    }
    return { ...s, idx: next, bid: 0, leader: null, deadline: now + OPEN_MS, log };
}

type Ev = { t: string; [k: string]: unknown };

export function apply(s: State, raw: unknown, now: number): State {
    const ev = raw as Ev;
    if (!ev || typeof ev !== 'object' || typeof ev.t !== 'string') return s;
    switch (ev.t) {
        case 'hello': {
            const p = String(ev.p ?? '');
            if (!p) return s;
            const wanted = String(ev.team ?? '');
            const taken = Object.entries(s.members).some(([k, m]) => k !== p && m.team === wanted);
            const team = wanted && TEAM_BY_ID[wanted] && !taken ? wanted : s.members[p]?.team ?? '';
            const name = String(ev.n ?? 'Player').slice(0, 18) || 'Player';
            return { ...s, members: { ...s.members, [p]: { name, team } }, host: s.host ?? (ev.host ? p : null) };
        }
        case 'start': {
            if (s.started || Object.keys(s.members).length === 0) return s;
            return {
                ...s, started: true, paused: false, finished: false, idx: 0, bid: 0, leader: null,
                deadline: now + OPEN_MS, log: [...s.log, { k: 'start', at: now }].slice(-160),
            };
        }
        case 'bid': {
            if (!s.started || s.paused || s.finished) return s;
            if (Number(ev.pidx) !== s.idx) return s;
            const m = s.members[String(ev.p ?? '')];
            if (!m || !m.team) return s;
            const amt = Number(ev.amt);
            if (!Number.isFinite(amt) || amt !== nextBid(s)) return s;
            if (blockReason(s, m.team, amt)) return s;
            return { ...s, bid: amt, leader: m.team, deadline: now + BID_MS };
        }
        case 'sold': {
            if (!s.started || s.finished) return s;
            if (Number(ev.pidx) !== s.idx) return s;
            const p = current(s);
            const team = String(ev.team ?? '');
            const amt = Number(ev.amt);
            if (!p || !TEAM_BY_ID[team] || !Number.isFinite(amt) || amt < p.price) return s;
            if (!canAward(s, team, amt)) return s;
            const t = s.teams[team];
            const teams = { ...s.teams, [team]: { purse: t.purse - amt, buys: [...t.buys, { id: p.id, price: amt }] } };
            return advance({ ...s, teams }, now, { k: 'sold', pid: p.id, team, price: amt, at: now });
        }
        case 'unsold': {
            if (!s.started || s.finished) return s;
            if (Number(ev.pidx) !== s.idx) return s;
            const p = current(s);
            if (!p) return s;
            return advance(s, now, { k: 'unsold', pid: p.id, at: now });
        }
        case 'pause': {
            if (!s.started || s.finished) return s;
            return { ...s, paused: Boolean(ev.v) };
        }
        case 'reset': {
            return { ...initial(), host: s.host, members: s.members };
        }
        case 'snap': {
            const snap = ev.s as State | undefined;
            if (!snap || typeof snap !== 'object') return s;
            if (Number(snap.idx) < s.idx) return s;
            if (Number(snap.idx) === s.idx && (snap.log?.length ?? 0) <= s.log.length) return s;
            return {
                ...s,
                host: snap.host ?? s.host,
                started: Boolean(snap.started), paused: Boolean(snap.paused), finished: Boolean(snap.finished),
                idx: Number(snap.idx) || 0, bid: Number(snap.bid) || 0, leader: snap.leader ?? null,
                deadline: snap.deadline ?? null, teams: snap.teams ?? s.teams, log: snap.log ?? s.log,
                members: { ...snap.members, ...s.members },
            };
        }
        default:
            return s;
    }
}

export function snapshot(s: State): State {
    return { ...s, log: s.log.slice(-40) };
}

export function fmtMoney(lakh: number): string {
    if (lakh >= 100) {
        const cr = lakh / 100;
        return `₹${cr % 1 === 0 ? cr.toFixed(0) : cr.toFixed(2)} Cr`;
    }
    return `₹${Math.round(lakh)} L`;
}
