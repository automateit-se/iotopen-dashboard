# IoT Open Dashboard

A generic, configurable dashboard on top of [IoT Open](https://iotopen.se) (Lynx). It shows one dashboard per installation, and **everything it shows is configured in IoT Open itself**: simple settings as metadata on installations, devices and functions, and the layout as a JSON file in the installation's File API.

The app has **no backend and no database of its own**:

- **Sign-in, users and permissions** are IoT Open's. Two ways to sign in:
  - *Username (E-mail) and password* via `POST /api/v2/auth`, with two-factor authentication. IoT Open answers with `next_step` and a temporary token, and the code is sent with `PUT /api/v2/auth`. Such a session can expire.
  - *API key* created under the user in IoT Open. It is used directly as `X-API-Key` (and as the MQTT password), checked with `GET /api/v2/user/me`, and does not expire. This suits a wall screen. Signing out does not call `DELETE /auth` for an API key, so the key stays valid in IoT Open.
  - *Direct link* (e.g. a QR code for visitors): `https://<dashboard>/#/i/<installation id>?token=<API key>` (or just `#token=<API key>`) signs in with that API key and opens the installation. The key stays after the `#`, so it is never sent to the server, and it is removed from the address bar at once and kept in `sessionStorage` only (this tab). A link is for the dashboard's own IoT Open server (`LYNX_URL`), never a server saved earlier in the browser; add `&server=<host>` for another server. When someone is already signed in, or the link names another server, the dashboard first shows the link's account and server next to who is signed in now, and only signs in with *Byt konto*. A remembered sign-in stays and is used again when the tab signs out or is closed. Use a key for a user with read-only access to that installation, and delete the key in IoT Open when it should stop working.
  - With *Remember me* (*Kom ihåg mig*) the token is kept in the browser's `localStorage`, otherwise in `sessionStorage` for the tab only.
- **Server**: the sign-in page shows which IoT Open server is used (*Server: lynx.iotopen.se*). The default is the container's `LYNX_URL`. With *Change* (*Ändra*) the user can type another server, e.g. `lynx.example.com`. After a successful sign-in that address is saved in this browser (`localStorage`) and used until the user changes it or chooses *Default* (*Standard*). Only `https://` addresses without a path are accepted (plain `http://` only for `localhost`). The default server is reached through the container's proxy; another server is called directly from the browser, which works because IoT Open allows CORS. `CUSTOM_SERVERS=false` turns the choice off.
- **Live values** arrive over MQTT on a WebSocket (`/mqtt`) with the same token. Without MQTT everything is re-read over REST every 30 s. The header shows *Live* (green) or *Polling*. A connection that dies without the browser noticing (the computer slept, the phone changed network) is found by the keep-alive: no answer to a ping within a minute, or within 5 s of the page coming back to the foreground, and the dashboard connects again. After every reconnect the values are re-read and widgets with history (graphs, Minigraf, thermostat, timeline, map, heat map) read what came in meanwhile, keeping what they show until it is there, so a page left open does not need a reload.
- **Edge client offline**: the dashboard also follows the edge client's connection to IoT Open, which its MQTT bridge publishes on `<client_id>/box/event/status` (retained `1` / `0`). When it is `0`, the *Live* badge turns into a yellow *Edge client offline*, and widgets whose values have not been updated since are greyed out with an *Offline* badge: values that come through the edge client stop while it is away. A value that arrives after the outage came from another source (for example an integration that publishes to IoT Open directly), so its widget stays as it is. The outage starts when IoT Open's status API says the bridge last went `0`; only when that is not known does the dashboard count from when it learned of it. Commands to functions behind the edge client are not sent; the widget says *Edge clienten är offline - kommandot skickades inte* instead, so nothing switches unexpectedly much later. Everything goes back to normal when the bridge publishes `1`.
- **Changes in IoT Open** (devices, functions, installation metadata, files) arrive as `<client_id>/evt/<type>/updated` events, so nothing is polled while MQTT is connected.
- **Control**: switches, set points and dimmers publish to `<client_id>/<topic_write>` (topics starting with `set/obj/…`).
- **Container**: nginx (non-root, port 8080). It serves the app and, by default (`API_MODE=proxy`), proxies `/api/*` and `/mqtt` to one fixed IoT Open address (`LYNX_URL`), so with the default server the browser only talks to its own origin. With `API_MODE=direct` the browser talks to `LYNX_URL` itself and the container only serves the app, see [Proxy or direct](#proxy-or-direct).

See [SECURITY.md](SECURITY.md) for the security model and deployment checklist.

> The user interface is in Swedish. UI labels in this document are given in English with the Swedish label in parentheses.

## Architecture

![Architecture: browser, container, IoT Open and data sources](docs/architecture.png)

- **Browser**: the React app talks REST (`lynx.js`) and MQTT over WebSocket (`mqtt.js`) to its own origin, or directly to another IoT Open server chosen on the sign-in page.
- **Reverse proxy** (optional, part of the deployment): TLS, an access gate and an optional sub-path.
- **Container**: nginx serves the built app and, in the default proxy mode, proxies `/api/v2`, `/api/v3beta/log` and `/mqtt` to one fixed IoT Open address.
- **IoT Open (Lynx)** is the master for data, users, permissions and the dashboard configuration (metadata and `dashboard-layout.json`).
- **Data sources** are whatever feeds the installation: a generic subsystem, an edge device, an AI sensor or similar, for example a Raspberry Pi with the [IoT Open Edge Client](https://lynx.iotopen.se/tech/guides/gateways/raspberrypi/), a gateway or an integration such as Home Assistant. They publish values to `obj/…` and act on `set/obj/…`. The dashboard never talks to them directly.

## Getting started

```bash
# Production
docker build -t iotopen-dashboard .
docker run -p 8080:8080 -e LYNX_URL=https://lynx.iotopen.se iotopen-dashboard

# Fully local demo against a mock of IoT Open
docker compose --profile demo up --build     # http://localhost:8081  demo@example.com / demo

# Development
npm install
npm run dev:mock          # mock API + MQTT on :8787
npm run dev               # Vite on :5173, proxies /api and /mqtt to the mock
LYNX_URL=https://lynx.iotopen.se npm run dev   # against a real instance (PowerShell: $env:LYNX_URL="https://lynx.iotopen.se"; npm run dev)
```

The mock (`mock/server.mjs`, no dependencies) implements the parts of the IoT Open API the dashboard uses, including MQTT (with `+`/`#` wildcards and a few topics without functions for the MQTT widget), `evt/*` events, aggregation and the rejection of empty metadata values. Test logins: `demo@example.com` / `demo`, API key `demo-api-key`, and `twofa@example.com` / `demo` with code `123456`. `curl -X POST 'http://localhost:8787/mock/edge?up=0'` takes the demo installation's edge client offline (`?up=1` brings it back). `curl -X POST 'http://localhost:8787/mock/files?fail=1'` makes every file read fail (`?fail=0` ends it), to try how the dashboard handles a layout file it cannot read. The installation *Gården* has an *Energi* page with made-up sun, wind, a battery, three loads, meter readings and battery metadata for the key figures, and 35 days of spot prices (tomorrow's are published at 13:00, like the real ones).

> If the project folder is in a synced folder (Nextcloud, OneDrive …), run `npm install` in a copy outside it so `node_modules` is not synced.

### Building the container on GitHub

`.github/workflows/container.yml` builds the image for amd64 and arm64 and publishes it to GitHub Container Registry:

- a push to `main` gives `ghcr.io/<owner>/<repo>:main` and `:sha-<short>`
- the tag `v1.2.3` gives `:1.2.3`, `:1.2` and `:latest`
- pull requests are built but not published

The version shown centred at the bottom of the page comes from the build argument `APP_VERSION`: the tag for a release, and the latest release tag for builds of `main` and pull requests. Local builds without it use `version` in `package.json`.

```bash
docker run -d -p 8080:8080 -e LYNX_URL=https://lynx.iotopen.se ghcr.io/<owner>/<repo>:latest
```

If the repository is private the package is private too. Then `docker login ghcr.io` with a token that has `read:packages` is needed, or the package can be made public under *Package settings* on GitHub.

### Environment variables (container)

| Variable                  | Default                   | Meaning                                                                                                                                                         |
|---------------------------|---------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `LYNX_URL`                | `https://lynx.iotopen.se` | IoT Open instance that `/api` and `/mqtt` are forwarded to                                                                                                      |
| `ALLOWED_LYNX_HOSTS`      | `lynx.iotopen.se`         | Allowed host names for `LYNX_URL`. The container refuses to start otherwise                                                                                     |
| `ALLOW_INSECURE_LYNX_URL` | `false`                   | `true` allows `http://` (only for the local demo)                                                                                                               |
| `APP_TITLE`               | `Dashboard`               | Name next to the IoT Open logo in the header and on the sign-in page. One line, without quotes, backslashes, `$`, `<` or `>` (the container refuses to start otherwise) |
| `LIVE_UPDATES`            | `true`                    | `false` turns MQTT off; only polling is used                                                                                                                    |
| `BASE_PATH`               | *(empty)*                 | Path prefix the container itself serves under, e.g. `/dashboard` (no trailing slash). Only needed when a reverse proxy forwards the prefix unchanged, see below |
| `CUSTOM_SERVERS`          | `true`                    | `true` lets users type another IoT Open server on the sign-in page (saved in their browser; the CSP then allows `https:`/`wss:` connections). `false` = only `LYNX_URL` |
| `MAP_TILES`               | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Map tiles for the *Tracker* widget: an `https://` URL template with `{z}`, `{x}` and `{y}`. Its origin is added to the CSP `img-src`. Empty = no map background (only the tracks are drawn). For heavy use, run or rent a tile server rather than using OpenStreetMap's public one, see their [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) |
| `MAP_ATTRIBUTION`         | `© OpenStreetMap-bidragsgivare` | Attribution shown in the corner of the map                                                                                                                 |
| `SHARE_EMAIL`             | `""`                      | Turns on sharing (*Dela*): the address template for the IoT Open users that shares create, with one `{id}` (16 random letters a-z), e.g. `dashboard+{id}@example.com`. Use an address whose mail reaches you, e.g. with plus addressing or a catch-all, in case IoT Open sends mail to it. Empty = no sharing |
| `TRUSTED_PROXIES`         | *(empty)*                 | The reverse proxies or load balancers in front of the container, as IP addresses or CIDRs, comma separated (e.g. `10.0.0.0/8`). Their `X-Forwarded-For` then gives each client's own address, for the login rate limit and in what is forwarded to IoT Open. Empty = the connecting address is the client, so behind a proxy all users count as one. List only your own proxies |
| `API_MODE`                | `proxy`                   | `proxy`: the browser talks to this container, which relays `/api` and `/mqtt` to `LYNX_URL`. `direct`: the browser talks to `LYNX_URL` itself and the container only serves the app (`/api` and `/mqtt` answer 404) |

### Proxy or direct

With `API_MODE=proxy` (default) the browser only talks to the dashboard's own origin and nginx relays API and MQTT traffic to `LYNX_URL`. This works where browsers can reach the dashboard but not IoT Open, and IoT Open only sees the server's address.

With `API_MODE=direct` the browser calls `LYNX_URL` itself, exactly as it does for a server typed on the sign-in page. TLS then runs end to end between the browser and IoT Open: passwords, tokens, API keys and MQTT traffic do not pass through the container or through a TLS-terminating proxy or tunnel in front of it (for example a CDN or Cloudflare Tunnel), and IoT Open applies its own rate limits per user. It requires that the browser can reach `LYNX_URL` and that IoT Open allows CORS from the dashboard's origin, which it does today. With `CUSTOM_SERVERS=false` the CSP `connect-src` then allows exactly `'self'` and `LYNX_URL` (https and wss).

```yaml
    environment:
      LYNX_URL: https://lynx.iotopen.se
      API_MODE: direct
      CUSTOM_SERVERS: "false"   # optional: only LYNX_URL, narrowest CSP
```

### Running under a sub-path

The app only uses URLs relative to the directory it is served from (API, MQTT, `config.json`, assets, images), so the same image works at `https://host/` and at `https://host/dashboard/`. The health check is always `/healthz`.

- **Reverse proxy strips the prefix** (most common) – nothing to configure:

  ```nginx
  location /dashboard/ {
      proxy_pass http://dashboard:8080/;          # trailing slash: /dashboard/x -> /x
      proxy_http_version 1.1;
      proxy_set_header Upgrade $http_upgrade;     # MQTT over WebSocket
      proxy_set_header Connection "upgrade";
      proxy_read_timeout 3600s;
  }
  ```
- **Reverse proxy keeps the prefix** – set `BASE_PATH=/dashboard`. The container then serves everything under `/dashboard/` and removes the prefix before forwarding to IoT Open.

The page needs the trailing slash (`/dashboard/`). With `BASE_PATH` the container redirects `/dashboard` to `/dashboard/`; behind a prefix-stripping proxy, let the proxy do that redirect (e.g. `location = /dashboard { return 301 /dashboard/; }`).

### Local dashboard on the edge client

The edge app [Local dashboard](https://github.com/automateit-se/edge-app-local-dashboard) serves this dashboard on the installation's local network, also without internet. It uses the same code, built as one self-contained HTML file: `npm run build:local` writes `dist-local/iotopen-dashboard-local.html` (scripts, styles and logos inlined), and every release gets that file attached by the `local` workflow. The app downloads it when it starts.

In the app, `/config.json` has a `local` section, which switches the dashboard to local mode:

- one installation, no sign-in to IoT Open and no list of installations; editing is hidden (the dashboard is edited in the cloud),
- the app acts as a read-only IoT Open for the installation (REST and MQTT over WebSocket), so widgets work as in the cloud,
- the pages, the start page and the widget types that are shown can be chosen per app instance, and a kiosk mode hides the header,
- access as set on the app: open, a PIN for control (*Lås upp* in the header) or a password for everything,
- the footer says whether the app can reach IoT Open, and the *Live* badge turns into a yellow *Lokalt* when it cannot: the screen is connected, but only to what is on the installation (values and control), with the history the app has kept.

## Configuration in IoT Open

### On the installation (metadata)

| Key                                   | Meaning                                                                                                                                                                           |
|---------------------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `dashboard.title`                     | Dashboard heading. Empty = the installation's name                                                                                                                                |
| `dashboard.admins`                    | Who may edit: user ids or e-mail addresses, comma separated. Empty = everyone. This only controls the editing UI; IoT Open still rejects writes the account has no right to (403) |
| `dashboard.color_primary`             | Primary colour: header, headings, selected buttons. Default `#0D3E53`                                                                                                             |
| `dashboard.color_widget`              | Default widget colour and "on" state in timelines. Default = primary colour (light blue `#B4DBEA` in dark mode)                                                                   |
| `dashboard.color_accent`              | Primary buttons (*Klar*, *Spara*, *Logga in*). Default `#F6A53E`                                                                                                                  |
| `dashboard.color_header`              | Header background. Default = primary colour                                                                                                                                       |
| `dashboard.color_title`               | Colour of the installation title at the top of the dashboard. Default = primary colour, light mode                                                                                |
| `dashboard.color_background`          | Page background (light mode). Default `#EDF6FA`                                                                                                                                   |
| `dashboard.color_warning`             | Tile colour at status 1 (Warning). Default `#F6A53E`                                                                                                                              |
| `dashboard.color_critical`            | Tile colour at status 2 (Critical). Default `#D32F2F`                                                                                                                             |
| `dashboard.color_info_background`     | Info box background (e.g. the edit-mode hint). Default `#EDF6FA`, light mode                                                                                                      |
| `dashboard.color_info_text`           | Info box text. Default = primary colour, light mode                                                                                                                               |
| `dashboard.color_range_background`    | Frame around the time range buttons (1 h, 24 h …). Default `#E2EFF5`, light mode                                                                                                  |
| `dashboard.color_range_text`          | Text of buttons that are not selected. Default `#4F6B78`, light mode                                                                                                              |
| `dashboard.color_range_selected`      | Background of the selected range. Default white, light mode                                                                                                                       |
| `dashboard.color_range_selected_text` | Text of the selected range. Default `#0D2E3D`, light mode                                                                                                                         |

All colours can be edited in the dashboard under *Edit → Settings* (*Redigera → Inställningar*, with a colour picker), or directly in Lynx. Values must be valid CSS colours; anything else is ignored. An empty field removes the key and restores the default.

### On a function or device (metadata)

A function or device appears on the dashboard when it has `dashboard.widget`. Everything can be set in the dashboard's edit mode or directly in Lynx.

| Key                  | Values                                                                                                                                                                                                                                          |
|----------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `dashboard.widget`   | Function: `value`, `chart`, `gauge`, `switch`, `status`, `number`, `button`, `consumption`, `sum`. Device: `card`. Several types comma separated, e.g. `switch,button`, give one widget each. Empty = not shown                                                         |
| `dashboard.nickname` | Display name. Empty = `meta.name`                                                                                                                                                                                                               |
| `dashboard.color`    | Any CSS colour, e.g. `#0f766e`                                                                                                                                                                                                                  |
| `dashboard.icon`     | Icon name: `bolt`, `thermometer`, `droplet`, `power`, `lightbulb`, `gauge`, `door`, `lift`, `wind`, `home`, `chart`, `alert`, `sun`, `fan`, `lock`, `signal`, `battery`, `device`, `bell`, `link`, `map`. Empty = IoT Open's standard `icon` key if it is one of these |
| `dashboard.timeline` | Name of a timeline. All functions with the same name become rows in one timeline widget                                                                                                                                                         |
| `dashboard.chart`    | Name of a multi-series graph. All functions with the same name are drawn as lines in one graph                                                                                                                                                  |
| `dashboard.tracker`  | Name of a map (*Tracker*). All functions with the same name are drawn on one map, one track per device                                                                                                                                         |
| `dashboard.energy`   | The function's part in the energy flow (*Energiflöde*): `solar`, `wind`, `backup`, `grid`, `battery`, `soc` or `load`; or a meter reading for the key figures (*Nyckeltal energi*): `bought`, `sold`, `produced`, `charged` or `discharged`. See *Energy flow* and *Key figures* below |
| `dashboard.kpi`      | The key figures' role (`bought` … `discharged`) of a function whose `dashboard.energy` is a role in the energy flow, e.g. a wind turbine's power as `produced`. Set by the editor |
| `dashboard.energy_sign` | `export_positive` on a `grid` or `battery` function of the energy flow that counts plus when selling or discharging (*Omvänt tecken*). Empty = plus when buying or charging |
| `dashboard.limits`   | Limits for status OK / Warning / Critical, e.g. `-w<18,>21 -c<16,>22` (see below)                                                                                                                                                               |
| `dashboard.color_<x>` | Colour for the state `state_<x>`, e.g. `dashboard.color_armed = #dc2626`. Fills a *value* widget, colours the dot of a *status* widget                                                                                                         |
| `dashboard.press`    | *button*: value sent to `topic_write` while the button is pressed. Empty = `1`                                                                                                                                                                  |
| `dashboard.release`  | *button*: value sent when the button is released. Empty = nothing is sent                                                                                                                                                                       |
| `dashboard.press_msg` / `dashboard.release_msg` | *button* (under *Avancerat*): text sent as `msg` together with the value when pressed / released |
| `dashboard.on_msg` / `dashboard.off_msg` | *switch* (under *Avancerat*): text sent as `msg` when switched on / off |
| `dashboard.topic`    | *switch* / *button* (under *Avancerat*): where to publish instead of `topic_write`. Either the name of one of the function's `topic_*` keys (e.g. `topic_write_2`) or a topic without the client id (e.g. `set/obj/gate/1`) |

The dashboard also reads IoT Open's standard function metadata ([meta keys](https://lynx.iotopen.se/tech/docs/platform/devxfuncx/meta-keys.html)): `name`, `format`, `unit`, `icon`, `visible`, `topic_read`, `topic_write`, `topic_read_onoff`, `topic_write_onoff`, `min`, `max`, and the `state_<x>` / `text_<x>` pairs (`on`/`off`, `open`/`closed`, `true`/`false`, `movement`/`nomovement` …).

**Several widgets per function.** `dashboard.widget = switch,button` shows the same function as both a switch and a push button. Name, icon, limits and states are shared; size, order and colour are per widget. With several widgets the colour is stored per widget in the layout file, and `dashboard.color` is the fallback. Removing one widget takes its type out of the list.

**Extra widgets of the same type.** A function can also get several widgets of the same type, e.g. four push buttons on one function that send 10, 20, 73 and 94. Pick the function again in *Add widget* and choose a type it already has: the new widget is stored only in the layout file under `x:<n>` with `type` and `ref` (`f:<function id>` or `d:<device id>`). Its own `label`, `icon`, `color`, `press`, `release`, `press_msg`, `release_msg`, `on_msg`, `off_msg` and `topic` are laid over the function's metadata, so name, icon, colour and control settings apply only to that widget, while limits and states are still read from the function. If the function is deleted in IoT Open the widget is shown as *Saknas* in edit mode and can be removed.

**Pages.** The dashboard can be split into pages, e.g. *Energi* or *Omsorg*, shown as tabs above the widgets. In edit mode *Ny sida* creates a page and the cog edits the current one: name, icon and its own base colours (empty = the installation's colours). The arrows move the page left or right. Each page has its own address, `#/i/<installation id>/p/<page id>`, so it can be bookmarked; the first page is `#/i/<installation id>`. A widget is moved to another page with the page menu in its header in edit mode. Removing a page moves its widgets to the first page. A link button can go to a page instead of a web address (*Knappen går till → Sida i dashboarden*). Pages are stored in the layout file, so they apply to everyone who opens the installation.

**Swiping between pages.** On a phone or tablet a swipe sideways over the widgets goes to the next or previous page (no wrap-around at the ends). A swipe that starts on a control, a slider, a graph, a map or the thermostat dial is left to that widget, and nothing happens in edit mode or when the dashboard has one page. Up-and-down scrolling is not affected.

**Sharing (*Dela*).** In edit mode *Dela* shares the dashboard with someone who should not have your account, e.g. children at home or a guest, through a link and a QR code. It is turned on with `SHARE_EMAIL` and needs an account with the IoT Open role *admin* (only admin may create users and keys for them).
- **Profiles** (tab *Profiler*) decide what a share sees and may use: which pages (none ticked = all), and which controls work with *Styra*: none, all on its pages, or chosen ones (switches, push buttons, setpoints, thermostats, modes, media players). Profiles are stored in the layout file (`profiles`).
- **A share** (tab *Delningar*) is an IoT Open user of its own, with the role *user*, assigned to this installation only, and the share in its metadata (`dashboard.share`). Its address comes from `SHARE_EMAIL`, its names are *Dashboard Delning*.
  - *Titta*: its key may only read (a key limited to read permissions), so IoT Open itself refuses all control, also outside the dashboard.
  - *Styra*: its key may control the whole installation. The profile limits what can be controlled in the dashboard, but that is a convenience and not a lock: someone who takes the key out of the browser can use it elsewhere.
  - *Giltig i*: 24 h, 7 d, 30 d, 1 år or until removed. The account itself expires (`expire_at`), so IoT Open stops its key at that time.
- The link and QR code (IoT Open icon in the middle, *Ladda ner QR-kod* gives a PNG) are shown only when they are made. The key is after the `#`, so it never reaches a server. Opened where nobody is signed in, the link stays signed in on that device; where someone is signed in, it asks first and only uses that tab. A shared sign-in sees the profile's pages without *Redigera*, and controls the profile does not allow are dimmed and cannot be used.
- *Ny länk* makes a new key and stops the old one. *Ta bort* deletes the user, which stops the link at once. A share whose profile has been removed sees the first page and controls nothing.

**Sign-ins.** Every password sign-in in a browser, here, in App Management or on IoT Open's own pages, is a key that lasts a year from its last use and is only removed by signing out. Click your address in the header for *Inloggningar*: when and where each one was made and last used, *Logga ut* per row, and one button for those not used for 30 days. API keys made in IoT Open are listed by number only and never touched.

**Copying a widget.** In edit mode the copy button next to the cog copies a widget:
- a link button, MQTT, text or image widget is duplicated right after the original (a heading gets *(kopia)*) and its editor opens;
- a timeline, graph with several lines or map opens as a new one with the same settings and a free name, *Temperaturer (kopia)*. Each function can only be in one of them, so the functions are chosen again;
- a function or device widget first asks which function or device the copy is for (the same one gives an extra widget). The copy takes the type, size, colour, icon, display settings and control settings (press and release values, delays, messages). The name, the topic to publish to and the status limits belong to the function and do not follow. Nothing is saved before *Spara* in the editor.

**Saving the layout.** Every change in edit mode is written to `dashboard-layout.json` at once, one write at a time: changes made while a write is under way are written together right after it, so quick moves are saved in the order they were made. The dashboard only edits a layout it has read. If the file cannot be read (network, access, a failed download or a damaged file), the widgets are shown in their default order, *Redigera* is off and a message offers *Försök igen*, so a failed read is never saved over the real layout. A file that does not exist yet is an empty layout and can be edited. Each write checks that the file is still the one last read: if someone else saved in between, their layout is shown and the change is reported as not saved instead of overwriting theirs. Changes saved by others (widgets, pages, page order, colours, backgrounds) show up live. After a lost connection the layout, the logo, backgrounds and image widgets are read again.

**Background image per page.** In the page editor (*Bakgrundsbild*) a page can get its own image behind the widgets, e.g. a photo of the building. The image is scaled down in the browser to at most 1920 px and saved as JPEG (at most 600 kB, usually 100-400 kB) in the file `dashboard-bg-<page id>.jpg` on the installation. With an image the widgets turn to glass: dark, translucent tiles with white text, and the title and tabs are drawn in white over the image. Settings per page: *Mörkläggning* (a dark layer over the image, 0-80 %; a value is suggested from the image's brightness so that white text stays readable), *Widgetarnas täckning* (10-60 %, lower = more of the image shows through), *Glaseffekt* (the image is blurred behind each widget) and *Gör hela bilden suddig*. Warning and Critical keep their colours, slightly translucent. *Ta bort bilden* deletes the file and the page looks as before. The page editor shows a preview before anything is saved.

*Add widget* (*Lägg till widget*) lists all functions and the devices without a card, grouped per device; a function that already has widgets is marked with its types and can get another one: click a device to open it and pick one of its functions, or the whole device as a card. Search shows only the devices with a matching function (or a matching name). The miniatures of the widget types narrow the list to what fits, e.g. *Brytare* shows only functions with `topic_write` and on/off states. *Elpris* shows only functions of type `spot price` or with a price per kWh as unit (e.g. `SEK/kWh`), not `spot price now`. *Förbrukning* and *Summa per period* show only meter readings and counters: types such as `energy`, `volume`, `counter` or `water_meter`, or the units Wh, kWh, MWh, m³ and l. The text under the miniatures says what is shown; *Visa alla* shows everything again.

**IoT Open is the master.** An object with `visible = "0"` or `"false"` is hidden everywhere in the dashboard: widgets, card rows, timelines, graphs and the *Add widget* lists. In edit mode hidden widgets stay visible, dimmed and marked *Hidden* (*Dold*). A missing `visible` means visible.

### Widget types

- **value**: the latest value, formatted with the function's `format` and `unit`. Discrete values use the `state_<x>`/`text_<x>` pairs, e.g. `state_closed = 0`, `text_closed = Closed`. With `dashboard.color_<x>` the whole tile is filled with the colour of the current state, and with height 0.5 it becomes a **banner**, e.g. across the top of the dashboard: `state_armed = 2`, `text_armed = Larmat`, `dashboard.color_armed = #dc2626`. The widget editor has a table for these states (value, text, colour).
  - **Long texts** (value and status): the text shrinks until it fits the widget (from 28 px down to 13 px; 20 px down for a banner), measured again when the widget or the screen changes size. If it still does not fit, it is cut with … after the lines that fit, the time line always stays inside the widget, and a click or tap on the text shows all of it (a mouse also gets it as a tooltip). The editor warns about state texts longer than 40 characters.
  - **Minigraf** (*Minigraf* in the editor, analog values only): a small curve under the value for the last 1 h, 6 h, 24 h, 7 days or 30 days, with **MIN / MEDEL / MAX** for the period under it (from height 2; at height 1 only the curve). From height 2 the graph has axes: three round values up the side (e.g. 5 · 15 · 25, with the decimals of the function's `format`) and round times along the bottom (00:00 · 08:00 · 16:00 for a day, weekdays for a week, dates for a month). The mean is time weighted, so frequent readings do not weigh more. For periods longer than 6 h the curve uses IoT Open's averages, and MIN / MAX come from IoT Open's own minimum and maximum per interval, so a short peak is not averaged away. Live values are added as they come. Stored in the layout file (`spark`, `hours`, `stats`); turning it on sets the height to 2.
- **status**: like *value*, plus a dot showing the state (coloured when active – on, open, movement – grey otherwise, or the state's `dashboard.color_<x>`). Best for doors, alarms and motion.
- **button** (*Tryckknapp*): a momentary push button, e.g. a door bell. Sends `dashboard.press` (default 1) to `topic_write` when pressed and, if set, `dashboard.release` when released. Works with mouse, touch and keyboard. Under *Avancerat* a button can also work as a time relay: an **on delay** (*Tillslagsfördröjning*, `dashboard.press_delay`, seconds) sends the press value that long after the button is pressed, also when it has been let go already; an **off delay** (*Frånslagsfördröjning*, `dashboard.release_delay`, seconds) sends the release value that long after the button is let go, but never before the press value. A quick press with a 4 s on delay and a 10 s off delay sends 1 after 4 s and 0 about 11 s after the press; holding for 5 s with only a 10 s off delay keeps the value on for 15 s. Pressing again during the off delay stops it, and it starts over when the button is let go. The button pulses and counts down while a value waits. The times run in the browser: leaving the page before the press value has gone sends nothing, after it sends the release value at once, but a closed tab or a device that loses its connection sends nothing, so a timer that must always end belongs in the device or in Home Assistant. Under *Avancerat* in the editor a switch or button can also send a message (`msg`) with the value and publish to another of the function's topics, or a topic of your own.
- **mode** (*Läge*): the installation's mode from the [Mode](https://github.com/automateit-se/edge-app-mode) edge app (a function of type `mode` with `mode.states = 0:home:Hemma,1:away:Borta,…`). One button per state with its label, the current one marked; a click sends the state's number to `topic_write` with `msg` *Dashboard*, so IoT Open's log shows where the change came from. Below, who or what changed it last and when. In the local dashboard, changing the mode follows the same PIN lock as other control. Value and status widgets also show a mode's label instead of its number.
- **schedule** (*Schema*), **requires the edge app [Schemaläggare](https://github.com/automateit-se/edge-app-scheduler) on the installation's gateway**: a week schedule for a function with `topic_write`: which days and times it gets which value, and the next change (*Nästa: i dag 22:00 → 19,0 °C*). One row per change, e.g. weekdays 06:30 → 21 °C and every day 22:00 → 18 °C. An admin edits it with *Ändra schema*: days (or *Vardagar*, *Helg*, *Alla*), time (24 hours whatever the browser's language; `630`, `6.30` and `18` become 06:30 and 18:00), value (a number, or the function's states or modes) and *Aktiv*. The rows are IoT Open's own schedules (`/api/v2/schedule`), one per row, with the executor `automateit`, which the edge app [Schemaläggare](https://github.com/automateit-se/edge-app-scheduler) runs on the gateway: in the installation's local time with summer and winter time, and also without internet. (IoT Open's own executor `server` runs schedules in UTC, so 07:00 would move an hour with summer time, and the Docker and Linux edge clients do not run `edge_client` schedules.) The widget's foot shows the edge app's status: *Schemaläggaren igång*, *Pausad: tiden är inte känd* (a gateway without RTC that restarted without internet, until the time is synced), *Igång med sparade scheman* (IoT Open cannot be reached) ; a tap shows the details. Without the edge app, nothing runs the schedule: the widget and its editor say so in a box (*Schemat körs inte: edge-appen Schemaläggare är inte installerad*) with a link to it, the rows are still shown, and a schedule can be prepared before the app is installed. Schedules of the same executor made elsewhere with steps or ranges (`*/15`) are shown as their cron fields and can be paused or removed. Changes made elsewhere show up at once (`evt/schedule/updated`). *Gatewayens tid* asks the edge app (0.2.0 or later) for its clock, over MQTT (`cmd/automateit/scheduler/time`, answered on `obj/automateit/scheduler/time`), and shows it for a few seconds: the gateway's wall clock with its zone (*vintertid, UTC+1*), whether and why the clock is trusted, and how far it is from this device's clock (the answer's round trip taken off). A new tap asks again. Not for a read-only share, which cannot publish. Values sent by a schedule show as pending like any other until the device confirms them.
- **heatmap** (*Värmekarta*): how much each cell of an area was used in the chosen period, e.g. time spent per 0.5 × 0.5 m cell of a floor, a pitch or a square. For any sensor that can place people or objects on a grid: radar, lidar or a camera (a Shelly Presence Gen4 radar works for trying it, with [shelly-presence-heatmap](https://github.com/automateit-se/shelly-presence-heatmap)). The sensor (or an edge app) sums per cell and period and publishes one message per period on the widget's function; the widget sums the messages in the window (24 h, 7 d, 30 d …, chosen by the viewer as in the graphs) and colours each cell in the widget's colour, stronger the more it was used, with the largest cell's amount in the legend. Zones (e.g. *Köksö*, *Matbord*) are outlined and named, the sensor's place is a dot, and pointing at a cell shows its place in metres from the sensor, its zones, its amount and its share. An image can lie under the grid, stretched over it: a floor plan, or a still from the camera. The area's shape comes from another function (*Ytans form*, or automatically a function of the same device whose latest message is a shape). Under the map, the viewer can choose between three views (not saved):

  - *Hela perioden*: the sum of the window, as above.
  - *Tidslinje*: a slider along the window. The map shows a shorter window around it (15 min, 30 min, 1 h or 3 h for a day; 1 h to 1 dygn for a week; 3 h to 7 dygn for longer), and the cells fade up and down with the use at that time while the slider is dragged or played (▶, the whole window in about 20 s). The scale is fixed at the busiest cell of any window of that length, so a quiet moment looks quiet and the busiest one full.
  - *Dygnsprofil*: a typical day: all days of the window put together by local time of day (00-24, in 15-minute steps, a window over midnight wraps), as an average per day. Over a week or a month it shows where people usually are at 07, 12 or 18, whatever the day.

  Above the slider, a small curve shows the use over the window or the day, a line per zone in its colour (else the total), with the slider's window marked; pointing at a cell shows its amount there and over the whole window. The periods are put in buckets of 5 min (a day), 15 min (a week) or 1 h (longer) with a running sum per cell, so any window is one subtraction while sliding.

  **● Live** (when the shape has a `live` topic and its `live_mode` is not `off`): the sensor's positions in real time on top of the map, as dots with a trail: a line along the way each person walked that fades with age (a position is joined to the nearest one a second before, at most 3 cells away), and *2 personer just nu* beside the button. The positions come on `<live>/positions`; IoT Open passes `live/…` on to the subscribers without keeping it (no log, no latest value: tested), so they are never stored. With `live_mode` `auto` (on request, the default) the widget asks for them on `<live>/want` when Live is turned on and every 30 s while it is, and the sensor sends them for a minute after each ask; with `on` the sensor sends them all the time. Live turns itself off after 10 minutes. A read-only share cannot ask (it cannot publish), so it sees positions only while someone else asks or with `on`. How long the trail lasts is *Spår i Live* in the editor (`trail`, 5 s - 10 min); *Från sensorn* (the default) uses the shape's `trail_s`, else 15 s. *Färg i Live* (`liveColor`) colours the dot and the line; by default they are in the text colour.

  Layout file: `hours`, `shape` (function id), `image` (file name), `imageOpacity` (0-100).

  Both messages carry JSON in `msg` (version 1):

  ```
  cells  {"v":1,"g":[16,16],"c":{"37":12,"38":40}}       value = the period's total
  shape  {"v":1,"g":[16,16],"cell":0.5,"unit":"s","origin":[8,0],
          "zones":[{"name":"Köksö","color":"#f5c400","rects":[[5,7,9,11]]}]}
  ```

  The shape may also carry `"live": "live/<path>"`, `"live_mode": "auto" | "on" | "off"` and `"trail_s"` (1-600, how long the live trail lasts); the positions are then `{"v":1,"p":[[col,row],…]}` on `<live>/positions`, in grid units (fractions allowed, mirrored like the cells).

  `g` is columns × rows (at most 4096 cells); a cell's index is row × columns + column, row 0 at the top; only cells with a value are listed. `cell` is metres per cell, `unit` `s` (seconds, shown as time) or a unit for counts, `origin` the sensor's place in grid lines, and a rect covers columns c0 … c1-1 and rows r0 … r1-1. Messages on another grid than the newest (a reconfigured sensor) are left out, and the widget says how many. IoT Open keeps a `msg` of at least 4,000 characters, and a full 16 × 16 grid is about 2,500.
- **Link button**: a button that opens another web page (http/https only) or another page of the dashboard. Created with *Add widget → New link button* (*Ny länkknapp*). It has no device or function behind it, so it is stored only in the layout file under `u:<n>` (`url` or `target_page`, `label`, `newTab`, `icon`, `color`).
- **MQTT**: shows what arrives on any topic of the installation, also topics that have no function in IoT Open (e.g. a sensor publishing its own JSON). Created with *Add widget → New MQTT widget* (*Ny MQTT-widget*) and stored only in the layout file as `m:<n>`. The topic is given without the client id; the dashboard puts `<client_id>/` in front, so a widget can only subscribe inside the open installation. `+` matches one level and `#` everything below (`sensor/+/temp`, `lab/#`). Four modes: *Värde* (the latest value, or a field of a JSON message given as a path such as `data.temp` or `values.0`; with unit, decimals and a text and colour per value - the colour fills the tile, so with height 0,5 it becomes a banner), *JSON* (the whole latest message, indented), *Logg* (the latest messages with time, `rows`, at most 50) and *Tabell* (one row per topic with its latest value, for wildcards, at most 50 rows). Without `path`, an IoT Open style message (`{"value": …, "timestamp": …}`) shows its `value`, anything else the whole message. A retained message is shown at once; otherwise the widget says *Väntar på data* until something arrives. There is no history, since IoT Open only keeps history for functions - for a graph, create a function for the topic in IoT Open. The widget is read only (it never publishes), shows everything as plain text, and needs the live MQTT connection (not with `LIVE_UPDATES=false`). What it can read is decided by IoT Open's broker for the signed-in token.
- **Text**: a note about the dashboard, e.g. what is relevant right now. Created with *Add widget → New text widget* (*Ny textwidget*) and stored only in the layout file as `n:<n>` (`text`, `label`, `size`, `bold`, `italic`, `color`). The editor has a heading (empty = no heading, only the text), the text (line breaks are kept, at most 2,000 characters), the text size (*Liten*, *Normal*, *Stor*, *Mycket stor*), bold and italic, and a preview. The text is shown as plain text, never as HTML. With height 0,5 it becomes a one-line banner.
- **switch**: a toggle that publishes the "on"/"off" state value (`state_on`/`state_off`, or the matching pair, default 1/0) to `topic_write`, or `topic_write_onoff` when present.
- **number**: publishes a number to `topic_write`. With `min`/`max` it becomes a slider (e.g. a dimmer 0–100); with `topic_write_onoff` an on/off toggle is added.
- **gauge**: a half circle between `min` and `max` (from the layout file). An empty `max` is automatic: the function's own `min`/`max` in IoT Open when it has them, 100 for a percentage (`%` in `format` or `unit`), otherwise a round number above the value (911 gives 1000), so a counter that grows still fits. A value outside the scale is drawn with a dashed arc.
- **chart**: a graph of the history from the log, extended with live values. The y axis runs between round numbers and does not go below zero when no value is negative (a counter starts at 0, not at -67.8). Hovering shows the time and value in a small box over the graph, so nothing moves.
- **card** (on a device): all functions whose `meta.device_id` is the device's id. Switches and set points can be controlled in the card.
- **media** (*Media*, on a device): a media player, e.g. a speaker mirrored from Home Assistant. The device's functions are found by the last part of `topic_read` (`<base>/playing`, `volume`, `mute`, `state`, `power`) or else by a name ending in *Uppspelning*, *Volym*, *Mute*, *Status* or *På/av*. The widget shows the current track from the `msg` of *Uppspelning* (`Artist – Titel`, the text before ` – ` is shown as the artist), the state (`playing`, `paused`, `idle`, `off`, `unavailable` … in Swedish) and buttons for on/off, play/pause and mute plus a volume slider. Only the controls the device has functions for are shown; they publish to each function's `topic_write` like a switch or dimmer. A device is offered as a media player when it has *Uppspelning*, or *Status* together with *Volym* or *Mute*. A device can be both a card and a media player.
- **thermostat** (*Termostat*, on a device): a thermostat, e.g. a climate entity mirrored from Home Assistant with [ha-iotopen](https://github.com/automateit-se/ha-iotopen) 0.6.0 or later. The device's functions are found by the last part of `topic_read` (`<base>/current`, `target`, `mode`, `action`) or else by a name ending in *Temperatur*, *Börvärde*, *Läge* or *Drift*. The widget shows the current temperature, the set point with − / + buttons (in `step`, default 0.5, within `min`/`max`, default 5–30; a few presses in a row give one command about 0.8 s after the last), one button per mode from `ha.hvac_modes` (or `dashboard.modes`, comma separated; a thermostat with only one mode gets no buttons) and what the thermostat is doing (*Värmer*, *Vilar* …). The current mode is shown at the right of the widget's name, in the same style. Modes and actions are shown in Swedish (`off` *Av*, `heat` *Värme*, `cool` *Kyla*, `auto` *Auto* …). The set point and mode publish to each function's `topic_write`; the widget shows the new set point until the thermostat reports it. A device is offered as a thermostat when it has *Börvärde*, or *Läge* together with *Temperatur*.
  - **Colour zones.** The set point takes the colour of the zone it is in: by default *Svalt* (blue) under 15 °C, *Komfort* (green) 15-20, *Varmt* (orange) 20-22 and *Hett* (red) from 22. The zones (upper limit, name, colour) are edited in the widget editor and stored in the layout file (`zones`). The current temperature keeps the decimals of its function's `format` in IoT Open.
  - **Visning: Knappar or Ratt** (`view`). *Knappar* is the widget as before. *Ratt* is a 270° dial from `min` to `max`, filled up to the set point in its zone colour, with a tick for the room temperature; drag it (the command is sent when it is released), click on the ring, or use the arrow keys. The dial needs height 3.
  - **Minigraf** (`spark`, `hours`, `tempColor`): a graph under the buttons (from height 2) or the dial (from height 3), in the space left, for the last 1 h to 30 days: the temperature as a solid line in a colour of its own (default the widget's colour) and the set point as a dashed step line in its zone colours, on the same scale, with the same axes as the value widget's Minigraf. The set point uses IoT Open's last value per interval, so its steps stay sharp. A set point is logged only when it changes, so the line starts with the value in force when the period starts (the last one logged before it, up to a year back); with nothing logged, the thermostat's reported set point is drawn from when it was reported. The temperature line starts where its history starts.
- **Image** (*Bild*): one of the installation's image files (IoT Open installation files), shown within the widget. Created with *Add widget → New image widget* (*Ny bildwidget*), which lists the installation's images (JPEG, PNG, GIF, WebP, SVG …; the dashboard's own logo and background images are left out) and can upload a new one. *Hela bilden* shows the whole image, *Fyll widgeten* fills the widget and crops the edges; a click or tap shows the image as large as the screen allows. Stored in the layout file under `b:<n>`: the file's name (so replacing the file in IoT Open keeps the widget), its id as a fallback, a heading and how it fits. An uploaded image is made smaller, saved as JPEG and named `dashboard-image-<name>.jpg`; files named `dashboard-*` are kept by the edge app *Lokal dashboard*, so those images also show in local mode without internet. The widget reads the image again when the installation's files change.
- **Timeline**: discrete functions (switch, door, movement, boolean_text, binary, leak …) as state bars over time, one row per function. Created with *Add widget → New timeline* (*Lägg till widget → Ny tidslinje*). Membership is `dashboard.timeline` on each function; size, hours, colour and minimum event width are stored in the layout file under `t:<name>`.
- **Multi-series graph**: several analog functions (e.g. all temperatures) as lines with a shared y-axis, with a legend showing the latest value or the value under the pointer. Created with *Add widget → New graph with several values* (*Ny graf med flera värden*). Membership is `dashboard.chart` on each function; size and hours under `c:<name>`. A function's `dashboard.color` is its line colour, otherwise the profile colours are used in turn. The editor warns when the selected values have different units.
- **spotprice** (*Elpris*): the electricity spot price of today and, once published (about 13:00), tomorrow, for a function that has the prices stored ahead, such as `Spot price - SE3` from the edge app [Spot price fetcher](https://github.com/automateit-se/edge-app-spot-prices-se) (type `spot price`, SEK/kWh, a value per 15 minutes or hour with the start of the period as timestamp). Suggested for functions of that type.
  - The price right now, with *Lägre* / *Normalt* / *Högre*: the cheapest and the most expensive third of the day's periods. A flat day (less than 5 öre between min and max) is all normal.
  - From height 2: min / mean / max of today, a bar per period (past ones faded, a line at now and a dashed one at midnight), and the cheapest unbroken stretch of 1-6 hours from now on (*Visa billigaste*, default 3 h), e.g. for a dishwasher, a car or a water heater. Pointing at a bar shows its time and price.
  - Settings: öre/kWh or kr/kWh, a surcharge in öre/kWh before VAT (e.g. the supplier's mark-up and energy tax), 25 % VAT, and a bar per period or the mean per hour. Layout file: `block`, `unit`, `extra`, `vat`, `hourly`.
  - The price right now is taken from the series, not from the function's latest value: the edge app sends tomorrow's prices last, so the latest value is tomorrow's last period. For a *value* widget with the price right now, use the app's `Spot price now - SE3` function.
- **Energy flow** (*Energiflöde*): the power right now. On the left where it comes from (sun, wind, backup power, *Köpt* from the grid, *Från batteri*), the property in the middle with the total coming in, and on the right where it goes (*Förbrukning*, *Sålt*, *Till batteri*). The curves' width follows the power and light dashes run along them while power flows; idle rows are dimmed. On a narrow widget the power is under the name. A function whose value is not fresh, because it is silent (*Tyst*, metric_monitor) or because the edge client is offline and the value is older than the outage, is not counted: its row gets a dashed border and a **!** (the tooltip names the function), the footer says *Inget färskt värde: …*, a worked-out use is called *Förbrukning (ofullständig)* and *Egen produktion just nu* is not shown. The battery level in *Nyckeltal energi* leaves out the same functions. Created with *Add widget → New energy flow* (*Nytt energiflöde*), one per installation; the editor picks one or more functions per role and stores the role as `dashboard.energy` on each function, so other widgets can find the same functions later. Size and colour are under `e:flow` in the layout file. *Ta bort widgeten* only hides it: the roles and signs stay on the functions (an integration may have set them), and a new energy flow starts from them.
  - Roles: `solar`, `wind`, `backup` (production), `grid` (positive = bought, negative = sold), `battery` (positive = charging, negative = discharging), `soc` (battery level in %) and `load` (the property's total use). Only the roles in use are drawn. Several functions with the same role are added up (e.g. two plants); several `soc` give the mean.
  - The editor lists only functions in W, kW or MW (and % for the battery level); *Visa alla funktioner* shows the rest. *Föreslå* fills in the roles from common topic names (`pv/power`, `grid/power`, `battery/power`, `battery/soc`); when the same topic end is both on a device of type `energy_storage` (the whole plant) and on other devices (its parts), only the plant's is suggested, so nothing is counted twice. Nothing is saved until *Spara*.
  - Power is read in W, kW or MW from the function's `unit` or `format` (no unit = kW). A grid or battery function that counts the other way round (plus when selling or discharging) has `dashboard.energy_sign` = `export_positive`, set by whatever creates the function or with *Omvänt tecken* per function in the editor. So functions of different makes can have different signs in the same role. Layouts from before 0.35.2 may have `invert` per role under `e:flow`; it is used for functions without `dashboard.energy_sign` and removed the next time the editor saves.
  - Without a `load` function the property's use is worked out as production + grid - battery charging, marked *(beräknad)*. A source below 0 (e.g. a wind turbine drawing power while it stands still) counts as use, not as negative production. Under the flow: *Egen produktion just nu*, the own production not sold as a share of the use (at most 100 %; the battery is left out, since it only moves energy in time), and the battery level.
  - A source whose device has `producer.power_kw` (rated power in kW, e.g. `150` on a wind turbine) shows how much of it is used under its name, e.g. *4 % av 150 kW* (summed over the devices of the role's functions). Set it in Lynx or in *Nyckeltal energi*'s editor.

- **Key figures** (*Nyckeltal energi*): energy, power peaks, money at the spot price and the battery for today, this week, this month or this year (*Idag / Vecka / Månad / År*; anyone can switch without saving). Created with *Add widget → Nyckeltal energi*, one per installation, from meter readings in kWh (Wh and MWh are converted). The editor stores each meter's role as `dashboard.energy` on the function; several meters with the same role (e.g. sun and wind as `produced`) are added up. Label, spot price function, the period shown first and the size are under `e:kpi` in the layout file (`label`, `spot`, `period`). *Ta bort widgeten* only hides it: the meters keep their roles, and a new *Nyckeltal energi* starts from them.
  - The editor lists only meter readings: functions of type `energy` or in Wh, kWh or MWh (and prices per kWh for the spot price); *Visa alla funktioner* shows the rest. *Föreslå* fills in the roles from common topic names (`grid/bought`, `grid/sold`, `pv/energy`, `production/energy`, `battery/charged`, `battery/discharged`), the whole plant's (device type `energy_storage`) rather than its parts', so the battery is not counted twice.
  - *Energi*: bought, sold, produced, the use worked out as produced + bought - sold - (charged - discharged), *Självförsörjning* (the own production not sold, as a share of the use; the battery is left out, since what it gives was charged from production or the grid) and *Egenanvändning* (the share of the production not sold).
  - A producer without a meter reading: under *Egen produktion* the editor also lists power functions (W, kW, MW). Their energy is estimated from IoT Open's mean power per hour (per day for a year), the mean kW times the hours; *Producerat* then says *uppskattat från effekt* and the note under *Energi* says how many hours have no data. Hours when the producer drew power count as 0 (the power it drew is in what was bought). A power function that already has a role in the energy flow keeps it, and gets its role here in `dashboard.kpi`.
  - *Producenter*: per device with `producer.power_kw`, the energy, the *kapacitetsfaktor* (the energy against the rated power over the hours with data) and the highest hour against the rated power. Hours with more than the rated power on average (5 % margin), or drawing more than it, are implausible: they are left out of all key figures and counted in a note. The editor lists the devices of the produced functions with a field for the rated power, stored as `producer.power_kw` on the device (empty removes it).
  - *Effekttoppar*: the hour with the highest mean power bought (an hour's kWh = its mean kW) and when, the mean of the three highest hours on different days (as many grid companies' power fee) and the highest hour sold. Not for a year.
  - *Spotpris*: what the bought energy cost and the sold energy earned at the spot price, hour by hour, the net, the mean price paid and received against the period's mean price, and the battery's value (discharged minus charged, at the price of each hour). Without fees, energy tax and VAT. The spot price function is the one chosen in the editor, else the first function of type `spot price`. Not for a year.
  - *Batteri*: charged, discharged, cycles (discharged / usable capacity), *Urladdat / laddat* (the ratio for the period; not an efficiency, since it depends as much on the battery level at the start and end of the period as on losses), *Netto ur batteriet* or *Netto in i batteriet* (discharged minus charged; the ratio is left out until at least 1 % of the usable capacity has been charged), the energy in the battery now (from the `soc` role of the energy flow) and how much of it is usable above the lowest level, and the highest hour of power against the battery's rated power.
  - The battery's size is metadata on the battery's device, or on each inverter when the batteries are measured per inverter; all devices with `battery.capacity_kwh` are added up:

    | Key                    | Value                                                  | Example |
    |------------------------|--------------------------------------------------------|---------|
    | `battery.capacity_kwh` | Capacity in kWh                                        | `100`   |
    | `battery.power_kw`     | Rated power in kW                                      | `50`    |
    | `battery.soc_min`      | Lowest level in use, %. Empty = 0                      | `20`    |
    | `battery.soc_max`      | Highest level in use, %. Empty = 100                   | `100`   |

    Set them in Lynx; the editor shows what it found. Put them either on the devices of the parts or on one device for the whole battery, not both.

### Pending: sent, not yet confirmed

A switch, a set point (*Börvärde / nivå*), a mode or a thermostat sends a value to the function's `topic_write`, and the device reports what it does on `topic_read`. Slow dimmers, gates, blinds and LoRa devices (which only take a command when they send themselves) take a while, and some never take it. The widget then shows:

- *Väntar på 23,0 °C · skickat 13:43* (a pulsing dot) from 1.5 s after the value was sent until the device reports it, or until the function's wait runs out. A switch or mode shows the ordered state meanwhile. A quick device that confirms within a second shows nothing.
- On a thermostat it takes no extra room: the line under the set point (the zone on the dial, *Börvärde* with buttons) says *Väntar…* or *Ej bekräftad: 6,0 °C*, the dial or number shows the ordered value while it waits, and the status line gets a mark with the time it was sent (*Börvärde ej bekräftat · skickat 16:52*) that unfolds the whole explanation when tapped. The status line's *Rapporterade 24 min sedan* is when the thermostat last reported anything, not when a value was sent.
- *Ej bekräftad: beställt 23,0 °C, rapporterar 21,0 °C* (an orange dot) when the wait ran out and the device reports something else. It is shown for an hour after that.

It is worked out from the latest value of both topics, which IoT Open keeps and MQTT brings, so every viewer sees the same, also for values sent by schedules, rules or other systems. A value the device has confirmed is not pending even if it changes later, e.g. by hand; for a page opened after the confirmation, the read topic's log since the command is looked up once. Numbers count as the same within what the function shows (`%.1f`: 22,96 is 23,0), functions with `state_<x>` by state, and a dimmer's on/off pair as on or off.

The wait is `dashboard.pending` on the function, in seconds (*Väntetid på bekräftelse* in the widget editor for switches, set points and modes): empty = 10 s, or 20 min when a topic contains `/lora/`; 0 = the device does not report back (nothing pending is shown). For a thermostat, set `dashboard.pending` on its set point or mode function in IoT Open.

### Status: OK, Warning and Critical

A function can have status 0 = OK, 1 = Warning or 2 = Critical – the same levels as IoT Open's metric-monitor. At 0 the tile keeps its normal colours; at 1 the whole tile is filled with the warning colour and at 2 with the critical colour, with a *Warning*/*Critical* label. Cards, timelines and graphs show the worst status of their functions, and the value causing it is highlighted.

| Source (in priority order)                     | Meaning                                                                                            |
|------------------------------------------------|----------------------------------------------------------------------------------------------------|
| `dashboard.status` (+ `dashboard.status_text`) | Set by something else, e.g. a server-side service or a person in Lynx. The dashboard only reads it |
| `dashboard.limits`                             | Limits evaluated live against the latest value                                                     |
- **consumption** (*Förbrukning*): bars per hour, day, week or month from a meter reading, e.g. litres of water per day for a week, kWh per day for a month or visitors per week for a year. The consumption of a period is the difference between the readings; a reading lower than the one before (a reset or replaced meter) counts from zero. With *Förbrukning per värde* the values are summed instead (for functions that report the amount since the last message). The data is aggregated by IoT Open as the last reading per hour, so the bars follow local time (IoT Open's days follow UTC) and three years of readings are about 26,000 values. The consumption of a period is the last reading in it minus the last reading before it, which is as exact as the raw readings: the hourly values are real readings, not averages, and the differences add up to the last reading minus the one before the first period. For the first period the last raw reading before it is read too (up to 400 days back), so a meter that reports seldom is still counted. The last bar is the current period, drawn lighter, and grows with live values. The scale is labelled with the highest bar (*max*). Viewers can switch between 1 år (52 weeks), 12 v, 30 d, 7 d and 24 h in the widget without saving anything. Settings in the layout file (the default interval): `period` (`hour`, `day`, `week`, `month`), `count` and `mode` (`counter` or `delta`). Under *Fler funktioner i samma diagram* more functions can be ticked, e.g. people counted in and out at an entrance: their bars stand side by side per period, share the scale and are counted the same way, and a legend shows each one's value for the period pointed at and its total. Layout file: `more` (function ids after the widget's own) and `series` (a colour per function id).
- **sum** (*Summa per period*): big numbers side by side for chosen periods, the oldest to the left and the latest to the right like the time axis of the other widgets: *I år*, *Förra månaden*, *Denna månad*, *Förra veckan*, *Denna vecka*, *Igår* and *Idag* (default this month, this week and today), each with the function's unit and icon and a small label. Counted like *consumption* from the hourly history (`mode` `counter` or `delta`), in local time, and updated with live values; the ongoing periods count up to now. Layout file: `periods` (list of `year`, `last_month`, `month`, `last_week`, `week`, `yesterday`, `today`; always shown in that order) and `mode`. Default size 4 × 1.
- **Map (Tracker)**: the current position and a trail of earlier positions on a map, one track per device. A track is a function of type `latitude` plus one of type `longitude` on the same device, or one function whose type contains `geohash`. Latitude and longitude often arrive as two messages a second or two apart, so a position is only drawn when both values have arrived within *Wait for the sibling value* (*Vänta på syskonvärdet*, `pair`, default 5 s); 0 pairs each value with the other's latest. The history is limited both by time (`hours`, the default; viewers can switch between 1 år, 30 d, 7 d, 24 h and 1 h in the widget without saving anything) and by the number of positions (`points`); the newest position is always shown. The trail is drawn as segments that fade with age (`fade`), so the newest end is obvious; it ends in a large dot. Drag to pan, double-click or +/- to zoom, *Visa allt* goes back to showing all positions and following new ones. Created with *Add widget → New map (Tracker)*: the editor lists the devices that have position functions; tick a device to add it (its geohash, or the latitude + longitude whose names match), and click it to choose other functions when it has several. Membership is `dashboard.tracker` on each function, settings under `k:<name>`. Map tiles come from `MAP_TILES`.

  **Fixed positions**: a device with its position in its metadata (`latitude` + `longitude`, or `lat` + `lon` / `lng` / `long`; a decimal comma is fine) can be on a map as a pin, without a trail: a charger, a weather station, a site. The editor lists such devices with the label *fast position* (Swedish for fixed position); a device that also has position functions offers both, and either its functions or its fixed position is used. Membership is `dashboard.tracker` on the device. A position changed in IoT Open moves the pin at once (`evt/devicex/updated`). A map can hold only pins.

  **The card over a marker**: pointing at the newest position of a track or at a pin shows the device's name, when the position is from (or *Fast position*, Swedish for fixed position), the coordinates and the latest values of the device's other functions (up to 8, formatted as in the value widgets, hidden ones left out), updated live. A click or a tap keeps it open until a click or a tap elsewhere on the map; the keyboard opens it with Tab. Markers on (about) the same spot at the current zoom (within 12 px of each other) share one card: the top marker shows how many there are, and the card lists them all, moving ones first (newest position first) and then fixed places by name. A long card scrolls and fades out at the bottom while there is more below; zooming in separates markers that are only close.

Limit syntax: `-w` = warning, `-c` = critical, each followed by comma separated conditions; one matching condition is enough. Operators: `<`, `<=`, `>`, `>=`, `=`, `!=`. Critical wins over warning.

**Setting limits in the widget editor.** The editor has two tabs over the same stored string:

- *Enkelt* (simple): for a measured value, four optional fields (*Kritiskt under*, *Varning under*, *Varning över*, *Kritiskt över*, with the function's unit) under a scale coloured by the status each value would get. The scale also shows the current value and the last week's history: the lowest to highest value, and darker where the values usually are (10th to 90th percentile), so limits are not set where they would trigger all the time. *Nu 21 °C ger OK* says what the current value gives. Fields in the wrong order get a plain-language note. For a function with states (`state_*`), one row per state with *OK*, *Varning* or *Kritisk* instead, e.g. *Öppen = Varning* gives `-w=1`.
- *Avancerat* (advanced): the string itself, as above. The editor opens here when the stored string uses something the simple tab cannot show (`<=`, `!=`, two bounds on the same side …) and says so, so nothing is overwritten unseen.
- *Kopiera från en annan funktion…* fills the form with the limits of another function with the same unit (or the same states), shown in plain words; other functions are listed on request. Nothing is saved until *Spara*.
- *Använd samma gränsvärden på fler funktioner…* lists the functions with the same unit (or states) and their current limits; the ticked ones get the same limits when the widget is saved, after a summary of what is written where. Setpoints (a thermostat's target, *Börvärde / nivå*, types or topics with setpoint / target) are listed apart and not ticked by *Markera alla*: limits on what something should be are seldom meant.
- Widgets whose status comes from several functions (thermostat, device card, media, timeline, graph with several lines, consumption with more functions) have *Gränsvärden per funktion*: one row per function with its limits in plain words, and the same editor under *Ändra*. A thermostat lists its temperature and setpoint first. The changes are saved with the widget.

**Silent functions.** IoT Open's metric-monitor is a server job: for functions and devices with `metric_monitor.max_silent_time` it sets `metric_monitor.status` (1 or 2 when silent too long) and `metric_monitor.status_text`. The last value may then be out of date, so the dashboard shows such functions greyed out with the name struck through and a *Silent* (*Tyst*) label (the explanation appears on hover). Limits are not evaluated on a stale value, so a silent function never turns orange or red. A silent device makes all its functions silent. The dashboard never writes `metric_monitor.*`.

### Edge client status in the list of installations

Each installation card shows **Online** (green) or **Offline** (red) when the installation has an edge client, the same way App Management shows it. An edge client's MQTT bridge publishes `<client_id>/box/event/status` retained (1 connected, 0 not), so the list subscribes to that topic for every installation over one MQTT connection and follows changes while it is open. An installation that has never had an edge client sends nothing and gets no badge.

### Filters, favourites and recently opened

- **Edge-klient**: *Alla · Online · Offline · Ingen edge-klient*, each with the number it would show. *Ingen edge-klient* is an installation whose edge client has never reported, e.g. one fed only by a cloud integration.
- **Dashboard**: *Har dashboard* is an installation with any `dashboard.` key in its metadata (e.g. `dashboard.title`), *Utan dashboard* one without. The metadata comes from one extra call (`GET /api/v2/installation`); if the account may not use it, the filter is not shown.
- A `dashboard.title` is shown under the installation's name, and the search matches it as well as the name and the id.
- **Sortera**: by name, or *Offline först*.
- **Favoriter** (the star on a card) and **Senast öppnade** (the five last opened) are shown first while no search or filter is used.
- The search, filters, sorting, favourites and recently opened are kept in this browser, per server.

### Automatic updates

IoT Open publishes `<client_id>/evt/<type>/updated` (payload `{}`) whenever something in the installation changes, metadata included. The dashboard subscribes to four of them and re-reads only what changed, within about a second:

| Event                                          | Re-reads                                                                                         |
|------------------------------------------------|--------------------------------------------------------------------------------------------------|
| `evt/functionx/updated`, `evt/devicex/updated` | Devices and functions (`visible`, `dashboard.widget`, `dashboard.timeline`, `dashboard.chart` …) |
| `evt/installation/updated`                     | Installation metadata (title, colours, admins)                                                   |
| `evt/file/updated`                             | The layout file `dashboard-layout.json`                                                          |

After a reconnect everything is read once.

Live values normally arrive as JSON (`{"value": 1, "timestamp": …}`). A bare value, e.g. a lone `1` that some devices publish (often retained), is treated as `{"value": 1}`, the same way IoT Open itself does. A retained message without its own timestamp keeps the time the status API gave for that value, so the widget does not claim it just happened.

A live value older than the one already shown for its topic is history, not a new value, and is left out: an app that imports old values publishes them on the live topics with their own timestamps (e.g. an integration filling in months of history), and the widgets would otherwise jump between the latest value and the imported ones. IoT Open still stores them in the log, so graphs read them as usual.

### Time ranges and zoom

Graphs and timelines have the buttons **1 year, 30 d, 7 d, 24 h and 1 h**, the longest to the left. The default range is set per widget (`hours` in the layout file). Viewers can change the range and **zoom** by dragging across part of a graph or timeline; *Reset* (*Återställ*) goes back. Nothing of this is saved.

History comes from `/api/v3beta/log`. For graphs the dashboard lets IoT Open aggregate with `aggr_method` and `aggr_interval`, so a series has at most a few hundred points:

| Window                          | Interval |
|---------------------------------|----------|
| up to 6 h (also when zoomed in) | raw data |
| 24 h                            | 5 min    |
| 7 d                             | 30 min   |
| 30 d                            | 3 h      |
| 1 year                          | 1 day    |

The method is chosen per graph (`aggr` in the layout file): average (default), median, minimum, maximum, last value or sum – *last value* or *maximum* suits meter readings. The graph states e.g. *Visar medelvärde per 3 h* (average per 3 h). Without aggregation (older IoT Open) raw data is read, at most 30,000 values.

An aggregated value stands for its whole interval, not a moment, and the graph shows it that way:

- The line goes through the **middle** of each interval (IoT Open stamps a value with the interval's start).
- A graph with one function and averages also reads IoT Open's **minimum and maximum per interval** (two more reads) and draws them as a light band behind the line, one flat step per interval. A short peak, such as a door to a warm room left open for half an hour, then shows in the band even when the average evens it out. The note says *Linjen visar medelvärde per 3 h, fältet lägsta och högsta värde*.
- The pointer covers a **whole interval**: it highlights it and says e.g. *12 nov. 06:00–09:00 · medel 9,1 °C (8,9 °C–9,4 °C)*, never a time of day the data does not have. In an empty interval between values that belong together (a sensor that reports every 15 minutes leaves two of three 5-minute intervals empty) it moves to the nearer interval with a value.
- A **gap** (no values for more than two and a half times the series' usual spacing, e.g. an edge client offline) breaks the line and the band and is bridged by a thin dashed line; the pointer says *inga värden* there.
- Raw values (windows up to 6 h, or zoomed in) are drawn as before, and the pointer says when the value was measured, e.g. *06:15 · 9,1 °C (mätt 06:12)*.

**Lines, bars or dots** (*Visa som*, `style` in the layout file, for one function and for a group): `line` (default) as above; `bar` a bar from zero (or the bottom of the graph) to each value, for counts per period such as one value per day, where a line between the values would suggest a course that does not exist; `dots` a dot per value, for scattered readings. An interval's bar fills its interval, a raw value's is centred on its time; values sparser than the intervals (one a day in 3-hour intervals) keep the width of their spacing. In a group the bars stand side by side, in each function's colour. With bars, *Summa* as the aggregation makes the 1-year view a sum per day. The min-max band is drawn only with lines.

Timelines always read raw data, since averaging on/off states would hide events. The cap is the newest 60,000 events; when reached, the timeline says where they start. Short events are drawn with a **minimum width** (`min_width`, percent of the width, default 1; 0 = exact length).

### Global dashboard (several installations on one page)

A global dashboard shows widgets and a status overview from several installations on one page. Its settings are stored on an installation of its own that only holds the dashboard (a "holder"), not on a user or an organization, since a user can belong to several organizations.

- Create an installation in IoT Open for the global dashboard, open it in the dashboard and tick *Global dashboard* in Settings (metadata `dashboard.global` = `1` on the installation). The installation list then shows it under *Globala dashboards*.
- Choose the sources under *Källor* in edit mode: installations picked one by one, and/or groups. A group is a name in `dashboard.group` on a source installation, comma separated (for example `North, Energy`). Matching ignores case.
- *Lägg till widget* adds the overview (*Installationsöversikt*: edge client status and the number of functions with Critical, Warning or no report per installation, each row linking to that installation) or a widget from a source installation's own dashboard. The widget is shown as the source defines it: change it on the source installation.
- *Lägg till widget → Egen widget* builds a widget of the global dashboard's own from functions in one or more installations, picked per installation, device and function: *Graf* (lines from several installations in one graph, for example the temperature in two installations), *Jämförelse* (one row per function with its installation, value, status and a small curve), *Värde* or *Mätare*. The picker searches one installation, all sources or all installations (at most 25 at a time): free text matches the function's name and type, its device's name and every metadata value on the function and its device (e.g. `konferensrum`), `key=value` matches one metadata key (e.g. `room=kök`, `floor=plan3`; `room=` = has the key), and several words must all match. Up to two of the metadata values that matched are shown next to each function (own tags such as `room` before technical keys such as `ha.entity_id`, and none that only repeat the name or type). *Lägg till alla träffar* adds every match at once, *Ta bort alla träffar* takes them away again, and *Vald* on a function removes it. Each line or row can get a name of its own; the default is the function's name, with the installation's name in front when the widget mixes installations (with one installation, its name is shown under the widget's title instead). The functions' own metadata (format, unit, limits, colour) is used, and nothing is written to them.
- In edit mode each tile can be moved earlier or later, or removed, and has a cog wheel: on a widget of its own it opens its editor (with width and height), on the overview and on a copied widget it sets the width and height (empty = the source's size). A widget of its own also has *Kopiera* (a copy right after it, named "… (kopia)"). A small curve with no logged values in its window says *Ingen historik*.

The sources and widgets are saved in the holder's `dashboard-layout.json`: `global` holds `{ "ids": [...], "groups": [...] }`, a widget from a source is stored under the key `g:<installation id>:<widget key>` (the overview under `overview`), and a widget of its own under `x:<n>` with `type`, `name`, `icon`, `color`, `hours`, `spark` and `items: [{ "iid": …, "fid": …, "label": … }]`. Its values, live updates and history are read from each function's own installation. Global widgets only show values; they cannot control anything.

Limits:

- All installations must be on the same IoT Open server, since the page uses one sign-in.
- At most 25 source installations are loaded at the same time. Remove sources or narrow the groups if the page says it has reached the limit.
- An installation the signed-in user cannot read shows *Ingen åtkomst* instead of its widgets. Every viewer sees only what their own account may read.
- Global dashboards cannot be shared with *Dela* yet, and they are not available on the local dashboard on the edge client.

### The layout file `dashboard-layout.json` (installation File API)

```json
{
  "version": 2,
  "updated": "2026-10-07T07:10:00.000Z",
  "widgets": {
    "f:113": { "order": 0, "w": 4, "h": 2, "hours": 24, "aggr": "avg" },
    "f:105": { "order": 1, "w": 2, "h": 2, "min": 0, "max": 100 },
    "f:120": { "order": 2, "w": 1, "h": 1 },
    "d:101": { "order": 3, "w": 4, "h": 2 },
    "t:Events": { "order": 4, "w": 8, "h": 2, "hours": 24, "min_width": 1, "series": { "120": "#dc2626" } },
    "c:Temperatures": { "order": 5, "w": 8, "h": 3, "hours": 168, "aggr": "avg" },
    "f:125": { "order": 6, "w": 8, "h": 0.5 },
    "u:1": { "order": 7, "w": 2, "h": 1, "url": "https://www.example.com/", "label": "Weather", "newTab": true },
    "u:2": { "order": 8, "w": 2, "h": 1, "target_page": "energi", "label": "Energi" },
    "x:1": { "order": 9, "w": 1, "h": 1, "type": "button", "ref": "f:108", "label": "Scen 2", "press": 20 },
    "m:1": { "order": 10, "w": 4, "h": 2, "type": "mqtt", "topic": "lab/line/+/status", "mode": "table", "label": "Lines", "states": [{ "value": "fault", "text": "Fault", "color": "#dc2626" }] },
    "n:1": { "order": 11, "w": 8, "h": 1, "type": "text", "text": "Service of the heat pump on Monday.", "size": "l", "bold": true },
    "f:130": { "order": 0, "w": 4, "h": 2, "page": "energi" }
  },
  "pages": [
    { "id": "start", "title": "Start" },
    { "id": "energi", "title": "Energi", "icon": "bolt", "theme": { "dashboard.color_primary": "#16a34a" }, "background": { "dim": 35, "opacity": 35, "glass": true, "blur": false } }
  ]
}
```

Keys are `f:<function id>`, `d:<device id>`, `t:<timeline name>`, `c:<graph name>`, `k:<map name>`, `u:<n>` (link button), `m:<n>` (MQTT widget), `n:<n>` (text widget) or `x:<n>` (extra widget of a type the function already has). `page` is the id of the page the widget is on; without it the widget is on the first page. `pages` lists the pages in tab order (`id`, `title`, `icon`, `theme` with the page's own colours and `background` when the page has a background image: `dim` 0-80, `opacity` 10-60, `glass` and `blur`); without it the dashboard has one page. `profiles` lists the sharing profiles (`id`, `name`, `pages`, `control`: `none`, `some` or `all`, and `controls` with the widget keys for `some`), see *Sharing*. With several types in `dashboard.widget` the first type uses `f:<id>` and the others `f:<id>:<type>`, e.g. `f:108:button`. `w` is the width in columns of 8 (1–8) and `h` the height in rows; `h = 0.5` (half a row) works for value, status, switch, button, link, MQTT (value mode) and text widgets. The grid has 8 columns on wide screens, 6 and 4 on smaller ones and 2 on phones, so `w = 1` puts two small widgets side by side on a phone. Files with `"version": 1` (4 columns) are converted automatically (widths doubled) and saved as version 2 the next time the layout changes.

| Parameter    | Applies to                   | Meaning                                                                   |
|--------------|------------------------------|---------------------------------------------------------------------------|
| `hours`      | graph, timeline, value, thermostat | Default range in hours (1, 24, 168, 720, 8760); the value's Minigraf: 1, 6, 24, 168, 720 |
| `spark`      | value, thermostat            | `true` = Minigraf under the value                                         |
| `stats`      | value                        | `false` = Minigraf without MIN / MEDEL / MAX                              |
| `view`       | thermostat                   | `buttons` (default) or `dial`                                             |
| `zones`      | thermostat                   | Colour zones: `[{ "to": 15, "color": "#2b6fd6", "text": "Svalt" }, …, { "color": "#d43c2f", "text": "Hett" }]` |
| `tempColor`  | thermostat                   | Colour of the temperature line in the Minigraf                            |
| `aggr`       | graph                        | Aggregation for long ranges: `avg`, `median`, `min`, `max`, `last`, `sum` |
| `style`      | graph                        | `line` (default), `bar` or `dots` |
| `shape`, `image`, `imageOpacity` | heatmap | the function with the area's shape, an image under the grid and how much of it shows (0-100) |
| `min_width`  | timeline                     | Minimum event width in percent                                            |
| `min`, `max` | gauge                        | Scale limits; empty `max` = automatic                                    |
| `color`      | timeline, multi-series graph, link button, functions with several widgets | Colour for the whole widget          |
| `series`     | timeline, multi-series graph, consumption | Own colour per row/line/bar: `{ "<function id>": "<colour>" }`. Without one: the function's `dashboard.color` unless an earlier series already has it (e.g. several producers all orange), else the next free colour of the series palette |
| `url`, `label`, `newTab`, `icon` | link button | Address (http/https), button text (empty = the domain), open in a new tab, icon |
| `target_page` | link button | Page id the button goes to, instead of `url` |
| `type`, `ref` | extra widget | Widget type and the function (`f:<id>`) or device (`d:<id>`) it shows |
| `topic`, `mode`, `path` | MQTT widget | Topic filter without the client id (`+` and `#` allowed), `value` / `json` / `log` / `table`, field of a JSON message (empty = `value` or the whole message) |
| `unit`, `decimals`, `rows`, `states` | MQTT widget | Unit and decimals of the value, rows in the log (1–50), text and colour per value: `[{ "value", "text", "color" }]` |
| `text`, `size`, `bold`, `italic` | text widget | The text (plain text, line breaks kept), `s` / `m` / `l` / `xl`, bold, italic |
| `periods`, `mode` | summary per period | Periods shown (`year`, `last_month`, `month`, `last_week`, `week`, `yesterday`, `today`, always in that order) and `counter` / `delta` |
| `page` | all widgets | The page the widget is on (empty = the first page) |

Without the file, default sizes are used and widgets are sorted by name.

## What the dashboard writes to IoT Open – and how to undo it

The dashboard only writes when an admin changes something in edit mode:

IoT Open stores a metadata value as at most 1024 characters of Windows-1252 (MariaDB's `latin1`): Swedish and other West European letters and punctuation such as `€ – “ ” …` work, emoji, arrows and most non-Latin scripts do not. The dashboard checks every value before it writes anything and says what has to change, so a save is never half done.

| Action                        | Write                                                                                        | Undo                                                                            |
|-------------------------------|----------------------------------------------------------------------------------------------|---------------------------------------------------------------------------------|
| Add or edit a widget          | `PUT …/functionx/{iid}/{id}/meta/dashboard.*` (or `devicex`) + `dashboard-layout.json`       | Remove the key in Lynx, or *Remove from dashboard* (*Ta bort från dashboarden*) |
| Remove a widget               | `dashboard.widget` is deleted. Name, colour and icon stay                                    | Set `dashboard.widget` again                                                    |
| Timeline / multi-series graph / map | `dashboard.timeline` / `dashboard.chart` / `dashboard.tracker` on each selected function + `dashboard-layout.json` | *Remove timeline/graph*, or remove the keys in Lynx                             |
| Energy flow (*Energiflöde*)   | `dashboard.energy` (and `dashboard.energy_sign`) on each chosen function + `e:flow` in `dashboard-layout.json` | Untick the functions in the editor, or remove the keys in Lynx. *Ta bort widgeten* only hides the widget (`removed` under `e:flow`); the keys stay |
| Key figures (*Nyckeltal energi*) | `dashboard.energy` (or `dashboard.kpi`) on each chosen meter, `producer.power_kw` on producers' devices + `e:kpi` in `dashboard-layout.json` | Untick the meters in the editor, or remove the keys in Lynx. *Ta bort widgeten* only hides the widget (`removed` under `e:kpi`); the keys stay |
| Visible checkbox              | `visible` = `"true"`/`"false"` on the function (never deleted)                               | Set the value back in Lynx or in the widget editor                              |
| Limits                        | `dashboard.limits` on the function                                                           | Empty the field, or remove the key in Lynx                                      |
| Status                        | `dashboard.status` (0/1/2) + `dashboard.status_text` on the function                         | Choose *Ingen* in the widget editor, or remove the keys in Lynx                 |
| States (text and colour)      | `state_<x>`, `text_<x>` and `dashboard.color_<x>` on the function                            | *Ta bort* on the row in the widget editor, or remove the keys in Lynx           |
| Schedule (*Ändra schema*)     | Schedules in IoT Open (`/api/v2/schedule`, executor `automateit`), one per row                | Remove the rows, or the schedules in IoT Open                                   |
| Wait for confirmation         | `dashboard.pending` on the function                                                          | Empty the field, or remove the key in Lynx                                      |
| Push button values            | `dashboard.press` / `dashboard.release` on the function                                      | Empty the fields, or remove the keys in Lynx                                    |
| Link button (www)             | Only `dashboard-layout.json` (`u:<n>`)                                                       | *Ta bort länkknappen*                                                           |
| Text widget                   | Only `dashboard-layout.json` (`n:<n>`)                                                       | *Ta bort textwidgeten*                                                          |
| Logo                          | File `dashboard-logo.png` on the installation                                                | *Återställ till IoT Open* in Settings, or delete the file under *Files*         |
| Background image of a page    | File `dashboard-bg-<page id>.jpg` on the installation + `background` on the page in `dashboard-layout.json` | *Ta bort bilden* in the page editor, or delete the file under *Files* |
| Move or resize a widget       | Only `dashboard-layout.json`                                                                 | Delete the file under the installation's *Files* for the default layout         |
| Settings                      | `PUT …/installation/{iid}/meta/dashboard.*` (title, admins, colours)                         | Remove the keys in Lynx, or empty the fields                                    |
| Global dashboard             | `dashboard.global` on the holder installation, `global` and `g:<iid>:<key>` / `x:<n>` / `overview` in its `dashboard-layout.json`. Nothing is written to the source installations | Untick *Global dashboard* in Settings, or remove the key in Lynx; delete the layout file for an empty page |
| Profile (*Dela → Profiler*)   | Only `dashboard-layout.json` (`profiles`)                                                    | *Ta bort* in the profile                                                        |
| Share (*Dela → Delningar*)    | A user (`POST …/user`, role *user*, metadata `dashboard.share`), added to the installation's `users`, and a key for it | *Ta bort* on the share, or delete the user in IoT Open                          |
| Sign out old sign-ins         | `DELETE …/user/me/security/token/{id}` for login tokens only                                 | Sign in again on that device                                                    |

IoT Open rejects empty metadata values, so an empty field in the dashboard always means the key is deleted with `DELETE …/meta/{key}`.

The keys the dashboard writes are:

- on the installation: `dashboard.title`, `dashboard.admins`, `dashboard.global` and `dashboard.color_*` (see the table above). `dashboard.group` is read but only set by you in Lynx
- on functions and devices: `dashboard.widget`, `dashboard.nickname`, `dashboard.color`, `dashboard.icon`, `dashboard.timeline`, `dashboard.chart`, `dashboard.tracker`, `dashboard.energy`, `dashboard.energy_sign`, `dashboard.limits`, `dashboard.status`, `dashboard.status_text`, `dashboard.color_<x>`, `dashboard.press`, `dashboard.release`, `dashboard.press_msg`, `dashboard.release_msg`, `dashboard.on_msg`, `dashboard.off_msg`, `dashboard.topic`, `dashboard.pending`, and `visible` (plus `state_<x>`/`text_<x>` when states are edited)

Other `dashboard.*` keys may come from older dashboards (e.g. `dashboard.in_graph`, `dashboard.menu_group`). They are not read and must not be removed when undoing changes made here.

`dashboard.status` is a fixed status that takes priority over `dashboard.limits`. The widget editor only creates it when a status is chosen there; after that it can be changed from IoT Open (or by another system) and the tile follows live.

## Appearance

The default colours follow the TH1NG graphic profile 2024 (`Branding Guidlines/`, not part of the repository): primary `#0D3E53`, accent `#F6A53E`, light blues `#B4DBEA` and `#EDF6FA`. Each installation can override them with the `dashboard.color_*` keys. The defaults are CSS variables at the top of `src/styles.css`, with a separate dark mode. The logo and favicon are IoT Open's (`public/branding/`, `public/favicon.svg`). The profile's typeface is not used; the system font is.

Each installation can replace the header logo with its own PNG (Settings → Logotyp), stored as `dashboard-logo.png` through the File API. Any pixel size works: the logo is scaled to the header height with its aspect ratio kept. A wide logo with a transparent background, about 120 px high, gives the sharpest result. Text in the header and on primary buttons switches between dark and white automatically depending on the chosen colours.

## Project structure

```
src/api/lynx.js                 IoT Open REST client (fetch, no dependencies)
src/api/mqtt.js                 MQTT 3.1.1 over WebSocket: subscribe, publish, reconnect
src/lib/mqttWidget.js           MQTT widget: topic checks, wildcard matching, message store and formatting
src/api/config.js               runtime configuration (/config.json from nginx)
src/api/server.js               which IoT Open server is used: default (proxy) or one chosen at sign-in
src/lib/dashboard.js            metadata schema, widgets, layout file, colours
src/lib/format.js               value formatting (format, unit, state_<x>/text_<x>)
src/lib/status.js               OK / Warning / Critical and silent functions
src/lib/schedule.js             schedules for the edge app Schemaläggare: rows, days, changes, next run
src/lib/pending.js              pending: sent to a function, not yet confirmed by it
src/lib/share.js                sharing: profiles, shares, links, what a share may control, old sign-ins
src/lib/shareFlow.js            creating, renewing and removing shares in IoT Open
src/lib/history.js              log reading with server-side aggregation
src/lib/spot.js                 spot prices: periods, lower / normal / higher, the cheapest stretch (Elpris)
src/lib/energy.js               energy flow: roles, power in kW, the flow right now (Energiflöde)
src/lib/fresh.js                whether a value is fresh enough to add up (silent, behind an offline edge client)
src/lib/kpi.js                  key figures per period: meters, battery metadata, peaks, spot price money (Nyckeltal energi)
src/lib/periods.js              periods in local time and consumption per period (consumption and summary widgets)
src/lib/background.js           background image per page: settings, scaling and compression
src/lib/local.js                local mode (edge app): pages, start page, excluded widget types, sign-in
src/lib/edge.js                 the edge client's connection to IoT Open (box/event/status): stale values, commands
src/lib/global.js               global dashboard: sources and groups, g:<iid>:<key> and x:<n> widgets, mixed topics and history, status summary
scripts/build-local.mjs         the dashboard as one HTML file for the edge app
src/context/AppContext.jsx      session and installations
src/context/useInstallation.js  REST snapshot + MQTT live values + evt events for one installation
src/components/widgets/         widget types, timeline, multi-series graph, range/zoom
src/components/                 editors (WidgetEditor, TimelineEditor, AddWidget, InstallationSettings)
src/pages/                      Login, Installations, Dashboard, GlobalDashboard (InstallationPage picks one)
nginx/                          proxy, security headers, start-up check of LYNX_URL
mock/server.mjs                 dependency-free mock of IoT Open (REST + MQTT) for local development
```

Runtime dependencies: only `react` and `react-dom`.
## License

MIT, see [LICENSE](LICENSE).
