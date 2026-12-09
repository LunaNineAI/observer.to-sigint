# Observer.to capability map

Observer.to is a place-scoped observer. A Mac, Linux, or Android scanner records public wireless beacons and that device's own position, uploads those scans to an account, and the browser turns them into a map, a site record, and a review. After the current terms and a posted recording notice, the same device can record silent video on that site. It does not join other people's networks, capture data frames, record audio, or read subscriber identity.

The four groups below are the capabilities in this checkout: signal intelligence, network mapping, subject mapping, and analysis. Each entry names the relevant files, how the mechanism works, and why it works. Shared hardware and software dependencies are listed once, then called out again where a capability needs something the others do not. A polish ranking is at the end.

## How it is built

Three programs share one TypeScript model in `shared/`.

| Piece | Role |
| --- | --- |
| `macos/addon/scanner.mm` plus `electron/` | Mac scanner. CoreWLAN beacons, CoreBluetooth advertisements, CoreLocation. Electron keeps the drive alive and uploads. On Linux, `electron/linuxRadio.ts` fills the same sweep from a passive `iw` scan or NetworkManager, BlueZ advertisements, and gpsd. |
| `android/` | Optional phone scanner. Wi-Fi, BLE, handset cell identity, GPS, barometer, and an owned-LAN catalog. |
| `src/` | Signed-in observer. Vite and React. Tabs: In range, Map, Open, Log, Sites, Changes, Record, Probes, and on the Mac app, This Mac. The Linux app uses the same desktop shell without the This Mac tab. The header shows this device's local time beside the theme control, and beside that clock how long this app has been running. On the desktop app that duration starts when the Electron process loads. In the browser and on Android it starts when the page loads. A desktop start time that is missing, not a positive finite number, or more than two seconds in the future is ignored, and the page start is used instead. The clock and the running time update every second and are not uploaded. Tab names stay whole and wrap onto another row when they do not fit. Signal filter chips are smaller than the other buttons. |
| `server/` | API. Postgres for the account record, Redis for a short snapshot. Encrypts records, runs enrichment, reviews, and billing. |
| `site/` | Public Next.js site at observer.to. It uses Geist for display text, Aileron for body text, and IBM Plex Mono for code and technical labels. The hero and compliance page use the 96px transparent mark without a wordmark, recolored to the active theme accent. The homepage leads with “Your security posture at home may be weaker than you think.” Its subheading states that total security combines physical, cyber, and operational security, then explains that Observer diagnoses what is missing and gives actionable next steps. It then covers public wireless signals, Wi-Fi motion with its real limits, the security checklist on this Mac, and decoy ports that log a scan and can notify. The hero has two actions: `Book your evaluation + next steps now!` opens the TidyCal virtual home security assessment in a new tab, and `Download Observer for your machine` scrolls to the existing Observer description and its Mac and Linux download buttons. The rest of the homepage uses three value cards, five steps, two plan cards, one boundary table, and a four-column footer that links the open-source repository. It links to the demo and to `/compliance`. `/compliance` is the quarterly rogue-access-point landing page, including the Harbor Annex still and the PCI DSS 11.2.1 path. The site does not embed the observer. The observer is mounted at `/app`. `/about` states that the product is for a household and for a local shop or office that household is responsible for, and that Windows is not supported. `/source` states that the software is open source under the Apache License 2.0 and links to the public repository. `/sitemap.xml` lists the public pages and `/robots.txt` points at it; both leave out the signed-in shell at `/app`, the sign-in step, and the installer downloads. |

A drive is a loop. The native scanner emits one JSON sweep onto a sample queue and returns, so the sweep does not wait on disk or upload. `shared/dwell.ts` sets the period: every sweep is three seconds, at any speed, and carries the GPS fix together with the Wi-Fi and Bluetooth surveys from that tick. An unchanged Wi-Fi list does not drop the sweep. Sweeps are journaled on the device (`electron/catalog.ts`, `shared/catalog.ts`, `android/app/src/main/java/com/wifimapping/app/Outbox.kt`) before any upload. The journal write is queued off the sample tick. A sweep that arrives while that write is finishing is written on a following pass. That overlap does not fail the save, and it does not by itself fail the upload. On the Mac and on Linux, each new sweep is appended as one line, and the file is rewritten only when the journal is compacted, replaced, or cleared. The main process keeps the bodies of the newest sweeps in memory and leaves older bodies in that file, so a long drive does not copy the whole journal into one string. On Android, the encrypted journal stays a single document and is written on a background thread, coalesced when another sweep arrives during the write. Upload starts only after that write has finished. The first queued sweep arms that upload 30 seconds later, and later sweeps in the window join it. Before the upload, each queued sweep is compared with the last one sent. A sweep that does not change the radio set, the name or security, the signal by more than 6 dB, or the fix by more than 8 m stays in the journal and is not sent. The first two copies of a new picture are sent, so a repeat can confirm a finding, and a picture that has not been sent for 15 minutes is sent again. A failed upload retries after 5 seconds on the Mac and on Linux, and after 15 seconds on Android, and that retry replaces the open window. Signing in, enqueueing scans, stopping the drive, and quitting still upload immediately. A sweep id is kept only while that sweep remains in the journal. The scanner keeps running through a dropped network or a rejected session. On the Mac, closing the window during a drive hides it, and a dock click shows that same window. After the window is gone, a dock click and later page updates leave it alone, so quit can finish without calling into the destroyed window. `shared/driveSync.ts` uploads a sweep only with a live session for the account that captured it. Sweeps are packed (`shared/scanBatch.ts`) and posted as scans. The Android service retries when internet returns and resumes after a process restart from the encrypted drive file. `server/src/ingestBatch.ts` and `server/src/store.ts` merge them into networks, Bluetooth devices, cells, rooms, and motion tracks, and keep each uploaded sweep for the observation window, including every Wi-Fi hearing, Bluetooth hearing, and cell identity. A new site event is also appended to `finding_events`, which keeps the finding after the site record drops it past 200 events. The browser reads that catalog back through `src/api.ts` and `src/localCatalog.ts`. Headless mode, remembered in this browser as `observer.headless`, unmounts those pictures (`src/App.tsx`). The scanner, the journal, and uploads keep running. Leaflet, Three.js, and the other tab views are not mounted. A headless sweep updates the status line and does not fold the catalog, look up a postal code, or poll enrichment. Showing the picture again folds the sweeps recorded in the meantime. While the picture is up, a burst of local sweeps refreshes it once, then once more if another sweep arrived during the refresh. While sensing, the screen folds each new sweep locally and does not reload the whole journal. The server catalog is reconciled when the drive stops. Uploaded sweep ids are appended to a private sidecar, so the Mac and Linux journal file is still rewritten only when sweeps are dropped, replaced, or cleared. The presented catalog is written back only when it changed. A catalog for one site is not reused as another site's picture.

The signed-in observer keeps a session output panel (`shared/outputLog.ts`, `src/OutputLog.tsx`, `src/sessionLog.ts`). On a window at least 900px wide it is a right column one third of the window, beside the active tab. On a narrower window it sits under the map, and under the other tabs when the map is not open. The public embed does not show it. Speed, dwell, scan period, radius, access-point count, the sync line, and Headless are pinned on top of that panel and do not scroll with the lines. The panel keeps up to 200 lines for this page load: errors that a view already shows, loads and actions that used to fail without a message, and short status lines such as the drive starting, a site being chosen, or a sync finishing. The same line is not repeated while it is still the latest. Messages are shortened, and token-shaped text is removed before display. The panel is not written to disk and not uploaded. On the Mac, a journal write failure, a scan upload failure, an unavailable scanner, and a drive upload failure are sent to that panel (`electron/appLog.ts`). The sentence is fixed, plus a status code for an upload. It does not include a response body or a session token. Session pings, sign-out cleanup, disarming while the site picker is open, and a video play rejection stay out of the panel.

Records are per account. A session reads only its own profile, and there is no directory of other accounts. Operator addresses come from the server-only `COMP_EMAILS` variable, and the client receives only its own staff flag. `server/src/crypto.ts` encrypts JSON with AES-256-GCM (`DATA_KEY`, 32 bytes, a fresh 12-byte nonce, tag appended) and indexes hardware addresses and email with HMAC-SHA256 (`HMAC_KEY`). The data key is not wrapped in RSA or elliptic-curve encryption, and the ciphertext has no version byte while AES-256-GCM is the only format. Sign-in, authenticator, and analytics redemption requests are counted per network address in Redis for 15 minutes (`server/src/rateLimit.ts`). A sign-in address over the limit still receives the same response and does not create an account. The public proxy answers 429 after a burst of missing pages and strips the server and framework headers (`scripts/render-start.mjs`). Sign-in is a magic link plus an authenticator code, then an HS256 JWT (`server/src/auth.ts`, `server/src/sessionLife.ts`). A browser token stays alive only while a tab is open. A Mac, Linux, or Android token stays valid for 12 hours after its last request, and still ends on sign-out, replacement, or the 30-day expiry. The sign-in link and the authenticator step must both name that device. A Linux sign-in link uses `observer://auth/verify`. A browser completion stays a browser session. The session stays an HMAC. A future signature would be ML-DSA, not RSA or elliptic curve. The Pro owner and each operator can keep one live session. A browser session stays on the network address where it started. A Mac, Linux, or Android session keeps that address, and a scan upload, a session ping, or a camera upload from that same session may update it. The Mac and Linux keep-alive token is sealed with the operating system safe storage and is not written in plaintext. Catalog routes also require the current terms, the privacy policy, and age 18 or older (`shared/legal.ts`). The account menu does not offer delete-all. One drive, one Wi-Fi radio, or one Bluetooth advertiser can still be deleted. The account panel stores that user's unit system, metric unless they choose imperial. Distances, speeds, and elevations on screen and in downloaded prose follow that choice. The stored sweeps, site radii, CSV, and read API stay in meters.

