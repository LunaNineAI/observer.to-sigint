# Privacy Policy

Last updated: 8 December 2026
Version: 2026-12-08.1

This policy explains what Observer.to stores, who can see it, and how to delete it. It covers the Mac app, the Linux app, the Android app, the website, and the account API. Read it with the Terms of Service. You must accept the current version of both before an app opens your data or the website shows stored data.

Observer.to does not sell or license personal information to data brokers or anyone else. It does not let one account search or ask questions about another account. It does not combine sites into one person file, and it does not train on records across customers.

## 1. Who this policy is for

The service is for adults. You must be 18 or older. If a date of birth shows an age under 18, the new account is deleted, tokens are deleted, and the catalog is not kept. Observer.to does not knowingly keep information from anyone under 18.

The public marketing pages and the Terms and Privacy Policy can be read without an account. They do not show stored observations.

## 2. Information you provide

- Email address, used to send the magic link, the weekly review, and an immediate email when a site finding is critical. A workspace invite is also sent to the email address the owner enters. Sign-in then asks for a code from an authenticator app.
- Date of birth, used only to confirm that you are 18 or older and to decide when you must accept the current terms again. It is not shown to other accounts.
- The versions of the Terms and Privacy Policy you accepted, and the time you accepted them.
- Billing identifiers from Stripe are not required. Observer.to does not store a card number. Older subscription rows, if any remain, stay in the account record.
- Booking information you enter with TidyCal when you book a virtual home security assessment, such as your name, email address, appointment time, and any assessment details you choose to provide. TidyCal collects that form to schedule the assessment. Observer.to may receive the booking name, email address, appointment time, and details TidyCal sends so the assessment can be delivered. Those details are not added to your Observer account.
- A session row for each sign-in: a client label such as Web, Mac, or Android, and the time it was created and last used. The row stays active only while that app is open or a browser tab is checking in. Quitting the app, closing the last tab, or a few minutes without a check-in revokes it. You can also revoke a session. Sign-out everywhere rejects tokens issued before that moment. For an owner or operator with an active subscription record, that row also keeps the network address of the session while it is open, so the account stays on one device and one network. The address is removed when the session ends. It is not stored for a viewer session or a session without that record, and it is not sent to analytics.
- An account-owner profile, completed once for that login, including an account invited into a workspace. It asks for first name, last name, and title. It shows the email and date of birth already stored, and those two values are not written again. It asks for the company, an optional company website, the industry, and the company size. It asks how you plan to use Observer: the primary use, whose places, how many places in the next year, and an optional written plan of at most 500 characters. LinkedIn and X are optional. You can open the profile again from the account bar to correct the business or the plan.
- The Wi-Fi network you identify as the one this device is joined to: the network name, the BSSID, and the access-point coordinates you confirm on the map. When this device has a GPS fix at that moment, that fix is stored as this device's position and is used for the scan from that moment. When the map opens, Observer.to can calculate an estimate for another access point, or for a Bluetooth advertiser that keeps a stable name, using this device, that access point, and a phone scan from the same place. The estimate includes an uncertainty radius. It is calculated from scans already stored for the account. It is not an exact coordinate, and it is not kept as a separate trail.

## 3. Information collected from the device you use

After you accept, a drive can record:

- Public Wi-Fi beacon fields the device hears, such as SSID, BSSID, channel, security, signal strength, and, when the radio reports them, station count, channel utilization, and admission capacity.
- Public Bluetooth advertisement fields, such as the identifier the operating system provides, a name if one is advertised, and signal strength. macOS does not reveal a Bluetooth hardware address. Observer.to does not connect to Bluetooth devices.
- This device's GPS, altitude, and speed while a drive runs, so the observation can be placed.
- A stable id for the Mac or phone that uploaded the scan, a label such as the computer name or phone model, and the drive the scan belonged to.
- Cell tower identifiers the phone reports during normal operation, such as mobile country and network codes, area, and cell id. Observer.to does not collect IMSI, TMSI, or call content.

