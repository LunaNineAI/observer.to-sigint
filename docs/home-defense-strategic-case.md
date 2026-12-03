# Only the Paranoid Survive, applied to a home that can close its own holes

Working name for the offer: **Observer Defense**.

This memo summarizes Andrew S. Grove's *Only the Paranoid Survive*, states the cryptographic facts the way the public record states them, and uses both to make the case for an AI home-defense system. The system combines cameras, a place-scoped observer, and an automated purple team that works only on devices the account owns. It then maps the business: three ideal customer profiles, and Alex Hormozi's value equation applied to each.

Observer.to already records wireless presence around a place the account is responsible for, lists hosts on a network the account owns, keeps a local security checklist on the Mac, and sends a weekly purple-team note on the paid plan. This memo is the case for the next product. It describes an offer. It does not describe the current build as if that offer already shipped.

---

## 1. The book, in the form you can use

**Book.** Andrew S. Grove, *Only the Paranoid Survive: How to Exploit the Crisis Points That Challenge Every Company and Career* (Currency Doubleday, 1996). The subtitle in this request ("How to Identify and Exploit the Crisis Points that Challenge") is the same book.

Grove wrote it as chief executive of Intel, after Intel had walked away from the memory-chip business that created the company and bet the firm on microprocessors. Japanese producers had changed the terms of the memory business so far that Intel's old excellence stopped being a defense. The book is his method for noticing that kind of moment while there is still time to move people and money.

### Strategic inflection point

A strategic inflection point is a change of about ten times in one of the forces that shape the business. After it, the old way of operating still looks familiar and stops working. Grove is explicit that the change is easy to underestimate while it is happening, because revenue from the old business is still coming in.

### The forces that can move by 10x

Grove expands the usual competitive picture to six forces. A tenfold shift in any one of them can be the inflection:

1. Existing competitors, and how hard they are willing to fight.
2. Suppliers, and how much of the product they control.
3. Customers, and how easily they can take their business elsewhere.
4. Potential competitors, including people who are not in the market yet.
5. Substitution: another way to get the same job done.
6. Complementors: the other products the customer needs in order for yours to matter.

Technology and regulation show up as the thing that moves one of those forces. They are the cause. The force is what hits the business.

### Signal, noise, and the people who see it first

The early evidence is weak, local, and usually unwelcome. Grove's name for the people who bring it is Cassandras: sales, support, and the engineers closest to the work. Senior leadership hears the old business, because the old business is what the reports measure. Strategic dissonance is the gap that opens when the company's actions have already started to change and its stated strategy has not. That gap is a sign you are inside the inflection and have not said so.

His test, paraphrased from the memory-chip decision: if the board removed us tomorrow and hired a new chief executive, what would that person do? Then do that, while the choice is still yours.

### Let chaos reign, then rein it in

Grove splits the response into two phases.

**Let chaos reign.** While the force is still ambiguous, widen the argument. The people at the edge have data the center does not. Experiment. Argue. Do not demand a single story too early, or you will bless the old map because it is the only complete one in the room.

**Rein chaos in.** Once the direction is clear enough to bet the company's time, stop debating it. Move resources. Say the new sentence in public. Measure the new thing. A partial commitment is how companies die in the valley: the old product keeps its budget, the new one gets a pilot, and the inflection does not care.

### The valley

Between the old business and the new one there is a stretch where results look worse. The old line is declining. The new line is not yet paying. Morale drops. The stars of the previous era are often the last to grant the change, because their identity is the old skill. Grove's counsel is to cross anyway, on purpose, and to expect the crossing to feel like a mistake until the new measurement starts to work.

### What "paranoid" means in the book

Paranoia, in Grove's sense, is a discipline of attention. It is the habit of asking which force just changed by ten times, and of believing the answer when it comes from the edge of the company. It is a management practice. Fear that does not move resources is only anxiety.

### The sentence the book leaves you with

A crisis point is a gift if you are early and a sentence of decline if you wait for the financials to confirm it. The financials confirm it last.

---

## 2. The force that changed, stated as the record states it

The premise to apply is specific: the NSA has told the operators of national security systems to leave quantum-vulnerable public-key cryptography, and a great deal of encrypted material is already in other people's hands.

The second half of that premise needs a sharper statement before it can carry a company. **Copies of encrypted data are being stolen now. Decryption of those copies, for data protected by quantum-vulnerable key establishment, is the later event the standards are racing.** Those are two different facts. Treating them as one fact produces a pitch a serious buyer can dismiss. Splitting them produces the inflection.