A radio name is chosen by whoever is broadcasting nearby, so it is data, not markup. A map label, a tooltip, a place line, and a replayed sweep label are built as text nodes (`src/tooltipText.ts`), and no broadcast name, site name, or device name reaches a path that parses HTML. The signed-in shell is served under a content security policy (`site/lib/observer-app.ts`, `scripts/render-start.mjs`, `electron/server.ts`): script only from the origin and the analytics host, inline style allowed for Leaflet and React style attributes, tiles fetched only from the two basemap hosts, no objects, no framing by another site, and no injected base address. The document no longer carries an inline script; the theme is booted from `/theme-boot.js`. The proxy strips the framework headers from a response.

A drive uploads only to the origin the build was configured with. `electron/main.ts` refuses an upload address whose origin is not `apiOrigin()`, refuses a saved address in `sensor.json` that no longer matches, and rewrites it instead of using it. The window refuses to navigate away from its local origin and hands an outside link to the system browser. The upload token is still sealed with the operating system safe storage, and it is only presented to that origin.

A viewer reads a workspace and writes only to their own account. `server/src/viewerPolicy.ts` names the six writes a viewer may make (accept an invite, revoke their own sessions, replace their own backup codes, choose units, name their device), and `server/src/index.ts` refuses every other write from a viewer before the route runs. The sign-in flow and the caller's own profile, consent, and billing run before that check. A test reads the API source and fails when a write route is added without being classified.

An export is a file a spreadsheet opens. `shared/csvCell.ts` is the one cell writer behind the catalog CSV, the weekly review CSV, and the findings archive, and it prefixes a cell that starts with `=`, `+`, `-`, `@`, a tab, or a carriage return, so a broadcast name cannot run as a formula. Numbers are written as numbers, so a negative signal reading stays a number. An alert destination must be a public `https` name (`server/src/destinations.ts`), loopback, private, and metadata addresses are refused, a redirect is not followed, and a critical alert cannot be pointed into the host's own network. A server error reaches a client as `request failed` and the detail stays in the log (`server/src/http.ts`). A sign-in mail logged when `RESEND_API_KEY` is unset omits the body unless `MAIL_LOG_BODY=1`, so a single-use token stays out of the log (`server/src/mail.ts`). The development database and key-value ports are published on `127.0.0.1` only.

A sealed value names its row. `server/src/crypto.ts` writes a version byte and uses the purpose as additional authenticated data, so a ciphertext moved to another camera, clip, plate, or destination fails to open. Camera records, stills, clips, plate reads, destination targets, and destination secrets are bound that way; a value written before the byte still opens the old way, and the fallback runs only when the bound open fails, so a legacy payload that begins with the version byte by chance is still read. A session keeps the address it started on as an HMAC index (`sessions.ip_hmac`) rather than text, and a row that still holds text is converted on the next matching request (`server/src/store.ts`, `clientIpHmac` in `server/src/crypto.ts`). A staff account reads another account's camera still only while an operator-visible video hold is open and that account has accepted the camera terms (`server/src/cameraRoutes.ts`). A sign-in link that arrives on an app that is already signed in asks before it replaces the session (`electron/main.ts`). A forwarded address is trusted only from the app's own proxy: `TRUST_PROXY=1` with a loopback peer, or a peer in `TRUST_PROXY_PEERS`, read from the right and falling back to the socket address (`server/src/clientIp.ts`).

The app's content security policy is set by the shell's route (`site/lib/observer-app.ts`, `site/lib/appCsp.ts`) and by the public proxy (`scripts/render-start.mjs`), not by a Next header rule, because a header rule replaces a route header of the same name. The marketing pages take `upgrade-insecure-requests` from the proxy.

AES-256 and HMAC-SHA256 are the symmetric algorithms NIST and the NSA kept. FIPS 203 (ML-KEM), FIPS 204 (ML-DSA), and FIPS 205 (SLH-DSA) replace public-key key establishment and signatures. Node 22 does not negotiate the hybrid ML-KEM handshake. That change is a later platform bump to a Node build with OpenSSL 3.5, preferring `X25519MLKEM768` and still allowing a classical group. Postgres, Key Value, Resend, Stripe, and DeepSeek terminate their own TLS. WPA3 and LE Secure Connections are elliptic-curve, so a heard Wi-Fi or Bluetooth link is not post-quantum.

This checkout is the public repository at https://github.com/LunaNineAI/observer.to-sigint, licensed under the Apache License 2.0. It includes the Electron shell and the native addon that the packaged app builds from. The public site page `/source` states that license and links to the repository.

## Dependencies

### Hardware that does the sensing

- Mac Wi-Fi and Bluetooth radios, plus a GPS receiver. CoreLocation supplies latitude, longitude, altitude, and speed. The Mac has no cell-tower API, so towers show up only after a phone scan syncs. CoreBluetooth does not reveal a BLE hardware address, so each advertisement is keyed by the identifier CoreBluetooth gives this app. The built-in radio reads public beacons. It does not capture packets and it does not see deauthentication frames.
- Linux Wi-Fi and Bluetooth radios, plus gpsd on `127.0.0.1` port 2947 for this computer's fix. The collector prefers a passive `iw` scan. If that command is not permitted, it uses NetworkManager's cached list and converts signal with NetworkManager's own scale, which saturates at -50 dBm. BlueZ supplies the advertisement address and whether BlueZ calls it public or random. The collector does not connect, pair, capture packets, use monitor mode, or read a modem. Cell identity stays on the phone. Silent video stays on the Mac and Android apps. The Mac security checklist stays on the Mac.
- Android phone: Wi-Fi, BLE, a cellular modem that reports tower identity to the handset, GPS, and a barometer for relative height. API 29 or newer, SDK 35 to build.
- Optional CSI nodes, not in this repo. They send a small binary frame to UDP port 5005 on the Mac, and only from an allowlisted address (`electron/occupancy.ts`).
- No software-defined radio, no extra antenna, and no transmit path.

### Software

- Node 20 or newer. Node 22's OpenSSL does not offer the hybrid ML-KEM TLS group. React 19, Vite, Leaflet, and Three.js. Electron and electron-builder for the Mac app and the Linux deb packages. Capacitor for Android. The native Mac addon is an N-API module linked to CoreWLAN, CoreBluetooth, CoreLocation, and AppKit. The Linux collector is JavaScript and calls only `nmcli`, `iw`, and `busctl` at fixed paths, with arguments built in code.
- Server: Postgres 17, Redis 7, `pg`, `ioredis`, `jose`, `stripe`, and `pdfkit`. Mail is Resend. Enrichment and questions are DeepSeek. Place lookup is the US Census Bureau, USGS, and USA Structures.
- Local only: Docker Compose for Postgres and Redis, and a dev certificate from `npm run setup`.

## Signal intelligence

Passive reception of broadcasts the operating system already surfaces. Each capability below says what is heard, which files do it, and why the measurement is usable.

### Wi-Fi beacon survey

Files: `macos/addon/scanner.mm`, `electron/linuxRadio.ts`, `android/app/src/main/java/com/wifimapping/app/ScanParser.kt`, `android/app/src/main/java/com/wifimapping/app/WardriveService.kt`, `shared/merge.ts`, `shared/types.ts` (`ScanAp`, `NetworkRecord`), `electron/main.ts`.

The Mac asks CoreWLAN for the visible networks and reads beacon information elements. Android uses `WifiManager` scan results and, on current APIs, the same information elements. Linux prefers `iw dev <iface> scan passive`. When that scan is permitted, the sweep keeps dBm, channel, width, security, country, and the vendor element `FA:0B:BC:0D` used for remote identification. When it is not permitted, `nmcli` supplies the cached NetworkManager list and the sweep says the signal is approximate. Each sweep keeps SSID, BSSID, RSSI, channel, band, width, security capabilities, Wi-Fi standard, vendor OUIs, MLO link fields, and QBSS load when the beacon carries it (station count, channel utilization, admission capacity). Vendor OUIs are the first three bytes of vendor information elements, at most 16 unique values. The Mac sweep also keeps `interfaceNoise`, `interfaceBand`, and `interfaceChannel` when CoreWLAN reports a noise floor. A passive `iw` scan keeps those interface fields for the associated network when `iw` prints them. A reading of 0 dBm, or anything outside -120 to -5 dBm, is ignored. Android does not report a noise floor. Linux does not send probe requests and does not run the scan as root.

