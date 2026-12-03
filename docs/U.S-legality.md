# U.S. legality of on-site camera tracking

> **Disclaimer:** This is general information, not legal advice. A qualified attorney should review the product before it ships. The finding below applies to the design in this note.

Observer records silent video only after the account accepts the current terms and the site owner confirms a posted recording notice. [legal/terms.md](legal/terms.md) keeps searches inside one account, refuses intercepted communications, and refuses following a person from a hardware address across places. The terms and the privacy policy state these rules in the same words the product implements.

## The product this finding covers

- Silent video only. The product never records audio, even when the camera hardware has a microphone.
- Silent video stays with the client. It is stored on that client's device or on that client's own account. No other customer account can see it. Observer's own access is limited to the aim audit.
- People may be tracked across cameras that belong to one site owner, on that site. Tracks stay on that account.
- License plates may be detected on that site and stored on that client's account. Plate reads stay on that account.
- There is no mechanism to track a person, a vehicle, or any other object after it leaves the site. Data from one site is never combined with data from another site.
- Radios are passive. Observer does not probe devices. It does not transmit probes, join networks, open connections, or capture payload. A hardware address heard at a site stays on that account. Addresses are not aggregated across sites or accounts.
- Observer does not sell personal information to data brokers.
- A homeowner or other site owner must post a "recording in progress" sign before the site's cameras are used.
- Before cameras are used, the customer agrees in the terms that they will not stalk any person off the site, including another Observer user.
- Observer may audit a camera's aim to see whether it points into a sensitive area. Sensitive areas are bedrooms, bathrooms, changing areas, and enclosed private areas of someone else's property.
- Observer may ban an account when it suspects stalking. It discloses account records to law enforcement only when served with a warrant.

## Short answer

This design is a lawful home and site security system under US law, with a short list of state duties on plate text and on any face-geometry template.

Silent video of the site, with people followed from one of the site owner's cameras to another, stored only on that client's account, is generally lawful. The sign gives notice. The absence of audio takes the recording outside federal and state wiretap rules for oral conversations. Stopping the track at the site boundary, and refusing to combine sites, takes the feature outside the stalking pattern of following a person from place to place. The customer agrees to that limit in the terms. Observer may inspect camera aim for sensitive areas and may ban an account when it suspects stalking. It discloses records to law enforcement only with a warrant.

Plate text stored on that same account is lawful in most states if the retention clock, the California operator policy, and the Maine and New Hampshire prohibitions are honored. Looking up the registered owner is out.

Passive beacon and advertisement addresses stored on that account are lawful. They are not the FTC's Nomi case. Nomi tracked shoppers' phone MAC addresses across retail stores and told people they could opt out when the opt-out did not work in the stores. Observer does not probe devices, does not build a multi-site MAC index, and does not sell addresses. The privacy policy has to say that the account stores the addresses heard at that site. A policy that denied collection while the account kept them would be a deception problem of a different kind.

## 1. Silent video stays on the client's account

A person may generally record what is openly visible from their own property or from a public place. There is no single federal statute that bans a home security camera. Federal video voyeurism, 18 U.S.C. § 1801, covers images of a private area of the body when the person expects privacy. Pointing a camera into a bedroom, a bathroom, or a neighbor's enclosed backyard can support an intrusion claim, as in Nichols v. Calhoun (North Carolina, 2025) and Jackman v. Cebrink-Swartz (Florida).

The product records no audio. The federal Wiretap Act, 18 U.S.C. § 2511, and the all-party-consent states (including California, Florida, Illinois, Maryland, Massachusetts, New Hampshire, Pennsylvania, and Washington) regulate interception of oral conversations. A camera that cannot record sound does not intercept a conversation. The software path drops audio even if the hardware microphone is present.

The video file and its events remain with the client: on the device, or on that client's account. Another Observer account cannot open them. That confinement is what keeps shared-footage voyeurism and nonconsensual-image exposure off the product. The privacy policy says the video is stored for that client. That sentence matches the product.

