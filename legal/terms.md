# Terms of Service

Last updated: 5 December 2026
Version: 2026-12-05.4

These terms are a contract between you and Observer.to. They cover the Mac app, the Android app, the website, and the account API. If you do not agree, do not create an account, do not use the apps, and do not view stored data.

Observer.to is a purple-team observer for a place you are responsible for. It records public Wi-Fi beacons and public Bluetooth advertisements. When the gates in these terms are met, it also records silent video on that site. It does not join networks, record audio, try passwords, or intercept another person's communications.

## 1. Who may use Observer.to

You must be at least 18 years old. Observer.to is not for children or teenagers. During acceptance you must enter your date of birth. If that date shows you are under 18, the account is deleted and no catalog is kept.

You must give a date of birth that is yours. You must not create an account for someone else, and you must not let a person under 18 use your account.

You must read these Terms and the Privacy Policy through to the end and accept the current version of both before you use an app or view stored data. When either document changes, you must accept the new version before the apps or stored data open again. The marketing pages and these legal pages stay readable so you can do that.

## 2. The account

Sign-in uses a magic link sent to your email, then a code from an authenticator app. The link expires quickly and works once. The first sign-in asks you to add the authenticator and shows backup codes once. You are responsible for the email account, the authenticator, and the devices where a session is open. A session ends when that app quits, when the last tab for it closes, or when the device stops checking in. The Pro owner and each operator can keep one open session. That session works only from the network address where it started. A new sign-in ends the previous session. A different network address ends the session. A viewer can stay signed in on more than one device. The account can list the sessions signed in on your devices and can revoke one session, or sign out everywhere.

The free account can run the Mac sensor, review range, the map, the log, named sites, and the on-screen Changes log. It can also export a CSV of the beacon catalog. Custom names are stored on the account. A drive can be replayed for the retention window below. The PCI PDF, the markdown site report, review file downloads, the findings archive, weekly email, critical email, questions, webhooks, and the read API are not on the free account.

Pro is $35 per month. It includes the PCI DSS 11.2.1 PDF, the markdown site report, the place record and its log, review file downloads, a zip archive of the finding log and every retained sweep hearing, one weekly email of the Changes review, an immediate email when a site finding is critical, questions about your own records, Slack, Microsoft Teams, PagerDuty, a signed webhook, a revocable read API, invites, roles, and client workspaces. The place record does not change a device. A proposed Mac setting still asks for an administrator password. The owner can operate and does not use an operator seat. Three viewers are included. Each extra viewer is $10 per month. Each operator is $25 per month, and an operator can be added only while Pro is active. An invite does not raise the quantity by itself. The owner adds the seat, then invites. The owner can remove a member or cancel an invite. An owner manages billing, invites, and deletion. An operator can walk, edit claims, and set dispositions. A viewer can read the workspace and download the PCI PDF. Members of a workspace can see the sites and scans in that workspace. A client workspace is visible to members of the firm that created it. A subscription that started on the earlier Team price keeps that seat count, with the owner counted as a seat, while it stays active.

A critical finding is a claimed network heard as open or WEP, your claimed name on a BSSID you did not claim, a claimed BSSID on a different channel, a new SSID inside the site that is not on the claim list when that name has not already been heard on most walks at the site, or an open network that appears inside the boundary and was not a claimed radio going open when that name has not already been heard on most walks at the site. An unexpected occupant is also a critical notice on Pro: a body-motion hypothesis over the room roster, movement in a room outside the normal hours set for that site, or a drone broadcast or drone radio over the building count, while the Mac is at that site. A pet-like motion does not send the hours alert. The free account still shows that notice in the app and in the stored weekly review. The Android app and the Mac app each show a notification on the device that uploaded the scan when that scan opens an evil twin. They also show a notification when a new Bluetooth advertiser is heard at the site: a named advertiser, or an unnamed advertiser with a public address, that was not heard on an earlier walk and is heard again on a later sweep of the current walk. The first walk does not notify. An unnamed rotating address does not notify. The notification uses the advertised name when there is one. It does not send a critical email. The Mac app also shows a notification for movement outside normal hours. That notification is on the free account as well as the paid plans. Payment is handled by Stripe. Taxes are not collected until a tax registration exists. You can cancel in the billing portal. The plan stays off until Stripe reports an active subscription. A subscription that started on the earlier $5 price, or the earlier $49 price, keeps Pro while it stays active. The $49 price includes three viewers and no operator seats until the owner adds them.

## 3. What you may record

You may record public Wi-Fi beacons and public Bluetooth advertisements around a place you are responsible for. Those are broadcasts. Observer.to does not send probe requests, join a network, pair, read an active Bluetooth link, or capture Wi-Fi payload or data frames. GPS is receive-only: the record is this device's position. Observer.to does not jam or spoof GPS, and it does not transmit in a licensed band. Cell rows are tower identifiers the handset already reports in normal operation, such as country and network codes, area, and cell id. Observer.to does not collect IMSI or TMSI, does not demodulate cellular traffic, and does not operate a cell-site simulator.

