# Observer.to specification

This specification defines each application capability as a module. It describes the information that feeds the observer and the records that populate it. It does not specify screens, controls, layout, or visual design.

Implementation notes, source files, hardware, and the polish ranking are in [CAPABILITY-MAP.md](CAPABILITY-MAP.md). Where this document and that map disagree about behavior, the map describes the current code and this document is the contract that code is aiming at. Today they agree.

The product records public wireless beacons and the observer's own position around a place the account is responsible for. When the account has accepted the current terms and the site has a posted recording notice, it also records silent video from this device's camera. It does not join another party's network, capture data frames, record audio, test credentials, read cellular subscriber identity, or store a face-geometry template.

## Feature list

| Id | Module | Category | Information product |
| --- | --- | --- | --- |
| M1 | Sweep clock | Signal | When the next sweep is due |
| M2 | Position fix | Signal | Where the observer was, and how it was moving |
| M3 | Wi-Fi beacon survey | Signal | One reading per visible access-point radio |
| M4 | Bluetooth advertisement survey | Signal | One reading per public advertiser |
| M5 | Handset cell survey | Signal | Tower identity the handset is already measuring |
| M6 | Remote identification | Signal | Aircraft identity carried in a public broadcast |
| M7 | Channel load | Signal | Optional congestion fields from a beacon |
| M8 | Sweep journal and catalog merge | Pipeline | The account's lasting radio catalog |
| M9 | Radio identity | Network | One access point or advertiser, across radios |
| M10 | Security classification | Network | A single security label, and the open set |
| M11 | Best fix and place | Network | A pin and a postal description |
| M12 | Range picture | Network | Positions relative to the observer |
| M13 | Anchor calibration | Network | A fitted range model for one sitting |
| M14 | Floor and volume | Network | Height and a spatial arrangement |
| M15 | Site | Network | A place, its claimed radios, and its walks |
| M16 | Rogue radio | Network | Findings against a site claim |
| M17 | Owned-network inventory | Network | Hosts on a network the account owns |
| M18 | Local host posture | Network | This computer's configuration, never uploaded |
| M19 | Rooms | Subject | Enclosures inferred from who is heard together |
| M20 | Motion | Subject | Approach, recession, or travel of a radio |
| M21 | Body shadow | Subject | A room-level flag that a body crossed several links |
| M22 | Rotating addresses | Subject | One physical radio behind successive addresses |
| M32 | Silent camera | Signal | A short silent video and the current aim still |
| M33 | Plate text | Signal | Plate characters on that site, where the state allows |
| M34 | On-site visit | Subject | Camera times for one visit, ending at the site |
| M23 | Occupancy | Subject | Presence and a coarse body class from channel state |
| M24 | Enrichment | Analysis | Public identity, support, and risk for a named radio |
| M25 | Account questions | Analysis | An answer drawn only from this account's records |
| M26 | Review and export | Analysis | A folded report and portable copies of it |
| M27 | Disposition | Analysis | A human decision attached to a finding |
| M28 | Search | Analysis | Hits across the catalog, still inside the account |
| M29 | Reputation | Analysis | Points for resurveying, not a new observation |
| M30 | Fixture feed | Analysis | A stand-in catalog when no radio is present |
| M31 | Place record | Retired | No longer written. Stored pages stay on the account |
| M35 | Signal orientation | Analysis | An assumed product, and businesses near the site |
| M36 | Owned-network intrusion watch | Network | Decoy connections on a network the account owns, and a likely source |

## Shared records

Modules pass these records. Names are conceptual. A language may use structs, documents, or tables.

**Fix.** Time, latitude, longitude, horizontal accuracy, altitude, vertical accuracy, barometric height relative to the start of the drive, and ground speed. Any field may be absent.

**Sweep.** One observation instant: a fix, whether Wi-Fi, Bluetooth, and cellular sensing were on, the Wi-Fi readings, the Bluetooth readings, the cell readings, and any remote-identification hits parsed from those readings.

**Radio.** The merged history of one Wi-Fi BSSID, one Bluetooth advertiser, or one cell. It keeps the latest reading, the strongest reading, the fix at each of those moments, first and last time heard, and how many times it has been heard.

**Catalog.** The account's radios, the recent sweep history, inferred rooms, inferred motion, sites, and enrichment already fetched. Every catalog belongs to one account. Other accounts cannot read it.

**Site.** A named boundary, the radios the account claims there, the walks through it, and the events raised inside it.

**Units.** Distances, speeds, and elevations are stored in meters and meters per second. The signed-in user can choose imperial in the account panel, and the observer then shows feet, miles, and miles per hour. Sweeps, site radii, CSV columns, and the read API stay in meters.

A drive is a sequence of sweeps from one scanner. The scanner keeps a local journal and uploads sweeps in batches. A sweep is queued as soon as it is captured. Writing that sweep into the journal does not block the next sweep, and an upload does not start until the write has finished. A sweep that arrives while that write is finishing is written on a following pass. It does not fail the save, and it does not by itself fail the upload. The catalog is updated by folding each new sweep into the previous catalog. The same fold can run on the device, so the observer can show a journal that has not been uploaded yet. While a drive is running, that on-screen catalog is the live picture, and the screen does not reload the whole journal. The server catalog is reconciled when the drive stops. On the Mac, sweep bodies past the newest resident set stay in the journal file. On the Mac, an uploaded sweep id is recorded beside the journal. The journal file is rewritten only when a sweep is dropped, replaced, or cleared. The signed-in observer can enter headless mode. Sweeps, the journal, and uploads continue. The map, the volume, and the other pictures are not drawn until headless mode ends. A headless sweep does not fold the catalog. That fold runs when the picture is shown again. Session output, including a failed load or a failed drive step, stays in that browser or app session. It is not written to the journal and it is not uploaded. A line does not include a session token.

## Account cryptography

Stored account records use AES-256-GCM under a 32-byte `DATA_KEY`. Each value has a fresh 12-byte nonce, and the 16-byte tag is appended to the ciphertext. That key is an environment variable. It is not wrapped in RSA or elliptic-curve encryption. The payload has no version byte while this is the only algorithm. A version byte belongs to a later format change, not to this record.

Address and email indexes are HMAC-SHA256 under `HMAC_KEY`. Sessions are HMAC JWTs (`HS256`). A browser session is short-lived and stays on the network address where it started. A Mac, Linux, or Android session stays on that address too, except a scan upload, a session ping, or a camera upload from that same session may update it, and the session ends after 12 hours without a request. The Linux sign-in link opens `observer://auth/verify`, the same scheme as the Mac app. Those sessions stay symmetric. If a signature is ever required, it is ML-DSA, not RSA or elliptic curve.

AES-256 and HMAC-SHA256 are the symmetric algorithms the current NIST and NSA selections keep. FIPS 203 (ML-KEM), FIPS 204 (ML-DSA), and FIPS 205 (SLH-DSA) replace public-key key establishment and signatures. Node 22's OpenSSL does not negotiate the hybrid ML-KEM handshake. Moving HTTPS to a hybrid group, while still allowing a classical group for older clients, is a platform bump to a Node build that ships OpenSSL 3.5. It is not a cipher implemented in this application. Postgres, Key Value, Resend, Stripe, and DeepSeek terminate their own TLS.

WPA3 and LE Secure Connections are elliptic-curve. A Wi-Fi or Bluetooth link this observer hears is not post-quantum, and the product does not describe it as quantum-resistant.

## Renderer and upload boundary

A radio name is chosen by whoever is broadcasting nearby, so it is data and never markup. A map label, a tooltip, and a place line are built as text nodes, and no broadcast name, site name, or device name is handed to a rendering path that parses HTML. The signed-in observer is served with a content security policy that allows script only from its own origin and the configured analytics host, and that refuses objects, framing by another site, and an injected base address. Dev server pages keep their own development policy.

A drive uploads to the service origin the build was configured with. The desktop shell refuses an upload address that is not that origin, refuses a saved address that no longer matches it, and replaces a mismatched saved address instead of using it. The shell also refuses to navigate the window away from its own local origin and opens an outside link in the browser instead of in the window. The signed-in token is sealed with the operating system's safe storage, and it is only ever presented to the configured origin.

The public site publishes `/sitemap.xml` and `/robots.txt`. The sitemap lists the public pages, and both files leave out the signed-in shell, the sign-in step, and the installer downloads.