The account holder, whether a homeowner or another site owner, posts a "recording in progress" sign before cameras are used. The product requires that confirmation. For silent video of a plain-view area, most states do not make a sign a condition of recording. The sign is still the notice visitors, tenants, and guests actually see, and commercial face-recognition rules in Connecticut and New York City require posted notice when those features are in use. The product requires the sign for every site.

## 2. People across the site owner's cameras

Tracking a person from one camera to another is lawful when all of the cameras belong to the same site owner, the track stays on that site, and the record stays on that account. A person walking from the driveway camera to the side-door camera is one visit on property the account holder controls. There is no feature that continues the track down the street, onto another customer's site, or into a neighborhood index.

That on-site track is a video correlation. It is lawful silent video, plus the sign. It does not require a face-geometry template. Illinois BIPA, 740 ILCS 14/15, applies when a private entity stores a scan of face geometry. A photograph is excluded. A face template measured from the video is covered, and BIPA has no household exemption. Texas CUBI, Business and Commerce Code § 503.001, requires notice and consent before a commercial face-geometry capture. The on-site track the product is allowed to keep is the camera-to-camera path of a person on that site. A database of stranger faceprints is a separate feature and stays off unless each person has given the consent that statute requires. Household members can enroll themselves.

Connecticut Public Act 26-64, effective October 1, 2026, adds a further rule if face recognition is later turned on for security: match only against a database that controller alone maintains, and post entrance signage with a link to the policy. Portland's ban covers places of public accommodation and excludes a private residence. The required "recording in progress" sign covers the video notice. It does not replace a BIPA written release for a face template.

Using the on-site cameras to harass a specific person the account holder has no security interest in remains stalking under state law. The product's boundary is the site. Section 7 is the contract and enforcement rule for that boundary.

## 3. License plates stored on the client's account

Plate detection on the site, uploaded and stored on that client's account, is part of the product. The plate text is not copied to another site, not sold, and not used to query a motor-vehicle record. The Driver's Privacy Protection Act, 18 U.S.C. § 2721, prohibits using a plate to obtain the owner's name and address for home security. The product does not offer that lookup. A plate track ends at the site boundary, the same way a person track does.

Storing the characters in a searchable account record is an automated license plate reader under California Civil Code § 1798.90.5. Per-account storage does not remove that definition. Observer, as the host of that store, publishes the usage and privacy policy, keeps security safeguards, and logs access, as §§ 1798.90.51 and 1798.90.52 require. Section 1798.90.54 gives a harmed person liquidated damages of at least $2,500. Mata v. Digital Recognition Network (California Court of Appeal, 2026) requires actual harm.

Some states prohibit this store even when it is private and account-bound:

- Maine 29-A MRSA § 2117-A prohibits a private person from using an ALPR system. A violation is a Class E crime. Plate detection stays off for Maine sites.
- New Hampshire RSA 261:75-b restricts number-plate scanning devices to law enforcement. Plate detection stays off for New Hampshire sites.
- Arkansas allows a private landowner to monitor access to private property and requires deletion within 60 days.
- Iowa Code § 321P.4 requires deletion of plate images within 30 days. A violation is a simple misdemeanor.
- Connecticut's 2026 ALPR statute limits private vendors to listed purposes. Counsel maps driveway and site access control onto that list before plate text is stored for a Connecticut site.

A 2025 survey counted about 18 ALPR states, with retention from 3 minutes in New Hampshire to 5 years in Alabama. NCSL's September 2026 survey counts at least 28 states. The product ships a retention schedule that meets the shortest applicable limit for the site's state, and it omits plate text where the state reserves the tool for government.

California Penal Code § 637.7 is the attached-tracker crime. A camera that reads a plate on the site is outside that statute.

## 4. MAC addresses

Observer does not probe devices. It does not send probe requests, does not associate to a network, does not pair, does not read an active Bluetooth link, and does not capture Wi-Fi payload or data frames. [spec.md](spec.md) sections M3 and M4 already set that boundary. What it hears are public beacons and public Bluetooth advertisements, which are broadcasts.

A hardware address from that passive hearing is stored on the client's account for that site, or on the device. The same address is not written into a second site, a company-wide index, or another customer's account. It is not sold. It is not used to follow a person, a phone, or a car after they leave the site. [spec.md](spec.md) section M22 may collapse a short gap while the observer is still, so one radio is not ranged twice during that visit. That group is not an identity carried to another day or another site.