### What has actually been published

- **NIST, August 2024.** The first post-quantum standards are final: FIPS 203 (ML-KEM, key establishment), FIPS 204 (ML-DSA, signatures), and FIPS 205 (SLH-DSA, signatures). NIST's position is that organizations should start migrating now. Under the transition described in NIST IR 8547, quantum-vulnerable algorithms are on a path to deprecation and removal from NIST standards by 2035, with higher-risk systems moving earlier.
- **NSA CNSA 2.0, announced in 2022.** The Commercial National Security Algorithm Suite 2.0 is the NSA's list for protecting national security systems. It selects ML-KEM-1024 for key establishment, ML-DSA-87 for general signatures, stateful hash-based signatures for software and firmware signing, AES-256 for symmetric encryption, and SHA-384 or SHA-512 for hashing. RSA, finite-field Diffie-Hellman, and elliptic-curve key exchange and signatures are the algorithms the suite leaves behind.
- **NSA, 1 October 2026.** NSA announced further measures under Committee on National Security Systems Policy 15, tied to Executive Order 14412. Starting in 2027, new commercial national security systems must be capable of supporting quantum-resistant algorithms. Legacy systems that cannot support them are to be phased out by 2030.

AES-256 stays. The break the suite is built for is key establishment and signatures. A recording of traffic that used RSA or elliptic-curve key exchange is a recording of the key, waiting on a later cryptanalytic event. A disk encrypted with a long random AES-256 key, where that key was never wrapped in a quantum-vulnerable exchange, is a different problem.

### Harvest now, decrypt later

The name for the operational threat is harvest now, decrypt later.

Ordinary breaches, cloud-account takeovers, and bulk collection already produce copies of ciphertext: camera archives, backups, mail, password-manager exports, video from a house. The copy is the present-tense loss. Opening a copy whose session keys were established with a quantum-vulnerable algorithm is the future-tense loss. Data whose secrecy has to outlast the migration window is already exposed by the copy. That set includes identity documents, medical and legal records, children's data, credentials, and a home's video, which is a map of who lives there and when the house is empty.

Two present-tense losses sit beside the future one, and a home product that talks only about quantum computers will miss them:

- The device itself is stolen, or the cloud account that holds the archive is taken. Encryption that ended at the vendor's server does not survive that.
- The camera, the router, the lock, and the NAS are unpatched, defaulted, or joined to a lookalike network. The household's secrets leave through a hole that does not need a quantum computer.

The inflection is the arrival of a public clock. A national-security customer has been given dates: 2027 for the new, 2030 for the incapable legacy, 2035 for the broader NIST removal. Consumer cameras, phones, and routers are on no such clock, and they hold data with the same secrecy lifetime. That gap is the market.

### Grove's six forces, scored against this fact

| Force | What changed by enough to matter |
| --- | --- |
| Competitors | Camera and alarm brands still sell pixels, storage, and a call center. Their reports measure subscribers and video retained. A buyer who has read the NSA dates is no longer buying the same product. |
| Suppliers | Cryptography was a supplier the product could ignore. It is now a dated component. A camera stack that can only speak RSA or elliptic-curve key exchange is a supplier you do not control, with an expiry the government has published. |
| Customers | The customer who used to ask "can I see the door" can now ask "who else will be able to see the last ten years of the door." The question moved from the feed to the archive. |
| Potential competitors | Automated find-and-fix was a laboratory capability. DARPA has now scored it in public, twice, and called the second result an inflection point. A small company can aim at the same loop. So can every incumbent's supplier. |
| Substitution | The substitute for "a camera that records" is "a place that can show it is still intact and can close a hole the same day." Video is one input to that job. It is no longer the job. |
| Complementors | The phone, the cloud archive, the TLS library, and the router make the camera useful. When those complementors become the copy machine for harvest-now-decrypt-later, the camera business inherits their liability. |

The tenfold change is this: the cost of *keeping a copy* of an encrypted life fell to nothing years ago, and the institutions that protect secrets have now put a date on *reading* the class of copies that used quantum-vulnerable key establishment. A home-security company that keeps optimizing the recording is Intel still optimizing the memory chip.

### Strategic dissonance, visible from here

The stated strategy of the consumer category is protection. The actions are retention: more cameras, more months of video in a vendor cloud, more alerts. Those actions create the archive that makes a stolen copy valuable. The dissonance is already in the market. The companies have not changed the sentence they say about themselves.

