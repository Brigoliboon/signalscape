# Surveyor guide: mapping a building's Wi-Fi with the app

For people who walk a building with the SignalScape Android app. It follows the screens as they exist in the app today, using the same words you see on screen. Technical background is in [DESIGN.md](DESIGN.md); the API behind the app is in [API_GUIDE.md](API_GUIDE.md).

## What you need

- An Android phone (Android 7.0 or newer) with the SignalScape app installed. The app is not on a store yet: the test APK comes from the CI build artifact `app-release-apk` (see [CI_CD.md](CI_CD.md)). Wi-Fi scanning does not work in an emulator.
- Internet at least some of the time. The app also works offline and uploads later.
- Location switched on in the phone settings. The app asks for Location, Nearby Wi-Fi devices and Physical activity (step counting). Location is required by Android for Wi-Fi scans.
- A building and floors to survey. You create them in the app.

## The steps at a glance

```mermaid
flowchart TD
    a["Sign in or Create an account"] --> b["Agree to the privacy notice (first time)"]
    b --> c["Buildings: add a building"]
    c --> d["Building page: add floors (and optional floor plan)"]
    d --> e["Start a survey: pick the floor to start on"]
    e --> f["Wait for a good GPS fix, then Start survey"]
    f --> g["Walk. Add checkpoints. Pick or confirm floors"]
    g --> h["End survey: upload and processing"]
    h --> i["3D view opens by itself, then the 2D map"]
```

## 1. Sign in or create an account

Open the app. The first screen says **SIGNALSCAPE**, "Map your building's Wi-Fi, floor by floor".

- **Sign in:** type your Email and Password (the eye icon shows or hides the password) and tap **Sign in**. A wrong combination shows "Wrong email or password."
- **New here? Tap Create an account.** The **Create account** screen (titled "NEW SURVEYOR") asks for Name, Email, Password (at least 8 characters) and Confirm password. Tap **Create account**. If the email is already used, it says "That email already has an account. Go back and sign in." and **I already have an account** takes you back. After creating the account you are signed in.
- New accounts are Surveyors. An administrator can change roles (see [API_GUIDE.md](API_GUIDE.md)).
- To leave, tap **Sign out** at the top right of the **Buildings** screen.

## 2. Your profile and settings

On the **Buildings** screen tap the **person icon** at the top right (next to **Sign out**) to open **Profile and settings**.

- **Account** shows your email and role (and, for Surveyors, whether you have given privacy consent). Change your **Name** and tap **Save**. **Save** stays off until something has changed.
- **Signal thresholds:** two sliders set what counts as a good signal ("Good: ... dBm or stronger", -90 to -30 dBm) and a dead zone ("Dead: weaker than ... dBm", -100 to -40 dBm). Dead must be weaker than good: if it is not, the screen says so and **Save** is off. The values are used the next time a survey is processed; surveys already processed keep the ones they were processed with.
- **Change password:** type your current password, the new one (at least 8 characters) and the new one again, then tap **Change password**. A wrong current password says "The current password is not right."
- **Sign out** does the same as the button on the Buildings screen.
- **Delete account** removes your account and everything it owns: your buildings, floors, floor plans and all your surveys with their readings, heatmaps and access points. The app asks first and you must type **DELETE** before **Delete account** turns on. When it is done, readings saved on this phone that were never uploaded are removed too and you are back at the sign-in screen. This cannot be undone. If the server refuses (for example you are the only active Admin: "Cannot delete the last active admin") nothing is deleted and you stay signed in. Offline, it says "You're offline" and deletes nothing.

## 3. Privacy notice (first time)

