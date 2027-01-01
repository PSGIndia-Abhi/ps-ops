# Supervisor in the Staff App — Design Document (PS-09)

Date: 23 Dec 2026

## 1. Overview

The supervisor uses the same staff app as technicians. They follow the same shift flow, and they also get approvals, feedback and site visits for their own team.

| Story | Feature | Status today |
| --- | --- | --- |
| PS-09.1 | Start shift / end shift for petrol and attendance | New for supervisors (shifts exist only for technicians and sales executives) |
| PS-09.2 | Feedback, same as MD | New for supervisors (the MD feedback form exists, and only the MD can see it) |
| PS-09.3 | Supervisor approves technician jobs directly | Approval exists from the job detail screen; the Approvals list, the notification and Send back are new |
| PS-09.4 | Site visit with punch in and note | New (sales visits have check-in/check-out with photos; supervisor site visits follow the same pattern) |

**Goals**

- Supervisor distance, petrol and attendance are recorded the same way as technicians'.
- Supervisors can rate and comment on their own technicians.
- Technician visits are approved, or sent back, quickly from the supervisor's phone.
- Every supervisor site visit is recorded with time, place, notes and photos.

## 2. Users

| User | Role in these features |
| --- | --- |
| Supervisor | Runs shifts, gives feedback, approves or sends back visits, makes site visits |
| Technician | Ends visits for approval; fixes visits that are sent back; receives feedback |
| Supervisor's managers | See the feedback the supervisor gives |
| MD | Sees all feedback; uses the same feedback form |
| Admin | Decides whether technicians can see their own feedback |

**Team rule.** A supervisor only works with technicians mapped to them. Feedback, approvals and the team list all show only those technicians.

## 3. PS-09.1 Start shift / end shift

**Purpose.** Record the supervisor's working day for petrol and attendance, the same way as for technicians (PS-08.2).

**User flow**

1. The supervisor opens Shift and taps **Start shift**. The app records the time and location.
2. The supervisor works through the day. Any site visits they make (PS-09.4) are recorded during the shift.
3. The supervisor taps **End shift**. The app records the time and location.

**Business rules**

- The flow is the same as the technician flow (PS-08.2): same buttons, same steps, same reminders.
- Today shifts are only for technicians and sales executives, so the supervisor role must be allowed to use them.
- A supervisor can have only one shift open at a time.

**Output**

- The supervisor's distance, petrol and attendance appear in the same shift report as technicians, with role **Supervisor**.
- Site visits made during the shift appear as stops on the supervisor's day route.

**Acceptance criteria**

- [ ] A supervisor can start and end a shift from the staff app.
- [ ] The shift report lists the supervisor with role Supervisor, plus distance, petrol and attendance.
- [ ] The supervisor's day route shows each site visit as a stop.

## 4. PS-09.2 Feedback, same as MD

**Purpose.** Let supervisors record structured feedback on their technicians, using the form the MD already uses.

**User flow**

1. The supervisor opens **Feedback** and picks a technician from their team.
2. They choose a feedback **type**, give a **rating from 1 to 5** and write **comments**.
3. They tap **Save**.

**Business rules**

- The form is the same one the MD uses.
- A supervisor can give feedback only to technicians in their team.
- Rating and comments are required.

**Who can see the feedback**

| Viewer | Can see supervisor feedback? |
| --- | --- |
| The supervisor who wrote it | Yes |
| That supervisor's managers | Yes |
| MD | Yes |
| The technician | No, unless admin turns it on |
| Other supervisors | No |

MD feedback stays visible only to the MD, as today.

**Technician profile.** The technician's profile shows their **average rating over time**, for example by month.

**Acceptance criteria**

- [ ] A supervisor sees only their own team in the Feedback picker.
- [ ] Saved feedback is visible to the supervisor, their managers and the MD.
- [ ] The technician cannot see it unless admin has turned that on.
- [ ] The technician's profile shows the average rating over time.

## 5. PS-09.3 Supervisor approves technician jobs directly

**Purpose.** Let the supervisor approve a technician's finished visit, or send it back, without opening each job.

**Visit status flow**

1. **In progress.** The technician is working on the visit.
2. **Awaiting approval.** The technician has ended the visit.
3. Then one of two outcomes:
    1. **Approved.** The supervisor approves and the visit is **Completed**.
    2. **Sent back.** The supervisor sends it back with a reason, and it returns to the technician (step 1). The technician fixes it and ends it again.