The Cassandra in this category is whoever is close to the installed base: the person who sees the camera firmware date, the router that has not been touched since it was mounted, the open network at the rental, the archive that has been replicating to a cloud account for years. They are easy to ignore because the subscription revenue is still smooth.

### The new-chief-executive test

If the board replaced the leadership of a camera company tomorrow, the new chief executive would stop reporting cameras installed as the measure of progress. The new measures would be:

- Hours from a confirmed exposure on an enrolled device to a recorded closure.
- The share of long-lived secrets in the home still wrapped in quantum-vulnerable key establishment.
- Whether the household can hand a one-page record to a spouse, an insurer, or a partner and have it be true.

That is the product this memo argues for. Building it beside the old camera business, with the old budget left intact, is the valley Grove describes. The commitment is to move the company's time onto closure.

---

## 3. The case for the system

### The job to be done

A home is a place with people in it, a set of machines the household owns, and a record of both. The job is:

1. Know which machines are in the place, and which of them the account is willing to stand behind.
2. Notice when the place changes: a new radio, a camera that moves, a host that appears, a person-shaped change in the room.
3. On machines the account owns and has enrolled, find the exposure while it is still a configuration, a known weakness, or a cryptographic choice with a published expiry.
4. Close it the same day, by a tested change, a vendor update, or a compensating control.
5. Leave a record a non-specialist can read.

Cameras do step 2 for the physical room. They do not do steps 3 through 5. An antivirus app does a piece of step 3 for one laptop. An alarm company does a phone call. None of them take responsibility for the place as a system whose secrets have a longer life than its firmware.

### The shape of the system

Four layers, one place, one account.

**Sense.** Cameras and the observer that already exists. The observer records public wireless beacons and the scanner's own position around a place the account is responsible for. It lists hosts on a network the account owns. It does not join other people's networks, capture their traffic, or read subscriber identity. Cameras add the room: who approached, which door, which camera went blind. The two sensors answer different questions. The radio picture answers "what is here." The camera answers "what did a body do."

**Decide.** A model whose only authorized corpus is this account's place. It correlates a new radio, a camera event, a host that was not enrolled, and a device whose cryptography or patch level has fallen behind the published clock. The output is a finding with a proposed closure, written so a person can accept or refuse it. Questions stay inside the account's own records.

**Test, on devices the account owns.** This is the purple-team layer. Purple teaming means the same group uses an attacker's knowledge and a defender's responsibility on systems the owner has authorized. In this product the targets are enrolled devices at a place the account is responsible for. The work is to learn whether an exposure is real on that device, and to prove that the proposed closure removes it. The valuable output is the proof, tied to the device the customer owns.

**Close.** A closure is one of three actions:

- A change to software the customer controls, applied after it has been tested against the exposure.
- A vendor update the customer approves, when the manufacturer is the only party who can sign the firmware.
- A compensating control when neither change is available: isolate the device, turn off the exposed service, rotate the credential, or replace the device. The exposure ends even though the firmware image did not change.

"Real time" in this offer means same day, with a recorded before and after. It means the household does not wait for a quarterly firmware cycle or a truck roll to stop being exposed.

### What DARPA has already demonstrated

The claim that a machine can find a flaw and produce a fix is a sourced public result. Two programs matter. Both are defense programs: the scored output is a patch, and the real-world flaws they found were sent to the maintainers.

**DARPA Cyber Grand Challenge, 2016.** The first contest in which automated cyber reasoning systems, with no human in the loop during the final, found software flaws and generated defenses. ForAllSecure's Mayhem won. The point to take from it is historical: the loop is older than the current generation of models.

**DARPA AI Cyber Challenge (AIxCC), finals scored in August 2025,** run with ARPA-H. DARPA's own headline called the result a pivotal inflection point for cyber defense. In the scored final:

- Team Atlanta placed first. Trail of Bits placed second. Theori placed third.
- Systems found 54 of 63 synthetic vulnerabilities and patched 43 of them.
- They also found 18 real vulnerabilities, which were disclosed to the open-source maintainers, and produced 11 patches for those.
- Patches were submitted in about 45 minutes on average.
- The reported cost was about $152 per competition task.
- The systems worked across a corpus on the order of 54 million lines of code.
- From the 2024 semifinals to the 2025 final, identification of the synthetic flaws rose from 37 percent to 86 percent, and the share of identified flaws that were patched rose from 25 percent to 68 percent.