Before your first survey the app shows **Before your first survey** with the **Privacy notice · RA 10173**. It explains why the app asks for data, what it collects (your name, email and hashed password; GPS only while a survey runs, a start fix; Wi-Fi names, signal strengths and the walk), who can see it (you and the server's administrators), how it is protected, and your rights. Read it, tick "I have read the privacy notice and I agree to the use of my data as described.", and tap **Agree and continue**. **Not now** signs you out, and no survey can start until you agree. You are asked only once.

## 4. Buildings

The **Buildings** screen lists your buildings. You can:

- search ("Search buildings"), sort (Name A–Z, Name Z–A, Newest first, Oldest first) and page through with **Load more**;
- add one with **Add building** (name required, address and description optional);
- open one to see its floors. **Edit building** (pencil icon) changes the details.
- **Delete building** (bin icon at the top right of the building page; not shown to Viewers) asks first and says what goes: the building, its floors with their floor plans, and every survey done there (readings, heatmaps and access points). It cannot be undone. When it is done you are back on the list. If you had left a survey of that building unfinished on this phone, its saved readings are removed too, since they could no longer be uploaded. Offline, or if the server refuses, the screen says so and nothing is deleted.

An empty list says "No buildings yet. Add the first one to start surveying." (Viewer accounts see "No buildings here. Viewers see surveys that are shared with them, not the building list.")

## 5. Managing users (Admins only)

If your role is **Admin**, the **Buildings** screen has a **Manage users** card under the "SIGNED IN AS" line. Surveyors and Viewers do not see it, and the server refuses user management to them anyway.

- The **Users** screen lists every account with its role and, if the account is switched off, "Inactive". The line under the search box says how many users match. Search by name or email, pick a role chip (**All roles**, **Admin**, **Surveyor**, **Viewer**), filter by **Any status / Active / Inactive**, and sort by **Newest first**, **Name A–Z** or **Email A–Z**. **Load more** shows the next page and pull down to refresh.
- **View surveys** on a Surveyor or Admin row opens **Survey history** filtered to that person, with their overview at the top (section 13).
- Tap a user to open their details: email, whether the account is active, when it was created, and (for Surveyors) whether privacy consent was given.
- **Role:** tap another role to change it. Making an Admin into something else asks first.
- **Deactivate account** asks first. A deactivated user cannot sign in, but their buildings and surveys stay. **Reactivate account** turns it back on without asking.
- **Delete user** asks first and says what goes: the account, its buildings, floors, floor plans and surveys. This cannot be undone; deactivate instead to keep the data.
- The server never lets the last active Admin be demoted, deactivated or deleted. If you try, the screen shows its message (for example "Cannot delete the last active admin") and nothing changes.
- Your own row says "(you)". For your own account the role chips are off and there is no Deactivate or Delete: use **Profile and settings** for your name, password or to delete your account.
- Offline, a change says "You're offline. Nothing was changed." and the list is loaded again when you tap **Try again**.

## 6. Floors and floor plans

On the building page tap **Add floor**:

- **Label**, for example "Ground" or "2nd floor".
- **Level**, where 0 is ground and basements are negative.
- **Floor height (m)**, floor to floor, usually 3 to 3.5 m. The barometer uses it to detect floor changes (3.3 m is assumed if a floor has none).
- **Width (m)** and **Length (m)**, optional, only used to size the floor in the 3D view.
- **Choose floor plan**, optional: a PNG or JPEG picture of the floor, up to 5 MB. It is stored with the floor and shown as a small thumbnail.

Add a floor for every floor you will walk, before you start. Two floors cannot have the same level in one building.

**Delete floor:** the bin icon next to a floor's pencil asks first. It deletes the floor, its floor plan and the readings, heatmaps and access points recorded on that floor; surveys of the other floors are kept. This cannot be undone. If you had left a survey of that floor unfinished on this phone, its saved readings are removed too, since they could no longer be uploaded. Offline, or if the server refuses, nothing is deleted and the screen says why.

## 7. Starting a survey

On the building page, under **Start a survey**, choose the **Floor to start on** and tap **Continue to survey**.

The app asks for the permissions listed above. If Location permission is refused it says "Location permission is needed to scan Wi-Fi and get a GPS fix."; if Location is off in the phone settings it says "Turn on Location in the phone settings, then come back."

The survey screen opens with the title "Survey · <floor>". The status card shows:

- **WAITING FOR GPS**: the phone is looking for a position.
- **GPS TOO WEAK**: the fix is worse than 10 m. The button stays disabled and the app says "Wait for a GPS fix of 10.0 m or better."
- **READY TO SCAN**: the fix is good enough.

Stand where you want the map to start. Near a window or doorway the GPS fix is usually good enough. Then tap **Start survey**. This GPS position becomes the starting point of the survey; from then on the phone estimates your position from your steps and compass heading (dead reckoning).

For a walk **outdoors** (between buildings on a campus), turn on **Outdoor survey** before starting. The phone then uses each good GPS fix for your position instead of step counting. Leave it off inside a building, where GPS is not reliable.

The top right shows **ONLINE** or **OFFLINE**.

## 8. Walking and scanning

The status changes to **SCANNING**. Walk at a normal pace with the phone held steadily, and the app does the rest.

- It scans Wi-Fi about every 2 steps, or at least every 30 seconds, when Android allows it. Android allows only about 4 scans per 2 minutes, so the card shows "Scans n/4 per 2 min" and when the next one is ready. If Android blocks a scan the app says "Android is limiting Wi-Fi scans; waiting a bit." (see the tips below).
- The counters **READINGS** and **STEPS** go up. A coloured dot appears on the **trail** for each scan, coloured by signal. A line follows every step you walk.
- The box in the corner shows the latest signal, for example "-58 dBm · FAIR".
- The legend uses your thresholds: **Good** at or above -67 dBm, **Fair** between -67 and -80 dBm, **Dead** below -80 dBm (your own thresholds if you changed them).
- The line **Sync** shows "all saved to the server" or how many readings are waiting. Readings are saved on the phone first and uploaded in batches, so a bad connection does not lose data. Offline work uploads when the phone is back online.
- **Pause** stops scanning (for a break) and **Resume** continues.

## 9. Checkpoints: fixing drift

Step counting drifts over time. Tap **Add checkpoint (fix drift)** now and then:

- If the phone has a good GPS fix at that moment (10 m or better, taken in the last 10 seconds), the app pulls your position to the GPS position and corrects the readings since the last checkpoint. It says for example "Checkpoint saved. GPS ±6 m. Position was 4.2 m off; 31 readings corrected."
- With no good fix, it says "Checkpoint saved. No good GPS fix, so the position was kept and no drift was corrected."

Good places for a checkpoint are next to windows, doors and stairwell openings. Readings wait on the phone (up to 4 minutes) for the next checkpoint to be corrected before they upload, so checkpoint at least every few minutes.

## 10. Changing floors (barometer)

The **FLOOR** box on the survey screen shows the floor you are on. Change it by hand at any time with the dropdown; your choice always wins.

If the phone has a barometer, the line says "Barometer on: floor changes are detected from air pressure." When it notices you moved up or down a floor (about a quarter floor more clearly, then about 3 seconds on the new floor) it says "Looks like you are on <floor>." with **Switch** or **Ignore**. Turn on **Auto-switch** to let it switch without asking ("Switched to <floor> (barometer)."). If the phone has no barometer it says "No barometer on this phone. Pick the floor by hand above." Make sure the new floor exists in the building (add floors before you start).

Take a checkpoint when you arrive on a new floor if you can.

## 11. Live preview

About once a minute, while the phone is online, the app asks the server for a quick heatmap of what you have collected and draws it under your trail as a smooth colour field (rose weak, through amber and green, to aqua strong, the same colours as the maps) ("Heatmap preview · updated 14:32"). Offline it keeps the last one ("Heatmap preview: offline, showing the last one"). Until the first one arrives it says "Heatmap preview appears here about every minute while online." The preview is a guide to where signal is missing; the final map is made when you end the survey.

## 12. Ending the survey

Tap **End survey**. The app releases held readings, uploads everything left ("Uploading n readings, then processing…"), marks the survey completed, and the server builds the coverage maps and estimates the access points. When it finishes, the app opens the **3D view** of your survey by itself (section 14), and from there the **2D map** (section 15) and the **survey summary** (section 16). You can also reopen any survey later from **Survey history** (section 13) on the Buildings screen.

If the upload cannot finish (for example no connection), you see "Upload not finished: …" and the status **NOT FINISHED**. Your data is still saved on the phone. Tap **Try finishing again** when you are online.

If you close the app or the phone dies mid-survey, the next time you open the **Buildings** screen it asks "Unfinished survey" with **Resume**, **End survey** or **Later**. **Resume** returns you to the survey paused: stand where you are on the map, add a checkpoint to re-sync your position, then press **Resume**. **End survey** uploads and processes what was collected; when it is done the **Buildings** screen says "Survey finished and processed." with a **View 3D** button (you can also open it later from **Survey history**).

If the floor or building this survey was on has been deleted, the app cannot resume or upload it. It explains that and offers **Discard**, which removes the readings saved on this phone. **Keep** leaves them for now. The same offer appears if you try to finish a survey and the server answers that it is gone.

Pressing back during a survey asks "Leave this survey?" ("Readings already taken stay on this phone and keep uploading…"). **Keep surveying** stays; **Leave** goes back.

## 13. Survey history

The **clock icon** at the top right of the Buildings screen opens **Survey history**: every survey you may see, newest first. A surveyor sees their own surveys, an admin sees all of them, and a viewer sees the ones shared with them.

- Each card shows the building, when the survey started and its status: **In progress**, **Paused**, **Not processed** (finished but no heatmap yet) or **Processed**. It also says **Walked by** the surveyor's name.
- The chips at the top filter by status (**All**, **Processed**, **Not processed**, **In progress**) and the dropdown filters by building. An **Admin** also gets a surveyor dropdown to show one person's surveys; **All surveyors** clears it. Pull down to refresh, and **Load more** shows the next page.
- With a surveyor selected, an **Admin** sees a summary card first: how many of that person's surveys are processed, and the covered area per floor as each processed survey reported it. It is not merged or deduplicated. A survey with no processed area says "No processed area yet". The survey cards below are that person's plot history; tap one for its maps.
- Tap a card for its details: status, start time, length, when it was processed, the phone used and any notes.
  - **Open on the 2D map** and **Open in 3D** show the results. For a survey that is not processed, the map says "Not processed yet" and a surveyor sees **Process now**.
  - **Delete survey** (surveyors and admins; not viewers, and a surveyor only for their own surveys) asks you to confirm first, then removes the survey for good with its readings, checkpoints, heatmaps and estimated access points. If the phone still had that survey saved as unfinished, that note is cleared too.
- If the list cannot load, the screen says why ("You're offline" or the server's message) and **Try again** asks again.

## 14. The 3D view

**Coverage in 3D** shows your floors stacked, each with a smooth heatmap, estimated access points and your walk.

- **Reading the colours:** the heatmap is one continuous colour field. **Deep rose** is a very weak signal (-100 dBm), then rose, amber, green, teal and **pale aqua** for a very strong one (about -30 dBm). The good, weak and dead colours are the same green, amber and rose as everywhere else in the app. The **Legend** button in the top bar (it shows a small colour bar) opens the legend: a gradient bar with dBm ticks (-100, -90, -80, -67, -50, -30), with "Weak" on the left and "Strong" on the right, and under it four steps with your limits (Dead, Weak, Good and Strong, for example "Good: -67 to -50 dBm").
- **Two white lines** mark your good and dead limits (-67 and -80 dBm unless you changed them) and are always on. **Faint contour lines** run along places with the same signal, one line every 5 dBm. Many lines close together mean the signal changes quickly; dead zones are hatched.
- **Faded** colour means few readings were close by, so treat it as a guess. Places with no reading within 5 m have no colour, and the edge of the coloured area fades out softly.
- One finger rotates, two fingers pinch to zoom and slide to move.
- Tap a spot on a floor to see the signal of the nearest measured cell and its level, for example "Ground: -52.9 dBm · Good". The colour is smooth, but this number is a real cell value.
- **Legend:** on a phone it starts closed so it does not cover the view; tap **Legend** to open it and tap it again to close it. The page remembers your choice until you close the view. On a wide screen it starts open.
- **Layers** opens a panel (a sheet at the bottom of a phone, a side panel on a wide screen; **Close** or the Layers button closes it). It has **Network** (all networks, strongest signal, or one network), **Floors** (show or hide each floor), **Heatmap** and **Markers**, each in its own box. The message you get when you tap a spot (for example "Ground: -52.9 dBm · Good") appears in a bar at the very bottom, above the panel, so nothing sits on top of anything else.
  - **Heatmap:** the **Opacity** slider (10% to 100%) makes the colours more or less see-through. The **Min RSSI** slider hides everything weaker than the value you pick, from -100 to -30 dBm, which is a quick way to see only where the signal is good enough; its value shows next to it, for example "-75 dBm". **Contour lines** turns the faint lines on or off (the white limit lines stay).
  - **Markers:** Estimated access points, Walked path, start and end (labelled Start and End), and Highlight dead zones. Access points within 3 m of each other share one marker, labelled with the first network and "+n" for the others; tap it to see them all. When labels would overlap, the less important ones hide until you turn the view.
- The **2D map | 3D** switch at the top right of the app bar goes to the map.

## 15. The 2D satellite map

**Coverage** (2D map) draws the same results on a satellite map with street labels (Mapbox, when the app build has a token; otherwise a street map from OpenStreetMap).

The controls are in two boxes so they stay out of each other's way:

- **Top box:** the floor chips (one floor at a time), the **Network** dropdown ("All networks (strongest signal)" or a single network, listed with its name, address (BSSID) and how many readings it has; the cells and access points reload for that network, which works on surveys that have been fully processed, and if nothing was heard on that floor it says "No readings of this network on this floor."), and two buttons beside it: **Display** (the sliders icon) and **Map style** (the layers icon).
- **Bottom box:** the **Coverage**, **Access points** and **Walk** chips turn each layer on or off. The walk shows **S** (start) and **E** (end) markers. Above it, at the left, is the **Legend**.
- **Display** opens a sheet with **Opacity** (10% to 100%), **Min RSSI** (hides everything weaker than the value, -100 to -30 dBm; the map redraws when you let go of the slider) and a **Contour lines** switch.
- **Map style** lets you pick **Satellite** (the default), **Streets light** or **Streets dark**. A tick shows the one in use, and the app remembers it until you close it. Without a Mapbox token in the app build there is only the OpenStreetMap street map, so the three choices are greyed out and the sheet says "Styles need a Mapbox token."
- The coverage is the same smooth colour field as in 3D, laid over the map, with thin black contour lines every 5 dBm.
- The **Legend** is a small chip with a colour bar; on a phone it starts closed. Tap it to open the colour bar with dBm ticks, then your thresholds ("Good ≥ -67 dBm", "Dead < -80 dBm") and "Faded = few readings". Tap it again to close it.
- Tap anywhere on the coverage to see the value of the nearest measured cell, for example "-62 dBm · Good · nearest cell", or "No data here (no reading within 5 m)".
- Tap an access point to see its name, BSSID and strongest reading.
- The **2D map | 3D** switch at the top right goes to the 3D view.
- If the survey has not been processed yet the screen says "Not processed yet", and a Surveyor sees **Process now**.

## 16. Survey summary and export

The **summary icon** (a page with lines) in the top bar of the 2D map and the 3D view opens **Survey summary** for that survey.

- **All floors** at the top: how many floors, how many readings were used (after cleaning) out of how many were taken, the area covered, the number of estimated access points, and a bar splitting the covered area into **Good**, **Fair** and **Dead** with the percentages. The percentages over all floors are weighted by each floor's area.
- One card per floor (lowest first) with the same numbers for that floor. A floor with no cleaned readings says "No coverage to describe".
- **Export readings (CSV)** downloads every cleaned reading of the survey (time, position, network, signal) and opens the phone's share sheet, so you can save it to Files or Drive or send it by email or chat. **Export coverage (GeoJSON)** does the same for the coverage cells and access points.
- A survey that is not processed yet shows "Not processed yet"; a surveyor sees **Process now**. If the summary or an export cannot load, the screen says why ("You're offline" or the server's message) and you can try again.

## 17. Tips for better maps

- **Turn off Wi-Fi scan throttling.** Android normally allows about 4 scans every 2 minutes, which gives few readings. On the phone: Settings, Developer options, switch off "Wi-Fi scan throttling" (enable Developer options first by tapping Build number 7 times in About phone). You get a scan every few steps and a much denser map. If the app shows the "Android is limiting Wi-Fi scans" message, this is the fix.
- **Walk slowly** and steadily, and cover corridors and rooms along their length, because only places you walked get a colour.
- **Checkpoint every few minutes**, and at windows, doors and when you change floors, so drift stays small. Readings wait up to 4 minutes for a checkpoint before they are uploaded uncorrected.
- **Start at an entrance or window** so the starting GPS fix is good (10 m or better).
- **Add floors first**, with correct heights, so the barometer can detect floor changes.
- Keep the phone **charged and the app open on screen** during the survey. One survey can span several floors; switch floors as you move.

## 18. Browser dashboard (DTO staff)

Open `https://signalscape.boonbrigoli.site` on a desktop browser and sign in with your SignalScape account. DTO staff use the Admin role.

The page has three parts, left to right: choose, look, understand.

**Choose (left).**
- Pick **One survey** or **Merge areas** at the top.
- In One survey, narrow the list with **Site** and **Area**, then tick one survey. It opens at once. Surveys that are not processed yet are greyed out and say so; process them in the app first. When you arrive, the newest processed survey is already open.
- In **Merge areas**, pick a **Site**, tick the surveys to combine (**All** and **None** help) and press **Merge**. This gives one coverage map for every selected area in the site.
- Admins also have **New site...**: name it and tick its areas. An optional outdoor polygon can be set through the API.

**Look (middle).**
- **Coverage** draws the survey one floor at a time. Choose the floor with the chips above the map; a floor with nothing to draw is greyed out. Drag to move, scroll or use **+** and **-** to zoom, and **Fit** to start over. Hover over a cell to read its signal in dBm; hover over a router for its details. The legend and scale bar sit on the map. Dead cells are hatched, so you do not need to tell the colours apart.
- **Routers** shows routers numbered on the map. Pick a **Network** to see its likely main router, its extenders and the links between them (solid is covered, dashed is partly weak, dotted is partly dead). Which router is the main one is a guess from signal strength.
- **3D** opens the survey in the 3D viewer. Routers and 3D open for one survey at a time, so they are off in Merge areas; the bar above the map says so.
- On keyboard: arrow keys move the map, **+** and **-** zoom, **0** fits it.

**Understand (right).**
- **Summary** leads with the share of the surveyed area that has good signal, then the weak and dead shares, readings, area, routers placed, and a table by floor. Click a floor name to show it on the map.
- **Layers** turns good coverage, weak and dead zones, and router positions on and off.
- **Routers** lists each network, its routers and its links.
- **Report**: **Write report** writes a summary and recommendations from the stored figures. It can take up to a minute and you can **Cancel**. Then **Copy** it or **Download .md**. Without an AI key the page says so, and the figures in Summary stay available.

The address bar keeps what you have open, so you can bookmark it or send the link to another signed-in person. The link never contains your sign-in.

## What the app does not have yet

The planned screens in the milestone plan ([IMPLEMENTATION.md](../IMPLEMENTATION.md)) are in the app. One thing is not built: tapping a position on the floor plan as a checkpoint. Checkpoints use the GPS fix.

## Not verified

- The text in this guide was taken from the app's source code, not from screenshots of a phone. Small wording differences are possible.
- The tip about the number of taps to enable Developer options varies by phone maker.
- "Android 7.0 or newer" comes from the app's `minSdk` setting (24), which was not tested on old phones.
