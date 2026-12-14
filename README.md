# IPL 2027 Auction — live multiplayer

A room-based auction game for the TATA IPL 2027 player auction. One person creates a room, everyone
else joins with the six-character code from their own phone, each player runs one franchise, and the
auction runs itself: bids respect each team's purse, squad size and overseas limit, and players go
sold or unsold on a shot clock.

Live: https://files.instinct.com/o3bf9b6s74id-ipl-2027-auction-play-live

## Data

- Player list, reserve prices, roles, countries, sets: the official TATA IPL 2027 auction list
  (282 players, 3 December 2026), https://www.iplt20.com/cms/files/jot2qw8s50z1/1C2rzkzPKzoAooxX6DUxJ2/98f575a1549feb25c4834476e1cfd4cb/TATA_IPL_2027_Auction_List_3rd_December.pdf
- Remaining purse, squad size and overseas count per franchise:
  https://www.iplt20.com/auction/2027/teams
- The parsed list is `src/data.ts`. Checks that hold: 282 players, 208 Indian and 74 overseas,
  66 open slots and 25 open overseas slots across the ten teams, and the published reserve-price
  distribution (25 at 200 lakh, 7 at 150, 2 at 125, 16 at 100, 26 at 75, 6 at 50, 4 at 40, 196 at 30).

## How the multiplayer works

There is no server to run. A room is a public pub/sub topic on ntfy.sh. Every client subscribes to
the room topic over server-sent events and publishes its own actions (join, bid) as small JSON
messages; the relay stamps and orders every message, so every client replays the same log and lands
on the same state. The room creator publishes a compact snapshot every few seconds so a late joiner
catches up quickly.

All clients run the same pure reducer (`src/game.ts`), so the auction advances on its own: when the
shot clock expires the first client to reach the deadline publishes the sale, and duplicates are
ignored because they carry the player index they settle.

## Rules

- First bid opens at the player's reserve price; after that the increment is 5 lakh under 1 crore,
  10 lakh under 2 crore, 20 lakh under 3 crore and 25 lakh above.
- A team cannot bid past its remaining purse, past 25 in the squad, or past 8 overseas players.
- Shot clock: 16 seconds to open a player, 12 seconds after each bid.

## Running it

The page is built for the Instinct Files host: `src/main.tsx` mounts the app inside `FileRouter` from
`@instinct/files`, and the host compiles and serves it. `file.json` declares the one external origin
the page may reach (`https://ntfy.sh`). The source is plain React and TypeScript; the game logic in
`src/game.ts` has no DOM dependency and runs under `node --experimental-strip-types`.
