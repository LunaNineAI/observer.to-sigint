# Terms of Service

Last updated: 3 December 2026
Version: 2026-12-03.1

These terms are a contract between you and Observer.to. They cover the Mac app, the Android app, the website, and the account API. If you do not agree, do not create an account, do not use the apps, and do not view stored data.

Observer.to is a purple-team observer for a place you are responsible for. It records public Wi-Fi beacons and public Bluetooth advertisements. It does not join networks, open cameras, try passwords, or intercept another person's communications.

## 1. Who may use Observer.to

You must be at least 18 years old. Observer.to is not for children or teenagers. During acceptance you must enter your date of birth. If that date shows you are under 18, the account is deleted and no catalog is kept.

You must give a date of birth that is yours. You must not create an account for someone else, and you must not let a person under 18 use your account.

You must read these Terms and the Privacy Policy through to the end and accept the current version of both before you use an app or view stored data. When either document changes, you must accept the new version before the apps or stored data open again. The marketing pages and these legal pages stay readable so you can do that.

## 2. The account

Sign-in uses a magic link sent to your email, then a code from an authenticator app. The link expires quickly and works once. The first sign-in asks you to add the authenticator and shows backup codes once. You are responsible for the email account, the authenticator, and the devices where a session is open. A session ends when that app quits, when the last tab for it closes, or when the device stops checking in. The Pro owner and each operator can keep one open session. That session works only from the network address where it started. A new sign-in ends the previous session. A different network address ends the session. A viewer can stay signed in on more than one device. The account can list the sessions signed in on your devices and can revoke one session, or sign out everywhere.

The free account can run the Mac sensor, review range, the map, the log, named sites, and the on-screen Changes log. It can also export a CSV of the beacon catalog. Custom names are stored on the account. A drive can be replayed for the retention window below. The PCI PDF, the markdown site report, review file downloads, the findings archive, weekly email, critical email, questions, webhooks, and the read API are not on the free account.

Pro is $35 per month. It includes the PCI DSS 11.2.1 PDF, the markdown site report, the place record and its log, review file downloads, a zip archive of the finding log and every retained sweep hearing, one weekly email of the Changes review, an immediate email when a site finding is critical, questions about your own records, Slack, Microsoft Teams, PagerDuty, a signed webhook, a revocable read API, invites, roles, and client workspaces. The place record does not change a device. A proposed Mac setting still asks for an administrator password. The owner can operate and does not use an operator seat. Three viewers are included. Each extra viewer is $10 per month. Each operator is $25 per month, and an operator can be added only while Pro is active. An invite does not raise the quantity by itself. The owner adds the seat, then invites. The owner can remove a member or cancel an invite. An owner manages billing, invites, and deletion. An operator can walk, edit claims, and set dispositions. A viewer can read the workspace and download the PCI PDF. Members of a workspace can see the sites and scans in that workspace. A client workspace is visible to members of the firm that created it. A subscription that started on the earlier Team price keeps that seat count, with the owner counted as a seat, while it stays active.

A critical finding is a claimed network heard as open or WEP, your claimed name on a BSSID you did not claim, a claimed BSSID on a different channel, a new SSID inside the site that is not on the claim list when that name has not already been heard on most walks at the site, or an open network that appears inside the boundary and was not a claimed radio going open when that name has not already been heard on most walks at the site. An unexpected occupant is also a critical notice on Pro: a body-motion hypothesis over the room roster, or a drone broadcast or drone radio over the building count, while the Mac is at that site. The free account still shows that notice in the app and in the stored weekly review. The Android app and the Mac app each show a notification on the device that uploaded the scan when that scan opens an evil twin. That notification is on the free account as well as the paid plans. Payment is handled by Stripe. Taxes are not collected until a tax registration exists. You can cancel in the billing portal. The plan stays off until Stripe reports an active subscription. A subscription that started on the earlier $5 price, or the earlier $49 price, keeps Pro while it stays active. The $49 price includes three viewers and no operator seats until the owner adds them.

## 3. What you may record

You may record public Wi-Fi beacons and public Bluetooth advertisements around a place you are responsible for. You may inventory addresses on a network you own, and you may save details of that device, after you turn those checks on.

You may keep a room roster for a site you are responsible for, and a record of body-motion hypotheses from channel measurements at that site. A node you assign to a room can report motion in that room, including past an interior wall. That record is a hypothesis about motion. It is not a name, a medical measurement, or a recording of traffic. You may record a drone broadcast, including the aircraft id, position, altitude, and speed when the broadcast carries them, and a drone radio heard by this Mac, only while the Mac is at a site on the account. Observer.to does not keep a log of drones heard away from the account's sites.

For the retention window, Observer.to keeps each hearing with the time and this device's position so you can replay a drive. That record is this device's path and the public advertisements heard there. It is not a profile of a person. Observer.to does not follow a hardware address from place to place, and it does not stitch rotating addresses into one person.