If you turn on the owned-network check, Observer.to stores the current device description you allowed (operating system, browser string, memory, processor, and hostname) and the address inventory of a network you own (address, role, announced name, and related service names). Each named site keeps its own inventory history for the retention window. A check on one site does not replace another site's inventory. Those rows are saved to your account. They are not a record of other people's traffic. The website cannot see a local network. Only the Mac or Android app on that network can take the inventory.

If you turn on the decoy watch on a network you own, Observer.to stores a connection record from that watch on that site. The contents of the connection are not stored. A public address is not stored. The log stays on that site. The account can email a summary. The record is not a log of connections between other devices.

While the Mac app is open, it can receive channel-state frames on UDP port 5005 from addresses you allow. The app keeps a short ring of amplitudes on the Mac for the waterfall. It does not upload the raw samples. It can store a body-motion hypothesis for a room you assigned at a site you are responsible for, including motion past an interior wall: the class, the count against the roster you set, the node ids, the confidence, and the time. The class is a hypothesis. It is not a person profile, not a medical measurement, and not a recording of traffic. If you save normal hours for that site, movement outside those hours can store one alert for a room when motion starts. A pet-like motion does not store that alert. The alert names the room and the time. It does not name a person, and it is not a gait template. The Mac stores it only while it has a position inside that site.

The same Mac sweep can store a drone broadcast heard while the Mac is at one of your sites. The stored fields are the aircraft id, latitude, longitude, altitude, and speed when the broadcast carries them, plus the channel and width. A listed drone radio with no broadcast position is stored as heard at that Mac, and only while the Mac is inside the site. Observer.to does not keep a log of drones heard away from the account's sites. The raw vendor element is not stored.

The This Mac checklist reads the firewall, Gatekeeper, screen lock, sharing, update, login, AirDrop, FileVault, and System Integrity Protection settings on that Mac. The reading and the report stay on the device. They are not uploaded and are not stored on the account. The administrator password is entered in the macOS dialog. Observer.to does not receive it, store it, or send it to the server. The This Mac scan of startup items and weakened settings also stays on the device and is not uploaded.

A named site stores the name you give it, the radius or walk boundary, the SSIDs and BSSIDs you claim, the security baseline, how often you mean to walk it again, and each walk inside the retention window. It also stores each radio heard inside that boundary: BSSID, SSID, channel, security, and the first and last time your account heard it there.

A disposition stores a status and an optional note on an access point, a Bluetooth advertiser, a tower, a site event, or an owned-network host. It can also store a model, a firmware version, an assignee name, and a due date that you type.

Each built review is stored on your account for the weekly mail. The email of the latest review is sent only for an active plan. An active plan also sends an immediate email for a critical site finding: a claimed network heard as open or WEP, your claimed name on a BSSID you did not claim, or a claimed BSSID on a different channel. The Android app, the Mac app, and the Linux app show a notification on the device that uploaded the scan when that scan opens an evil twin, and when a new Bluetooth advertiser is heard at the site. A new advertiser is a named advertiser, or an unnamed advertiser with a public address, that was not heard on an earlier walk and is heard again on a later sweep of the current walk. The notification uses the advertised name when there is one, and it does not include the address. The device creates that notification from the upload response. Observer.to does not use a push service for it.

A paid question is stored with the answer and the excerpt lines that were sent to the assistant.

Names you give to radios are stored on the account so they follow you to the website, the Mac, and Android.

## 4. Place fields