Grove would mark the date. A capability that used to live in a handful of research groups now has a public price, a public clock, and a government sponsor describing it as an inflection. That is a tenfold move in the "potential competitor" and "substitution" forces at once. The substitute for a week of a specialist's time, on software that can be tested, is an automated loop measured in tens of minutes.

### The limit that keeps the promise true

AIxCC ran on software with source, a harness, and a scoring environment that could tell a bad patch from a good one. A camera in a hallway often has none of those. The boot chain is signed. The manufacturer is the only party who can ship firmware. Promising to rewrite that image in the home would be a false sentence, and a false sentence is fatal in a trust product.

The honest inheritance from DARPA is the loop: find the exposure, prove it, produce a fix, score the fix. The last step, in a house, is the three-way closure above. Where the software is the customer's to change, generate and test the change. Where the vendor owns the signature, bring their update. Where neither is possible, remove the exposure by isolation, credential rotation, or replacement. The customer is buying a closed exposure by the end of the day. They are buying a rewritten binary when the device allows one.

That distinction is also the moat. A lab that can patch a contest binary has not built a place, a set of enrolled devices, a camera, a non-specialist record, and a rule for what may change without a person. The home is the product boundary.

### Operating rules

These are the rules that make the offer sellable to a household and compatible with the product that already exists.

- The system acts only on devices the account has enrolled, at a place the account is responsible for.
- Detection and a proposed closure can run without waiting. Applying a change that can take a lock, a camera, an alarm, or access to the house offline waits for the account holder.
- A generated change is tested against the exposure before it is applied. A change that fails the test is not applied.
- The system is itself an enrolled device. It lives under the same standard it imposes.
- Secrets that the current product already keeps on the machine, such as the local host checklist, stay on the machine.
- The weekly record is the product the buyer keeps. The live feed is a sensor.

### Why this is the paranoid move, in Grove's sense

The comfortable product for the next three years is a better camera app. Revenue will look fine. The force has already moved: the copy is cheap, the decryption clock is published, and the find-and-fix loop has a public price. A company that waits for consumer brands to finish a post-quantum migration will discover that the archive was the business, and the archive is the liability.

Letting chaos reign, for this company, means staying honest about which device classes can take a generated change and which can only be isolated. That argument should be had in the open, against real devices.

Reining chaos in means one sentence, said in public and measured: **on the devices you enroll, a critical exposure is closed the same day, and you get the record.**

---

## 4. The business case

### The offer, in one paragraph

Observer Defense watches a place the account is responsible for and the devices the account enrolls there. Cameras and the existing observer supply the picture of the place. An automated purple team proves exposures on those enrolled devices and closes them the same day, by a tested change, a vendor update, or a compensating control. Once a week, and immediately when something critical is still open, the account holder receives a one-page record a spouse, an insurer, or a partner can read. The record includes a cryptographic inventory: which long-lived secrets are still wrapped in quantum-vulnerable key establishment, and which have been moved.

### Who it replaces

The buyer today assembles three partial products:

- A camera subscription, which stores video and sends motion alerts.
- A monitored alarm, which dispatches a person after a sensor trips.
- A specialist, hired after something goes wrong, who writes a report and leaves.

The offer replaces the assembly with one obligation: the place stays explainable, and an enrolled device does not stay exposed overnight. The camera company keeps the buyer's video. The alarm company keeps the buyer's event. The specialist keeps the buyer's attention for a week. This offer keeps the closure.

### Why the timing holds

The 2027 and 2030 national-security dates, and the 2035 NIST horizon, create a conversation a household can understand without a mathematics lecture. "There is a published date after which today's key exchange is the wrong wrapping for a secret you still need. Your camera archive, your backups, and your passwords are in that set. We inventory the wrapping and we close the holes that let a copy walk out in the meantime." That sentence could not have been said this cleanly before the standards were final and the NSA dates were restated.

The AIxCC cost figure matters for the margin. A loop that, in a scored environment, ran near $152 a task and about 45 minutes to a patch is the reason a subscription can contain real testing. The home version will cost more than a contest task, because the devices are hostile to automation and a person still confirms the dangerous closures. It will cost less than a retained specialist. The business lives in that gap.

### Planning prices

These are planning assumptions for the offer, so the value equation has a number to push against. They are targets for a test, and they should move when the first ten buyers say where the pain starts.