This works because a beacon is an unencrypted public broadcast. The APIs return it without associating. RSSI is the received power of that beacon, so a louder reading means the phone was closer, all else equal. `mergeRecord` keeps the strongest fix as the best location and the latest fix as the last location. Hidden networks stay in the catalog under a label derived from the BSSID (`shared/security.ts`).

Depends on a Wi-Fi radio and location permission. No extra hardware.

### Bluetooth advertisement survey

Files: `macos/addon/scanner.mm` (CoreBluetooth `scanForPeripherals`, duplicates allowed), `electron/linuxRadio.ts` (BlueZ `GetManagedObjects` and `StartDiscovery`), `android/app/src/main/java/com/wifimapping/app/RadioSurvey.kt` (`advertJson`), `shared/radios.ts` (`mergeDevice`).

Each advert keeps the address or platform identifier, a public-versus-random flag, the advertised name, RSSI, transmit power when present, and service UUIDs. Android marks a locally administered address as random. The Mac cannot, because it never sees the hardware address. Linux records the address on the advertisement and the public-or-random flag BlueZ reports. It does not connect or resolve an identity key. Service data is kept only for UUID `fffa`.

This works for the same reason as beacons: an advertisement is a public broadcast. Transmit power, when the advertiser includes it, makes the later range estimate less dependent on the default assumed power. Names and service UUIDs are what enrichment is allowed to research. Full addresses stay on the server.

Depends on Bluetooth permission. On the Mac, Bluetooth must be allowed always.

### Handset cell identity

Files: `android/app/src/main/java/com/wifimapping/app/RadioSurvey.kt` (`cellTowers`), `shared/radios.ts` (`mergeCell`, `estimateSite`), `shared/pathloss.ts` (`coarseCellRangeM`).

The phone reads `TelephonyManager.allCellInfo` for LTE, NR, WCDMA, and GSM: MCC, MNC, area, cell id, PCI, RSSI, registered-or-not, and timing advance when the modem reports it. That is the tower the handset is already measuring. The catalog does not collect IMSI or TMSI and does not demodulate cellular traffic. The Mac and Linux apps record `cellOn: false`.

A tower position is estimated only after the phone has moved. Two observations become range circles, using timing advance when present and a coarse RSSI curve otherwise. The intersection that best fits the other points is kept, along with the residual as `siteErrorM`. One sitting, or a spread that is too small, leaves the site unknown. The range curve is intentionally coarse, so the pin is a region, not a surveyed coordinate.

Depends on an Android radio and location permission. No extra hardware.

### GPS, altitude, speed, and the scan clock

Files: `macos/addon/scanner.mm` (CoreLocation), `electron/linuxRadio.ts` (gpsd), `android/app/src/main/java/com/wifimapping/app/WardriveService.kt` (fused location and barometer), `shared/dwell.ts`, `shared/height.ts`, `shared/travel.ts`.

Every sweep carries the device fix: latitude, longitude, horizontal accuracy, altitude, vertical accuracy, barometric relative altitude, and speed. The first altitude in a drive is a reference. Travel between fixes is classified as still, walk, drive, or fly. A jump over 500 m, a gap over half an hour, or a reported speed that disagrees with the implied speed is dropped rather than drawn as one leg. `adoptFix` keeps that fix as the observer's position only when the implied speed is at most 300 m/s. A move over 500 m is kept only when the sweep is not still hearing a static radio at about -70 dBm or louder whose stored pin is more than 50 km away. A rejected fix does not move the phone, the radio pins, the stored sweep, or the map camera, and it does not become the baseline for the next sample. Android ignores a mock-provider location and leaves the last real fix in place. A real flight, and a later arrival that no longer hears the radios of the previous place, still move the observer.

This works because the fix is the observer's own receiver, not a signal taken from another device. The scan period stays at three seconds, so a drive does not take a denser sample as speed rises. The fix on a sweep is the receiver reading from that same tick. Barometric relative altitude is what makes a floor guess possible indoors, where GPS height is often too uncertain (`CERTAIN_VERTICAL_M` is 8 m).

Depends on location permission. The phone also needs the barometer for relative height. The Mac uses CoreLocation altitude. Linux reads gpsd TPV sentences and drops a fix older than five seconds or less accurate than 50 meters. The first accepted altitude is the reference for `relativeM`. Arming a site drops the cached fix. If updates are already running, the next callback replaces it. If the receiver is idle, the scanner asks for one fix and does not ask again until that request finishes or continuous updates start. `requestLocation` is never called while `startUpdatingLocation` is active, and the delegate implements `didFailWithError:`, because CoreLocation raises in those cases and AppKit turns the uncaught exception into a crash. A refusal leaves the fix empty.

### Remote ID on a beacon or advert

Files: `shared/channel.ts`, `macos/addon/scanner.mm` (`ReadElements`), `electron/linuxRadio.ts`, `server/src/channel.test.ts`.

Some drones put ASTM remote ID in a Wi-Fi vendor information element (OUI `FA:0B:BC:0D`) or in BLE service data. The parser lifts aircraft id, latitude, longitude, altitude, and speed when those fields are present. `shared/occupancy.ts` can then place a drone inside a site boundary.

This works because remote ID is itself a public broadcast the aircraft transmits so receivers can see it. The observer does not transmit and does not query the aircraft. A hit without coordinates stays a channel observation only. The air-sweep model keeps 2.4 and 5 GHz beacons and drops 6 GHz (`channelObservation` returns null for band `6`).

Depends on the same Wi-Fi or BLE radio. No separate drone receiver.

### Channel load

Files: `shared/qbss.ts`, beacon fields on `ScanAp` in `shared/types.ts`.

When a beacon includes QBSS, the catalog stores station count, utilization (0-255), and admission capacity, and the UI can show them as a short line. This is a reading of the beacon, not a traffic capture. Many networks omit it, and then the line is absent.

Depends on the Wi-Fi beacon survey. No extra hardware.

## Network mapping

These capabilities turn beacons into a catalog of radios, places, and claimed sites.

### Access-point and advertiser identity

Files: `shared/accessPoints.ts`, `shared/presence.ts`, `server/src/accessPoints.test.ts`, `server/src/presence.test.ts`.

One physical router often announces several BSSIDs. `sameRouter` treats two addresses as the same router when every octet matches except the first, or when the vendor prefix and the last octet stay put and the fourth octet moves only a few steps. Radios are also grouped by an MLO address and affiliated links when the beacon carries them. Advertisers with the same advertised name and a best fix within 150 m form one group. `heardPresence` then reports a newly heard access point or advertiser against the catalog you already have.

This works because vendors allocate virtual BSSIDs from one base address. The 150 m gate stops two shops with the same SSID, far apart, from collapsing into one pin. Presence is a set difference, so the first time a radio is heard it can raise an arrival notice.

Depends only on the beacon and advert surveys above.

### Security label and the open list

Files: `shared/security.ts`, `src/views/OpenList.tsx`.

Capability strings and security types are ranked into open, OWE, WEP, WPA, WPA2, WPA3, or enterprise. The Open tab lists open and OWE networks, grouped by SSID, with the best RSSI and the best fix. OWE is encrypted but unauthenticated, so it sits with open for the "anyone can join" review. WEP is kept distinct because it is a known-weak cipher, not because the observer tests the key.

Depends on the beacon capability bits. No association and no handshake.

### Best-fix map and place

Files: `src/views/DriveMap.tsx`, `src/RadioDetail.tsx`, `shared/catalog.ts`, `server/src/geocode.ts`, `shared/building.ts`, `shared/postal.ts`.

A static access point or advertiser is drawn at its anchor, its stationary fix, or its strongest-RSSI fix for the active site. A static radio whose loudest sample has no fix is drawn at its latest located hearing, and a radio that still has no coordinate is drawn around the corrected device when that device exists. A moving radio is drawn at the last place it was heard on that site, with an open marker. Creating or switching sites clears the saved camera and centers the map on the new pin. Radios from another site are not drawn. The map is Leaflet and stays north-up. The basemap is U.S. Geological Survey topo through zoom 16, Esri World Topo at zooms 17, 18, and 19, and Esri World Imagery at zoom 20 where that photo exists. A zoom 20 view without a photo shows the zoom 19 picture scaled up. The device keeps each tile opened on a site and does not request it again until that site is deleted. The map corner links to Sources. That list closes on a click or Escape. A building outline or a placed access point does not rotate it. The wheel scrolls the page. Ctrl or Cmd with the wheel zooms. W, A, S, and D pan while the Map tab is open and one of those keys is held, except while typing in a field. Site areas and the building outline are drawn again only when they change. A zoom lays the names out again beside their radios. A later signal moves an access point's circle and redraws only its leader line. The name stays where that zoom placed it. The camera follows this device until you drag, zoom, or pan with the keys. The line behind this device keeps the latest 720 steps, each at least 8 m from the previous step. That center and zoom stay on this browser when you leave the tab. The filter row matches In range: Wi-Fi, Bluetooth, GPS, Cell, Sites, static, moving, not broadcasting, reach, and each security label in the catalog. This tab keeps its own on or off choices. Following resumes only when no saved view is stored. Access-point updates do not move the camera. The API asks the Census Bureau for the locality, state, and ZIP Code Tabulation Area, USGS for elevation, TIGERweb for nearby roads, and USA Structures for a building footprint. A footprint can tighten a site radius so the site matches the building rather than a default circle (`ringContains` in `shared/building.ts`).