Country, region, locality, and postal-code search on the map uses networks your account heard anywhere Nominatim can name. An empty result means your account has no match. A United States ZIP and state still match.

## 4. Your records stay on your account

Search and questions stay inside the signed-in account. You cannot search, map, export, or ask about another account's networks, Bluetooth advertisements, device details, or local network inventory. Another account cannot do those things with your records.

Questions on the paid plan are answered from an excerpt of your own Wi-Fi places, Bluetooth places, towers, enrichment, and owned-network inventory. The model does not receive another account's rows, email, or identifier, and it does not receive a way to query the database on its own.

A site report is an export of one site on a workspace you can open. A review export is a file of one stored review. A findings archive is a zip of the finding log and every retained sweep hearing on a workspace you can open, together with the current findings, each stored review, and each site report. None of these exports is a public link. People outside the workspace cannot open them. Observer.to does not send the findings archive to the FBI, CISA, or any other agency. A destination you configure, such as Slack, Microsoft Teams, PagerDuty, or a signed webhook, receives the finding text you asked it to receive.

## 5. Prohibited use

You may not:

- Use Observer.to if you are under 18, or allow a person under 18 to use it.
- Intercept, decrypt, or record communications that are not yours. That includes other devices' DNS, protected Wi-Fi, active Bluetooth connections, and cellular calls or messages.
- Capture cellular subscriber identities such as IMSI or TMSI.
- Transmit, jam, or spoof radio signals.
- Track a person from a hardware address, or try to follow someone across places.
- Use channel measurements to watch a room, a building, or a drone at a place you are not responsible for.
- Attempt to read, infer, or extract another account's data, including through a question to the assistant.
- Probe, scan, or disrupt the service except through the features it offers to your own account.
- Use the service for stalking, harassment, fraud, or any other unlawful purpose.

Observer.to may refuse, suspend, or delete an account that breaks these terms. Deletion removes that account's stored records.

## 6. Your responsibilities

You decide when a drive runs and when an owned-network check runs. You confirm that you are allowed to collect that information where you are.

Public beacons do not prove who owns a device, which firmware is installed, or that a vulnerability applies. Enrichment is public research about a name or advertisement. It is not an instruction to attack a device. A passive scan cannot see the installed firmware. You may record a model and firmware you verified. That record replaces the "potentially applicable" line. It does not by itself clear a high-risk finding. An assignee and a due date on a disposition are a name and a date you type. They are not another login, and they do not send mail.

On a Mac, the This Mac checklist reads security settings on the Mac where the app is running. Apply secure settings changes only the listed settings on that Mac. A setting that is already stricter is left alone. macOS asks for the administrator password for the privileged settings, and Observer.to does not receive that password. The button does not turn FileVault on or off, does not change System Integrity Protection, and does not turn Wi-Fi or Bluetooth off. You can change the settings back in System Settings. The app does not promise that macOS will accept every change.

## 7. Deletion

Delete all data removes that account's scans, names, device details, and local network inventory from the device and from the server when the server can be reached. It does not delete the account itself or the record that you accepted these terms. If the server is offline, the app tells you that the server copy may remain until a later delete succeeds.

You can also delete one drive, one Wi-Fi radio, or one Bluetooth advertiser. Raw scans, site walks, owned-network inventory snapshots, and occupant alerts are kept for 90 days unless you set that window to 7 or 30 days. The finding log and stored reviews are kept for 365 days. Room rosters stay until you delete them or delete the account's data. The raw channel samples used for a body-motion hypothesis stay on the Mac and are not stored on the account.

An acceptance attempt from someone under 18 deletes the new account and its tokens. Those details are not kept.

## 8. The service can change or stop

Features can change. The assistant can be unavailable when its key is not configured. Place lookup depends on public geocoding services and can fail. Drives depend on the permissions the operating system grants.

The apps and the website are provided as available. Observer.to does not promise that records are complete, that a place lookup is accurate, or that a question is correct. You check anything important before you act on it. A security setting change can fail when macOS refuses it.

## 9. Liability

To the extent the law allows, Observer.to is not liable for indirect, incidental, special, or consequential damages, or for lost data, lost profits, or decisions you make from observations or answers. If Observer.to is liable for a claim about the service, the total liability is limited to the amount you paid for the plan in the three months before the claim, or fifty dollars if you paid nothing.

Some places do not allow these limits. In those places, the limits apply only as far as the law allows. These terms do not remove liability that the law does not let a contract remove.

## 10. Law

These terms are governed by the laws of the United States. They do not name a state court. If a dispute cannot be resolved informally, it is handled in a court that has authority over the operator and the claim. Nothing in these terms is legal advice about radio law, privacy law, or your duties at a site. You are responsible for using the product within the law that applies to you.

## 11. Contact

Questions about these terms can be sent to the address you use for sign-in email when that mailbox is monitored, or to the contact published on the Observer.to website.