| Plan | Price to test | What the price buys |
| --- | --- | --- |
| House | $249 per month | One home, enrolled devices, cameras brought into the place record, same-day closure, weekly one-page record, cryptographic inventory |
| Practice | $499 per month | The house plan, plus an evidence pack sized for an insurer, a client, or a partner, and a named person to call |
| Sites | $149 per month per additional site | The same posture repeated at a rental, a shop, a parent’s residence, or a second home |

The monitored-alarm contract the buyer already understands is a small monthly bill in exchange for a call. A retained security engineer is a large monthly bill in exchange for a person. The open band between them is where this price sits. The House plan should be obviously more than a doorbell subscription and obviously less than an employee.

### The guarantee

If a critical exposure on an enrolled device is still open twenty-four hours later, with no tested closure and no written compensating control, that month is free. The guarantee is on the closure, which is the thing the company controls. It is silent on burglary, on a vendor who never ships an update, and on a device the account refused to enroll. Those exclusions keep the guarantee honest. An honest guarantee raises perceived likelihood. A guarantee that promises to prevent crime destroys it, because the buyer knows it is theater.

### What has to be true for the business to work

- The buyer can point at a place and at a list of devices and say "these are mine." Enrollment is the consent and the boundary.
- Enough of the exposure in a real house is closable by update, configuration, isolation, or credential rotation. Generated patches are the sharp case, reserved for software the customer controls. The common case has to be valuable on its own, or the business depends on a camera vendor's signature.
- The weekly record is short enough that a non-specialist reads it. A record that requires a specialist recreates the job the offer just replaced.
- Same-day closure is operationally real at the test price. If the median closure takes a week, the price is a report subscription and the guarantee will bankrupt it.
- The company tells the quantum story as a clock and an inventory. Over-claiming that archives have already been decrypted will cost the trust the rest of the offer needs.

### The valley, for this specific company

The first months will look worse than a camera app. The system will surface exposures the camera app hides: old firmware, a quantum-vulnerable wrapping, a host nobody enrolled, a camera that went blind. Some buyers wanted comfort and will leave. The buyers who stay are the ones who wanted the record to be true.

Grove's warning applies to the build order. A partial commitment is a camera feature with a "security" tab. The resource that has to move is senior time, onto hours-to-closure and the cryptographic inventory. Those two numbers are the new memory-to-microprocessor decision, scaled to this company. Everything else is the old chip line.

---

## 5. Three ideal customer profiles

Three buyers. Each one already pays for a piece of this job, hates the assembly, and can say yes without a committee. A fourth kind of buyer, the security integrator who resells to these three, is a channel. The channel is how the offer spreads. The profiles below are who pays.

### ICP 1. The principal

**Who.** A founder, an executive, or a family-office principal. The house is also a workplace. A spouse and children live with the machines that touch the work. There is often a second residence.

**What they already buy.** A good camera system, a monitored alarm, an IT person who "sets up the house," and, after a scare, a one-time security consultant.

**The moment they look.** A peer was extorted. Counsel asked where the board materials live. A camera vendor disclosed a breach. The family office sent a questionnaire that nobody in the house could answer.

**The sentence they want to be able to say.** "I can show my family, and the people who trust me with their money, that this house is the house I think it is, and that a new hole does not sit open."

**What they will not do.** Read a vulnerability feed. Become the household's security engineer. Tolerate a system that locks the family out of the house in order to look rigorous.

**How they buy.** Personal decision, often the same week as the scare. Referral from counsel, a wealth manager, or another principal. Price is judged against the consultant's invoice and against the cost of one real incident, which for this person includes reputation.

**Where the offer fits.** The House plan, with the second residence on the Sites plan. The named-person option from the Practice plan is an easy add, because this buyer already pays for access to a person.

### ICP 2. The duty-bound practice

**Who.** A solo or small practice with a confidentiality duty: a physician, an attorney, an accountant, a therapist. Records live on a laptop, a small server or NAS, and a mailbox. A camera in the office also sees a door, a street, or a waiting room. The practice is often inside a home.

**What they already buy.** A camera, a backup product, a compliance checkbox from an insurer, and a local IT generalist. They have usually been told they are "too small to be a target," and they have usually been told that by a vendor.

**The moment they look.** The cyber insurer's renewal questionnaire. A near-miss with a mailbox or a NAS. A client, or a patient's family, asks a question they cannot answer. A new associate joins and brings a laptop the practice did not choose.