## Reader role and exported files

A viewer reads a workspace and writes nothing into it. The API accepts a viewer's write only on the viewer's own account: accepting the invite that made them a viewer, closing or revoking their own sessions, replacing their own authenticator backup codes, choosing units, and naming the device they are on. Every other write is refused before the route runs, so a route added later is closed to a viewer until it is opened on purpose (`server/src/viewerPolicy.ts`). The sign-in flow and the caller's own profile and billing run ahead of that check.

An export is opened by a spreadsheet, and a radio name, a site name, or a device name in it was chosen by someone else. One cell writer (`shared/csvCell.ts`) is used by the catalog CSV, the weekly review CSV, and the findings archive. A cell that starts with `=`, `+`, `-`, `@`, a tab, or a carriage return is written as text with a leading apostrophe, so a hostile name cannot run as a formula. A number stays a number, including a negative signal reading.

A critical alert is delivered to a destination the owner configured. The service refuses a destination that is not a public `https` name, so a saved webhook cannot reach loopback, a private network, or a cloud metadata address, and it does not follow a redirect. A server error reaches the client as `request failed`; the detail is written to the server log only. When mail is not configured, the sign-in message is logged without its body, so a single-use token stays out of the log.

The app's content security policy is set by the signed-in shell's own route (`site/lib/observer-app.ts`, `site/lib/appCsp.ts`) and by the public proxy (`scripts/render-start.mjs`), not by a Next header rule: a header rule replaces a route header of the same name. The marketing pages take `upgrade-insecure-requests` from the proxy.

## Sealed records

A sealed value names the row it belongs to. `server/src/crypto.ts` writes a version byte and uses that purpose as additional authenticated data, so a ciphertext moved to another camera, clip, plate, or alert destination does not open under the wrong row. Camera records, stills, clips, plate reads, destination targets, and destination secrets are sealed this way. A value written before the version byte still opens the old way, and the reader falls back to that only when the bound open fails, which is how a legacy payload that begins with the version byte by chance is still read. A table that is not yet bound keeps its old format and is protected on the next write.

A session keeps the address it started on as an HMAC index (`sessions.ip_hmac`), never as text. A row that still holds the address as text is converted when a request from that address matches, and the text is cleared. The address is compared, not displayed.

A staff account may read another account's camera still only while an operator-visible preservation hold for video is open on that account and that account has accepted the camera terms. Each read is written to `aim_audits`.

A sign-in link that arrives on an app that is already signed in asks before it replaces that session, so a link cannot quietly sign the app into another account.

A forwarded address is trusted only when the request arrived from the app's own proxy: `TRUST_PROXY=1` together with a loopback peer, or a peer named in `TRUST_PROXY_PEERS`. The header is read from its right end, and an unusable value falls back to the socket address.

## M1. Sweep clock

**Category.** Signal intelligence.

**Populates.** The time of the next sweep. It does not itself add a radio.

**Inputs.** The observer's current ground speed, or an unknown speed.

**How it works.** Sweep every three seconds at any speed. Each sweep is one sample of the GPS fix, the Wi-Fi survey, and the Bluetooth survey from that tick. An unchanged Wi-Fi list, or a sweep with no Wi-Fi address, is still kept when that tick has a fix or a Bluetooth advertisement. An empty Wi-Fi list is an empty list. Speed still classifies travel, and it no longer changes the period.

**Output.** A period in seconds.

**Boundaries.** The clock does not decide what a sweep contains. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#gps-altitude-speed-and-the-scan-clock).

## M2. Position fix

**Category.** Signal intelligence.

**Populates.** The track, the pin attached to every radio heard in that sweep, and the travel class of each leg.

**Inputs.** The observer's own positioning receiver: satellite fix, barometer if the device has one, and the receiver's speed. On Linux the receiver is gpsd at `127.0.0.1` port 2947.

**How it works.** Attach the fix to the sweep. Remember the lowest confident altitude as the local ground. Classify the leg since the previous fix as still, walk, drive, or fly. Drop the leg when the gap is longer than half an hour, the jump is farther than a few hundred meters, or the reported speed disagrees with the speed implied by the two fixes. Those dropped legs are not one outing. Keep a fix as the observer's position only when it can belong to this drive. The first finite fix is kept. A later fix is kept when the speed implied by the two fixes is at most 300 m/s. A move farther than 500 m is kept only when this sweep is not still hearing a static radio at about -70 dBm or louder whose stored pin is more than 50 km away. Otherwise the observer, the radio pins, and the camera stay on the last kept fix, and that fix remains the baseline for the next sample. A hop farther than 500 m is still not drawn as one leg. A real flight, and a later arrival that no longer hears the radios of the previous place, still move the observer. Arming a site drops the cached receiver fix so the next sweep cannot carry a previous place. A receiver that is already updating supplies the replacement on its next callback. An idle receiver is asked for one fix, and a second ask waits until that request finishes or continuous updates start. If the positioning service refuses, the fix stays empty and the app keeps running.

**Output.** A fix on the sweep, a travel class and a distance for the accepted leg, and an updated ground height.

**Boundaries.** This is the observer's own receiver. It is not a position taken from another device. On Linux a fix older than five seconds, or with horizontal accuracy worse than 50 meters, is left off the sweep. There is no cell survey on Linux. Vertical accuracy worse than about one story is too uncertain for a floor. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#gps-altitude-speed-and-the-scan-clock).

## M3. Wi-Fi beacon survey

**Category.** Signal intelligence.

**Populates.** The Wi-Fi readings on a sweep, which M8 merges into radios.

**Inputs.** The device Wi-Fi radio's view of beacon frames. No association.

**How it works.** For each visible beacon, record the network name, the radio address, received power, channel, band, channel width, security capability bits, Wi-Fi generation, vendor prefixes, multi-link fields when present, and congestion fields when present. Vendor prefixes come from the beacon's vendor information elements, capped at the first 16 unique values. When the Mac radio reports it, the sweep also keeps the tuned channel, its band, and the interface noise floor in dBm. Android does not report that noise floor. On Linux a passive `iw` scan is preferred, and that reading includes the same vendor element the Mac keeps for remote identification. If `iw` is not permitted, NetworkManager's cached list is used. That signal is the coarse NetworkManager scale, which saturates at -50 dBm, and the sweep says so. A hidden name is stored as hidden, not invented. Collapse duplicate radios inside one sweep to a single reading.

**Output.** A list of Wi-Fi readings on the sweep.

**Boundaries.** Do not capture data frames, do not record deauthentication frames, do not send probe requests, and do not attempt to join. The Linux collector does not use monitor mode and does not run a scan as root. A beacon is used because it is already a public broadcast. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#wi-fi-beacon-survey).

## M4. Bluetooth advertisement survey

**Category.** Signal intelligence.

**Populates.** The Bluetooth readings on a sweep, which M8 merges into radios.

**Inputs.** Public advertisements. No connection and no pairing.

**How it works.** For each advertisement, record an identifier, whether that identifier is a public hardware address or a rotating one, the advertised name, received power, transmit power when the advertisement includes it, and service identifiers. If the platform does not reveal the hardware address, keep the stable identifier the platform gives this scanner, and do not pretend it is a hardware address. If the address is visible and locally administered, mark it random. On Linux the address is the one BlueZ reports for the advertisement. Public or random follows BlueZ. The collector does not connect, pair, or resolve an identity key. Service data is kept only for the remote-identification UUID the Mac already stores.

**Output.** A list of Bluetooth readings on the sweep.

**Boundaries.** Do not read connection contents. Names and service identifiers may later be sent for enrichment. Full addresses stay in the account record. An advertised name is not a device identity, and a rotating address is not followed across sweeps. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#bluetooth-advertisement-survey).

## M5. Handset cell survey

**Category.** Signal intelligence.

**Populates.** Cell radios, and a coarse tower region once the observer has moved.

**Inputs.** The identities and signal levels the handset already uses to display service: radio generation, country and network codes, tracking area, cell identity, physical cell id, received power, whether the cell is the serving cell, and timing advance when the modem reports it.