When a drive has coordinates, the server may ask the US Census Bureau for the state, locality, and ZIP Code Tabulation Area, USGS for ground elevation, TIGERweb for nearby road names, and the federal USA Structures service for a building outline. Your account stores the country, region, locality, and ZIP those services return, so you can filter your own map. A United States result is still stored as a state and ZIP. Older rows that have only a city, state, and ZIP stay searchable as United States places. A new site stores the place type and the city, state, and ZIP you type. An older site may still have an apartment number. A street is not collected. A site that already has a street keeps it. The Census Bureau and TIGERweb receive only the pin when that ZIP and state are checked. Each new site uses a fresh fix from the device receiver and a live lookup, and does not reuse the place stored for a drive. A software-simulated fix, a mock location, a fix older than five seconds, or a fix less accurate than 50 meters is not used. TIGERweb is asked which ZIP Code Tabulation Area contains that pin. That query does not include the city, state, or ZIP you typed. If they do not match, the app names the ZIP or state at the pin. The city, state, and ZIP may also be sent to the research service to list public businesses, and a stored street is included when the site already has one. The apartment number is not sent. Heard device names and hardware addresses are not part of that query. They are compared on the server with the names that come back.

Place text is about the location of a public beacon your account heard. It is not a profile of a person. The country code advertised by a Wi-Fi radio is not this place.

## 5. What is stored, and how

The database is Postgres. Each row is tied to your account. The database disks and their backups are encrypted at rest. Observer.to also encrypts account fields with a server key before writing them.

The email address is stored as a keyed hash, so sign-in can find the account, and as ciphertext. Date of birth is ciphertext. The authenticator secret is ciphertext. Backup codes are stored as keyed hashes. The account-owner profile is one encrypted JSON value, with the same server key, plus a clear timestamp that the profile was completed. The pinned network and the pinned device location are one encrypted JSON value. Scan catalogs, archived scans, device details, local network inventories, Wi-Fi place fields, Bluetooth place fields, named sites, site walks, dispositions, labels, stored questions, stored reviews, room rosters, occupant settings, and occupant alerts are ciphertext. A keyed hash records that a critical site finding was emailed, so the same finding is not emailed twice. That hash is not the hardware address. The server decrypts a field only to answer the signed-in account, including a map filter or a paid question. Time stays indexed so your own rows can be ordered. Hardware-address lookups use a keyed hash, not the address in the clear.

A short-lived Redis copy uses the same server key. The Mac and Android apps also keep a local catalog so a drive can continue while the server is unreachable. Protect those devices.

A passive beacon address or Bluetooth advertisement address is stored on your account for the site where it was heard. The same address is not written into another customer's account, sold, or built into a person file across sites or days. The catalog row for a Bluetooth advertisement keeps the first time, the last time, and the last place your account heard it. Inside the retention window, each hearing is also kept with the time and this device's position so a drive can be replayed. That is this device's path and the public advertisements heard there. It is not a trail of another person. A short group while the observer is still can keep one radio from being ranged twice during that visit. That group is not an identity on another day or another site. Observer.to does not turn a rotating address into one person.

## 5a. Silent video, person paths, and plate text

When a camera on your account is allowed to run, Observer.to stores silent video for that site on the device that recorded it and, when you upload a clip, on that account. The clip has no audio track. Auto record stays off until you turn that camera on. While it is on, a change in the scene starts one silent clip, and the frames used to notice that change are not stored. A current still of that camera is stored so an aim check can see where it points. A person path stores the cameras and times of one visit on that site. It does not store a face-geometry template, a faceprint, a landmark, or an appearance vector. Plate text, when the site's state allows it, is stored on that account with the time and the camera. Maine, New Hampshire, and Connecticut accounts do not store plate text. Other states keep it for the retention period in the terms, and then it is deleted. Observer.to does not look up a registered owner.

Another account cannot open these records. A destination you configure, such as Slack, Microsoft Teams, PagerDuty, or a signed webhook, does not receive clips, stills, plate text, or person paths. Neither do questions to the assistant, the read API, or the findings archive. Company staff do not browse the archive. An aim check opens the current still only, and that look is logged with the person, the time, and the site.

A posted "recording in progress" notice is required before cameras run. Observer.to publishes a one-page temporary sheet you can print until a permanent sign is up. The sheet names the site when you open it from that site, says that video is recorded and audio is not, and links to this policy. It does not show clips, plates, or radios.

