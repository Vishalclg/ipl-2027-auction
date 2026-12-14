import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileCard } from '@instinct/files';
import { PLAYERS, ROLE_LABEL, setLabel } from './data';
import { RoomClient, newPlayerId, newRoomCode, type Wire } from './transport';
import * as G from './game';

const FILE_URL = 'https://files.instinct.com/o3bf9b6s74id-ipl-2027-auction-play-live';

function TeamBadge({ id, small }: { id: string; small?: boolean }) {
    const team = G.TEAM_BY_ID[id];
    if (!team) return null;
    return (
        <span className={`auc-badge${small ? ' is-small' : ''}`} style={{ background: team.color, color: team.ink }}>
            {team.id}
        </span>
    );
}

function Money({ lakh }: { lakh: number }) {
    return <>{G.fmtMoney(lakh)}</>;
}

export function App() {
    const [pid] = useState(newPlayerId);
    const [name, setName] = useState('');
    const [joinCode, setJoinCode] = useState('');
    const [code, setCode] = useState('');
    const [joined, setJoined] = useState(false);
    const [host, setHost] = useState(false);
    const [status, setStatus] = useState<'connecting' | 'live' | 'offline'>('connecting');
    const [notice, setNotice] = useState('');
    const [, bump] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    const [openTeam, setOpenTeam] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const stateRef = useRef<G.State>(G.initial());
    const roomRef = useRef<RoomClient | null>(null);
    const skewRef = useRef<number | null>(null);
    const settledRef = useRef<number>(-1);
    const settledAtRef = useRef<number>(0);
    const snapRef = useRef<number>(0);
    const pidRef = useRef(pid);
    pidRef.current = pid;

    const serverNow = () => Date.now() - (skewRef.current ?? 0);

    const onWire = useCallback((wire: Wire) => {
        const sample = Date.now() - wire.time * 1000;
        skewRef.current = skewRef.current === null ? sample : Math.min(skewRef.current, sample);
        const next = G.apply(stateRef.current, wire.ev, serverNow());
        if (next !== stateRef.current) {
            stateRef.current = next;
            bump((n) => n + 1);
        }
    }, []);

    const send = useCallback(async (ev: Record<string, unknown>) => {
        const room = roomRef.current;
        if (!room) return;
        try {
            await room.publish(ev);
            setNotice('');
        } catch (err) {
            setNotice(err instanceof Error ? err.message : 'Could not reach the auction');
        }
    }, []);

    const enterRoom = useCallback((roomCode: string, asHost: boolean) => {
        const room = new RoomClient(roomCode);
        roomRef.current = room;
        room.onWire = onWire;
        room.onStatus = setStatus;
        room.start();
        stateRef.current = G.initial();
        settledRef.current = -1;
        setCode(roomCode);
        setHost(asHost);
        setJoined(true);
        const trimmed = name.trim().slice(0, 18);
        void room.publish({ t: 'hello', p: pid, n: trimmed || 'Player', team: '', host: asHost }).catch(() => {
            setNotice('Could not reach the auction server. Check your connection.');
        });
    }, [name, onWire, pid]);

    const leave = useCallback(() => {
        roomRef.current?.stop();
        roomRef.current = null;
        setJoined(false);
        setHost(false);
        stateRef.current = G.initial();
        bump((n) => n + 1);
    }, []);

    // Clock + settlement loop.
    useEffect(() => {
        if (!joined) return;
        const tick = () => {
            setNow(Date.now());
            const s = stateRef.current;
            const me = s.members[pidRef.current];
            if (!s.started || s.paused || s.finished || s.deadline === null) return;
            if (settledRef.current === s.idx) {
                // A sale that never landed must not stall the room: try again after a pause.
                if (Date.now() - settledAtRef.current > 5000) settledRef.current = -1;
                else return;
            }
            if (!me || !me.team) return;
            const order = Object.keys(s.members).sort();
            const rank = Math.max(0, order.indexOf(pidRef.current));
            const grace = 1300 + rank * 600;
            if (serverNow() < s.deadline + grace) return;
            settledRef.current = s.idx;
            settledAtRef.current = Date.now();
            const ev = s.leader && s.bid > 0
                ? { t: 'sold', p: pidRef.current, pidx: s.idx, team: s.leader, amt: s.bid }
                : { t: 'unsold', p: pidRef.current, pidx: s.idx };
            void send(ev).then(() => { settledRef.current = s.idx; }).catch(() => { settledRef.current = -1; });
        };
        const handle = window.setInterval(tick, 300);
        return () => window.clearInterval(handle);
    }, [joined, send]);

    // Host keeps a compact snapshot in the log so late joiners can catch up.
    useEffect(() => {
        if (!joined || !host) return;
        const handle = window.setInterval(() => {
            const s = stateRef.current;
            if (!s.started || s.finished) return;
            if (Date.now() - snapRef.current < 10000) return;
            snapRef.current = Date.now();
            void send({ t: 'snap', p: pidRef.current, s: G.snapshot(s) });
        }, 5000);
        return () => window.clearInterval(handle);
    }, [joined, host, send]);

    useEffect(() => () => roomRef.current?.stop(), []);

    const state = stateRef.current;
    const me = state.members[pid];
    const myTeam = me?.team ?? '';
    const player = G.current(state);
    const members = useMemo(() => Object.entries(state.members), [state]);
    const claimed = useMemo(() => {
        const out: Record<string, string> = {};
        for (const [id, m] of members) if (m.team) out[m.team] = id === pid ? 'You' : m.name;
        return out;
    }, [members, pid]);

    const memberName = (teamId: string) =>
        Object.values(state.members).find((m) => m.team === teamId)?.name ?? '';
    const invite = `IPL 2027 auction, live now. Open ${FILE_URL} and join room ${code}`;

    const copyInvite = async () => {
        try {
            await navigator.clipboard.writeText(invite);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2500);
        } catch {
            setNotice('Copy the invite from the box below.');
        }
    };

    const teamCard = (t: G.Team) => {
        const owner = claimed[t.id];
        const mine = owner === 'You';
        return (
            <button
                key={t.id}
                type="button"
                className={`auc-teamcard${mine ? ' is-mine' : ''}${owner && !mine ? ' is-taken' : ''}`}
                disabled={Boolean(owner) && !mine}
                onClick={() => void send({ t: 'hello', p: pid, n: name.trim() || 'Player', team: t.id })}
            >
                <span className="auc-teaminfo">
                    <TeamBadge id={t.id} />
                    <span className="auc-teamname">{t.name}</span>
                </span>
                <span className="auc-teamfacts">
                    <Money lakh={t.purse} /> purse · {t.squad} in squad · {t.overseas} overseas
                </span>
                <span className="auc-teamowner">{mine ? 'You' : owner ?? `${G.MAX_SQUAD - t.squad} slots open`}</span>
            </button>
        );
    };

    if (!joined) {
        return (
            <FileCard>
                <div className="auc">
                    <p className="auc-kicker">TATA IPL 2027 player auction · 282 players · 10 teams</p>
                    <h1 className="auc-title">Run the auction with your friends</h1>
                    <p className="auc-lede">
                        Every team bids from its own phone on the real 2027 auction list, with each franchise&rsquo;s
                        actual remaining purse. One person creates a room, everyone else joins with the code.
                    </p>
                    <label className="auc-label" htmlFor="auc-name">Your name</label>
                    <input
                        id="auc-name"
                        className="auc-input"
                        value={name}
                        maxLength={18}
                        placeholder="Vishal"
                        onChange={(e) => setName(e.target.value)}
                    />
                    <button className="auc-primary" type="button" onClick={() => enterRoom(newRoomCode(), true)}>
                        Create a room
                    </button>
                    <div className="auc-or">or join with a code</div>
                    <div className="auc-joinrow">
                        <input
                            className="auc-input auc-codeinput"
                            value={joinCode}
                            maxLength={8}
                            placeholder="ROOM CODE"
                            aria-label="Room code"
                            onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                        />
                        <button
                            className="auc-secondary"
                            type="button"
                            disabled={joinCode.length < 4}
                            onClick={() => enterRoom(joinCode, false)}
                        >
                            Join
                        </button>
                    </div>
                    {notice ? <p className="auc-error">{notice}</p> : null}
                    <p className="auc-fine">
                        Player list, reserve prices and purses are from the official IPL auction list of 3 December
                        2026 and the IPL auction teams page. Prices in lakh and crore.
                    </p>
                </div>
            </FileCard>
        );
    }

    const share = (
        <div className="auc-share">
            <div>
                <span className="auc-sharelabel">Room</span>
                <strong className="auc-roomcode">{code}</strong>
            </div>
            <button className="auc-secondary" type="button" onClick={copyInvite}>
                {copied ? 'Invite copied' : 'Copy invite'}
            </button>
        </div>
    );

    const teamPicker = (
        <div className="auc-picker">
            <h2 className="auc-h2">{myTeam ? 'Your franchise' : 'Pick a franchise'}</h2>
            <p className="auc-lede">
                Each franchise starts with its real remaining purse and squad size. Teams already taken by someone
                else are greyed out.
            </p>
            <div className="auc-teamgrid">{G.TEAMS.map(teamCard)}</div>
        </div>
    );

    if (!state.started) {
        return (
            <FileCard>
                <div className="auc">
                    {share}
                    {myTeam ? null : teamPicker}
                    <div className="auc-waiting">
                        <h2 className="auc-h2">In the room</h2>
                        <ul className="auc-members">
                            {members.map(([id, m]) => (
                                <li key={id}>
                                    {m.team ? <TeamBadge id={m.team} small /> : <span className="auc-noteam">?</span>}
                                    <span>{m.name}{id === pid ? ' (you)' : ''}</span>
                                    {state.host === id ? <em>host</em> : null}
                                </li>
                            ))}
                        </ul>
                        {myTeam ? (
                            <button
                                className="auc-primary"
                                type="button"
                                onClick={() => void send({ t: 'start', p: pid })}
                            >
                                Start the auction
                            </button>
                        ) : (
                            <p className="auc-fine">Pick a franchise to join the bidding.</p>
                        )}
                        <p className="auc-fine">
                            {members.length} in the room. The auction runs on this page; keep it open while you play.
                        </p>
                    </div>
                    {notice ? <p className="auc-error">{notice}</p> : null}
                    <button className="auc-link" type="button" onClick={leave}>Leave room</button>
                </div>
            </FileCard>
        );
    }

    const remaining = state.deadline === null ? 0 : Math.max(0, state.deadline - serverNow());
    const bidWindow = state.bid > 0 ? G.BID_MS : G.OPEN_MS;
    const pct = Math.max(0, Math.min(100, (remaining / bidWindow) * 100));
    const amount = G.nextBid(state);
    const blocked = myTeam ? G.blockReason(state, myTeam, amount) : 'Pick a franchise';
    const purse = myTeam ? state.teams[myTeam].purse : 0;
    const bidLabel = state.bid === 0 ? `Open at ${G.fmtMoney(amount)}` : `Bid ${G.fmtMoney(amount)}`;

    return (
        <FileCard>
            <div className="auc">
                {share}
                {state.finished ? (
                    <div className="auc-finish">
                        <h2 className="auc-h2">Auction complete</h2>
                        <p className="auc-lede">
                            {PLAYERS.length} players went under the hammer. Here is where every squad landed.
                        </p>
                    </div>
                ) : null}

                {player && !state.finished ? (
                    <section className="auc-stage">
                        <div className="auc-player">
                            <p className="auc-kicker">
                                {setLabel(player.set)} · player {state.idx + 1} of {PLAYERS.length}
                            </p>
                            <h2 className="auc-name">{player.name}</h2>
                            <p className="auc-meta">
                                {player.country} · {ROLE_LABEL[player.role]} · {player.age} yrs · {player.bat}
                                {player.bowl ? ` · ${player.bowl}` : ''}
                            </p>
                            <p className="auc-tags">
                                <span>{player.cat}</span>
                                <span>Base {G.fmtMoney(player.price)}</span>
                                {player.overseas ? <span>Overseas</span> : <span>Indian</span>}
                            </p>
                        </div>
                        <div className="auc-live">
                            <p className="auc-kicker">{state.bid > 0 ? 'Current bid' : 'Reserve price'}</p>
                            <p className="auc-amount"><Money lakh={state.bid > 0 ? state.bid : player.price} /></p>
                            <p className="auc-leader">
                                {state.leader ? <><TeamBadge id={state.leader} small /> {memberName(state.leader)}</> : 'No bids yet'}
                            </p>
                            <div className="auc-bar"><i style={{ width: `${pct}%` }} /></div>
                            <p className="auc-clock">{state.paused ? 'Paused' : `${Math.ceil(remaining / 1000)}s`}</p>
                        </div>
                    </section>
                ) : null}

                {!state.finished && !myTeam ? (
                    <div className="auc-actions">
                        <h3 className="auc-h3">Join the bidding</h3>
                        <p className="auc-fine">
                            The auction is running. Pick a free franchise and you are in from the current player.
                        </p>
                        <div className="auc-teamgrid">{G.TEAMS.filter((t) => !claimed[t.id]).map(teamCard)}</div>
                    </div>
                ) : null}

                {!state.finished && myTeam ? (
                    <div className="auc-actions">
                        <button
                            className="auc-primary auc-bid"
                            type="button"
                            disabled={Boolean(blocked) || state.paused || state.finished}
                            onClick={() => void send({ t: 'bid', p: pid, pidx: state.idx, amt: amount })}
                        >
                            {bidLabel}
                        </button>
                        <p className="auc-blocked">
                            {blocked
                                ? blocked
                                : `You hold ${G.fmtMoney(purse)}. ${G.slotsLeft(state, myTeam)} slots and ${G.overseasLeft(state, myTeam)} overseas slots open.`}
                        </p>
                        <div className="auc-smallcontrols">
                            <button className="auc-link" type="button" onClick={() => void send({ t: 'unsold', p: pid, pidx: state.idx })}>
                                Skip player
                            </button>
                            <button className="auc-link" type="button" onClick={() => void send({ t: 'pause', p: pid, v: !state.paused })}>
                                {state.paused ? 'Resume' : 'Pause'}
                            </button>
                        </div>
                    </div>
                ) : null}

                {notice ? <p className="auc-error">{notice}</p> : null}

                <section className="auc-teams">
                    <h3 className="auc-h3">Teams</h3>
                    <div className="auc-board">
                        {G.TEAMS.map((t) => {
                            const ts = state.teams[t.id];
                            const slots = G.slotsLeft(state, t.id);
                            const os = G.overseasLeft(state, t.id);
                            const owner = Object.entries(state.members).find(([, m]) => m.team === t.id)?.[1].name;
                            const isOpen = openTeam === t.id;
                            return (
                                <div key={t.id} className={`auc-boardrow${state.leader === t.id ? ' is-leading' : ''}`}>
                                    <button
                                        type="button"
                                        className="auc-boardmain"
                                        onClick={() => setOpenTeam(isOpen ? null : t.id)}
                                        aria-expanded={isOpen}
                                    >
                                        <TeamBadge id={t.id} />
                                        <span className="auc-boardname">{t.name}</span>
                                        <span className="auc-boardowner">{owner ?? 'unclaimed'}</span>
                                        <span className="auc-boardpurse"><Money lakh={ts.purse} /></span>
                                        <span className="auc-boardslots">{slots} slots · {os} OS</span>
                                    </button>
                                    {isOpen ? (
                                        <div className="auc-squad">
                                            <p className="auc-fine">
                                                Retained {t.squad} · bought {ts.buys.length} · spent{' '}
                                                <Money lakh={t.purse - ts.purse} />
                                            </p>
                                            {ts.buys.length ? (
                                                <ul>
                                                    {ts.buys.map((b) => (
                                                        <li key={b.id}>
                                                            <span>{PLAYERS[b.id - 1]?.name}</span>
                                                            <span><Money lakh={b.price} /></span>
                                                        </li>
                                                    ))}
                                                </ul>
                                            ) : (
                                                <p className="auc-fine">No buys yet.</p>
                                            )}
                                        </div>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                </section>

                <section className="auc-log">
                    <h3 className="auc-h3">Auction log</h3>
                    <ul>
                        {[...state.log].reverse().slice(0, 24).map((entry, index) => {
                            const p = entry.pid ? PLAYERS[entry.pid - 1] : null;
                            if (entry.k === 'start') return <li key={`${entry.at}-${index}`}>Auction started</li>;
                            if (entry.k === 'reset') return <li key={`${entry.at}-${index}`}>Auction reset</li>;
                            if (entry.k === 'unsold') return <li key={`${entry.at}-${index}`}><em>Unsold</em> {p?.name}</li>;
                            return (
                                <li key={`${entry.at}-${index}`}>
                                    <TeamBadge id={entry.team ?? ''} small /> {p?.name}
                                    {entry.price ? <> for <Money lakh={entry.price} /></> : null}
                                </li>
                            );
                        })}
                    </ul>
                </section>

                <div className="auc-smallcontrols">
                    <span className={`auc-dot is-${status}`}>{status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting' : 'Reconnecting'}</span>
                    {state.finished || host ? (
                        <button className="auc-link" type="button" onClick={() => void send({ t: 'reset', p: pid })}>
                            New auction
                        </button>
                    ) : null}
                    <button className="auc-link" type="button" onClick={leave}>Leave</button>
                </div>
            </div>
        </FileCard>
    );
}