**How it works.** Record those fields. Do not record a subscriber identity and do not demodulate traffic. Estimate a tower position only after readings of the same cell come from fixes that are far enough apart. Each reading is a range circle: timing advance when present, otherwise a coarse curve from received power. Keep the intersection that best fits the other readings, and keep the residual as the error. One sitting, or a spread that is too small, leaves the tower position unknown.

**Output.** Cell readings on the sweep, and on the merged radio an optional tower pin with an error radius.

**Boundaries.** A device with no cellular modem records cellular sensing as off and contributes no cells. The range is a region, not a surveyed coordinate. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#handset-cell-identity).

## M6. Remote identification

**Category.** Signal intelligence.

**Populates.** Aircraft hits that occupancy and the review can place inside a site.

**Inputs.** Vendor fields inside a Wi-Fi beacon, or service data inside a Bluetooth advertisement, when they carry a public remote-identification payload.

**How it works.** If the payload is present, lift aircraft identity, position, altitude, and speed to the extent those fields are filled. Attach the hit to the sweep and note which transport carried it. A payload with no coordinates remains a channel hit only.

**Output.** Zero or more remote-identification hits on the sweep.

**Boundaries.** Do not transmit, and do not query the aircraft. The air-sweep model used with occupancy understands the 2.4 and 5 GHz bands. It ignores 6 GHz even if a beacon on that band is stored by M3. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#remote-id-on-a-beacon-or-advert).

## M7. Channel load

**Category.** Signal intelligence.

**Populates.** An optional load line on a Wi-Fi radio.

**Inputs.** Congestion fields already collected by M3: associated-station count, channel utilization, admission capacity.

**How it works.** If none of the three are present, produce nothing. If any are present, keep them on the radio and format a short factual line. Utilization is a fraction of the beacon's full-scale value, not a measurement the observer made itself.

**Output.** The load line, or an empty result.

**Boundaries.** This is not a traffic capture. Many beacons omit the fields. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#channel-load).

## M8. Sweep journal and catalog merge

**Category.** Pipeline. Every later module reads the catalog this module writes.

**Populates.** The site catalog that In range, Map, Open, Log, and replay read, plus an account enrichment cache.

**Inputs.** Sweeps from M3, M4, M5, and M6, each stamped by M1, M2, and the confirmed site. The catalog already stored for that site.

**How it works.** Append the sweep to a local journal before upload so a delay does not drop it. The append is queued, so journaling does not block the next sweep. Upload waits until that write has finished. The first queued sweep waits 30 seconds so later sweeps can share that upload. A sweep that does not change the radio set, the name or security, the signal by more than 6 dB, or the fix by more than 8 m stays in the journal and is not sent. The first two copies of a new picture are sent, and a picture that has not been sent for 15 minutes is sent again. A failed upload retries after 5 seconds on the Mac and 15 seconds on Android. Signing in, stopping the drive, and quitting upload immediately. The scanner keeps running when the network is down or the session is rejected. Each sweep keeps the account and the site that captured it. A later switch does not retag a sweep already queued. Upload runs in batches when that same account has a live session and the device is online. A different account does not receive the sweep. A sweep is filed on its stamped site only when the new fix is adopted and lies inside that boundary. A held or outside fix is stored and appears on no site. Folding a sweep into that site's radio keeps the latest values. The best fix moves when the new reading is stronger, or when the stored pin is older than 15 minutes and the new reading is within 6 dB. A stationary estimate from this site's latest sweeps replaces the pin when it disagrees by more than 8 m. The account stores each uploaded sweep for the observation window: every Wi-Fi hearing, every Bluetooth hearing, and each cell identity on that sweep, with the time, the fix, and the site. A sweep held back by the local comparison stays on the device. Recompute rooms and motion from that site's recent history after the fold. The device picture and the account picture agree on the radios, the names, and the fixes that were uploaded. A sweep that was already stored is a no-op. A sweep id stays only while that sweep is still in the local journal. After the sweep is uploaded and folded, the journal drops the sweep and the id.

**Output.** An updated site catalog: radios, recent history, rooms, and motion for that site.

**Boundaries.** The journal is per scanner. The sensing catalog is per site. The enrichment cache stays per account. Stopping the drive and signing out stop collection. A rejected session does not. A Mac or Android session stays live for 12 hours after its last request, including a missed ping and a hidden app. A scan upload, a session ping, or a camera upload from that same session may update the network address. Any other request from a different network address ends it. The sign-in link and the authenticator step must both name that device. A browser completion stays a browser session. It ends on sign-out, when a newer session replaces it, when it has not been seen for 12 hours, or when its token expires. A browser session still ends after three minutes without a ping, fifteen seconds after a pause, or when a request comes from a different network address. There is no delete-all control. On the Mac, closing the window during a drive hides it, and a dock click shows that same window. After the window is gone, a dock click and later page updates leave it alone. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#how-it-is-built).

## M9. Radio identity

**Category.** Network mapping.

**Populates.** Access-point groups, advertiser groups, and the set of radios heard for the first time.

**Inputs.** Merged Wi-Fi and Bluetooth radios from M8.

**How it works.** Treat two Wi-Fi addresses as one router when they differ only in the way vendors derive virtual radios from one base address, or when a multi-link beacon names them as affiliated. Treat Bluetooth radios that advertise the same name and whose best fixes lie near each other as one advertiser. Compare the grouped set with the grouped set already known. The difference is the newly heard set.

**Output.** Groups, each with a stable id and a display name, and the newly heard subset.

**Boundaries.** Two far-apart networks with the same name stay two groups. A newly heard group is an arrival candidate for M16. It is not by itself a rogue finding. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#access-point-and-advertiser-identity).

## M10. Security classification

**Category.** Network mapping.

**Populates.** One security label on each Wi-Fi radio, and the set of radios that are open to association.

**Inputs.** The capability text and security-type list from M3.

**How it works.** Map the bits onto one label, in this order of preference: enterprise, WPA3, WPA2, WPA, OWE, WEP, otherwise open. Group the open and OWE radios by name. A hidden radio stays its own row. Keep the strongest reading and the latest time heard for the group.

**Output.** A label per radio, and the open set.

**Boundaries.** OWE is encrypted and unauthenticated, so it belongs in the open set. WEP stays distinct because the cipher is weak, not because a key was tested. Do not associate. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#security-label-and-the-open-list).

## M11. Best fix and place

**Category.** Network mapping.

**Populates.** The map pin for each radio, plus an address, postal code, and optional building outline.

**Inputs.** The best fix on a radio from M8. The US Census Bureau, USGS, TIGERweb, and the federal USA Structures service.

**How it works.** Place a static radio at the fix where it was heard loudest on this site. A static radio whose loudest sample has no fix is drawn at its latest located hearing, and a radio that still has no coordinate is drawn around the corrected device when that device exists. Refresh that pin when it is older than 15 minutes and a new hearing is within 6 dB, or when this site's stationary estimate disagrees by more than 8 m. Place a moving radio at the last place it was heard on this site. The map, the joined-network pin, and replay show this site only. A new site starts empty and centered on its pin. Ask the Census Bureau for the locality, state, and ZIP Code Tabulation Area of that point, and USGS for ground elevation. Ask TIGERweb for nearby road names and USA Structures for the building outline that contains the point. A building outline may later shrink a site circle to the building. On the map, north stays up. The basemap is U.S. Geological Survey topo through zoom 16, Esri World Topo at zooms 17, 18, and 19, and Esri World Imagery at zoom 20 where that photo exists. A zoom 20 view without a photo shows the zoom 19 picture scaled up. The device keeps each tile opened on a site and does not request it again until that site is deleted. The map corner links to Sources. That list closes on a click or Escape. A building outline or a placed access point does not rotate it. The wheel scrolls the page, Ctrl or Cmd with the wheel zooms, and W, A, S, and D pan only while one of those keys is held. Site areas and the building outline are drawn again only when they change. A zoom lays the names out again beside their radios. A later signal moves a radio's circle and redraws only its leader line, leaving the name where that zoom placed it. The map center and zoom stay on this browser when the operator leaves the tab. In range and the map share one filter row: Wi-Fi, Bluetooth, GPS, Cell, Sites, static, moving, not broadcasting, reach, and one chip for each security label present on an access point in the catalog. Each tab stores its own choices. Wi-Fi follows static, moving, not broadcasting, and the security chips. Bluetooth follows static, moving, and not broadcasting. Cells follow the Cell chip. GPS draws this device's range ring and leaves the device marker in place. Reach draws the radius rings. Sites draws the walk-area circles. The camera keeps following this device until the operator pans or zooms. The line behind this device keeps the latest 720 steps, each at least 8 m from the previous step. When the operator has placed the joined access point, a latest signal of 3 m or closer draws this device on that pin. A weaker signal keeps a path-loss gap from the pin toward the GPS point, and never past the GPS point. Other access points and Bluetooth radios are drawn around that corrected device on a stable angle from the hardware address, at their own latest range. A known access point uses a separate curve: the reading at one meter is -15 dBm on 2.4 GHz and -20 dBm otherwise, the exponent is 2.8, and the cap is 800 m. A -90 dBm reading on that curve is about 316 m. The datasheet conducted power, about +23 dBm for a U6-class ceiling radio, is not that one-meter reading. Phones, televisions, and speakers stay on the -59 dBm curve capped at 30 m, and those dots are kept at least 8 m apart inside that disk. A radio whose name uniquely shares a word of at least 5 letters with one named place is drawn at that place, even outside the site circle. The joined access point stays on its pin. The camera does not chase a new pin. Those positions are drawn only. Stored fixes stay unchanged. A click on a circle or its name selects that radio, draws the circle in crimson, and shows its signal list and place summary below the map. A Wi-Fi or Bluetooth radio that has left the latest sweep adds when it was last heard to its name: the clock time when that hearing was today, otherwise the month and day. A radio still on the air keeps its name as it is. A quiet advertiser also shows the full local date and time under its signal list. A plotted Wi-Fi access point keeps that full time on its place card. Range rings, site areas, and the building outline do not take the click.