You may inventory addresses on a network you own, and you may save details of that device, after you turn those checks on. You may also turn on a decoy watch on that same network. The Mac then announces a changing set of ordinary device names and listens on their ports. You may add up to four more decoy kinds from device kinds already common in that site's catalog. Observer.to stores each connection those decoys receive from that network: the time, the private source address, the inventory name and hardware address when the inventory already has them, the decoy name, the port, and whether the connection was attempted or accepted. An address that reaches more than one decoy or port is marked profiled. Four or more decoy ports in a short time are kept as a port-sweep profile, and eight or more connections to one decoy port are kept as repeated connections. The profile is the order of ports, the decoy names, the transports, how long the burst lasted, and whether any bytes arrived. The bytes themselves are not stored. The decoy ports stay open. This Mac can block that private address on its other ports for 15 minutes. The block list and any excluded addresses stay on the Mac. Observer.to does not store what was sent. It does not store a public address. It does not record connections between other devices. The watch keeps running while another tab is open and while the window is in the background. Each decoy name is announced once on the joined access point. The Probes tab also lists active and previously seen hosts from that site's saved inventory.

You may keep a room roster for a site you are responsible for, and a record of body-motion hypotheses from channel measurements at that site. A node you assign to a room can report motion in that room, including past an interior wall. That record is a hypothesis about motion. It is not a name, a medical measurement, or a recording of traffic. You may set normal hours for a site you are responsible for. Outside those hours, movement in a room on that site can send one alert when it starts, while this Mac is inside the site. A pet-like motion does not send that alert. The alert names the room and the time. It does not name a person. Clearing the hours turns that alarm off. You may record a drone broadcast, including the aircraft id, position, altitude, and speed when the broadcast carries them, and a drone radio heard by this Mac, only while the Mac is at a site on the account. Observer.to does not keep a log of drones heard away from the account's sites.

For the retention window, Observer.to keeps each hearing with the time and this device's position so you can replay a drive. That record is this device's path and the public advertisements heard there. A passive hardware address heard at a site is stored on that account for that site. It is not sold. It is not written into another customer's account or a company-wide person file. A short still-observer group may collapse one radio so it is not ranged twice during that visit. That group is not an identity carried to another day or another site. Observer.to does not follow a hardware address from place to place, and it does not stitch rotating addresses into one person.

You may record silent video from this Mac or this Android device while it is at a site on your account. The camera is this device's camera. Observer.to does not open a camera by URL or by another device's stream. Audio is never recorded, even when the hardware has a microphone. There is no audio switch. Silent video, a person path, and plate text stay on that device and on that account. A person path is the camera-to-camera times of one visit on that site. It stops at the site boundary. Observer.to does not store a face-geometry template, a faceprint, or a landmark set, including for a household member. Plate text is stored on that account only where that site's state allows it. It is off for Maine, New Hampshire, and Connecticut. It is deleted on that state's retention clock. Observer.to does not look up a registered owner, a VIN, or a motor-vehicle record.

Before a camera runs, you accept these terms, including the promise that you will not use Observer.to to stalk any person off the site. That promise covers other Observer users and every other person. You also confirm that a "recording in progress" notice is posted at the site. A one-page temporary sheet from Observer.to is enough until you post a permanent sign. Homeowners and other site owners follow the same rule. Cameras stay off until that acceptance is on the account and the notice is confirmed for the site.

Country, region, locality, and postal-code search on the map uses networks your account heard anywhere Nominatim can name. An empty result means your account has no match. A United States ZIP and state still match.

## 4. Your records stay on your account

Search and questions stay inside the signed-in account. You cannot search, map, export, or ask about another account's networks, Bluetooth advertisements, device details, local network inventory, silent video, person paths, or plate text. Another account cannot do those things with your records. Members of a workspace you invited can see that workspace, on the same terms as its sites. Observer.to does not combine one site with another site, does not train on records across customers, and does not sell or license personal information.

Questions on the paid plan are answered from an excerpt of your own Wi-Fi places, Bluetooth places, towers, enrichment, and owned-network inventory. The model does not receive another account's rows, email, or identifier, and it does not receive a way to query the database on its own.

A site report is an export of one site on a workspace you can open. A review export is a file of one stored review. A findings archive is a zip of the finding log and every retained sweep hearing on a workspace you can open, together with the current findings, each stored review, and each site report. None of these exports is a public link. People outside the workspace cannot open them. Observer.to does not send the findings archive to the FBI, CISA, or any other agency. A destination you configure, such as Slack, Microsoft Teams, PagerDuty, or a signed webhook, receives the finding text you asked it to receive.

## 5. Prohibited use

You may not:

- Use Observer.to if you are under 18, or allow a person under 18 to use it.
- Intercept, decrypt, or record communications that are not yours. That includes other devices' DNS, protected Wi-Fi, active Bluetooth connections, and cellular calls or messages.
- Capture cellular subscriber identities such as IMSI or TMSI.
- Transmit, jam, or spoof radio signals.
- Track a person from a hardware address, or try to follow someone across places, sites, or days.
- Use channel measurements to watch a room, a building, or a drone at a place you are not responsible for.
- Record audio, or turn a camera on a site that does not have a posted recording notice.
- Follow a person, a vehicle, or any other object after it leaves the site, or combine records from two sites into one path.
- Store a face-geometry template, or use plate text to look up a registered owner.
- Use Observer.to to stalk any person off the site, including another Observer user.
- Attempt to read, infer, or extract another account's data, including through a question to the assistant.
- Probe, scan, or disrupt the service except through the features it offers to your own account.
- Use the service for stalking, harassment, fraud, or any other unlawful purpose.

Observer.to may refuse, suspend, or delete an account that breaks these terms. Observer.to may suspend or close an account when it suspects stalking, and it may keep an internal record of why. That record, the video, and the plate store are not sent to police as part of the suspension. Observer.to does not publish an accusation that a named customer is a stalker. Deletion removes that account's stored records, except records kept under a preservation hold as section 11 describes.

## 6. Your responsibilities

You decide when a drive runs and when an owned-network check runs. You confirm that you are allowed to collect that information where you are.

Public beacons do not prove who owns a device, which firmware is installed, or that a vulnerability applies. Enrichment is public research about a name or advertisement. It is not an instruction to attack a device. A passive scan cannot see the installed firmware. You may record a model and firmware you verified. That record replaces the "potentially applicable" line. It does not by itself clear a high-risk finding. An assignee and a due date on a disposition are a name and a date you type. They are not another login, and they do not send mail.

On a Mac, the This Mac checklist reads security settings on the Mac where the app is running. Apply secure settings changes only the listed settings on that Mac. A setting that is already stricter is left alone. macOS asks for the administrator password for the privileged settings, and Observer.to does not receive that password. The button does not turn FileVault on or off, does not change System Integrity Protection, and does not turn Wi-Fi or Bluetooth off. You can change the settings back in System Settings. The app does not promise that macOS will accept every change.

## 7. Deletion

You can delete one drive, one Wi-Fi radio, one Bluetooth advertiser, or one silent clip. The app has no control that deletes the whole catalog at once. Raw scans, site walks, owned-network inventory snapshots, and occupant alerts are kept for 90 days unless you set that window to 7 or 30 days. The finding log and stored reviews are kept for 365 days. Room rosters stay until you delete them or the account is removed. The raw channel samples used for a body-motion hypothesis stay on the Mac and are not stored on the account. Deleting one record does not delete the account or the record that you accepted these terms.

An acceptance attempt from someone under 18 deletes the new account and its tokens. Those details are not kept.

## 8. The service can change or stop

Features can change. The assistant can be unavailable when its key is not configured. Place lookup depends on public geocoding services and can fail. Drives depend on the permissions the operating system grants.

The apps and the website are provided as available. Observer.to does not promise that records are complete, that a place lookup is accurate, or that a question is correct. You check anything important before you act on it. A security setting change can fail when macOS refuses it.

## 9. Liability

To the extent the law allows, Observer.to is not liable for indirect, incidental, special, or consequential damages, or for lost data, lost profits, or decisions you make from observations or answers. If Observer.to is liable for a claim about the service, the total liability is limited to the amount you paid for the plan in the three months before the claim, or fifty dollars if you paid nothing.

Some places do not allow these limits. In those places, the limits apply only as far as the law allows. These terms do not remove liability that the law does not let a contract remove.

## 10. Law

These terms are governed by the laws of the United States. They do not name a state court. If a dispute cannot be resolved informally, it is handled in a court that has authority over the operator and the claim. Nothing in these terms is legal advice about radio law, privacy law, or your duties at a site. You are responsible for using the product within the law that applies to you.

## 11. Aim audit and law enforcement

Observer.to may audit whether a camera points into a sensitive area. Sensitive areas are bedrooms, bathrooms, changing areas, and enclosed private areas of someone else's property. Staff assigned that job may open the current field of view long enough to make that decision. Each look is written to an access log with the person, the time, and the site. The audit is not a way to browse the archive, combine sites, or follow someone past the boundary. If the aim is unlawful, Observer.to can require the camera to be moved and can turn that camera off until you confirm it was moved.

Observer.to discloses account records to a governmental entity only when that agency is served with a warrant. A subpoena, a preservation letter, or a request from an officer is not enough to disclose video, plate text, radio records, or other account contents. Staff confirm that the paper is a warrant, that it covers the account and the categories named in it, and that they produce only what it describes. Plate reads included in a warrant response still follow the California sharing limits and any tighter rule of the site's state.

A preservation demand under 18 U.S.C. § 2703(f) asks Observer.to to hold named categories so they are not deleted. Honoring that hold is not disclosure. The data stays on the account, is not sent to the agency, and is released only if a warrant later requires it. When the matter is closed, the hold ends and the ordinary retention schedule applies.

## 12. Contact

Questions about these terms can be sent to the address you use for sign-in email when that mailbox is monitored, or to the contact published on the Observer.to website.