**The sentence they want to be able to say.** "Here is the record. These are the machines the practice is responsible for. Here is what was found. Here is what was closed. Here is what we still have to move off the old cryptography."

**What they will not do.** Operate a security operations center. Explain a raw alert log to an insurer. Accept a tool that creates a second copy of client records in a vendor cloud in the name of protecting them.

**How they buy.** As a practice expense, with the insurer's renewal as the deadline. They need the evidence pack more than they need a new camera. The Practice plan is built for this buyer. The decision-maker is the principal of the practice, often the same person who sees the clients.

**Where the offer fits.** The cryptographic inventory and the weekly record are the product. Video is supporting evidence for the physical room. A copy of client material leaving the practice is the outcome they are paying to prevent, so the offer's own handling of records has to be narrower than the tools they already regret buying.

### ICP 3. The multi-site operator

**Who.** A person responsible for two to about twenty places: short-term rentals, a shop plus a home, a parent's residence plus their own, a small property portfolio. Each place has cameras and a router from whoever installed them. No one owns the patching. Several places are empty for days at a time, which makes the video archive a timetable of vacancy.

**What they already buy.** Three camera apps, a lock app, a network from the installer, and a handyman when something is visibly broken. They pay for devices. They do not pay for a posture.

**The moment they look.** An insurer asks about the cameras. A guest incident. A camera that showed "offline" for months and was open the whole time. A new property has to be ready before a date, and the installer is booked out.

**The sentence they want to be able to say.** "Every site I am responsible for is on the same record, and a change at one of them does not wait for a truck."

**What they will not do.** Learn each vendor's console. Drive to a property to confirm a setting. Hire a security person per site. The economics break immediately if the offer requires that.

**How they buy.** The first site is a trial, usually the home or the highest-revenue property. The second site is the business. They buy the Sites plan on a card they already use for the properties. They expand when the record for site one is obviously the thing they wish site two had.

**Where the offer fits.** Repeatability is the whole product for this buyer. Enrollment has to be the same afternoon every time. The closure rules have to travel. A bespoke engagement will not.

### Who is outside the first three

A buyer shopping for a cheaper doorbell is the old business. Selling them this offer, and then softening the offer until they are happy, is how the company fails to cross the valley. They can have the observer that already exists. The defense offer starts where the buyer has a secrecy lifetime, a duty, or a fleet.

---

## 6. The Hormozi value equation

**Source.** Alex Hormozi, *$100M Offers* (2021).

The equation:

**Value = (Dream Outcome × Perceived Likelihood of Achievement) / (Time Delay × Effort and Sacrifice)**

Value rises when the outcome gets more desirable or more believable. Value rises when the result arrives sooner or costs the buyer less effort and less sacrifice. A grand-slam offer pushes all four. Most security products push none of them: the dream outcome is vague ("be secure"), the likelihood is a dashboard, the time delay is "after the next incident," and the effort is a second job.

The levers below are how Observer Defense pushes each one, and where each ICP feels it.

### Dream outcome

Make the outcome a sentence the buyer already wants to say out loud. "Be secure" is not a dream outcome. It has no end state.

| ICP | Dream outcome, in the buyer's language |
| --- | --- |
| Principal | The house I work from is still my house, and I can show that to my family and to the people whose money I hold. |
| Practice | I can hand an insurer, a client, or a partner a true record of the machines I am responsible for and of what was closed. |
| Operator | Every site is on one posture, and a new site joins it before the next night it sits empty. |

The offer raises this lever by including the cryptographic inventory in the same record as the physical place. The buyer is getting the present-tense closure and a written position against the published decryption clock. Those are the two losses that actually threaten the sentences above.

### Perceived likelihood of achievement

Belief comes from a mechanism the buyer can inspect, a proof on their own devices, and a guarantee that is narrow enough to be real.

Shared mechanism:

- The place and the enrolled devices are listed, so the scope is visible.
- Each closure has a before and an after.
- The ancestry of the loop is public: DARPA scored find-and-fix in 2016 and again in 2025, down to a time and a cost. The home offer states the limit in the same breath: a locked camera is closed by update or by isolation, and a generated change is reserved for software the customer controls.
- The guarantee pays out on a missed closure, which the company can control, and stays silent on crime, which it cannot.