**Output.** A pin, a place description, and an optional outline.

**Boundaries.** The loudest fix is a good pin for a radio that stays still while the observer moves past it. A radio that travels with the observer is drawn at its latest hearing instead. Place text is only as good as the public sources, and the lookup needs outbound network access from the account service. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#best-fix-map-and-place).

## M12. Range picture

**Category.** Network mapping.

**Populates.** A live arrangement of access points and Bluetooth radios around the observer.

**Inputs.** Current readings, saved fixes, the position fix, an optional placed anchor from M13, and recent sweeps.

**How it works.** Put the observer at the center. Selecting a Wi-Fi or Bluetooth radio shows the full local date and time it was last heard, whether or not it is still on the air. The Not broadcasting chip shows only the Wi-Fi and Bluetooth radios that have left the latest sweep, and hides the radios still on the air. Turning it off shows only the radios still on the air. A quiet radio shows when it was first heard, when it was last heard, how many times it was heard, and a short mark on its name when it is open, WEP, the same name as a claimed radio on an address that is not claimed, weaker than that claim, or a claimed Bluetooth name from another advertiser. The full sentence for that mark is on the selection. A radio still on the air keeps its name as it is, and its selection still shows when it was last heard. Place a radio the account has pinned at that pin. A radio still on the air, other than that pinned access point, is drawn around the corrected device from its latest signal. The distance is the path-loss range, capped at 30 m, and the angle comes from the hardware address. A known access point keeps that 30 m picture here so a block-scale reach does not shrink the building, and the card still shows the longer access-point reach. A point outside the site circle is left out of the camera frame. Room-scale dots stay at least 8 m apart. That drawn point is not written back and is not sent to the geocoder. A radio that has left the sweep stays at its saved coordinate only while that point is inside the current range. A radio with no saved coordinate and no corrected device is drawn by received power around the center when a device position exists. After an anchor is saved, move the center by the change in the observer's fix since the pin was saved, so a wandering satellite fix does not drag the picture. Let the operator show or hide the same filters as the map: Wi-Fi, Bluetooth, GPS, Cell, Sites, static radios, moving radios, radios that are not broadcasting, reach, and each security label in the catalog. Each tab keeps its own choices. A cell is drawn in the volume only when its tower or the place it was heard is inside the current range, so a distant tower stays on the map. GPS and site rings are drawn and left out of the camera frame. In range, the orbit zoom, angle, pan, and those filters stay on this browser. Center frames the volume again and replaces the saved pose. A moving radio on the map uses its last heard place. An access point is moving only when a signal of at least -60 dBm is heard at points 250 m apart, and that label does not stick after the evidence is gone. On the map, a later signal moves the access-point circle and its leader line and leaves the name where it was first placed. In range, names that land on the same screen spot are spread into a readable stack beside the group, with a leader back to the marker when that line stays clear of the other names. The markers stay grouped. The camera follows this device instead of refitting to every radio. Rebuilding the picture releases the previous meshes, including the ground grid. Walk paths, still paths, person marks, and object marks stay off this picture until at least three sensors are connected. This Mac or the Android app counts as one sensor. Each channel-state node counts while a frame from it has arrived in the last eight seconds. Drive and fly legs stay. Radios stay.

**Output.** One live arrangement, and the same filters on the map.

**Boundaries.** This is an ordering picture, not a survey. Absolute meters come from M13 and are capped. Radios that stop broadcasting stay in the catalog. One sampling device cannot place a walk, a still stretch, a person, or an object, so those four stay off until three sensors are connected. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#in-range-layout).

## M13. Anchor calibration

**Category.** Network mapping.

**Populates.** A fitted path-loss exponent and a range fix for radios heard while the observer was still.

**Inputs.** One access point the operator places at a known spot, received power of radios heard in that sitting, and the observer's fix when it is available.

**How it works.** The operator identifies the joined network and places its approximate access point on the confirmed site. The device position stored with that pin is the GPS fix when one exists. Convert received power to distance with a log-distance model. Until a sitting is calibrated, assume a typical transmit power and a single indoor exponent, and clamp the distance to room scale. When the operator has placed an anchor and the observer also has a fix, fit the exponent to that known distance, inside a plausible indoor range. Reject samples that disagree with the fix. Use M22 first so a rotating address is not several ranges.

**Output.** An exponent for the sitting, and for each accepted radio a position and a radius.

**Boundaries.** One sitting cannot observe bearing. A fallback that must still draw a pin may park the radio on a stable angle derived from its address. That angle is not a measurement. When the placed pin is the joined access point, a latest signal of 3 m or closer draws this device on the pin even if GPS sits in the street. A weaker signal keeps the path-loss distance from the pin toward the GPS point, never past it. Other radios drawn from that sitting use the address-angle fallback at their own latest range, and the stored fix is not replaced. Beyond room scale the distance saturates on purpose. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#anchor-calibration) and the stationary-placement note in the ranking of [CAPABILITY-MAP.md](CAPABILITY-MAP.md#ranked-from-most-polished-to-least).

## M14. Floor and volume

**Category.** Network mapping.

**Populates.** A floor number for a radio, and a three-dimensional arrangement of observer, radios, rooms, and track.

**Inputs.** Site floor if the operator set one, altitude of the observer and of the radio, horizontal separation, and received power.

**How it works.** A story is ten feet. When both heights are confident, the radio's floor is the site floor plus the rounded story difference. When height is uncertain, treat range that cannot be explained by the horizontal separation as vertical, and drop one floor only when that excess covers at least half a story. Otherwise keep the site floor. Arrange accepted positions in a local east, up, north frame whose origin is the observer. Walk paths, still paths, person marks, and object marks are included only when at least three sensors are connected, counting this Mac or the Android app as one and each channel-state node heard in the last eight seconds as one more. Drive and fly legs stay. The volume is drawn while the camera is moving, and once when the radios, rings, or selection change. An unchanged set of radios keeps its meshes and updates their places. The selected radio is drawn in crimson, and its marker is larger than the others. Scrolling below the volume shows the same signal list and place summary as the map. The short card on the volume stays.

**Output.** A floor, whether it came from altitude or from received power, and the spatial arrangement.

**Boundaries.** The received-power floor is a hint. The same extra range can be a wall. Uncertain height is drawn on the site floor rather than invented. A walk, a still stretch, a person, or an object from one sampler is left undrawn until three sensors are connected. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#floor-and-the-3d-field).

## M15. Site

**Category.** Network mapping.

**Populates.** The place record that rogue-radio detection, walks, and review all read.