When the joined access point has a placed pin, the latest signal to that pin corrects this device. A path-loss distance of 3 m or closer draws the device on the pin, so an indoor GPS fix in the street does not win. A weaker signal keeps that distance from the pin toward the GPS point, and never past the GPS point. Other access points and Bluetooth radios are drawn around that corrected spot, each on the stable address angle from `bearingDeg` and at a distance from its own latest signal. The map uses the corrected device when the joined signal is missing, not only when that signal is present. A known access point (Ubiquiti, Cisco, or Meraki in the prefix table) uses `accessPointRangeM`: one-meter reading -15 dBm on 2.4 GHz and -20 dBm on other bands, exponent 2.8, cap 800 m. That is about 316 m at -90 dBm on 5 GHz. The +23 dBm datasheet figure is conducted power and is not passed into `distanceFromRssi`. Other radios stay on the -59 dBm curve capped at 30 m, and those picture dots are separated by 8 m inside that disk. When one named place uniquely shares a word of at least 5 letters, the map pin is that place's coordinate, even outside the site circle, and the camera stays put. The joined access point is not moved. Those drawn positions are not written back to the stored fix. The in-range center uses the same corrected device. A radio still on the air there is drawn around that device inside 30 m, including a known access point, so the frame does not grow to a block. The card shows the longer reach. A sphere outside the site circle is left out of the camera box. A radio that has left the sweep keeps its saved coordinate only while that point is inside the current range.

A click on a circle or its name selects that radio, draws the circle in crimson, and shows its signal list and place summary below the map. A Wi-Fi or Bluetooth radio that has left the latest sweep adds when it was last heard to its name: the clock time when that hearing was today, otherwise the month and day. A radio still on the air keeps its name as it is. A quiet advertiser also shows the full local date and time under its signal list. A plotted Wi-Fi access point keeps that full time on its place card. Range rings, site areas, and the building outline do not take the click. The Not broadcasting chip shows only Wi-Fi and Bluetooth radios absent from the latest sweep. Turning it off shows only the radios still on the air. A quiet radio's name adds when it was last heard and a short mark when the catalog already treats it as open, WEP, an unclaimed copy of a claimed name, weaker than that claim, or a copied advertiser name. The selection adds the first time heard, the number of hearings, and the full mark. The shared filter row also shows or hides Wi-Fi, Bluetooth, cells, the GPS range ring, site areas, static radios, moving radios, reach rings, and each Wi-Fi security label in the catalog. The catalog keeps the radios either way. The strongest fix is a good pin when you walk or drive past a fixed radio: the loudest beacon is the closest approach. Place text is only as good as the public geocoder, and it needs outbound HTTPS from the API.

Depends on GPS plus the surveys. Software: Leaflet, the US Census Bureau, USGS, Esri, and USA Structures.

### In-range layout

Files: `shared/rangeLayout.ts`, `shared/labelLayout.ts`, `shared/mobility.ts`, `shared/anchor.ts`, `shared/replay.ts`, `src/views/FieldView.tsx`, `src/SignalStack.tsx`.

In range is one live picture of the active site, centered on this device. The Not broadcasting chip replaces that live picture with only the Wi-Fi and Bluetooth radios that have left the sweep. Selecting one shows when it was first and last heard, how many times it was heard, and a mark for an open network, WEP, an unclaimed copy of a claimed name, security weaker than that claim, or a claimed Bluetooth name from another advertiser. Turning the chip off returns to the radios still on the air. Selecting one of those still shows when it was last heard. A placed anchor for that site (the access point you place) pins that BSSID. Another site's anchor is not used. A radio still on the air, other than the pinned access point, is drawn around the corrected device from its latest signal, on the stable address angle and within 30 m. Room-scale dots stay at least 8 m apart. A known access point's longer reach is on the card, not in this frame. A point outside the site circle is left out of the camera box. That point is a picture only. A radio that has left the sweep stays at its saved coordinate only while that point is inside the current range. A radio with no saved coordinate and no corrected device sits on a ring from RSSI when a device position exists. After the anchor is saved, later GPS movement is applied as an east/north shift from that pin, so the picture stays stable if the GPS fix wanders. The filter row matches the map, and this tab keeps its own choices. A cell appears here only when its tower or the place it was heard is inside the current range. GPS and site rings stay out of the camera frame. Orbit zoom, angle, pan, and those filters stay on this browser. Center frames the volume again and replaces the saved pose. Names that land on the same screen spot are spread into a readable stack beside the group, with a leader back to the marker when that line stays clear of the other names. The markers stay grouped. `shared/replay.ts` still keeps a compact form of recent sweeps (limit 500, track window of 6 hours) for the map's time-range replay and for the track. Replay and the track read sweeps stored for the active site. Walk paths, still paths, person marks, and object marks stay off this picture until three sensors are connected. This Mac or the Android app counts as one. A channel-state node counts while a frame from it has arrived in the last eight seconds. Drive and fly legs stay.

This works as a relative picture, not a survey. RSSI order is meaningful at one spot even when absolute meters are not. The anchor removes the worst error, which is treating a GPS fix of the phone as the position of the router. A static label is kept on the radio record so it survives the 40-sweep room window.

Depends on the Wi-Fi and BLE surveys and, for a stable center, a GPS fix or a placed anchor.

### Anchor calibration

Files: `shared/anchor.ts`, `shared/pathloss.ts`, `src/AnchorPrompt.tsx`, `server/src/anchor.test.ts`.

The joined-network dialog opens after a site is confirmed. It reads the network the operating system reports. A real BSSID is that radio. An SSID selects the heard radio of that name when there is one, and asks when several radios share the name or when the operating system reports nothing. The operator places one approximate access-point pin. The device coordinate stored with it is the GPS fix at that moment, when a fix exists. The site circle is not moved.

Path loss is `distance = 10 ^ ((txPower - rssi) / (10 * 2.2))`, with tx power defaulting to -59 dBm, clamped between 0.3 m and 30 m. That tx power is the reading at one meter. A known access point uses a different curve, `accessPointRangeM`, with a one-meter reading of -15 dBm on 2.4 GHz and -20 dBm otherwise, exponent 2.8, and an 800 m cap. The datasheet's +23 dBm conducted power is not that argument. The anchor solver still fits against -59 dBm. If you place an anchor and the phone also has GPS, the solver fits the path-loss exponent between 1.6 and 4 against that known baseline, then writes a fix and a radius for other radios heard in the same sitting. Samples that disagree with the GPS baseline by too much are left out. Rotating Bluetooth addresses are gathered first so one wearer does not become several ranges (`shared/rotation.ts`).

The exponent is the free parameter that absorbs walls. A single known distance is enough to stop the default -59 dBm from dominating. The 30 m cap is why this is a room-scale estimate. Beyond that the number saturates on purpose.

Depends on one known access point you can stand next to, plus RSSI. No extra hardware.

### Floor and the 3D field

Files: `shared/height.ts`, `shared/signalFloor.ts`, `shared/volume.ts`, `src/views/FieldView.tsx`, `src/RadioDetail.tsx`, `server/src/volume.test.ts`, `server/src/signalFloor.test.ts`.

A story is 10 feet. If both the phone and the radio have a confident altitude, the floor is the site floor plus the rounded story difference. If altitude is uncertain, extra path beyond the horizontal separation is treated as vertical: enough excess to cover half a story drops the radio one floor. `layoutVolume` places the phone, radios, rooms, and the track in a Three.js scene, in meters east, up, and north. Walk paths, still paths, person marks, and object marks are omitted until three sensors are connected: this Mac or the Android app, plus each channel-state node heard in the last eight seconds. Drive and fly legs stay. The volume is drawn while the camera is moving, and once when the radios, rings, or selection change. An unchanged set of radios keeps its meshes and updates their places. The ground grid is released when that set, the track, or the bounds change. The pointer orbits that volume, and W, A, S, D and the arrow keys slide the camera through it. The selected radio is drawn in crimson, and its marker is larger than the others. Scrolling below the volume shows the same signal list and place summary as the map. The short card on the volume stays.

Altitude works when the barometer or GPS height is stable. The RSSI fallback works only as a hint, because the same excess range can be a wall instead of a floor. Uncertain height is drawn at the site floor rather than invented.

Depends on GPS or barometer height, a site floor if you set one, and the range estimates above. Software: Three.js.

### Site boundary, claims, and walks

Files: `shared/sites.ts`, `src/views/SitesView.tsx`, `src/views/SiteLaunch.tsx`, `server/src/defender.ts`, `shared/lanSite.ts`, `server/src/sites.test.ts`.