| ICP | What makes it believable for them | What would make it unbelievable |
| --- | --- | --- |
| Principal | A record their spouse can read, plus a person they can call before a closure takes the door offline. Referral from someone in their circle. | A claim that the system rewrites every camera in the house by itself. A claim that stored video has already been decrypted. |
| Practice | An evidence pack that matches the questionnaire they were already afraid of, produced from their machines. | A tool that makes a fresh cloud copy of client records. A raw alert feed. |
| Operator | Site one produces a record they wish they had at site two. The second enrollment takes an afternoon, the same way the first one did. | A per-site onboarding that needs a specialist. A different console per camera brand. |

### Time delay

The buyer's clock is the scare, the renewal, or the vacancy. The offer's clock has to be shorter than all three.

| Clock | Target |
| --- | --- |
| Detection of a change in the place | On the sweep cycle the observer already runs |
| Critical exposure on an enrolled device | A proposed closure the same day, and the guarantee at 24 hours |
| A new site | Inside the posture before the next night |
| The decryption clock | The inventory on day one, so the buyer can see the wrapping before a migration project would even be scheduled |
| The weekly record | Fixed, short, and also immediate when a critical item is still open |

This is the lever the camera incumbents are structurally slow on. Their time delay is the vendor's firmware calendar. The offer's time delay is the day.

### Effort and sacrifice

The buyer should do one hard thing once, and then decide only where a closure has a cost.

Effort the buyer still owes:

- One afternoon to name the place and enroll the devices they are willing to stand behind.
- A yes or no when a proposed closure would take a lock, a camera, an alarm, or access offline.
- The occasional decision to replace a device that cannot be updated or safely isolated.

Effort the offer has to remove:

- Reading vulnerability writeups.
- Learning each camera console.
- Driving to a site to confirm a setting.
- Translating a log into a story for a spouse, an insurer, or a partner.
- Running the purple team themselves. The testing happens on what they enrolled. They see the proof.

Sacrifice to name, so it does not arrive as a surprise:

- The record will say true things that are unpleasant. That is the product working.
- A device that cannot be closed may have to leave the network. The buyer is choosing the device over the exposure, or the exposure over the device, in the open.

### The equation, scored by ICP

Scores are a planning judgment: High means the lever is naturally strong for this buyer once the offer is doing its job, Low means the offer has to work harder on that lever or the buyer will not feel the value. This is a design score, not a survey.

| Lever | Principal | Practice | Operator |
| --- | --- | --- | --- |
| Dream outcome | High. One incident threatens family and reputation together. | High. The duty is already legally and professionally real. | High, and it multiplies per site. Vacancy is a timetable. |
| Perceived likelihood | Medium until the first week of closures on their own devices. A referral moves it to High. | Low at the start. They have bought software that disappointed them. The evidence pack and the narrow guarantee are what move it. | Medium. They believe a thing they have seen at site one. They do not believe a demo. |
| Time delay | High pressure. The scare decays in days. Same-day closure matches the emotional clock. | High pressure of a different kind. The renewal date is immovable. The pack has to exist before it. | High pressure per vacant night. A truck roll is the delay they are already angry about. |
| Effort and sacrifice | Must be very low after enrollment. They will pay to avoid effort. They will cancel over a false lockout. | Must be very low. They will not learn a console. They will abandon anything that touches client data carelessly. | Must be identical at every site. Any per-site craftsmanship breaks the math. |

### What to push first, per ICP

**Principal.** Lead with likelihood and sacrifice. They already feel the dream outcome the moment a peer is extorted. What they doubt is that another box will do it, and what they fear is a system that strands their family outside the house. Sell the first week of before-and-after closures, the spouse-readable page, and the rule that a dangerous closure waits for them. Price at $249 is low relative to the consultant they already almost hired. Do not discount it. Discounting tells this buyer the result is optional.

**Practice.** Lead with likelihood and time. The dream outcome is an obligation they already accepted. They need the pack before the renewal, and they need to believe it will be true and narrow. Sell the evidence pack, the cryptographic inventory, and the promise that the offer does not create a second copy of client records. The $499 price should be framed against the renewal, the deductible, and a single billable week lost to an incident. The guarantee belongs in the first conversation.

**Operator.** Lead with time delay and effort. The dream outcome grows with the number of sites, so the sale is the second site. Sell "same afternoon, same record, no truck." The $149 additional-site price has to stay under the cost of one handyman visit, or the operator will keep calling the handyman. The first site is the proof. Make it the home or the highest-revenue property, and make the record good enough that sending it to themselves feels like finding money.