**Inputs.** A name, a boundary, an optional place type and postal address, claimed network names and optional radio addresses with a baseline security label, optional capability text and vendor prefixes for those radios, optional advertiser claims, and fixes from sweeps that fall inside the boundary.

**How it works.** A boundary is either a circle or a corridor walked by the observer. The default circle is a city block. The operator may tighten it, including to a building outline from M11. On the Mac and Android apps, the operator confirms the workspace and one site before sensing starts. A new site needs a name, a floor, a fresh fix from the device receiver, and an address. The operator says whether the place is a house, a business, or an apartment, then types the city, state, and ZIP. An unusable ZIP is named on the form, and Use this site stays inactive until the ZIP is five digits or ZIP+4. The form does not ask for an apartment number. A street is not collected. Each new site takes a new fix from the device receiver when the form opens. A software-simulated fix, a mock location, a fix older than five seconds, or a fix less accurate than 50 meters is refused. The site is saved only when the state matches the pin and the ZIP matches the Census ZIP Code Tabulation Area that contains it. That check is a live lookup of the submitted pin, including after the pin is moved and when a walk boundary is saved at its own center. It does not use the 30-day place cache. A mismatch names the ZIP or state at the pin. The Census Bureau receives only the pin. TIGERweb is asked which ZIP Code Tabulation Area contains that pin, without the typed city, state, or ZIP. M35 may send the city, the state, and the ZIP, and a stored street when the site already has one, without the apartment number, when it lists public businesses. The setup form does not ask for a radius. The circle starts on that fix, and the operator can move the site center on the map. After the site is confirmed, the operator identifies the joined network and places the approximate access point. That pin stays on the site and does not move the circle. An existing site shows its name, floor, address, and boundary. A missing floor or a missing address is filled in before continue. The posted recording notice is collected on that same screen. That screen scrolls inside the window. On its pin map, the wheel scrolls the form, and Ctrl or Cmd with the wheel zooms. A beacon drive can start once the site is saved. Silent video stays off until the notice is confirmed. Each sweep keeps the site and workspace it was captured under. A stamped sweep updates that site only when the new fix is adopted and inside its boundary. It does not update another site that also contains the fix. A sweep with no site updates a site only when the workspace has exactly one site and the fix is inside it. A fix older than five seconds, or with horizontal accuracy worse than 50 m, is not attached. Switching or creating a site replaces In range, Map, Open, Log, and replay with that site's own picture. Deleting a site asks for confirmation, an active drive must be stopped first, and deleting the site this launch is using clears that launch. A new site starts empty, centered on its pin, until a fresh fix inside it is adopted. The joined-network pin belongs to that site and is unset until the operator places it there. Claims and anchor calibration still follow a walk. A Wi-Fi claim is the allowlist: a name, the radios that are allowed to advertise it, the security those radios should meet, and, when the operator saves them, the capability text and vendor prefixes heard at that moment. An advertiser claim is a name the account owns, an optional address, whether that address rotates, and service identifiers. A walk is the path of fixes inside the boundary, retained at a limited point count. The operator sets how often a walk is due. Radios heard inside the boundary are remembered, including arrival, departure, and a small area for an unclaimed radio once several separated samples exist. The activity list filter, critical, review, or all, stays on this browser.

**Output.** The site, its claims, its walks, its heard radios, and a due time for the next walk.

**Boundaries.** A beacon is "at this place" only inside the boundary. One sweep belongs to one site. A second band of a claimed router is the same router, not a stranger. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#site-boundary-claims-and-walks).

## M16. Rogue radio

**Category.** Network mapping.

**Populates.** Site events and the arrival notices a review can send.

**Inputs.** A site from M15, a beacon from M3, an advertisement from M4, the router identity from M9, and, when the scanner reports it, the tuned-channel noise floor.

**How it works.** A beacon is an evil twin when its name is claimed and its radio address is neither a claimed address nor a sibling of one. A claimed radio that changes channel, or that is heard open or as WEP against a stronger baseline, is a finding. An unclaimed open network inside the boundary is its own finding. Each finding has a severity and a time. A critical stranger, downgrade, unclaimed name, or unexpected open network waits until that address is heard on a second sweep in the same walk. One channel change stays the channel finding. A second channel change in that walk, including a return to the baseline channel, is an unstable finding.

A claimed address has a fingerprint of security label, capability text, and vendor prefixes. The stored fingerprint is the one on the claim when the operator saved those fields. Otherwise it is the first hearing of that address. A difference on a later sweep of the same walk is a review. The finding says the observer did not join the radio and did not test the password. The sweep that first records a learned fingerprint is not a finding. A field the beacon omits is not a change.

A stable advertiser claim is a copied name when a different advertiser in the boundary uses that name. The review says the name was copied and that this is not proof of the device. A rotating claim, or a claim with no address, raises that review only when one sweep hears the name from more than one advertiser. Two records of the same public address in one sweep are a copied address on the same review. Rotating addresses are not compared as one device.

A named advertiser, or an unnamed advertiser with a public address, is a new advertiser when that name or public address was not heard on an earlier walk and the same identity is heard again on a later sweep of the current walk. The first walk is the baseline and stays quiet. An unnamed random address does not raise it. A claimed name does not raise it, including when the copied-name review also fires. The finding is a review. The device that uploaded the scan shows a local notification with the site and the advertised name, or unnamed Bluetooth when there is no name. The notification does not include the address. It is not a critical email and it does not use a push service. The site keeps one such notice for that name or public address. The same session shows an in-app notice titled At this site. Each line names the status, Wi-Fi or Bluetooth, the name, the site, and the hearing time. Wi-Fi uses the latest hearing on that access point. Bluetooth uses the time the notice arrives. The line does not include the address.

The noise-floor review is separate from the quiet-channel interference finding. It needs a noise reading. The Mac interface can supply one. Android cannot, and a sweep without one does not raise the finding. The noise stays above the gate on two sweeps of the same walk, on the same tuned channel, while the observer is still inside the site. The gate is louder than -90 dBm until a quiet walk has been recorded, then 6 dB louder than that walk's highest noise. At least two claimed radios on that band are missing, or their received power is within 4 dB of the noise, and each of those radios was already heard at -70 dBm or louder in the walk. One missing radio stays a departure or the quiet-channel note. The detail names the channel, the noise, and the radios, and it says a microwave, a crowded channel, or powered-off radios can look the same. It does not name a transmitter or a person. On 2.4 GHz only, advertisers present earlier in the walk and quiet now can be named on that same finding. Bluetooth has no noise floor. A 5 GHz noise rise does not mention Bluetooth. High channel utilization with a normal noise floor and beacons still heard is congestion.

When a walk closes, a claimed radio that is the only catalog entry on its channel can still be marked departed after two missed walks. When another catalog radio uses that channel, the walk heard other channels, and nobody was heard on the claimed channel, the miss is skipped and one interference finding records that the channel was quiet. Later quiet walks stay quiet in the log until a beacon is heard on that channel again. An empty walk still counts toward departure. The weekly review includes these findings, including fingerprint, copied name, noise floor, and interference. A critical finding can still be emailed once it is recorded.

A radio already stored from an earlier walk does not open another evil-twin, channel, unstable, open, WEP, unclaimed-name, or unexpected-open finding when it is heard again with the same name, channel, and security. A later visit that changes the name, channel, or security can still open that finding, and a fingerprint difference on an unchanged return can still be recorded. The site log keeps the return. The weekly email leaves out an arrival whose radio was first heard before that event.

**Output.** Events attached to the site, and immediate notices for the severe arrivals.

**Boundaries.** The name is not the identity. The radio address is. Do not associate, do not test a password, and do not transmit, jam, or answer a probe. A site with no Wi-Fi claims cannot raise an evil twin or a fingerprint finding. A site with no advertiser claims cannot raise a copied name, except the same public address heard twice in one sweep. A sweep with no noise reading cannot raise the noise-floor finding. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#rogue-radio-evil-twin-channel-open-wep).

## M17. Owned-network inventory

**Category.** Network mapping.

**Populates.** A host list for a network the account owns, and the changes since the previous list.

**Inputs.** The scanner must already be joined to that network. A separate consent, distinct from the account sign-in, must be on. The local address table, announcements hosts make on that network, and the previous inventory.