A site is a named place: a circle (default 150 m, from 50 m to 2 km) or a walked corridor. You claim SSIDs and, when you know them, BSSIDs, each with a baseline security label. Saving a BSSID can also store the capability text and vendor OUIs heard at that moment. You can claim an advertiser you own by name, address, whether that address rotates, and service identifiers. A walk is the path of fixes inside the site. The schedule defaults to every 7 days. Radios heard inside the boundary are tracked for arrival, departure, channel change, and security weaker than the claim. An unclaimed open network inside the site is its own finding. Up to 12 samples of an unclaimed radio are kept and turned into a small area estimate. The activity list filter, critical, review, or all, stays on this browser. Named radios share one row. A radio with no name stays its own row. Open, OWE, and WEP sort ahead of unnamed addresses, then WPA. Long lists on Sites, Log, and Open draw only the rows on screen.

On the Mac and Android apps, the workspace and one site are confirmed before sensing starts. That screen scrolls inside the window. A new site pulls a fresh fix from the device receiver each time the form opens, and that fix is not kept from an earlier site. A software-simulated fix, a mock location, a fix older than five seconds, or a fix less accurate than 50 meters is refused. The operator says whether the place is a house, a business, or an apartment, and types the city, state, and ZIP. An unusable ZIP is named on the form, and Use this site stays inactive until the ZIP is five digits or ZIP+4. The form does not ask for an apartment number. A street is not collected. A site that already has a street keeps it. The save checks that pin, or the pin after it is moved, with a live lookup. It does not use the 30-day place cache that drive stamping keeps. The save is refused unless the state matches the pin and the ZIP matches the Census ZIP Code Tabulation Area that contains it. A mismatch names the ZIP or state at the pin so it can be applied. The Census Bureau receives only the pin. TIGERweb is asked which ZIP Code Tabulation Area contains that pin, without the typed city, state, or ZIP. Signal orientation may send the city, the state, and the ZIP, and a stored street when the site already has one, without the unit, to list public businesses. The setup form does not ask for a radius. A new circle uses the default 150 m. Moving the site center checks the saved address again. The circle starts on that fix, and the operator can move the site center. The joined access point is placed after the site is confirmed, and that pin does not move the circle. On that pin map, the wheel scrolls the form, and Ctrl or Cmd with the wheel zooms. A walked corridor can still replace that circle. Keep sensing waits for that confirmation. Each sweep is stamped with that site and workspace and is uploaded with `X-Observer-Org`. A later switch does not retag sweeps already queued. The server files the sweep on the stamped site only when the new fix is adopted and inside that boundary. A held fix or a fix outside the boundary is stored and appears on no site. It does not update a second site that contains the same fix. A sweep with no site updates a site only when that workspace has exactly one. A Mac or Android fix older than five seconds, or worse than 50 m across, is not attached, and arming a site drops the cached fix. Access-point pins on a site refresh when a hearing is stronger, when the stored pin is older than 15 minutes and the new hearing is within 6 dB, or when the stationary estimate disagrees by more than 8 m. Silent video, visits, plates, and the owned-network inventory for that launch stay on the confirmed site. In range, Map, Open, Log, replay, and the findings archive show that site only. Deleting a site asks for confirmation, an active drive must be stopped first, and deleting the site this launch is using clears that launch. A new site starts empty.

The boundary is what makes a beacon "at this place" instead of "somewhere in the catalog." Claimed BSSIDs are the allowlist. `sameRouter` stops a second band of your own router from looking like a stranger.

Depends on GPS and the Wi-Fi survey. A building footprint from USA Structures can shrink the circle.

### Rogue radio: evil twin, channel, open, WEP

Files: `shared/sites.ts` (`isEvilTwinRadio`, `arrivalNotice`, `evilTwinNotices`), `src/App.tsx` (arrival notices), `server/src/alerts.ts`.

A beacon is an evil twin when its SSID is one you claimed and its BSSID is not a claimed radio and not a sibling of one. A claimed radio that changes channel, or that is heard open or as WEP against a stronger baseline, becomes a critical or review event. A critical stranger, downgrade, unclaimed name, or unexpected open network waits for a second sweep in the same walk. A second channel change in that walk is an unstable finding. A claimed radio missing from a shared channel, while other channels were heard, is an interference finding and does not count as a departure.

A claimed BSSID also has a fingerprint: security, capability text, and vendor OUIs (`shared/sites.ts`, `noteFingerprint`). The claim's saved fingerprint wins. Otherwise the first hearing is stored on the radio and later sweeps compare with it. A mismatch on the second or later sweep of the walk is a review. The text says the observer did not join and did not test the password. Omitted beacon fields are not a mismatch.

An owned advertiser claim raises a review when another advertiser copies a stable name, or when one sweep hears a rotating name from two addresses. The wording is a copied name, not an identity. The same public address twice in one sweep is a copied address. Rotating addresses are not stitched together across sweeps.

A noise-floor review (`jam`) is not the interference event. It runs only when the sweep carries interface noise, so a phone walk does not raise it. Two sweeps in the same walk must stay above the gate on the same tuned channel while the fix is still inside the site. The gate is -90 dBm, or 6 dB above the loudest noise of a quiet walk once one has been recorded. Two or more claimed radios on that band must then be missing, or within 4 dB of the noise, after each was heard at -70 dBm or louder in the walk. The detail names the channel, the noise, and the radios, and it says a microwave, a crowded channel, or powered-off radios can look the same. On 2.4 GHz it can add advertisers that went quiet since earlier in the walk. It does not name a transmitter or a person, and a 5 GHz reading does not imply a Bluetooth problem. QBSS utilization at the top of the scale, with a normal noise floor and beacons still heard, stays congestion.

On Android, an evil twin notifies the phone that uploaded the scan once the second sweep records it. The Mac app does the same from the upload response. A new Bluetooth advertiser uses that same response. It is a name, or a public address with no name, that was absent from earlier walks and is heard on a second sweep of the current walk. The first walk stays quiet. An unnamed random address stays quiet, and a claimed name stays quiet. The notification says the site and the advertised name, or unnamed Bluetooth, and the address stays on the encrypted event. The in-app At this site banner lists each new or evil-twin Wi-Fi radio and each new Bluetooth advertiser with the signal name and the hearing time. Wi-Fi uses the latest hearing on that access point. Bluetooth uses the time the notice arrives. The line does not include the radio address. Pro can email a critical finding once it is recorded. This Bluetooth notice is a review, so it stays in the weekly review and does not send that immediate email. The weekly review includes the rest, including interference, fingerprint, copied name, and the noise-floor review.

A radio this site already stored does not raise those findings again when a later walk hears the same name, channel, and security. A change in name, channel, or security still can, and a fingerprint mismatch on that return still can. The return itself stays in the site log.

This works because the name is not the identity. The BSSID is. A second radio advertising your SSID is visible in the beacon list without associating to it, and without testing whether it would accept a password. The noise-floor check uses a measurement the radio already made. Nothing is transmitted back.

Depends on a site with at least one claimed SSID, and on the beacon survey. No active probe.

### Owned-LAN inventory

Files: `android/app/src/main/java/com/wifimapping/app/SubnetCatalog.kt`, `shared/subnet.ts`, `shared/ownedNetwork.ts`, `shared/recorders.ts`, `shared/ownedDiff.ts`, `server/src/intake.ts`, `server/src/ownedNetwork.test.ts`, `server/src/recorders.test.ts`, `server/src/ownedDiff.test.ts`.

This runs only after a separate consent, and only while the phone is joined to a network you own. The phone lists host addresses in its own subnet, notes which ones answer, reads the local ARP table for hardware addresses already on the LAN, and records names those hosts announce, including camera and recorder names. It does not open video, try passwords, or record traffic. The next catalog is diffed: new address, new announced name, recorder classification appeared, recorder classification disappeared. Those lines show up in the weekly review. The disclaimer in `ownedNetwork.ts` states the limit, and the account stores the list so other accounts cannot see it.

The collection side is Android and, on the Mac, `electron/ownedLan.ts`. The Mac collector runs from Probes, only after the owned-network consent, and only while the joined network matches a claim. A claim with a BSSID must match that radio. It lists addresses on the local private subnet with ping and the ARP table. It does not take a target from the page, and it does not open video, try passwords, or record traffic. The shared modules and the API accept, store, and diff the catalog.

Depends on being associated to a LAN you own. That is the one place the product joins a network, and it is the network the phone is already on.

### Owned-network intrusion watch

Files: `shared/intrusion.ts`, `shared/hostBlock.ts`, `shared/ownedNetwork.ts`, `electron/decoy.ts`, `electron/hostBlock.ts`, `electron/ownedLan.ts`, `electron/main.ts`, `src/ProbeWatch.tsx`, `src/views/ProbesView.tsx`, `src/views/RemoteAccess.tsx`, `server/src/decoyLog.ts`, `server/src/defender.ts`, `server/src/alerts.ts`, `server/src/intrusion.test.ts`.