**User flow**

1. The technician ends a visit. It moves to **Awaiting approval**.
2. The supervisor gets a **push notification**, and the visit appears in the **Approvals** list on their home screen.
3. The supervisor opens it and sees:
    1. the service card
    2. photos
    3. notes
    4. start and end time
    5. place
4. The supervisor taps **Approve**, which completes the visit.
5. Or the supervisor taps **Send back** and writes a reason. The visit returns to the technician, who sees the reason and fixes it.

**Business rules**

- Only visits of technicians mapped to that supervisor appear in their Approvals list.
- A reason is required for Send back.
- Approval from the job detail screen keeps working as today.
- Once approved, a visit leaves the Approvals list.

**Notifications**

| Event | Who is notified | Message |
| --- | --- | --- |
| Technician ends a visit | Their supervisor | Visit waiting for approval |
| Supervisor sends a visit back | The technician | Visit sent back, with the reason |

**Acceptance criteria**

- [ ] The supervisor gets a push when a team technician ends a visit.
- [ ] The Approvals list on home shows only their team's visits that are awaiting approval.
- [ ] The detail shows the service card, photos, notes, start/end time and place.
- [ ] Approve completes the visit.
- [ ] Send back requires a reason and returns the visit to the technician, who sees the reason.

## 6. PS-09.4 Site visit with punch in and note

**Purpose.** Record when and where a supervisor visits a site, and what they found there.

**User flow**

1. The supervisor arrives at a site and taps **Punch in**, choosing the **site or job**.
2. The app saves the **time and GPS point** and **checks the distance** to the site.
3. The supervisor adds a **note** and **photos**, covering:
    1. Quality check
    2. Customer concern
    3. Team present
4. The supervisor taps **Punch out**. The app saves the **time and GPS point**.

**Business rules**

- A supervisor can have only one site visit open at a time.
- The distance check compares the supervisor's location with the site's location at punch-in.
- Photos are taken from the phone camera.
- The visit follows the same pattern as sales visit check-in/check-out with photos.

**Output**

- The site visit appears on the supervisor's **day route** (PS-09.1).
- It appears in the **Visit report (PS-07.3)**, marked as a **supervisor visit**.

**Information recorded for each site visit**

| Item | When |
| --- | --- |
| Supervisor | Punch in |
| Site or job | Punch in |
| Punch-in time and GPS point | Punch in |
| Distance from the site | Punch in |
| Quality check | During the visit |
| Customer concern | During the visit |
| Team present | During the visit |
| Note | During the visit |
| Photos | During the visit |
| Punch-out time and GPS point | Punch out |

**Acceptance criteria**

- [ ] The supervisor can punch in at a site or job, and time, GPS and distance are saved.
- [ ] The supervisor can add a note (quality check, customer concern, team present) and photos.
- [ ] The supervisor can punch out, and time and GPS are saved.
- [ ] The visit shows on the day route and in the Visit report as a supervisor visit.

## 7. Supervisor app at a glance

| Screen | What the supervisor does there | Story |
| --- | --- | --- |
| Home | Sees the Approvals list and any open site visit | PS-09.3, PS-09.4 |
| Shift | Starts and ends the shift | PS-09.1 |
| Approvals | Opens a visit; taps Approve or Send back | PS-09.3 |
| Feedback | Picks a technician; gives type, rating and comments | PS-09.2 |
| Site visit | Punches in, adds note and photos, punches out | PS-09.4 |
| Technician profile | Sees the average rating over time | PS-09.2 |

## 8. Open questions

- [ ] **Distance check:** what radius counts as "at the site", and should the app block punch-in outside it or only flag it?
- [ ] **Punch out:** is a note or at least one photo required before punch-out?
- [ ] **Photos:** what is the maximum number of photos per site visit?
- [ ] **Technician visibility:** is the admin switch for feedback one setting for everyone, or set per technician?
- [ ] **Average rating:** is it shown by month or by week, and over what period?
- [ ] **Send back:** should the supervisor's managers or admin also be told when a visit is sent back?
- [ ] **Shift and site visit:** must the supervisor be on shift to punch in at a site?