## California license plate records

Version: 2026-12-03.2

This section is the usage and privacy policy for plate text stored for a California site. Observer.to is the operator of that account store. The purpose is a record of plates read by the site owner's own cameras on that site, for that site's access record. The plate text, the time, and the camera stay on that account. They are encrypted at rest. Access is limited to the signed-in account, and each read is logged with the person, the time, and the site. Observer.to does not sell plate text, does not combine it with another site, and does not use it to obtain a registered owner's name or address. A California plate read is kept for 30 days unless you delete it sooner, or unless a preservation hold is open on plate records. Sharing with a governmental entity happens only when a warrant names that account and that category, and only for the records the warrant describes. A subpoena or an informal request is not a disclosure.

## 6. Who can see your information

You can, when you are signed in and you have accepted the current documents. A member of a workspace can see the sites, scans, and findings in that workspace, according to their role. A viewer can read and download the PCI PDF. An operator can walk, edit claims, and set dispositions. The owner manages billing, invites, and deletion.

People who operate the service can access the database to run and protect it. They do not use one account's records to answer another account. The camera-aim check is the company access to a field of view, and it is limited to the current still of one camera. A suspension for suspected stalking keeps an internal reason. That reason is not sent to law enforcement and is not published. Disclosure of account contents to a governmental entity happens only for a warrant covering the account and the categories named in it. A preservation hold keeps the named categories from deletion and does not send them. A signed-in session sees only its own account. The analytics dashboard is limited to the three operating accounts.

Observer.to runs its own cookieless analytics at analytics.observer.to. That service is first-party infrastructure on Observer.to. It is not an additional processor.

These processors receive only what they need:

- Resend, or the server log when email is not configured, receives your email address and the message text for sign-in, weekly reviews, workspace invites, and immediate critical site alerts.
- A destination you configure, such as Slack, Microsoft Teams, PagerDuty, or a signed webhook, receives the finding text: the site, the finding kind, the SSID, the BSSID, and the time. Observer.to stores that destination so it can deliver the finding. A generic webhook secret is shown once.
- Stripe receives the billing details required to charge the monthly plan and to open the customer portal.
- TidyCal receives the booking information you enter and uses it to schedule the virtual home security assessment. Observer.to may receive the name, email address, appointment time, and assessment details TidyCal sends so the assessment can be delivered. The booking link opens TidyCal in a new tab. Observer.to does not embed the form, load TidyCal scripts, send account records to TidyCal, or add the booking details to your Observer account. TidyCal sets its own retention period for the booking form.
- DeepSeek receives a question you submit and a bounded excerpt of your own rows for that question, when the assistant is enabled. The same key may receive the city, state, and ZIP of a site, and a stored street when the site already has one, without the apartment number, to list public businesses. It does not receive the apartment number, heard device names, or hardware addresses for that lookup. It does not receive host-scan paths, launch-agent lists, full hardware addresses, coordinates, another account's rows, your password (there is none), or a database login. Observer.to does not send the assistant your email address.
- The US Census Bureau, USGS, and the federal USA Structures service receive coordinates from a place your account is already recording, so the server can attach an address, elevation, country, region, locality, ZIP Code Tabulation Area, nearby road names, or a building outline.
- The map on this device asks the U.S. Geological Survey for the zoomed-out picture and Esri for closer pictures. A picture already saved for a site on this device is shown again without asking either service. Those pictures stay on the device until the site is deleted. They are not stored on the account and are not sent to the assistant.

Observer.to does not let customers query across accounts. Place search, exports, the map, and assistant questions all require your session and your user id.

## 7. The assistant

The assistant runs when the server has a DeepSeek key. A question is about your own Wi-Fi places, Bluetooth places, towers, enrichment, and owned-network inventory. The server loads a limited excerpt of those rows and asks DeepSeek to answer from that excerpt. If the excerpt does not contain the answer, the reply should say so. The assistant is not a source of records about other people, and it is not a substitute for your own judgment.