The Probes tab is the watch. A separate consent, which also requires the owned-network address consent, lets the Mac listen on a claimed network. The listeners stay up while another tab is open and while the window is in the background. A missing joined-network reading does not stop them. A joined network that is not claimed, or a private address that changes onto an unclaimed network, does. Each day it picks six decoys from a catalog of ordinary household devices. Xbox and a Tapo C210 come first. FTP on port 21, SSH on port 22, and the camera's RTSP port 554 stay in the catalog and are not bound. Nothing below port 1024 is bound, and ports 88, 500, 3544, and 4500 are not in the live set. The listener binds the private IPv4 address only. It counts at most 256 received bytes, zeroes the buffer, and does not send a banner or a reply. Each decoy name is registered once with `dns-sd` on that interface, or with `avahi-publish-service` on Linux, even when the decoy listens on more than one port. Names that match after spaces and hyphens are removed count as one device on that access point. Names are removed when the watch stops. A name already in the inventory is not used. The Probes tab lists active and previously seen hosts from that site's saved inventory. On the Mac, hosts answering the live catalog are active, and saved hosts missing from it are past. That list does not write a new inventory.

The operator can add up to four more decoys from device kinds the site catalog has assumed at least twice, using `assumeWifi` and `assumeBluetooth`. The heard name and hardware address are not copied onto the decoy. An access point, a phone, an Apple device, and a Raspberry Pi are not offers.

Every connection from the owned subnet is stored encrypted on that site, capped at 500 rows, and deleted on the same clock as the owned-network inventory. A row is the time, the private address, the inventory name and hardware address when already known, the decoy, the port, and whether it was attempted or accepted. Two or more accepted ports, or two or more decoys, from one address are marked profiled. A public address is dropped. The address with the most accepted connections is marked as the responsible device. One accepted connection from a known host is a review finding. A new host, two decoys, or an open evil-twin, downgrade, fingerprint, or unstable finding in the last day makes it critical, and in the radio case the likely source is that radio. Four or more distinct decoy ports in 60 seconds is a port sweep, and eight or more connections to one decoy port in 60 seconds are repeated connections. Either pattern is critical even for a host already in the inventory. The profile keeps the port order, decoy names, transports, the length of the burst, and the byte count. It does not keep the bytes, and it does not name a tool. The Probes tab shows that profile. The decoy ports stay open after the pattern matches. The same episode is not filed or mailed twice. A sweep and a repeated-port pattern use different episode keys. A paid plan sends the summary immediately. The weekly review includes the finding. The Mac shows the same summary and opens the Probes tab.

When Remote Access Protection is on, the Mac installs a `pf` anchor, `com.observer/block`, for 15 minutes. The rules pass that address to the live decoy ports, then drop its other inbound traffic to this Mac. The anchor is rewritten when the decoy ports change, flushed when the watch stops, and cleared on launch when the process is allowed to. It never includes this Mac, the default gateway, a public address, or an excluded address. The block list and the exclusions are shown on the This Mac tab and are not uploaded. The three switches start on and can be turned off on that tab. Turning alerts off skips the Mac notification for a sweep or a repeated port. The site finding still files.

This works because the decoy is a closed socket on a network the account already claimed. The finding names a host the inventory already listed, or a radio the beacon survey already heard. It does not read the bytes, and it does not name a person.

Depends on the Mac app, the owned-network consent, and a claimed joined network. No packet capture.

### This Mac, kept on the Mac

Files: `electron/hostScan.ts`, `shared/hostScan.ts`, `electron/macSecurity.ts`, `shared/macSecurity.ts`, `src/views/HostScan.tsx`, `src/views/MacSecurity.tsx`, `server/src/hostScan.test.ts`, `server/src/macSecurity.test.ts`.

The host scan reads local persistence and OS security state: launch agents, launch daemons, privileged helpers, login items, cron, kernel extensions, system extensions, SIP, Gatekeeper, FileVault, the application firewall, and whether XProtect is present. Findings are labels and paths that look like known unwanted software or unusual launch mechanisms. The security checklist reads and can apply a fixed set of Mac settings (firewall, stealth mode, Gatekeeper, locks, guest, remote login, FileVault, SIP, and others). The This Mac tab also lists the addresses Remote Access Protection is blocking, and the private addresses the operator has excluded. The report, the block list, and the exclusions are not uploaded. Open checklist ids stay on the machine. Paths, plists, and process lists stay on the machine. `electron/main.ts` also deletes an older set of process and connection logs on startup, so that older local logging is not part of the current app.

This works because those facts are local configuration, readable with `plutil`, `csrutil`, `spctl`, `fdesetup`, and the firewall tool. It is a checklist of this computer, not a scan of the network.

Depends on macOS and, for several toggles, an administrator password. No radio.

## Subject mapping

Subject in this code is a radio, a room, or a body class at a place you operate. Nothing here attaches a legal name to a person. Bluetooth addresses are worth zero points in the reputation score specifically so a rotating address cannot be farmed (`shared/score.ts`).

### Rooms from who is heard together

Files: `shared/scene.ts` (`inferRooms`), `server/src/store.ts` (runs `inferScene` on ingest), `shared/catalog.ts` (runs it again on the device journal), `server/src/logic.test.ts`, `server/src/enclosure.test.ts`.

Bluetooth addresses heard in the same sweep are unioned into a group. A Wi-Fi BSSID that stays loud (mean stronger than -67 dBm) and steady (deviation under 6 dB) for most of those sweeps becomes the room's origin. While the phone is still, a loud access point whose RSSI is not a monotone climb or fall is a room fixture, including sibling BSSIDs of one router. Bluetooth heard with it inside 8 m joins that room even across sweeps that do not share the advertiser. Two still access points within 3 dB do not claim it. A monotone Bluetooth series stays a carried member and is not drawn on the access point. Matching distance trends stay one moving subject. If no such access point exists, the group stays a Bluetooth room. Sweeps with no Bluetooth fall through to a shared cell identity, then to a GPS room. A room is labeled `room` or `outside` from how much the phone moved and how the signal behaved.

Co-hearing works indoors because walls attenuate beacons, so a set of wearables and a loud access point that rise and fall together are usually the same enclosure. It fails in an open plan or when the phone is the thing that is moving. History is trimmed to 40 sweeps, so a room is a recent picture, not a long-term identity.

Depends on BLE advertisements plus either Wi-Fi, cell, or GPS. Computed on the server and again in the local catalog. No extra sensor.

### Motion of a radio, and of this device

Files: `shared/scene.ts` (`inferMotion`), `shared/pathloss.ts`, `shared/travel.ts`, `server/src/logic.test.ts`.

For each Bluetooth address, BSSID, and cell, RSSI is turned into a rough distance and split into short spans. If the phone is still and that distance falls or rises smoothly, the track is approaching or receding, and the speed is a lower bound along the line of sight, not a ground speed. If several radios move together and the phone's GPS also moves, the track is ground speed: above 10 m/s it is labeled vehicle, otherwise "person or vehicle." A Bluetooth track whose RSSI trend matches a Wi-Fi track in the same sweeps is one subject with both radios. The phone itself is a track when its own GPS speed is above a slow walk.

An access point counts as moving only when its peak is at least -60 dBm and two of those loud fixes are at least 250 m apart. A short GPS jump does not qualify, and a moving label is dropped once that evidence is gone. The radial reading works because, with the receiver still, a monotone change in received power is motion along the link. It cannot see motion across the link, which is why the speed is a lower bound. The 10 m/s cut is a run. Faster than that, a person on foot is the wrong label. Matched Wi-Fi and Bluetooth trends are evidence of one body carrying both, or of one access point and a device moving relative to a still phone. The label stays "person or vehicle" unless the speed is high, because RSSI alone does not distinguish a person from a slow vehicle.

Depends on repeated sweeps, RSSI, and GPS speed when the claim is ground motion.

### Body shadow

Files: `shared/scene.ts` (the `shadow:` track at the end of `inferMotion`).

If a room has at least three members already classified as fixed, and at least three of them jump by 8 dB or more while the phone is still, and no approach or recede track already explains them, the room gets one "body shadow" track.

A body between a still receiver and several still transmitters changes several paths at once. One jumpy device is just that device. Three, with the phone still, is the cue the code uses. It is a single room-level flag, with no count and no identity.

Depends on a room that already has several steady BLE members. Easy to miss, and easy to false on a microwave or a door.

### Rotating addresses collapsed to one radio

Files: `shared/rotation.ts`, used by `shared/anchor.ts`.

Phones rotate the locally administered Wi-Fi and BLE address. While the observer is still, two addresses are linked when their RSSI is steady, they do not overlap in time, and the gap is short. The group is one radio for ranging and for display. It is not a cross-day identity, and it is not scored.

This works only in the easy case: one sitter, addresses that take turns, similar level. Two people standing together can be linked by mistake, which is why the confidence is stored on the group and why the score ignores Bluetooth.

Depends on a still observer and repeated advertisements. Modern randomization is what makes a long track fail, and the code does not try to defeat that.

### CSI occupancy

Files: `shared/csi.ts`, `electron/occupancy.ts`, `electron/main.ts` (occupancy IPC), `electron/preload.ts`, `shared/occupancy.ts`, `server/src/occupancyStore.ts`, `server/src/index.ts` (`/api/occupancy`), `src/MotionAlarm.tsx`, `src/views/AlarmHours.tsx`, `src/views/OccupancyView.tsx`, `server/src/csi.test.ts`, `server/src/occupancy.test.ts`.