The legal character of the MAC record:

- Joffe v. Google, 746 F.3d 920 (9th Cir. 2013), held that capturing unencrypted Wi-Fi payload violates the Wiretap Act, 18 U.S.C. §§ 2510(16) and 2511(2)(g)(i). Payload is the prohibited layer. The product does not collect it.
- 18 U.S.C. § 3121 is an unsettled theory for a private log of other people's addressing information. The product stays off the facts that make the theory strongest: it does not probe client devices, does not record probe-request histories, and does not follow an address from site to site.
- In re Nomi Technologies, FTC File No. 132-3251 (2015), was a deception case. Nomi collected phone MAC addresses to track shoppers across retail locations and represented that consumers could opt out, when the opt-out did not apply in the stores where the tracking happened. Observer's design has neither half of that pattern. There is no multi-site MAC aggregation, and the privacy policy will describe the collection that actually happens: passive addresses, stored on that account, for that site, not sold. The FTC problem would return only if the policy denied the collection or described an opt-out the product did not honor.

A linkable MAC address is still personal information under the state privacy laws in section 5 when it is stored on the account. Account-bound storage, a matching disclosure, and a deletion path are how those laws are met. Signals still pass through walls. The record stays a radio heard at the site. It is not a report of who is home next door, and it is not attached to a person track that leaves the site.

## 5. Household exemption, landlords, and the required sign

A resident's own safety use can fall outside the comprehensive state privacy laws. Connecticut's Data Privacy Act, including Public Act 26-64, does not apply to processing in a purely personal or household activity, Conn. Gen. Stat. § 42-524(e)(2). Virginia, Colorado, and Texas Bus. & Com. Code § 541.004 use the same exemption. California's CCPA applies to a for-profit business that meets an inflation-adjusted revenue threshold above the statutory $25 million, that buys, sells, or shares personal information of 100,000 or more consumers or households, or that derives 50 percent or more of revenue from selling or sharing it. A typical resident is outside that definition.

Landlords, short-term rental hosts, and other businesses do not get the household exemption. Once they meet a threshold they owe notice, a deletion path, and consent before sensitive biometrics. The required recording sign is the notice the product enforces for every site, including homes. BIPA, CUBI, the California plate-operator duties, and the Maine and New Hampshire plate bans apply even when the account holder is under a privacy-statute threshold. Plate detection follows section 3 for every site, household or commercial.

Observer does not sell personal information to data brokers. That keeps the plate, video, and radio records out of a sale under the CCPA and out of Connecticut's data-broker registration, which applies to a business that sells or licenses brokered personal data (Public Act 26-64, registration required before that sale after January 1, 2027).

## 6. The account store, and what is not aggregated

Uploading silent video and plate text to the client's own account is the product. The account is partitioned. Observer does not combine those records with another site or another account, does not train on them across customers, and does not sell them. Under that limit Observer processes the account for the client. A processor that later decided to pool sites, or to sell the file, would become a controller for that new use under the Connecticut Data Privacy Act and would lose California service-provider status.

Hosting a searchable plate store still carries the California operator duties in section 3, because the statute follows the system that converts plates into computer-readable data. Hosting does not, by itself, recreate the Nomi pattern. Nomi required cross-location aggregation and a false opt-out. This store is one account, one site, disclosed as account storage.

There is no off-site track of a person or an object. There is no multi-site combination. There is no standing feed of camera archives to other customers or to police. Company access written into the terms is the camera-aim audit. A disclosure to law enforcement happens only when that agency presents a warrant, as section 7 describes.

## 7. Aim audit, the no-stalking agreement, and law enforcement

The customer accepts this before cameras run. The acceptance is a required term, not a separate optional box buried in a policy:

- The customer will not use Observer to stalk any person off the site. That promise covers other Observer users and every other person.
- Observer may audit whether a camera points into a sensitive area.
- Observer may ban the account if it suspects stalking.
- Observer cooperates with law enforcement only when that agency has a warrant. A subpoena, a preservation letter, or a request from an officer is not enough to disclose video, plate text, radio records, or other account contents.