If the DeepSeek key is not configured, questions are unavailable. That does not open the rest of the account to anyone else.

The product no longer writes a place-record page. Pages already stored stay for the retention window below and are not shown. Open checklist counts from this Mac are not uploaded. Paths, plists, and process lists stay on the Mac.

## 8. How long information is kept

Raw scans, site walks, owned-network inventory snapshots, decoy connection logs, and occupant alerts stay for 90 days unless you set that window to 7 or 30 days. Silent clips follow that same window. The finding log, stored reviews, and place records stay for 365 days. Room rosters and the drone name list stay until you delete them or the account is removed. Raw channel samples stay on the Mac and are not stored on the account. Plate text stays for the site's state limit: 60 days in Arkansas, and 30 days in California and in every other state where plate text is stored. Maine, New Hampshire, and Connecticut do not store it. You can delete one drive, one Wi-Fi radio, one Bluetooth advertiser, one clip, or one plate sooner. Everything else stays until you delete that record or the account is removed. A preservation hold pauses deletion for the categories it names. Acceptance of these documents is kept so the service can require a new acceptance when the text changes.

Weekly review mail is sent not more than about once a week. Immediate critical mail uses the same account. The same finding is not emailed again. An account receives at most 20 of those messages a day.

Server logs may keep operational errors for as long as the host keeps process logs. Those logs are not a second catalog.

## 9. Deletion and access

The app has no control that deletes the whole catalog at once. You can delete one drive, one Wi-Fi radio, or one Bluetooth advertiser, and you can revoke a session. Records under a preservation hold stay until the hold ends. A hold does not name an agency. You can export a CSV of your beacon catalog while you are signed in. You can also download a markdown report of the catalog, the PCI DSS 11.2.1 PDF and markdown report of one site, a markdown or CSV file of one stored review, and a zip archive of the finding log, every retained sweep hearing, and the current findings. A read API token is stored as a hash, shown once, and can be revoked. The review file and the findings archive include the time they were built and your email. Each file is a download, not a link someone else can open. Observer.to does not send the archive to an agency.

You may ask for a copy of the email and acceptance record associated with your account by using the contact below.

An under-18 attempt is deleted rather than stored.

## 10. Security

The website and the API are served over HTTPS. Session tokens are signed. Magic links and sign-in challenges are stored as keyed hashes and expire. Account data is encrypted at rest on the database disks and again with the server key described above. Access checks reject a request that has not accepted the current Terms and Privacy Policy, and every read of stored rows is limited to the signed-in account.

No method of storage is perfect. You should protect the devices where the local catalog and the session are saved.

## 11. Cookies and local storage

The website and apps store the session token in local storage on the device while you are signed in. That token is what proves the session. The server also stores a session row so you can revoke that device, and so the session can end when the app or the last tab is gone. Observer.to does not use a third-party advertising cookie. A dismissed upgrade note may be stored on the device so the banner stays closed. Custom names may remain in local storage until the account copy replaces them.

The analytics tracker does not set a cookie. It records the browser, operating system, device, screen, language, country, region, city, referrer, session length, the page or tab, Core Web Vitals, and JavaScript errors. Query strings and URL fragments are removed before they are stored, so a magic-link token or an invite is not kept. An embed view is not recorded as a visit.

After you accept the current Terms and Privacy Policy, a signed-in session carries an internal account id and category choices only: plan, client (web, Mac, or Android), workspace role, primary use, industry, company size, whose places, and how many places. Names, email, date of birth, title, company, website, LinkedIn, X, the written plan, radio identifiers, site names, coordinates, and question text are not sent there. The analytics dashboard is limited to the three operating accounts.

## 12. Changes

When this policy or the Terms change, the version changes with them. The apps and data views close until you read and accept the new text. The public legal pages show the current text before you accept.

## 13. Contact

Privacy questions can be sent to the address used for sign-in email when that mailbox is monitored, or to the contact published on the Observer.to website.