**How it works.** List the host addresses of the local subnet. Note which ones answer and the names they announce. Remember hardware addresses the local network stack has already learned. Classify a host as a recorder only from its announced name and from announced recorder services. Diff the new list against the previous one: new address, new announced name, recorder classification appeared, recorder classification disappeared. Store the list on the account so only that account can read it.

**Output.** An inventory, and a list of changes.

**Boundaries.** Run this only on a network the account owns or is allowed to inventory. Do not open video, do not try passwords, and do not record traffic. A scanner that is not joined produces nothing. The phone is the collector. A desktop scanner is not required to implement collection, but it must accept the same inventory record if one is uploaded. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#owned-lan-inventory).

## M18. Local host posture

**Category.** Network mapping.

**Populates.** A posture report that stays on the computer that produced it.

**Inputs.** Local configuration of that computer: persistence entries, login items, scheduled tasks, kernel and system extensions, and the on/off state of the platform's own security switches.

**How it works.** Read those facts. Flag entries whose labels or programs match known unwanted software, or whose shape is unusual for a persistence entry. Separately, read a fixed checklist of security switches and, when the operator asks, apply the secure value of each switch the operator is allowed to change. The This Mac tab also shows Remote Access Protection. When that protection is on, a private address that has just swept the decoys, or repeated one decoy port, is blocked on this Mac for 15 minutes. Traffic from that address to the live decoy ports is passed. The block list and the exclusion list stay on the Mac. Do not upload the report or the block list. On startup, discard any older local logs of processes or connections so those logs are not part of the product, and clear a leftover block anchor if the process can.

**Output.** A report of checks and findings, a checklist result, and the current blocks. All of them remain on the device. Search on that device may index the checklist.

**Boundaries.** This is a checklist of one computer, not a scan of the network. Several switches require an administrator. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#this-mac-kept-on-the-mac).

## M36. Owned-network intrusion watch

**Category.** Network mapping.

**Populates.** A site finding when a host on a network the account owns opens a decoy, and a log of those connections.

**Inputs.** A separate consent, distinct from the account sign-in and from the owned-network inventory consent, though the watch also requires the address inventory consent. The scanner must already be joined to a network claimed on the confirmed site. The owned-network inventory, when one has been saved. Open site findings from the last day whose kind is an evil twin, an open or WEP downgrade, a fingerprint mismatch, or an unstable channel. The operator may add up to four extra decoy kinds from device kinds the site catalog has already assumed at least twice.

**How it works.** Each UTC day the Mac chooses six decoy profiles whose ports are above 1024. An Xbox profile and a Tapo C210 profile are chosen first. The other four come from a printer, a Roku, a DiskStation, a PlayStation, a Chromecast, a generic camera, a Windows name, a Kasa plug, and a quiet canary. The next day the mix and the names change. A name already announced on the network is skipped. FTP, SSH, and the Tapo RTSP port stay in the catalog and are not opened. The Mac binds those ports on its private IPv4 address only. It counts at most 256 bytes, zeroes that buffer, and sends nothing back. Every connection from the owned subnet is stored: the time, the private source address, the inventory name and hardware address when the inventory already has them, the decoy name, the port, and whether the connection was attempted or accepted. An address that accepts two or more ports, or two or more decoys, is marked profiled. A public address is not stored. A byte count may be stored. The bytes themselves are not.

A private address that touches four or more distinct decoy ports within 60 seconds is a port sweep. A private address that opens one decoy port eight or more times within 60 seconds is repeated connections to that port. Either pattern is a critical finding even when the host was already in the inventory. The finding includes a profile: the order of ports, the decoy names, the transports, the time from first to last, and whether any bytes arrived. It does not name a tool. The same source, day, pattern, and decoy set are not filed again. A sweep and a repeated-port pattern use different episode keys. The decoy ports stay open after the pattern matches, so the rest of the scan is still observed.

One accepted connection from a host already in the inventory is a review. A host that was not in the previous inventory, or one host that opens two or more decoys, is critical. If one of the radio findings named above is open on the site, the finding is critical and the likely source is that radio. The host that opened the decoy is named as the foothold. The address with the most accepted connections is the responsible address. The finding says the observer did not record what was sent, did not join the radio, and did not identify a person. The same source, decoys, and radio episode on the same UTC day are not filed again.

The watch keeps listening while another tab is open and while the window is in the background. A missing joined-network reading does not stop it. A joined network that is not claimed, or a private address that changes onto an unclaimed network, does. Each decoy name is announced once on the joined access point, including when that decoy listens on more than one port. Names that match after spaces and hyphens are removed count as one device. Every port still listens, so a host that opens two ports is still marked profiled.

The Probes tab shows the watch, the offers, the names that are listening, the connection log, the scan profile, and the result. It also lists active and previously seen hosts from that site's inventory, with a filter for name, address, and whether the host is active or past. A live catalog on the Mac marks hosts that answer as active and hosts missing from that catalog as past. The list does not save a new inventory. The responsible address and its inventory device are marked. The watch control runs in the Mac app. The connection list is visible on the web. The account emails the same summary immediately. The weekly review includes the finding.

**Output.** A site finding, a connection log of at most 500 rows, the alert summary, and the site's active and past inventory hosts.

**Boundaries.** Run this only on a network the account owns or is allowed to inventory, and only while the joined network matches a claim. Do not bind a port below 1024. Do not bind IPsec or Kerberos ports. Do not record what was sent. Do not record connections between other devices. Do not complete a login. Do not name a person. Do not close a decoy port to hide it from the scan. The host block is only for other inbound traffic to this Mac, from a private address on the owned subnet, and it excludes this Mac, the default gateway, and any address the operator excluded. The connection log is kept for the same window as the owned-network inventory. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#owned-network-intrusion-watch).

## M19. Rooms

**Category.** Subject mapping.

**Populates.** Room records on the catalog: who shares an enclosure, and whether that enclosure is a room, a hallway, or outside.

**Inputs.** Recent sweeps from M8, at most a few dozen.

**How it works.** Bluetooth advertisers heard in the same sweep are one group. A Wi-Fi radio that stays loud and steady across most of those sweeps becomes the group's origin. While the observer is still, a loud access point that is not approaching or receding is a room on its own. Bluetooth heard with it, within about 8 m, joins that room even when the advertisers never share a sweep. Sibling BSSIDs count as one access point. If two still access points are within 3 dB, the Bluetooth stays ungrouped. A Bluetooth advertiser whose level is climbing or falling stays a carried member and is not pinned to the access point. An access point whose distance trend matches that advertiser stays one moving subject. If no such radio exists, the group stays a Bluetooth room. Sweeps with no Bluetooth fall through to a shared cell, then to the position fix. Label the group from how far the observer moved and how the signals behaved.

**Output.** Rooms, each with members, an origin, and an enclosure kind.

**Boundaries.** Co-hearing works where walls separate signals. It fails in an open plan and when the observer is the thing that moved. A room is a picture of recent sweeps, not a long-term identity of a person. In range does not draw the person and object marks from that room until three sensors are connected. Nothing in this module attaches a legal name to anyone. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#rooms-from-who-is-heard-together).

## M20. Motion

**Category.** Subject mapping.

**Populates.** Motion tracks on the catalog.

**Inputs.** Recent sweeps, rooms from M19, and the path-loss distance from M13.

**How it works.** For each Bluetooth advertiser, Wi-Fi radio, and cell, turn received power into a rough distance and split the series into short spans. If the observer is still and the distance rises or falls smoothly, the track is approaching or receding, and the speed is only a lower bound along the link. If the observer's own fix is moving, and more than one radio agrees, the speed is ground speed: faster than a run is a vehicle, otherwise the label is "person or vehicle." A Bluetooth span whose distances move with a Wi-Fi span in the same sweeps is one track with both radios. The observer's own speed is a track of this device.

**Output.** Tracks with a label, a room when one matches, a speed, and whether that speed is ground speed or a radial lower bound.

**Boundaries.** Motion across the link is invisible to received power, which is why a radial speed is a lower bound. Received power does not separate a person from a slow vehicle, so the ground label stays ambiguous below a run. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#motion-of-a-radio-and-of-this-device).

## M21. Body shadow

**Category.** Subject mapping.

**Populates.** At most one extra track on a room.

**Inputs.** A room from M19 whose members are already classified as fixed, and the received-power series of those members while the observer is still.