The audit is a look at aim. Staff may open the field of view long enough to decide whether the camera covers a bedroom, a bathroom, a changing area, or an enclosed private area of someone else's property. Each audit is limited to that purpose, limited to people assigned the job, and written to an access log with the person, the time, and the site. The audit is not a tool for browsing a customer's archive, and it is not a way to combine sites or follow someone past the boundary. If the aim is unlawful, Observer can require the camera to be moved and can turn the camera off until it is moved.

The ban is a contract remedy. Observer can suspend or close the account, and it can keep an internal record of why. It does not send that record, the video, or the plate store to police as part of the ban.

Disclosure to law enforcement is warrant-only. Video and other stored content of the account are the class of records for which 18 U.S.C. § 2703 requires a warrant. The product rule is stricter than the rest of that section and stricter than the voluntary-disclosure paths in § 2702: Observer does not disclose account records to a governmental entity under a subpoena, under customer-consent language, or under a voluntary emergency request. Staff confirm that the paper is a warrant, that it covers the account and the categories named in it, and that they produce only what it describes. Plate reads included in a warrant response still follow the California ALPR sharing limits and any tighter rule of the site's state. Observer does not publish an accusation that a named customer is a stalker.

A preservation demand under 18 U.S.C. § 2703(f) asks the company to hold data so it is not deleted. Honoring that hold is not disclosure. The data stays on the account, is not sent to the agency, and is released to the agency only if a warrant later requires it. When the warrant matter is closed, the hold ends and the ordinary retention schedule applies.

## Bottom line

- Silent video, with people tracked across the site owner's cameras, stored on that client's account, is generally lawful. Audio is never recorded. A recording-in-progress sign is required.
- Plate text may be detected and stored on that same account. It stays off in Maine and New Hampshire, follows each state's retention limit, and never becomes a registered-owner lookup.
- MAC addresses are passive beacon and advertisement addresses stored on that account. The product does not probe devices and does not aggregate addresses across sites. That is not the Nomi practice. The privacy policy describes this collection in those words.
- Nothing follows a person or an object off the site. Sites are never combined. Personal information is not sold to data brokers.
- Customers agree they will not stalk any person off the site, including other users. Observer may audit camera aim and may ban for suspected stalking. It discloses records to law enforcement only with a warrant.

## Product guardrails

1. Never record audio. Ignore a hardware microphone. Ship no audio toggle.
2. Store silent video, person tracks, and plate reads on the client's device or on that client's account. No other customer account can read them. Company access is limited to the aim audit.
3. Track people only across cameras of one site owner, on that site. End the track at the site boundary. Store no stranger face-geometry template unless that person has given the written consent BIPA and CUBI require.
4. Detect plates on the site and store the text on that client's account. Disable plate text in Maine and New Hampshire. Apply the state's retention limit. Publish the California ALPR policy before any California account stores plate text. Do not look up a registered owner.
5. Hear public beacons and Bluetooth advertisements only. Do not probe, join, pair, or capture payload. Keep each address on that account for that site. Do not aggregate MAC addresses across sites, accounts, or days into a person file.
6. Require the account holder to confirm a posted "recording in progress" sign before the site's cameras run. Homeowners and other site owners follow the same rule.
7. Do not sell or license personal information to data brokers. Do not combine sites. Say all of the above in the privacy policy in the words the product implements.
8. Require an express terms acceptance that the customer will not stalk any person off the site, including another Observer user. Cameras stay off until that acceptance is on the account.
9. Audit camera aim for sensitive areas. Log who looked, when, and which site. Use the view for that decision only. Require a bad aim to be corrected, and disable the camera until it is.
10. Ban an account on reasonable suspicion of stalking, and keep that decision inside the company. Disclose account records to law enforcement only when served with a warrant. Produce only the accounts and categories the warrant names. A subpoena or an informal request does not qualify. A preservation hold under 18 U.S.C. § 2703(f) keeps the data from deletion and does not send it to the agency.

*Prepared as general information for internal discussion. This is not a substitute for qualified legal counsel.*