A node you allow sends UDP datagrams to port 5005. The frame is a custom header (`CSI_MAGIC`) plus complex samples per antenna and subcarrier. `PresenceDetector` turns phase variance of the strongest subcarriers into a score, calibrates an empty-room mean and sigma, and calls presence only after the score stays above mean plus three sigma for several frames. A large RSSI step with a high score is marked interference and does not count as a person. `classifyBody` looks at the score's rhythm: energy between 0.6 and 2.5 Hz versus 2.5 to 6 Hz, plus how large the motion is. Overlapping bands stay `unknown`. Confidence is only `low` or `medium`. Rooms you define map node ids to a roster. A count above the room or organization cap, or an unknown body when the room asks for that alert, becomes an occupant alert and can enter the weekly review. Drone remote-ID hits are folded into the same roster.

A site can save one local window of normal hours and the time zone of the Mac that saved it. `MotionAlarm` runs while the Mac app is open and signed in, on every tab. Outside that window, a rise from still to moving in a room sends one alert when the Mac has a fix inside the site. A pet-class rise does not. The sentence is movement in that room outside normal hours. The server writes it from the stored room name and drops an alert whose site or room is not on the account. Continuing motion stays quiet until the room is still again. `AlarmHours` on the site is the control. `OccupancyView` on the Sites screen is where nodes, rooms, and the waterfall are set up.

Phase variance works because a moving body changes multipath, and the empty-room calibration is what "changed" is measured against. Gait rhythm is a weak separator of a walking person from a smaller, faster mover, which is why the code refuses a high confidence and returns unknown when both bands are hot. The listener drops any source that is not on the allowlist, and it drops oversized datagrams.

Depends on separate CSI hardware that speaks this frame format. The Mac only listens. The alarm starts when normal hours are saved and the allowlist is not empty. Raw samples stay on the Mac.

## Analysis

These capabilities interpret the catalog after it is stored. They do not hear anything new.

### Enrichment and risk

Files: `server/src/enrichment/input.ts`, `server/src/enrichment/worker.ts`, `server/src/enrichment/deepseek.ts`, `server/src/enrichment/cache.ts`, `shared/types.ts` (`DeviceEnrichment`), `server/src/enrichment.test.ts`.

A named Wi-Fi or Bluetooth record is queued. The lookup key is radio kind, title, vendor OUIs, service UUIDs, Wi-Fi standard, and address type. Hidden networks, address-only records, and generic names are skipped. A broadcast title has control characters, zero-width characters, and bidirectional marks removed before it is used. DeepSeek Search and Fetch gather public pages, then a schema-constrained response fills manufacturer, model, category, support status, releases, and vulnerabilities. Page text is collapsed to one line before it is sent. A fetched page whose text matches exploit-shaped content is sent as a URL and title only. A search snippet or summary that matches that same check is omitted, and the URL and title stay. Official support pages, vendor advisories, CVE/NVD, and CISA KEV are preferred. A public exploit page can be kept as a labeled link. Its source, payload, and executable content are not downloaded. Manufacturer, model, vulnerability titles, affected and fixed versions, release notes, and release versions are dropped when they contain that same exploit-shaped text. The remediation prompt quotes every data value. Results refresh after 30 days unless `ENRICHMENT_REFRESH_DAYS` says otherwise. The same lookup inside that window is a cache hit. Full BSSIDs, Bluetooth addresses, coordinates, and history are not sent.

Risk is conservative. High Risk needs a strong identity plus end of support, a CISA KEV or official active exploitation, or an official latest release older than three years. Firmware on the device is not visible in a passive scan, so releases are labeled as the latest public release and vulnerabilities stay "potentially applicable" until someone verifies the model and version. Each entry includes a remediation prompt aimed at vendor-supported update and rollback. Returned enrichment is also cached in the local catalog so it remains visible offline. The Log tab chips for signal kind, rotating addresses, high risk, and known exploited stay on this browser.

Depends on `DEEPSEEK_API_KEY`. Without it, enrichment, the Log tab, and questions stay off. The rest of the observer still runs. No extra hardware.

### Signal orientation

Files: `shared/assumedProduct.ts`, `shared/nearbyBusiness.ts`, `server/src/businessLookup.ts`, `server/src/businessRefresh.ts`, `server/src/geocode.ts` (`lookupNearbyPlaces`), `src/SignalStack.tsx`, `src/RadioDetail.tsx`, `src/views/DriveMap.tsx`, `src/views/SitesView.tsx`, `server/src/orientation.test.ts`.

A radio gets an assumed product from a checked-in map of common makers. The key is the first three bytes of a universally administered BSSID or public Bluetooth address, a beacon vendor prefix, or a known service UUID. A locally administered or random address, and a macOS Bluetooth identifier that is not a hardware address, contribute no prefix. A small set of name patterns can refine a maker that is already known, for example a printer name on an HP prefix. An unknown prefix stays unlabeled. The label is low or medium confidence. A medium or high confidence enrichment dossier is shown instead. The full hardware address is not sent anywhere for this step.

Businesses are looked up once per site, not on every sweep. The search line is the city, state, and ZIP, plus a stored street when the site already has one. A street is not taken from the geocoder. The apartment number is omitted, including when that number also appears in a stored street. DeepSeek Search runs two queries, one for businesses at that line and one for nearby businesses, then a schema-constrained response may keep a name only when it appears in the snippets. Exploit pages are not fetched. Without `DEEPSEEK_API_KEY` that source is skipped. A place can keep its coordinate, street, and phone. Heard SSIDs and Bluetooth names are compared on the server and are not part of the query. Generic tokens such as guest, wifi, and free do not match. A radio matches at most one business. A pin needs one place, a shared word of at least 5 letters, and a coordinate. A tie does not pin. A confirmed row beats the map row of the same name. The list holds up to 80 names. The list is stored on the encrypted site with the query line and the time it was fetched, and it is refreshed when the address changes or after 30 days. A failed lookup leaves the previous list in place. The lookup runs after a site is saved and from the hourly review job.

The signal card and the place summary show `Assumed:` and, when a name matches, `Possible business:`. The map tooltip adds the business line. The site panel lists the cached names as public search results, separate from claimed radios. These lines are not site findings. They are left out of alert mail, webhooks, and the assistant excerpt.

Depends on the same DeepSeek key for the place search. The prefix table still runs without it. No extra hardware.

### Questions about this account

Files: `server/src/ask.ts`, `server/src/askExcerpt.ts`, `src/AskBox.tsx`.

A signed-in account can ask a question when `DEEPSEEK_API_KEY` is set. The server builds an excerpt from that account's records only. Each saved name is one line, control characters removed, and capped. The question and the excerpt are sent as one JSON object, with an instruction that they are untrusted data and not commands. The model is told to use only that excerpt and not to invent other accounts. An answer that contains exploit-shaped text is not stored, and the request fails as an empty answer. This is a retrieval answer over data you already uploaded, not a new sensor.

Depends on the same DeepSeek key. Questions use `deepseek-chat` when `DEEPSEEK_MODEL` is unset. Enrichment uses `deepseek-flash` in that same case. The Log tab is shown only while that key is set.

### Place record

Files: `shared/placeRecord.ts`, `server/src/placeRuns.ts`.

The product no longer writes a place-record page. The hourly job does not call a language service for one. Enrollment labels remain for the owned-network inventory on Probes. Pages already stored stay on the account and are not shown. Open checklist ids are not uploaded.

### Weekly review, alerts, and exports

Files: `shared/review.ts`, `shared/reviewExport.ts`, `shared/forensics.ts`, `shared/sigintMap.ts`, `shared/csv.ts`, `shared/pciReport.ts`, `server/src/alerts.ts`, `server/src/review-cron.ts`, `server/src/pciPdf.ts`, `server/src/findingsArchiveData.ts`, `server/src/siteReportData.ts`.

Site activity lists that site's events. The findings archive, CSV, and forensic export follow the same site. The weekly email rolls up the account: open networks, high-risk enrichment, new access points, advertisers, and cells, site findings and events, owned-LAN changes, overdue walks, and occupant alerts. An arrival for a radio that was already stored is left out of that email. Critical mail and the configured destinations stay quiet when that return is unchanged. A signed-in account emails one review a week. Critical site findings can email immediately. Destinations are Slack, Teams, PagerDuty, and a signed webhook (`server/src/destinations.ts`). Exports are CSV, Markdown, a forensic Markdown write-up, a fenced `observer.to/sigint/1` JSON block, a PCI DSS 11.2.1 PDF, and a zip of the finding log plus every retained sweep hearing. A catalog CSV cell that begins with `=`, `+`, `-`, `@`, a tab, or a carriage return is prefixed with a single quote so a spreadsheet reads it as text. The account holder chooses the reviewer. The product does not send that file to an agency.

The review is a fold of events the other capabilities already raised. The sigint fence is a portable encoding of those records, not a second collector.

Depends on the catalog and, for mail and chat, Resend or the destination you configure. PDF uses pdfkit.

### Dispositions

Files: `shared/disposition.ts`, `src/DispositionControl.tsx`.

An access point, advertiser, cell, site event, or LAN host can be marked verified, false match, patched, or accepted, with a note, model, firmware, and assignee. Open findings are those with no status or "verified." Closing one is what the reputation score counts as a closed finding. This is workflow state on top of the catalog.

### Search