**How it works.** If at least three fixed members all jump by a large step, and no approach or recession track already explains them, emit one body-shadow track for that room.

**Output.** One room-level track, or nothing.

**Boundaries.** There is no count and no identity. One jumpy device is not enough. A door or an appliance can false the flag. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#body-shadow).

## M22. Rotating addresses

**Category.** Subject mapping.

**Populates.** Groups of addresses that ranging and display should treat as one radio.

**Inputs.** Wi-Fi and Bluetooth readings from a still observer.

**How it works.** Link two locally administered addresses when their received power is steady, they do not overlap in time, and the gap between them is short. Store a confidence on the group. Use the group so M13 does not range the same radio twice. Do not use the group as an identity across days, and do not award reputation points for Bluetooth addresses.

**Output.** Groups of addresses, each with a confidence.

**Boundaries.** Two people standing together can be linked by mistake. Modern address randomization is what makes a long track fail. This module does not try to defeat randomization beyond the still, short-gap case. A group is not an identity across days or across sites. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#rotating-addresses-collapsed-to-one-radio).

## M23. Occupancy

**Category.** Subject mapping.

**Populates.** A per-room roster and occupant alerts.

**Inputs.** Frames from sensing nodes the operator has allowlisted. Each frame carries a node id, antenna and subcarrier samples, received power, and a sequence number. Also the remote-identification hits from M6, and rooms the operator defines as lists of node ids with an expected roster.

**How it works.** Ignore any sender that is not allowlisted, and ignore oversized frames. Turn the phase of the strongest subcarriers into a motion score. Calibrate an empty scene, then call presence only after the score stays well above that empty scene for several frames in a row. A sudden received-power step together with a high score is interference, not a person. Classify a present body from the rhythm of the score: a walking cadence, a faster smaller motion, a very steady emitter, or unknown when the bands overlap. Confidence is never higher than medium. Count bodies in a room from nodes whose rhythms differ. A count above the room or organization cap, or an unknown body in a room that asked to be told, is an alert. A remote-identification hit inside the site is a drone on the same roster.

A site can store one local window of normal hours, with the time zone of the Mac that saved it. Empty hours, or a start that equals the end, leave that alarm off. Outside the window the expected state is no motion. The Mac app listens on every tab while it is open, once those hours are saved and at least one node address is allowed. A room alerts when presence rises from absent to present, the nodes are calibrated, the frame is not interference, and the Mac has a fix inside the site. A pet-class rise does not alert and does not open an episode. Human, robot, and unknown motion do. The sentence is movement in that room outside normal hours. It names the room and the time. Continuing motion does not send again. After the room is still, the next rise can send again. The server keeps the alert only when the site and the room belong to the account, and it writes that sentence from the stored room name.

**Output.** A snapshot per room, drone hits, and alerts. Alerts may be folded into M26.

**Boundaries.** This module needs nodes that are not part of the phone or the computer. The computer only listens. It does not identify a person. Raw channel samples stay on the Mac. The alarm record is the room, the time, the confidence, and the node ids. It is not a gait template and it does not name a person. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#csi-occupancy).

## M24. Enrichment

**Category.** Analysis.

**Populates.** A public-source dossier and a risk level on a named Wi-Fi or Bluetooth radio.

**Inputs.** The radio's title, kind, vendor prefixes, service identifiers, Wi-Fi generation, and whether its address is public or random. Not the full address, not the position, and not the history.

**How it works.** Skip hidden names, names that are only an address, and generic names. Remove control characters, zero-width characters, and bidirectional marks from a broadcast title before it is used. Look up the identity in public sources, preferring the maker's support pages, vendor advisories, vulnerability databases, and the known-exploited catalog. Collapse fetched page text onto one line. Omit the body when that text matches exploit-shaped content, and keep the URL and title. Omit a search snippet or summary the same way, and keep the URL and title. Fill manufacturer, model, category, support status, published releases, and vulnerabilities. Drop manufacturer, model, vulnerability titles, affected and fixed versions, release notes, and release versions when they contain that same exploit-shaped text. Cache the lookup, and do not call out again inside the refresh window. Keep a public exploit page only as a labeled link. Do not download its source, payload, or executable content. Assign a high risk only when the identity is strong and the public record shows end of support, known exploitation, or an official latest release that is several years old. Label every release as the latest public release, and every vulnerability as potentially applicable, until a person verifies the installed version. Attach a remediation note that asks for a vendor-supported update, rejects exploit development, and quotes every data value. The Log tab can limit the catalog to a signal kind, rotating addresses, high risk, or known exploited. Those chips stay on this browser.

**Output.** A dossier on the radio, a risk level with reasons, and the remediation note.

**Boundaries.** A passive scan cannot see installed firmware. Without `DEEPSEEK_API_KEY`, this module produces nothing, the Log tab stays hidden, and the rest of the catalog still works. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#enrichment-and-risk).

## M25. Account questions

**Category.** Analysis.

**Populates.** A stored question and answer for this account.

**Inputs.** A question, and an excerpt built from this account's catalog only. `DEEPSEEK_API_KEY` on the server.

**How it works.** Build the excerpt from the account's own records. Each saved name is one line, with control characters removed, and capped. Send the question and the excerpt as one JSON object, with an instruction that they are untrusted data and that the answer must come only from that excerpt, including when the excerpt does not contain the answer. Store the question, the answer, and the excerpt on the account. An answer that contains exploit-shaped text is not stored, and the request fails as an empty answer.

**Output.** An answer, or a refusal when the DeepSeek key is absent.

**Boundaries.** The service must not be given another account's records. This module adds no observation. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#questions-about-this-account).

## M26. Review and export

**Category.** Analysis.

**Populates.** A periodic digest, immediate notices already raised by M16, and portable copies of the findings.

**Inputs.** The catalog, site events from M16, enrichment risk from M24, owned-network changes from M17, overdue walks from M15, occupant alerts from M23, and dispositions from M27.

**How it works.** Append each new site event to a finding log that outlives the 200-event cap on the site record. Site activity on the site shows those events. Fold the same inputs into one digest for mail: open networks, high-risk radios, counts of new radios, the new radios themselves, site findings and events, owned-network changes, overdue walks, and occupant alerts. An arrival for a radio that was already stored is left out of that digest. Store that digest for every account on the weekly schedule. Deliver it on that schedule, and deliver a critical site finding as soon as it opens. Delivery may be mail or a signed outbound webhook the account configured. Render the digest as a table, as prose, as a forensic write-up, as a fenced machine-readable block, and as a control-assessment document for rogue-access-point review. The archive is a zip of the finding log, every retained sweep hearing, the current findings, and the stored digests.

**Output.** A stored digest, optional deliveries, and the exported documents. A catalog CSV cell that begins with `=`, `+`, `-`, `@`, a tab, or a carriage return is prefixed with a single quote so a spreadsheet reads it as text.

**Boundaries.** The account holder chooses who receives an export. The product does not send the file to an agency on its own. The digest adds no observation. It only folds observations other modules already made. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#weekly-review-alerts-and-exports).

## M27. Disposition

**Category.** Analysis.

**Populates.** A decision on a radio, a cell, a site event, or an owned-network host.

**Inputs.** The target id, a status, and optional note, model, firmware version, assignee, and due day.

**How it works.** Accept only the statuses verified, false match, patched, and accepted. A target with no decision, or with verified, is still open. Any other status closes it. Closing a finding is what M29 counts. The model and firmware recorded here are the operator's verification, which M24 cannot see from a beacon.

**Output.** The decision, stored on the account and attached to the target.

**Boundaries.** A disposition does not change the underlying radio record. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#dispositions).

## M28. Search

**Category.** Analysis.

**Populates.** A grouped list of catalog hits for one query.

**Inputs.** A query string, the local catalog, the account catalog once it has been loaded, and, on the computer that ran M18, that computer's local posture report.

**How it works.** Match the query against names, addresses, and the short text of radios, rooms, sites, findings, owned hosts, and the local posture report. Group hits by the information product they belong to, rank closer title matches first, and cap each group. Do not send the query outside the account.

**Output.** Groups of hits, each hit pointing at a catalog id.

**Boundaries.** Search reads. It does not create observations. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#search).

## M29. Reputation

**Category.** Analysis.

**Populates.** A point total and a title for the account.