### The offer stack, in Hormozi's terms

The core offer is same-day closure on enrolled devices, plus the weekly record.

The bonuses are the things that remove effort the buyer would otherwise pay someone else for:

- Done-with-you enrollment of the first place, so the afternoon is accompanied.
- The cryptographic inventory, so the quantum clock becomes a list of their own machines.
- The one-page record, so they never translate a log.
- For the practice, the evidence pack. For the operator, a second-site enrollment that reuses the first.

The guarantee is the missed-closure month, stated with its exclusions.

The name of the offer should say the result. "Observer Defense" is a working name. A stronger public name says the outcome in the buyer's noun: the house record, the practice record, the site record. One product, three names on the door, same mechanism underneath. That is how each ICP hears the dream outcome without a separate company.

### A compact way to say the equation out loud

For the principal: "In the first week you get a record your spouse can read, of holes we already closed on devices you enrolled, and we do not touch the door without your yes. If a critical hole is still open tomorrow night, the month is free."

For the practice: "Before your renewal you have a pack that lists the machines, the closures, and the cryptography you still have to move. We do not make another copy of your clients' files. If we miss a critical closure on an enrolled machine, the month is free."

For the operator: "Site two looks like site one, enrolled in an afternoon, and a hole at either site is closed the same day without a truck. If we miss one, the month is free."

Each line raises the numerator and cuts both terms of the denominator. That is the whole equation, said in the buyer's clock.

---

## 7. How to use this

The order of work, if this case is accepted, follows the book.

1. Say the new sentence and the new measures: hours-to-closure, and the share of long-lived secrets still on quantum-vulnerable key establishment.
2. Let chaos reign on the device question. Sort the real devices in a principal's house, a practice, and a two-site operator into the three closures: change we can test, update only the vendor can sign, isolate or replace. Publish the sort internally. This is the argument that keeps the promise true.
3. Rein it in. Build the weekly record and the same-day closure path for the common case first. Generated patches are for software the customer controls, after a test. They are not the first demo.
4. Sell the principal and the practice by referral, and the operator by the second site. Ten of each is enough to learn which lever is actually weak. The scores in the table are a hypothesis.
5. Keep the boundary where the current product already keeps it. The account, the place, the enrolled devices. A defense product that wanders outside that boundary destroys the category it is trying to create.

The inflection is dated. The 2027 acquisitions rule, the 2030 legacy phase-out, and the 2035 NIST horizon are the clock. The copies are the present. The company that measures closures will be standing on the far side of the valley when the camera companies are still reporting hours of video stored.

---

## Sources

- Grove, Andrew S. *Only the Paranoid Survive: How to Exploit the Crisis Points That Challenge Every Company and Career.* Currency Doubleday, 1996.
- Hormozi, Alex. *$100M Offers: How to Make Offers So Good People Feel Stupid Saying No.* 2021. Value equation: (Dream Outcome × Perceived Likelihood of Achievement) / (Time Delay × Effort and Sacrifice).
- NIST, Post-Quantum Cryptography project, FIPS 203, FIPS 204, FIPS 205 (August 2024), and the transition framed by IR 8547, including removal of quantum-vulnerable algorithms from NIST standards by 2035. https://csrc.nist.gov/projects/post-quantum-cryptography
- NSA, Commercial National Security Algorithm Suite 2.0, announced 2022. Symmetric selection remains AES-256. Public-key selections move to the post-quantum algorithms above.
- NSA, "NSA Announces Post-Quantum Cryptography Measures to Safeguard National Security Systems Against Quantum Computing Threats," 1 October 2026. CNSSP 15: new commercial national security systems support quantum-resistant algorithms starting in 2027; legacy systems that cannot support them are phased out by 2030. https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4615285/nsa-announces-post-quantum-cryptography-measures-to-safeguard-national-security/
- DARPA, "AI Cyber Challenge marks pivotal inflection point for cyber defense," 8 August 2025. Final scored results: 54 of 63 synthetic vulnerabilities found, 43 patched, 18 real vulnerabilities disclosed, average patch submission about 45 minutes, about $152 per task. https://www.darpa.mil/news/2025/aixcc-results
- DARPA Cyber Grand Challenge, 2016. Autonomous cyber reasoning systems found flaws and generated defenses in the final. ForAllSecure's Mayhem won.

The planning prices, the guarantee, and the High/Medium/Low scores are design choices for a test. They are part of the offer. They are independent of the government sources above.