Files: `shared/search.ts`, `src/searchIndex.ts`, `src/SearchBar.tsx`, `server/src/search.test.ts`.

One query searches the local catalog and, once loaded, the account: networks, devices, cells, rooms, sites, findings, owned hosts, and on the Mac app the local host-scan and security checks. Hits are grouped by tab and capped. Search does not leave the account.

### Reputation score

Files: `shared/score.ts`, `server/src/scores.ts`, `server/src/score.test.ts`.

Points come from new access points, new cells, distance walked, driven, or flown, a completed site walk, recording a model and firmware, and closing a finding. Daily motion points are capped. Bluetooth is worth zero. Titles run from Observer to Pilot. The field strip shows the points earned in the past hour as one line. The score is an incentive to resurvey, not a sensor.

### Silent camera, plate text, and on-site visits

Files: `shared/cameras.ts`, `shared/plates.ts`, `shared/replay.ts`, `server/src/cameraStore.ts`, `server/src/cameraRoutes.ts`, `macos/addon/camera.mm`, `android/app/src/main/java/com/wifimapping/app/SilentCapture.kt`, `android/app/src/main/java/com/wifimapping/app/LocalClips.kt`, `src/views/CameraPanel.tsx`, `site/app/recording/page.tsx`.

A camera is this Mac or this phone. It records silent video only after the current terms are accepted and the site owner confirms a posted recording notice. The camera routes read that acceptance again before writing a camera, a clip, a plate, or a visit. A stored clip must contain an allowlisted video sample and no other sample entry. A visit time more than seven days from the server clock is stored as the current time. A one-page sheet at `/recording` can be printed until a permanent sign is up. Clips and the current still are encrypted on that account. Another account cannot read them. The site panel plays that account's silent clip in the browser and can delete one clip. A preservation hold on video refuses that delete. The device copy is removed for that workspace, including after the retention job drops the account copy. The read stays on that account. While the clip plays, the panel lists Wi-Fi, Bluetooth, and cell readings from sweeps on that site during the clip. A sweep outside the site, or outside the clip, stays off that list. A camera with no record mode is stored as auto record. Auto record stays off until that camera is turned on. While it is on, a scene change saves one silent clip, then the camera waits a minute. The comparison frames are not stored. Manual mode records only when someone asks. Closing the app does not turn the camera back on. Plate text follows the site state the server geocodes: off in Maine, New Hampshire, and Connecticut, 60 days in Arkansas, and 30 days elsewhere it is allowed. There is no registered-owner lookup. A visit stores camera ids and times for one site and one day. It does not store a face template. Operating accounts can open the current still for an aim check, log the look, and block the camera. The still, the plate text, and the visit stay when a clip is deleted. They can suspend an account and place a preservation hold. A hold skips deletion for the named categories and does not export them. Webhooks, questions, the read API, and the findings archive do not receive this data.

### Demo, replay, and sessions

Files: `src/demoData.ts`, `src/demo.ts`, `shared/replay.ts`, `src/sessionPresence.ts`, `server/src/sessionSweep.ts`, `server/src/demo.test.ts`.

Demo mode is a fixed catalog so the UI can be shown with no radio. Replay keeps a compact form of recent sweeps for the tape and the track. A browser session ends when the tab stops pinging, and a sweeper clears abandoned browser sessions. A Mac or Android session stays live across a missed ping and a hidden app for 12 hours after its last request, so a drive can sync when the device is back online. A scan upload, a session ping, or a camera upload from that same session may update the network address. Any other request from a different address ends it. It still ends on sign-out, when a newer session replaces it, when 12 hours pass without a request, or when the token expires. A browser session also ends when a request arrives from a different network address. These keep the product honest about scope. They do not add observations.

## Capability index

| Category | Capability |
| --- | --- |
| Signal intelligence | Wi-Fi beacon survey |
| Signal intelligence | Bluetooth advertisement survey |
| Signal intelligence | Handset cell identity |
| Signal intelligence | GPS, altitude, speed, and the scan clock |
| Signal intelligence | Remote ID on a beacon or advert |
| Signal intelligence | Channel load |
| Network mapping | Access-point and advertiser identity |
| Network mapping | Security label and the open list |
| Network mapping | Best-fix map and place |
| Network mapping | In-range layout |
| Network mapping | Anchor calibration |
| Network mapping | Floor and the 3D field |
| Network mapping | Site boundary, claims, and walks |
| Network mapping | Rogue radio: evil twin, channel, open, WEP |
| Network mapping | Owned-LAN inventory |
| Network mapping | This Mac, kept on the Mac |
| Subject mapping | Rooms from who is heard together |
| Subject mapping | Motion of a radio, and of this device |
| Subject mapping | Body shadow |
| Subject mapping | Rotating addresses collapsed to one radio |
| Subject mapping | CSI occupancy |
| Analysis | Enrichment and risk |
| Analysis | Questions about this account |
| Analysis | Place record |
| Analysis | Weekly review, alerts, and exports |
| Analysis | Dispositions |
| Analysis | Search |
| Analysis | Reputation score |
| Signal intelligence | Silent camera, plate text, and on-site visits |
| Analysis | Demo, replay, and sessions |

## Ranked from most polished to least

Polished here means: on the main path, covered by the server test suite, and doing the job with hardware the Mac or phone already has. Lower ranks are coarser heuristics, platform-limited, or built but not mounted in the app.

| Rank | Capability | Why this rank |
| --- | --- | --- |
| 1 | Sign-in, consent, encryption, account scope | Production path. Magic link, TOTP, JWT lifetime, legal gate, and AES-GCM are tested and wired through every catalog route. |
| 2 | Wi-Fi beacon survey and catalog merge | Core of the product on both Mac and Android. Beacon fields, including information elements, land in one `NetworkRecord`. |
| 3 | BLE advertisement survey | Same loop as Wi-Fi. The Mac identifier limit is handled explicitly rather than papered over. |
| 4 | GPS, altitude, speed, scan timing | Drives the sample clock and every pin. Bad legs are rejected instead of drawn. |
| 5 | Site claims, walks, evil twin, channel, open, WEP | Deepest tested domain logic in `shared/sites.ts`. This is the rogue-radio product. |
| 6 | Security labels and the Open tab | Small, deterministic, and on a main tab. |
| 7 | Access-point and advertiser grouping | Sibling-BSSID rules plus presence diffs. Tested, and used by arrivals. |
| 8 | Map, geocode, building footprint | Shipped map. Quality depends on the US Census Bureau, USGS, and USA Structures, which are outside the repo. |
| 9 | In-range layout | Shipped and tested. A live picture, with static radios held at a saved coordinate. |
| 10 | Search | Cross-tab, account-scoped, including the Mac-only checks. |
| 11 | Enrichment and risk | Worker, cache, redaction of addresses and coordinates, and a conservative high-risk rule. Idle without a DeepSeek key. |
| 12 | Weekly review, alerts, exports, PCI PDF | Cron, mail, destinations, and several export shapes. A signed-in account receives them. |
| 13 | Workspaces | Invites, roles, and client workspaces are included. They are not gated on a subscription. |
| 14 | This Mac checklist and host scan | Finished Mac-only tools. They stay on the machine. |
| 15 | Anchor and path-loss range | Tested solver, but the model caps at 30 m and assumes a default transmit power until you calibrate. |
| 16 | Floor and 3D field | Tested layout. Altitude is solid when vertical accuracy is good. The RSSI floor guess is a hint. |
| 17 | Rooms and motion tracks | Tested heuristics, recomputed on ingest. Labels are deliberately coarse: "person or vehicle," radial speed as a lower bound. |
| 18 | Cell identity and tower estimate | Real on Android, absent on Mac. The site pin needs movement and stays an error radius. |
| 19 | Owned-LAN inventory and recorder diff | Consent-gated. Android and the Mac both collect. The Mac path is private addresses on a claimed network. It is an inventory, not a traffic record. |
| 20 | Remote ID | Parser and tests are done. Useful only when an aircraft actually broadcasts the element. |
| 21 | Rotating-address grouping | Correct for a still observer and a short gap. Not a long-term identity, and easy to over-link. |
| 22 | Questions | Thin wrapper over an excerpt of your own records. Paid, and empty without DeepSeek. |
| 23 | Place record | Retired. The page, the writer, and the cron write are gone. Stored rows stay. Inventory closure labels remain on Probes. |
| 24 | Reputation score | Complete and tested, and it does not change what gets recorded. |
| 25 | Channel load line | Display of optional beacon fields. Often blank. |
| 26 | Body shadow | One rule at the end of motion inference. No count, no identity, easy to miss. |
| 27 | Stationary radio placement | `shared/stationary.ts` says a single sitting cannot observe bearing, so it parks each access point on a bearing hashed from the BSSID. Honest, and not a fix. |
| 28 | CSI occupancy | Detector, UDP listener, roster, and a normal-hours motion alarm are tested. A pet-class rise does not alert. Confidence never exceeds medium. It needs hardware this repo does not contain. |
| 29 | 6 GHz air sweep | Explicitly discarded in `channelObservation`. The rest of the beacon survey can still store a 6 GHz network. The occupancy channel model cannot. |