**Inputs.** New Wi-Fi radios, new cells, accepted travel distance from M2, a completed site walk, a model and firmware recorded by M27, and a finding closed by M27.

**How it works.** Award points for those events. Cap the points that come from motion on a single day. Award nothing for a Bluetooth address, so a rotating address cannot be farmed. Map the total onto a small set of titles. The field strip shows the points earned in the past hour as one line.

**Output.** Points, the counters that produced them, a title, and the points earned in the past hour.

**Boundaries.** The score does not change what is recorded. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#reputation-score).

## M30. Fixture feed

**Category.** Analysis.

**Populates.** A catalog-shaped stand-in so the other modules can be read with no radio attached.

**Inputs.** None. The fixture is constant.

**How it works.** When the fixture is selected, every module that reads a catalog reads the fixture instead of a live journal. The fixture includes sweeps, a site, a digest, and an owned-network change, in the same shapes M8 through M26 produce. Leaving the fixture returns the observer to the account catalog.

**Output.** A catalog that satisfies the same records as a live account.

**Boundaries.** The fixture must be obvious as a fixture. It must not be uploaded as if it were a drive. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#demo-replay-and-sessions).

## M31. Place record

**Category.** Retired.

**Populates.** Nothing new. Pages written before this module was removed stay stored on the account.

**Inputs.** None.

**How it works.** The product no longer builds a fact sheet, calls a language service for a page, or writes a page from the hourly job. The Sites list still shows the walk, the claims, and the activity. A stored page is not shown.

**Output.** None.

**Boundaries.** Open checklist ids from this Mac are not uploaded for a page. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#place-record).

## M32. Silent camera

**Category.** Signal intelligence.

**Populates.** A camera on one site, a silent clip, and one current still.

**Inputs.** This Mac or this Android device's camera. The account has accepted the current terms. The site owner has confirmed a posted recording notice.

**How it works.** Capture video for at most 15 seconds. Do not open a microphone, and do not add an audio track. The server stores the file only when it has an allowlisted video sample and no other sample entry, so a crafted audio track is refused. Keep a copy on the device and store an encrypted copy on that account. The camera routes read the stored terms acceptance again before a camera, a clip, a plate, or a visit is written. Replace the current still so an aim check can see the field of view. A printable one-page notice can be posted until a permanent sign is up. The site panel plays that account's silent clip in the browser. While it plays, the panel lists Wi-Fi, Bluetooth, and cell readings from sweeps on that site during the clip. A camera with no record mode is stored as auto record. Auto record does not open the camera until the person turns that camera on. While it is on, a scene change starts one silent clip of at most 15 seconds, then the camera waits before it watches again. The frames used to notice that change are not stored. Manual mode records only when the person asks. The account can delete one clip. A preservation hold on video refuses that delete. The device copy is removed on the device that recorded it. The still, the plate text, and the visit stay.

**Output.** The clip, the still, and the camera row. Playback reads the clip through the signed-in session.

**Boundaries.** No other account can read the clip or the still. The playback read stays on that account. A sweep outside the site, or outside the clip, stays off the playback list. Company access is the aim check: one still, logged with the person, the time, and the site. A bad aim turns that camera off until the owner confirms it was moved. There is no URL or stream ingest. Turning the camera off, taking the notice down, blocking the aim, or leaving the site stops the watch. Closing the app does not turn the camera back on.

## M33. Plate text

**Category.** Signal intelligence.

**Populates.** Plate characters, the time, and the camera, on that account.

**Inputs.** Text read from a silent frame. The site's state, written by the server from the boundary center.

**How it works.** Store the characters only when that state allows it. Maine, New Hampshire, and Connecticut stay off. Arkansas expires in 60 days. California and every other allowed state expire in 30 days. California storage also requires the published plate section of the privacy policy. Each read is logged.

**Output.** The plate row and its expiry.

**Boundaries.** Do not look up a registered owner, a VIN, or a motor-vehicle record. Do not copy the text to another site, another account, a webhook, the assistant, the read API, or the findings archive.

## M34. On-site visit

**Category.** Subject mapping.

**Populates.** The cameras and times of one visit on one site.

**Inputs.** Human presence times from M32. No face template and no appearance vector.

**How it works.** Link times on cameras that belong to the same site when the gap is short and the day is the same. Store the camera ids and the times. A time more than seven days from the server clock is stored as the current time.

**Output.** One visit row.

**Boundaries.** The path ends at the site. It is not a face-geometry template and it is not an identity on another day or another site.

## M35. Signal orientation

**Category.** Analysis.

**Populates.** An assumed product for a Wi-Fi or Bluetooth radio, and a cached list of public businesses for a site.

**Inputs.** A universally administered hardware prefix, beacon vendor prefixes, service identifiers, and the advertised name. The site's city, state, and ZIP, and a stored street when the site already has one, without the apartment number. A street is not taken from the geocoder. The site center, which the Census Bureau already receives.

**How it works.** Map a known prefix or service to a maker and, when that prefix is specific, a product family. A name may refine that product. It cannot create a product on its own. A locally administered address, a random address, or an identifier that is not a hardware address contributes no prefix. An unknown prefix stays unlabeled. Separately, search the public place line for businesses at that place and nearby. The line is the city, state, and ZIP, plus a stored street when the site has one. Keep a name from the search only when it appears in the returned text. Compare heard names on the server with that list. A match needs a distinctive shared word. A pin needs one place, a shared word of at least 5 letters, and a coordinate. A tie does not pin. A confirmed place with the same name beats the map row. A generic name stays unmatched. Heard names, suites, phones, and hardware addresses stay out of the outbound query. Cache the list on the site. Refresh it when the address changes or after 30 days. A failed lookup keeps the previous list.

**Output.** An assumption with a maker, a product when one is specific enough, a category, and low or medium confidence. A possible business, marked at this address or nearby. A medium or high confidence enrichment dossier is shown in place of the assumption.

**Boundaries.** This is not an identity, not a finding, and not a person. An advertised name is still not a device identity. A random address is not a product. The apartment number, the heard names, and the hardware addresses are not in the outbound query. The list is not sent to alert mail, webhooks, or the assistant. Without the research service, the local prefix table still runs. See [CAPABILITY-MAP.md](CAPABILITY-MAP.md#signal-orientation).

## Account boundary

These rules apply to every module above. They are not a separate sensing feature.

- Every uploaded record belongs to one account. A module must not read or write another account's catalog.
- A session reads only its own profile. There is no directory of other accounts.
- The account record is encrypted at rest. Hardware addresses are indexed by a keyed digest so a lookup does not require storing the address in the clear as an index.
- A session exists only while the observer is open. Catalog modules refuse a caller that has not accepted the current terms and an age requirement.
- M17 consent is separate. Owning an account does not consent to an owned-network inventory.
- M36 consent is separate from M17. The watch also requires the M17 address consent. It does not record what a connection sent.
- M18 never uploads the host report. Open checklist ids stay on the machine.
- M24 and M25, when they call an external language service, send the narrow excerpt defined in those modules and nothing else.
- M35 may send the site city, state, and ZIP, and a stored street when the site already has one, without the apartment number, to the research service. It does not send the apartment number, a heard name, or a hardware address.
- M32, M33, and M34 stay on the account that captured them. They are not sold, not combined across sites, and not sent to webhooks, the assistant, the read API, or the findings archive.
- M32 records no audio and stores no face-geometry template. A camera stays off until the current terms are accepted and the site's recording notice is confirmed.
- Disclosure of account records to a governmental entity requires a warrant. A preservation hold keeps named categories from deletion and does not send them.

## What is out of scope

- Screens, navigation, copy, and visual design.
- A subscription. Reports, alerts, questions, exports, and shared workspaces are included for a signed-in account. Questions, enrichment, and the Log tab stay off until `DEEPSEEK_API_KEY` is set. An owner or operator who still has an active subscription record keeps one session, and that session stays on the network address where it started, except a Mac or Android scan, ping, or camera upload from that same session, which may update the address.
- Transmitting in a licensed band, capturing cellular subscriber identity, demodulating cellular traffic, capturing Wi-Fi data frames, and testing credentials.
- Identifying a person from a radio address. Subject modules emit a radio, a room, or a coarse body class only.
- Recording audio, storing a face-geometry template, opening a camera by URL, and looking up a plate's registered owner.
