# Progress

## Status

- Current phase: Revisions 1 — changes asked for by the fleet manager (built on branch `claude/project-thread-8av7uv`, no PR yet; more items may join). Phase 9's server install is still handed off to the server IT team.
- Last completed phase: 8 — Translation audit and motion polish

## Phase log

<!-- One entry per finished phase: date, what shipped, anything deferred. Newest first. -->

### Security hardening before live machine data — 2026-12-30

- Sagi asked for a security review before connecting machine data once or twice a day (review doc in the project thread). On the server, SSH now takes keys only and the firewall lets in only Tailscale (done by Sagi, not in the repo). In the repo: the web app's pages get a Content-Security-Policy (only its own scripts run; the theme script moved from inline to `public/boot.js`), set in both Caddyfiles and by the api when it serves the laptop install, with a test that keeps the three in step; the live-data ingest refuses an address for 10 minutes after 10 wrong tokens; cloudflared is pinned to 2026.12.2. Checked the production build in Chromium in English and Hebrew at 1440 and 390 px on dashboard, fleet table, vehicle, settings, drawings and receipts: no CSP violations or errors. Deferred: off-server backup copy (Sagi will handle later).

### Open tabs survive a server update — 2026-12-30

- Sagi's report: the fleet table showed "Unexpected Application Error! 'text/html' is not a valid JavaScript MIME type" on an iPhone. Cause: a tab opened before the 08:45 server update asked for the old build's fleet-table file, and Caddy answered with index.html. Now Caddy (both Caddyfiles) answers a missing `/assets/` file with 404, the app reloads itself once when a lazy file fails to load (`vite:preloadError` and a route error page, 10 s guard against loops), and any page that crashes shows a translated "This page didn't load" with a Reload button instead of React Router's developer message. Checked with Playwright at iPhone and desktop widths in English and Hebrew by failing the fleet-table file once (reloads into the table) and always (error page).

### Dashboard sections removable — 2026-12-29

- Sagi's ask: remove and add back dashboard sections (e.g. Current fuel), resize them, saved per user. In Arrange panels each dashboard section has a remove button (crossed-out eye); a removed one stays in its place as a slim bar with "Add back" while arranging, and isn't drawn (or loaded) otherwise. Saved with the account's panel layout (`hidden` in the layout JSON, no migration); Reset to default brings everything back. A wide column left empty gives the other the full width. Vehicle page panels can't be removed (only the dashboard was asked for). Resizing (column width, list heights) was already there from 2026-11-22 and checked on desktop and phone.

### Wiggle test becomes the weekly service (טיפול שבועי) — 2026-12-29

- Sagi's ask: rename the "בדיקת טלטול" tab to "טיפול שבועי", with the inspector's name and every check instruction marked. Shown as "Weekly service" in English; the code keeps the `wiggleTests` name so stored data and links don't change.
- New required "Inspector" (שם הבודק) field, filled with the signed-in user's name and changeable (the inspector may have no account). Shown in the history table, report and Excel; searched. Tests saved before this show their creator as the inspector. "Done by" became "Saved by".
- Every item of the checklist was already required (V or X each, server-checked); kept, as is the "All V" button.
- Database: additive only (migration `20261229213000_weekly_treatment_inspector`: one nullable column), no existing row touched.
- Also fixed the fleet export e2e list, which was missing the "Transports" sheet.

### Home server install, part 1 — 2026-12-29

- Sagi's home server is the Fleet Hub server for now, at fleet-hub-tfi.com through a Cloudflare Tunnel. `deploy/docker-compose.tunnel.yml` adds the tunnel, keeps all data under `DATA_DIR`, and backs up nightly with a checked, undoable restore (`deploy/backup/backup.sh`).
- Settings → Backups lists the backups and rolls back to one. Rolling back, and importing into a fleet that already has data, needs a data owner's password (`DATA_OWNERS`) and takes a snapshot first. Other admins can't make a password reset link for a data owner.
- Next: the laptop export and comparison. Still open: a backup copy off the server.

### Transport log — 2026-12-29

- Sagi's ask: a transport log for every vehicle and tool, kept in each one's history but on a tab of its own. New "Transport log" tab (`/transports`): every transport of vehicles and tools in one list, with search, filters (vehicles or tools, vehicle, place, dates), totals (count, cost, km), add, edit, delete with Undo, and files.
- A transport has the same fields as a location change: date, from, to (required), transport contractor, cost, distance, time, notes. A vehicle's transport is a record card ("Transports") on the vehicle page with a timeline entry, and it moves the vehicle (its place is wherever its latest location change or transport took it). A tool's transport is in its sheet on the equipment page and sets where the tool is kept.
- Who may add: vehicles follow the new "Transports" card level (editors by default, in Settings → Permissions); tools follow the equipment card.
- Database: additive only (migration `20261229140020_transport_log`: one new table and one new timeline event type), checked by migrating a seeded database with every row kept.
- Tests: api `transports.test.ts`, e2e `transports.spec.ts`; the Hebrew audit and overflow checks include the new tab. Fixed two older test clashes (a duplicated test serial prefix, and "txt"/"CSV" as allowed words on the import page).

### Moving the laptop's data to the server — 2026-12-29

- Sagi's ask: Tzahi compares the laptop's data with the Excel import on the server and picks which one stays; nothing is replaced without a data owner's password and a way back.
- Settings → Laptop data. On the laptop it saves everything as one `.fleethub` file; on the server it takes that file, keeps it apart from the live data, and shows totals, differing details and records per vehicle, and tools only one side has. A data owner then keeps the server's data (the copy is dropped) or uses the laptop's (their password, a `before-laptop` snapshot, then all fleet tables and files are swapped in one step).
- Merge (Sagi, 2026-12-30, after seeing the comparison): the laptop's data stays whole and only what the server has beyond it is added (`lib/laptop-merge.ts`): vehicles, tools and records the laptop lacks, and details that are blank there. Where both have a value the laptop's stays. A server record is left out, and marked in the comparison, when the laptop has its own version: the same day for a service, work card or inspection, or the same words with day and month swapped. Records deleted on the laptop stay deleted. Status is worked out again.
- The server's accounts, sign-ins, saved views and audit log stay. People are matched by email; someone only the laptop knows is added turned off, so their name stays on their records.
- Start codes are locked in the file with a password typed on the laptop, and locked again with the server's key. No `pg_dump` is needed on Windows: rows travel as the database's own JSON. Both installs must be on the same version (newest migration).
- Files saved on Windows had backslashes in their stored paths; new ones use forward slashes and both read on either system.
- Hebrew counts of two fell back to English in the backups list (Hebrew has a separate plural for two): it now reads "Files: 2".
- Tests: api `laptop-copy.test.ts`. A new table must be listed as moving or staying in `lib/laptop-file.ts`; the test fails until it is.

### Laptop fixes from the fleet manager — 2026-12-29

- Tzahi's list from the Windows laptop (via Sagi, 2026-12-29). All database changes are additive (migration `20261229094947_laptop_fixes`, checked by migrating a filled database: every row kept), and the Windows installer now saves a copy of all data before an update replaces anything.
- Vehicle documents (licence, insurance, inspector, purchase, warranty, manual, other) as a record card with number, issue and expiry dates and files.
- Equipment items: a place of their own (a yard or depot) when not on a vehicle, condition, purchase date, price and vendor, notes, purchase papers, and a repair history per item (date, what was done, by whom, cost, files, Undo).
- Engine hours: "Update hours" on the fleet page updates readings without opening the vehicle form; every change (form, quick update, import, a record with a reading) is kept in a history with date and who (`UsageReading`), and lower readings need a confirmed correction.
- Fluid additions take an optional reading (hours or km) and who did it.
- Six more excavator tools (ditch bucket, ripper, grapple, crusher, compactor, auger), drawn on the 3D and 2D excavators.
- Fleet table column "Left to service" (next service − current): orange at 100 h / 1,000 km or less, red at 50 h / 500 km or less.
- Tests: api `laptop-fixes.test.ts`, web `fleet/table/model.test.ts`.

### Import tested on the real fleet sheet — 2026-12-29

- Sagi's real workbook (kept out of the repo) wouldn't open at all: a formula that left text in a date-formatted cell read as an invalid date and failed the whole file ("Couldn't read this file"). Such cells now read as blank.
- Its words now read: "באגר" and the pickup models written as the type ("היילקס", "מוסו", "סילברדו") find their types; a new vehicle with no model column takes the type as written as its model, and a known pickup model names its make; "ציוות" is the department and "אחריות" the person responsible (not the warranty); "הושלם" is resolved; "ללא" and "-" are blank; "32895 נכון ל-1/12" reads as 32895.
- One "ק״מ / שע״מ" column goes to km or engine hours by each vehicle's type; "טיפול הבא" may be a date or a reading (`nextService`). Places, departments, fluid and fuel types the lists lack are added by the import and listed in the dry run. A trailer's chassis number needn't be a 17-character VIN.
- Matching: the longest partial header match is placed first; a serial column with no header (or Google's "Column 4") is found from its values; an older, shorter header row above the real one is passed over; rows of unticked checkboxes are skipped; machinery plates (6 digits) find their vehicle.
- Tests: api `import.test.ts` ("a fleet sheet with its own words"), web `readSheet.test.ts`.
- Service history kept in blocks (one column per vehicle headed "SN1 - שופל", a label column repeating "סוג טיפול / תאריך טיפול / שע״מ / שם המבצע / מה הוחלף" for each service): the import also offers it as "one row per entry and vehicle" (`fromBlocks` in `readSheet.ts`); results point at each entry's first row. "מה הוחלף" is added to the description after a dash; "שם המבצע" is the garage / supplier.

### Windows laptop install, CSV import — 2026-11-25

- Sagi (2026-11-25): run the site on the Windows laptop that holds the vehicle records until the company server is ready, then import those records. `pnpm package:windows` builds one zip with Node, PostgreSQL 16 and the site; it installs per user (no admin, internet or Docker), with Fleet Hub / Stop / Back up shortcuts, start at sign-in and data in `%LOCALAPPDATA%\FleetHub\data`. See `docs/WINDOWS.md`. The api serves the web build itself when `WEB_DIR` is set (no Caddy on the laptop).
- Import: a field the sheet has no column for can take one value for every row ("Same for all rows…"), e.g. the manufacturer, which new vehicles need along with type and model (Sagi, 2026-12-02: a sheet without a manufacturer column failed on every row).
- Import also reads .csv, .tsv and tab-separated .txt (quoted cells, `;` or tab separators, Excel's plain Hebrew CSV in Windows-1255).
- Tests: web `readSheet.test.ts` (CSV), api `web-static.test.ts`, the `Windows package` workflow (install on a clean Windows machine).

### Typed values, wider search, fields from the form — 2026-11-23

- Sagi's follow-up of 2026-11-23. List fields (the service type and any list an admin adds) end with "Other (type it)…": the typed text is saved as is. Admins can keep a list to its choices (`free: false`).
- Places: the vehicle form's location and a location change's From and To take a typed place, added at once for anyone who may set the location or record a move (`POST /api/lookups/locations`, which returns an existing place with the same name). The other language's name can be added in Settings → Lists.
- Search also finds pages, actions (add a vehicle, import, add a user…) and, for admins, cards and fields, in English or Hebrew whatever the screen language (`layout/searchLocal.ts`); and from the server, documents (files on records and vehicles, receipts) and list choices.
- Admins add a field from inside a card's form ("Add a field", then "Add a field here" between fields). It is saved with `after`, which places it in the form and the table.
- Tests: api `permissions.test.ts`, web `columns.test.ts`, e2e `e2e/permissions-2026-11-22.spec.ts`.

### Permissions, extra fields, due frames — 2026-11-22

- Sagi's second list of 2026-11-22. Plates: heavy machinery 6 digits (7–8 when it has a road plate), road vehicles 7–8; dashes are fine and never counted (`plateOk` in shared).
- Due frames on the service and inspection cards and the vitals: orange at 80 engine hours or 1 month left, red at 20 hours or 1 week, all red when overdue (`packages/shared/src/due.ts`).
- Extra fields on every card (c1..c8: text, number, date or list), each named in English and Hebrew; one may be the card's header (first in the form and table, appended to the report title) and one may be limited by role. Services ship with "Service type" (general, electrical, 1000 h, system addition). Admins edit them in Settings → Record fields or from a Fields button on each card. `recordFields` replaces `movementFields` (old values are migrated on read).
- Permissions: Settings → Permissions sets, per card and per vehicle field, who may edit (viewers and up, editors and up, admins only). Saved on each change; the history panel reads the `setting.changed` audit entries (`GET /api/settings/app/history?key=permissions`). The server checks every write (`apps/api/src/lib/permissions.ts`); the web hides buttons and locks fields through `useCan()`.
- Every record keeps who last changed it (`updatedById`): Added by / Last changed by columns and the report footer.
- Fleet table: Last fluid added and Fluids added in 12 months columns in the usage group.
- Also fixes type errors on main left by the previous list.
- Tests: api `permissions.test.ts`, shared `due.test.ts`, e2e `e2e/permissions-2026-11-22.spec.ts`.

### Search, malfunctions, live hours, panels — 2026-11-22

- Sagi's list of 2026-11-22. Top bar search works (it was a placeholder, like the grid's Add vehicle button): serial, VIN, plate and any text field of vehicles, their records (including malfunction progress notes) and items, grouped, with the vehicle serial on every hit. Arrow keys, Enter (an exact serial goes straight to the vehicle), Esc. Phones open it from an icon. Start codes are never searched. `GET /api/search?q=`.
- Malfunctions: editors can mark one resolved from its report (a button in the footer, or "Also mark resolved" on a progress update). Progress updates have a "Done by" name (prefilled with the user's name; the person who typed it is shown when different); migration `progress_author` (additive). The report shows how long it is or was open, and the malfunction table has an "Open for" column.
- Engine hours update live: the telematics ingest takes `engineHours` (`docs/LIVE-DATA.md`); the vehicle page's vitals, callouts and next service follow without a new panel. Hour meters only count up, so lower values are ignored.
- Panels: "Arrange panels" on the dashboard and the vehicle page. Drag a panel by its handle (mouse or touch) or use the arrows to move it or send it to the other column; drag the divider to change the columns' widths (within limits); drag the bottom edge of the fuel, recent activity and vehicle activity lists to change their height (180 to 1,400 px). Saved to the account (`UserPreference.layouts`, migration `panel_layouts`, additive), with Reset to default. Phones have their own one-column order. On the vehicle page the header and drawing stay on top. A column emptied by the user gives its width to the other.
- Tests: api (search, resolve, live hours, layouts), unit (open-for days), e2e `e2e/revisions-2026-11-22.spec.ts`.

### Vehicle page notes — 2026-11-15

- Sagi's notes after trying the site. The fleet grid's dashed "Add vehicle" button was a never-wired placeholder; it now opens the Add vehicle form.
- Vehicle drawing: "Add tool" (editors and admins; icon only on phones) opens a sheet to put a free tool or accessory from the yard on this vehicle, or create a new one that goes straight onto it. The items table's Assign panel got the same "New item…". The item form moved to `money/ItemForm.tsx` so both pages share it.
- Add / edit vehicle: Location has "New location…", which adds a site to the Settings list on the spot (one or both names; the code is made from the English name). No schema change.
- The admin's status override button next to the status badge is now the same square as the report and edit buttons, with its icon centred (it was smaller and off-centre).
- Tests: unit test for the location code, e2e for the grid button + new location, and for Add tool.

### Current fuel and live data — 2026-11-15

- Sagi: a current fuel panel for all vehicles, and a connection ready for live data; fuel is one of the few values that should update in real time from connected vehicles. The telematics system isn't chosen, so the ingest is provider-agnostic (contract in `docs/LIVE-DATA.md`).
- Dashboard: a _Current fuel_ panel under the KPIs (phones: between the KPIs and the grid). Every vehicle with a tank (trailers left out), lowest first or by number, a bar per vehicle (red at 20% or less), and whether the level is Live, Stale (a live one older than 15 minutes), Manual (with its age) or missing. Rows open the vehicle. The order is fixed when the list loads or the sort changes, so live readings don't make rows jump; the row that just changed lights up briefly.
- Real time: server-sent events (`GET /api/fuel/stream`), fanned out in-process. The browser reconnects by itself and reloads the list after a drop; the panel shows whether live updates are on.
- Manual: editors set a level (percent, optional litres) with the pencil; logged in the timeline as `FUEL_LEVEL` ("Fuel level set to N%"), under the Fuel filter. Live readings stay out of the timeline (a vehicle may report every minute).
- Live: admins add connections in Settings → Live data. One-vehicle connections (a tracker) or gateways (the provider's server, naming each vehicle by serial or VIN). Token shown once, hash stored, new token / turn off, all in the audit log. `POST /api/telematics/v1/readings` with `Authorization: Bearer`, single reading, array or `{ readings }` up to 500; each reading checked on its own; late readings join the history without replacing a newer level; 120 requests a minute per connection.
- Data: `FuelLevel` (current, one per vehicle), `FuelLevelReading` (history; live ones pruned after 90 days), `TelematicsDevice`; migration `live_fuel` (additive). Vehicle page: a pinnable _Fuel level_ vital.
- Dev: `pnpm fuel:simulate [serial …]` posts falling levels every 5 s through a real connection. The seed has manual levels and three live vehicles on a fake gateway.
- Not checked on the server yet: that Caddy (with `encode`) streams the events without buffering. After deploy, check the panel says "Live updates on" and that a `curl` reading shows up at once (`docs/LIVE-DATA.md`).
- Tests: 16 api tests (`test/live-fuel.test.ts`), 3 e2e (`e2e/fuel.spec.ts`).

### Wiggle test — 2026-11-08

- Sagi: a quick check of heavy machinery, tied to the user and the vehicle. A new record kind `wiggleTests` (table `WiggleTest`, migration `wiggle_tests`, additive): a V / X per item, one optional "Other problems" text at the end, saved with who did it and when (date and time of saving). Event `WIGGLE_TEST` names the items marked X.
- Checklists (`packages/shared/src/wiggle.ts`): steering differs by machine. Loader (articulated): articulation joint and pins, steering cylinders and hoses, full lock both ways. Tracked excavator: both tracks travel and steer, swing / slew ring, undercarriage. Wheeled excavator: full lock, axles and tie rods, swing. Skid-steer: left and right drives, wheels and axle bearings. Every list ends with cameras, LiDARs and communications. "All V" marks everything, then an X is one tap.
- Which types take it is an admin setting (Settings → Record fields → Wiggle test, `AppSetting.wiggleTypes`); loaders, both excavators and skid steers to start. The card shows only on those vehicles, first in the list, with the last test ("Last today", amber when it had an X). The API refuses other types (`no_wiggle_test`) and any answer missing or not on the machine's list.
- Anyone signed in can do one (operators may be viewers) and change their own; editors change any. When an editor saves a test with an X, the panel offers "Report a malfunction" with the text filled in.
- History is the record panel: newest first, dates, search in the notes, "With an X only", row report with each item, Excel export of that vehicle's history (one column per item of its checklist) in the chosen date range; the whole-fleet export has a Wiggle tests sheet.
- Round 2 (Sagi, same day): one steering item ("Steers correctly both ways"); loaders check front, back, left, right and cab cameras, excavators (tracked and wheeled) "Cameras" plus a front-down camera, skid steers "Cameras"; then LiDARs, IMUs, communications signal stability, instruments working; fluids (Full / Missing), mechanical and hydraulic tools (Functional / Requires attention) on every heavy machine. On a PC the highlighted item is answered from the keyboard (V or Y, X or N, by key position so a Hebrew layout works) or the controller's logo button (standard-layout button 16): once is V, twice within 0.5 s is X; "Use another button" picks a different one per device (`fh.wiggleButton`). Sheets now focus a `data-autofocus` control first.
- Not done (Later): wiggle tests don't change the vehicle's status; not in the printed vehicle report or the Excel import.
- Tests: 5 api tests (`test/wiggle.test.ts`) plus the generic record test, 3 e2e (`e2e/wiggle.spec.ts`). Screenshots in `/mnt/project-files/fleet-hub/wiggle/`.

### Revisions 1 — 2026-11-04 (in progress; plan: https://claude.ai/artifact/2TfufphQqRhAAXcngmJnw8)

Round 1 (items 1-4):

- Record report: every row (desktop) or card (phone) in the record tables opens a report of that record: all its fields, photos large, and its history from the activity log with who and when. Malfunctions read as "The issue", "What happened" and "Progress". It opens from record lines in the vehicle's Activity and the dashboard's Recent activity, from the vehicle's status badge (for everyone; with the open count next to it), and from the dashboard's "Open malfunctions" box, which lists the fleet's open ones worst first. One open malfunction opens directly; several show a list first. The report is in the URL (`?record=<kind>.<id>`), so Back closes it.
- Resizable (`components/ResizableSheet.tsx`): on computers the inner edge drags wider or narrower (arrow keys too; double-click or the button for full screen), remembered per device; on phones a bottom sheet that switches between about 60% and full height.
- Fuel: where fueled, who fueled, fuel type (new "Fuel types" list in Settings, Diesel and Petrol 95 to start) and fuel provider, typed with suggestions. Admins can make each mandatory (Settings → Record fields, stored in the new `AppSetting` table, each change audited). The API refuses an add or edit without them; Excel imports are exempt.

Round 2 (Sagi's answers plus new items):

- Status badge opens the malfunction report for everyone; the admin override moved to a small button next to it. The separate "Open malfunctions: N" chip is gone.
- Record table columns resize by dragging the header edge (arrow keys too, double-click resets), remembered per device and table (`vehicle/records/columnWidths.ts`).
- Malfunction progress log (`MalfunctionProgress`): dated updates with their author, added and removed by editors, each also an Activity entry. It replaces the single "What was done" text.
- Work cards (new record kind `workCards`): routine or mechanical work, in-house or contracted, done by, where, labour hours, reading, cost, notes and linked receipts (approved receipts of the vehicle). A "Contracted work" card shows only contracted cards. Work card costs count in maintenance costs.
- Vehicle report (`/vehicles/:serial/report`): pick dates and sections (each record kind, receipts, cost summary), then print or save as PDF from the browser, with the company logo admins upload in Settings → Printed reports (PNG/JPEG/WebP up to 300 KB, stored in `AppSetting`).
- Excavator tool (`Vehicle.tool`): bucket or hydraulic hammer, drawn on the arm in every view; editors change it on the vehicle page and Activity logs it.
- Sagi's round 2 answers (2026-11-05): a work card can also gather existing services of the vehicle (`ServiceRecord.workCardId`; one card per service), shown in its form and report; the tools on offer are bucket and hydraulic hammer only.
- Location changes: transport contractor, cost, time in hours and distance, plus up to three extra fields admins name in Settings → Record fields (text, number or date; values in `Movement.custom`). They show in the form, table, report and exports. Movement costs show in the vehicle report's cost summary but don't count in the fleet cost totals yet.
Round 3 (Sagi, 2026-11-05):

- Recent activity no longer makes the page jump when a filter is picked: the current list stays, dimmed, until the filtered one arrives (dashboard and the vehicle's Activity).
- The dashboard's "Due within 30 days" box opens a side list by vehicle with what is due (service, annual test, insurance), its date and "overdue" (`GET /api/dashboard/due`). "Spent this month" opens this month's receipts by vehicle, biggest first; a receipt for several vehicles counts an even share on each (`GET /api/dashboard/spend`).
- The fleet grid is a lot by default: one plain outlined area per location (vehicles without one last), machines of a kind next to each other. Grouping by type in collapsible sections is the other choice, picked on the dashboard or in My settings and saved to the account (`UserPreference.fleetGrouping`).

- Tests: 13 api tests in `test/revisions1.test.ts`, 11 e2e tests in `e2e/report.spec.ts`. The "Back mid-flight" motion e2e test misses its 1.5 s budget by about 0.1 s in this container with and without these changes.

### Yard signage design — 2026-11-05 (mock-up: https://claude.ai/artifact/8UnbivhgHJExuBWbg2Mf8N)

- Sagi wanted the site to look less machine-made and picked "Yard signage": painted on asphalt, read from a cab. It is now the default design. Today's look stays as "Classic", picked in My settings and saved to the account (`UserPreference.design`, `fh.design` on the device, `data-design` on `<html>`).
- Yard: soft-black page (#131416), asphalt panels (#1D1F21), safety yellow (#F5C400), amber for "has issues" (#FFA31A), signal red, green. Secular One for signs and numbers, Rubik for text (both self-hosted, both cover Hebrew), Plex Mono for codes. Square corners, flat panels without blur or shadow, pills become 2 px chips. The header is black on yellow with hazard tape as its bottom edge. Lots are a painted dashed line with a sign, with no box around each vehicle. A light variant uses concrete and chalk.
- No text leaves its box: lot names and serials truncate with a tooltip, KPI numbers shrink with their box, and `e2e/overflow.spec.ts` checks 7 screens in English and Hebrew at 1440 and 390 px.
- All of it is CSS under `:root[data-design='yard']` in `styles.css`, hooked to a few `fh-*` classes, so Classic is untouched.

### Quality pass — 2026-10-29

- Drawings: all 12 (11 types plus the generic one) checked in top, side and isometric views, dark and light. Fixed: the pickup's front door line ran down into the front wheel arch and its mirror stuck out past the windscreen pillar; the trailer's jockey wheel floated under the drawbar (now on a post); the wheeled excavator's dozer blade floated in front of the chassis (now on a push frame); the truck's tipper body hovered above the chassis.
- Drawing detail (2026-11-07, Sagi): the wheel loader has mudguards, exhaust stack and pre-cleaner, rear bumper, cab steps, roof beacon and work lights, bucket teeth and the tilt linkage; the truck a headboard, exhaust stack, fuel tank, mirror, grille, headlights, door and mudguards; the tractor grille slats, hood vents, front weights, exhaust, rear mudguards, roof beacon and a three-point hitch; the forklift a seat and steering wheel, guard slats, a two-rail mast with ram, chains and crossbars, a load backrest and rear lights. The forklift's mast drew behind the body in the isometric view; solids can now take a paint `layer`, and the mast parts use one (a general depth sort was tried and broke the loader and excavators).
- 3D drawings (2026-11-08, Sagi chose real 3D): every type is now a three.js model in `apps/web/src/drawings/three/models/` (round tyres, tanks, rams and pins, wheel arches, track rollers, bucket teeth). `pnpm --filter @fleet-hub/web drawings` renders them at build time into `src/drawings/generated/*.json` (hidden lines removed); three.js is a dev dependency and never ships. The app shows these by default (`DEFAULT_ENGINE` in `drawings/registry.ts`); the hand-made 2D drawings stay as a second row on /drawings for comparison and get removed once Sagi approves. The visibility check now measures the 3D drawings.
- Drawing fixes (2026-11-08, Sagi): mudguards on both sides of the loader and tractor; the loader's arms paint in front of its body and the bucket in front of the near wheels (paint layers); the pickup's isometric view now carries its side view's lines (wheel arches, bed side, cab gap, door edges, window pillar, mirrors, head and tail lights).
- Loader, round 2 (2026-11-08, Sagi): the engine case stops at the back of the cab (it covered the cab in the side view); the ladder moved forward clear of the rear wheel; two lift arms instead of one slab, with lift rams between them that show from above; front mudguards have a flat top panel.
- Drawing check (2026-11-08): `e2e/drawing-visibility.spec.ts` repaints each drawing on /drawings with one flat colour per part and measures how much of each key part stays in sight per view, against floors set just under the reviewed drawings. It fails on a part slipping behind another (the old forklift mast showed 78% against a 95% floor).
- Yard play merged into main (2026-11-08, Sagi): the fling-and-drive mini-game from `feature/yard-play` now lives on main and still ships off. It is in the build only with `YARD_PLAY=on` (root `.env`, or `deploy/.env` for the server), and then an admin turns it on in My settings. It draws from the tiles' SVGs, so it uses the 3D-rendered drawings as they are.
- New tests: every detail line stays on its own part, no part floats free of the rest (`drawings/geometry.test.ts`), and no two modules in a folder differ only by case (`filenames.test.ts`). `vehicle/callouts.ts` is now `calloutLines.ts`, since next to `Callouts.tsx` it broke imports on a Mac checkout.
- Walked 31 pages and record panels in English and Hebrew at 1440 and 390 px: no console errors, no page-wide sideways scroll, no raw keys. Lint, typecheck, i18n check, 202 unit and api tests and 72 e2e tests pass.

### Phase 9 — 2026-10-29 (repo side; server install pending)

- Shipped: production images and stack in `deploy/`. `apps/api/Dockerfile` (multi-stage, production packages only, non-root, applies migrations on start and never resets, fails its own build if argon2, sharp or Prisma don't load on that machine, health check); `deploy/Dockerfile.web` (the web build baked into `caddy:2`, no source maps); `deploy/docker-compose.prod.yml` (postgres, api, caddy; volumes `pgdata`, `uploads`, `caddy_data`, `caddy_config`; only Caddy publishes ports; restarts with the server; log rotation); `deploy/Caddyfile` (automatic Let's Encrypt for `DOMAIN`, HTTP→HTTPS, `/api/*` to the api, zstd/gzip, a year's cache for hashed assets and none for `index.html`, HSTS, `Referrer-Policy: same-origin` so reset tokens never leave in a referrer). `deploy/init-env.sh <domain>` writes `deploy/.env` with fresh secrets (plain shell and openssl, so the server needs no Node).
- First admin: `docker compose exec api node dist/create-admin.js --email … --name …` adds the base lists (vehicle types, fluids, receipt categories, now in `apps/api/src/lib/base-lists.ts` and shared with the seed) and the first admin with the start-code permission, and prints a one-time set-password link; run again for the same admin it only issues a new link, and it refuses once another admin exists. The fleet starts empty: no departments, locations or vehicles. The empty dashboard and fleet table now say so ("No vehicles yet…") instead of "No vehicles match these filters".
- `deploy/smoke.sh <domain>` (curl only): redirect, certificate, app page and asset caching and compression, deep links, api and database health, sign-in required, wrong password refused, and with `SMOKE_EMAIL` / `SMOKE_PASSWORD` a real sign-in with a secure cookie and the dashboard.
- `docs/RUNBOOK.md`: requirements (ports, DNS, outbound hosts), installing Docker, deploy key and clone, configure, start, first admin, smoke test, everyday commands, update, roll back, a manual backup until Phase 10, and troubleshooting (certificate, 502, busy ports, memory, Cloudflare Tunnel fallback).
- Verified here: both images built, the stack started with `DOMAIN=localhost` (Caddy's local certificate), migrations ran on an empty database, create-admin → reset link → sign-in in the browser, a vehicle with a start code (reveal works with the production key), a photo upload with its thumbnail written to the `uploads` volume, data kept across `down` / `up`, and the smoke test passing (it fails as it should on an untrusted certificate or a wrong password). This build machine is x86 and can't run arm64 containers, so the arm64 build is first proven on the server (the api image checks its native modules while building).
- Tests: 129 api tests (3 new for the first-run admin). `prisma` moved to the api's dependencies, since the image runs `prisma migrate deploy`.
- Server (handed off to the IT team, Sagi 2026-10-29): Docker check / install, ports 80 and 443, DNS for the domain (fleet.tfisolutions.com for now), deploy, first admin and the smoke test from outside. Not done yet; the acceptance items that need the server stay open until then.

### Phase 8 — 2026-10-28

- Audit: every page, record panel, the add-vehicle steps, record / receipt / quote forms with their errors, quote and item sheets, menus and the Undo bar, in Hebrew and English, dark and light, 1440 px and 390 px. All 887 strings already had Hebrew and no physical left/right styling was left, so the findings were on screen: the shekel on the wrong side of "Spent this month"; VINs cut from their start in the phone callouts; typed text with numbers flipping in Hebrew ("20 t class" as "t class 20"); typed text inside event sentences not isolated; "הצעה מ" glued to an English supplier; the quote's line table cut off in its sheet; the reset link's time in the device's clock format; a deleted note reading "Note deleted: Note added".
- Fixed: all of the above. Typed text (names, specs, models, notes, suppliers, vendors, file names) is shown in `<bdi>` so it keeps its own direction in either language; interpolated typed text uses the isolates from `lib/bidi.ts`, aria-labels and tooltips included. Quote lines show part number and condition under the item, so four columns fit a phone.
- Motion: the vehicle had stopped flying out of its tile (a zero-length "jump to the tile" followed by the flight let the flight read the old position and end at once; now one animation with start keyframes). Opening a vehicle paused 120–220 ms before anything moved (about 4× that on a slow phone) while the activity list built a new date formatter per row: Intl formatters are now cached (`lib/intl.ts`) and the dashboard timeline is memoized, about 60–90 ms now. Esc pressed while the vehicle page is still being built goes back; Back before the drawing has tilted flies home at once instead of hanging for 0.35 s; a double click on a tile or table row opens the vehicle once (it used to leave Back on the vehicle page); quick Next / Prev presses each step on from the last one. The language switch is a real crossfade (view transition, with a short fade where the browser lacks it) instead of dimming the page in one frame.
- Seed (Sagi, 2026-10-28): names, suppliers, notes, service and malfunction texts, items, parts and saved view names are Hebrew, like the real fleet; brands, models, codes and part numbers stay as written. The English generator still runs alongside, so the fleet's numbers, dates and statuses are the same as before.
- Tests: 72 Playwright tests (12 new). `i18n-audit.spec.ts` visits every page and the main dialogs in Hebrew at both widths and fails on English words outside a short allowed list (brands, units, file types), raw translation keys, sideways scrolling or content spilling out of a sheet, and checks the shekel side. `motion.spec.ts` checks the fly-out and fly-back really move, Esc right after the click, Back mid-flight, double click, quick Next presses, reduced motion (nothing moves, panels only fade) and the language switch without a reload. Unit and api tests unchanged (174). Screenshots in `docs/screenshots/phase-8/` (EN and HE, desktop and phone, dark, plus light for the dashboard and a vehicle).
- Deferred: date fields use the phone's own date picker, which shows MM/DD on a phone set to US English (Israeli phones show DD/MM); frame-rate budgets measured on a real phone, a 3–4-year-old Android being the target (this build machine has no GPU, so only the pauses and jumps were measured).

### Phase 7 — 2026-10-27

- Shipped: Add / edit vehicle as a six-step sheet (type picked from the drawings, identity with VIN, plate and start code checks, assignment, compliance dates, ownership & warranty, photo or drawing); editors open it from Add in the top bar or the pencil on the vehicle page; a new tile springs into the grid. Photo style on the vehicle page only: a top photo with the side photo fading in over it, or an uploaded SVG drawing in place of the built-in one; vehicles without pictures keep the drawing. Settings (`/settings`): my language, theme (saved to the account and followed on every device), default vitals and password; lists in both languages (departments, locations, vehicle types, fluid types, receipt categories) with add, rename, hide, reorder and delete when unused, for editors and admins; users (admins): add, role, start-code permission, turn off (never deleted) and a one-time reset link (24 h) to copy or send on WhatsApp, opening `/reset/:token`. Excel import (admins, `/settings/import`): pick a sheet and a target (vehicles, the seven record types or equipment), match columns (guessed from English or Hebrew headers, remembered per header set), dry run with per-row results, then import; a re-import fills only the cells the sheet has; imported events carry an "Imported" badge.
- API: `/api/settings/lookups`, `/api/users` (+ reset link), `/api/auth/password` and `/api/auth/reset/:token`, `/api/vehicles` add / edit and picture routes, `/api/import` (mapping, preview, commit). Vehicle edits write one VEHICLE_UPDATED event naming the fields; a picture change right after an edit joins the same event. SVG uploads are cleaned with DOMPurify (via jsdom) on the server.
- Database (migration `phase7_vehicles_import`, additive): `Vehicle.topPhotoId` / `sidePhotoId`, `Event.importRunId`, tables `ImportRun` and `ImportMapping`. New packages: `dompurify` and `jsdom` (api, approved by Sagi for SVG).
- Tests: 123 api tests (30 new: lists, users and reset links, password change, vehicle add / edit / pictures / SVG cleaning, import dry run, commit, re-import and saved matching), 20 web unit tests (sheet reader), 59 Playwright tests (6 new: stepper, edit with photos, lists, users and reset link, import, viewer settings). Language switches in e2e now wait for the account save. Screenshots in `docs/screenshots/phase-7/`.
- Deferred: trying the import on Sagi's own sheets (waiting for his blanked samples).
- Follow-up (2026-10-28): Sagi has no sample sheets yet, so `pnpm samples` writes made-up ones to `docs/samples/` (a fleet list, the seven record types and equipment, shaped like hand-kept office sheets). Running them through the dry run led to: finding the header row under a title (and a picker to move it), finding a record's vehicle by its serial written loosely, its plate or its VIN, numbers with units typed next to them, dates with a time, more Hebrew word forms (גבוה, טופל, תקין, ביטוח חובה), list values matched loosely or by the name they contain, more header words, totals rows skipped, and the cell value shown in a row's problem. e2e now runs one test file at a time, since a language switch is saved to the shared test account.

### Phase 6 — 2026-10-27

- Shipped: Receipts (`/receipts`): multi-file upload (one receipt per file, or one receipt with several pages), camera on phones, vehicle tags picked from mini drawings, date, vendor, amount, category, type and an optional linked record; grid of thumbnails or a table; filters by vehicle, category, approval, date and amount; totals overall, per vehicle and per month; Excel export; drop files on the page to add them. Viewers send receipts for approval; editors and admins approve or reject them from a "waiting for approval" banner. Price quotes (`/quotes`): supplier, dates, line items with conditions and totals, status flow, several vehicles per quote, file attachment, admin-only visibility control; compare one part across quotes (cheapest marked) or 2–4 whole quotes side by side; Excel export of quotes and lines. Equipment & tools (`/equipment`): the catalog with kinds, filters, assign / move / back to the yard, retire, and each item's history; Excel export. Each vehicle's Documents and Quotes tabs show the same lists for that vehicle. Dashboard: drop a file on a tile to start a receipt for it (the tile grows and glows); editors open an equipment tray and drag an item onto a tile (or on a phone tap the item, then the tile) and confirm.
- API: `/api/receipts` (list with totals, detail, add, edit, delete / restore, review), `/api/quotes` (list, suppliers, parts, compare, detail, add, edit, vehicles, status, visibility, delete / restore), `/api/items` (catalog, detail with history, add, edit, retire / unretire). One visibility filter (`lib/quote-visibility.ts`) serves every quote route, a vehicle's tab and count, search and the timeline.
- Database (migration `phase6_receipts_quotes`): `Document.approvedAt` / `approvedById` (existing receipts backfilled as approved), `Item.retiredAt`, `Quote.createdById` now required (orphans given to the first admin), event type `QUOTE_UNLINKED`. No new packages.
- Receipts join the cost columns and the vehicle's maintenance cost this year: approved, not linked to a record, fuel category as fuel and the rest as maintenance, shared receipts split evenly.
- Seed: three suggested receipts from the viewer, eight quotes across creators, levels and statuses with shared fake part numbers, so comparisons have something to show.
- Tests: 93 api tests (18 new: receipts and suggestions, the full visibility matrix with two viewers and an admin across every route, the locked admins-only quote, public read-only, quote files, status rules, validation, equipment), 53 Playwright tests (10 new: add / find / delete / Undo a receipt, a file dropped on a tile, a viewer's suggestion approved by an admin, two quotes compared, status and visibility, the viewer's quote view, dragging equipment from the tray, the catalog). Screenshots in `docs/screenshots/phase-6/`.
- Deferred: nothing from the phase.

### Phase 5 — 2026-10-26

- Shipped: the fleet table (`/fleet`). Every vehicle on one virtualized row with a sticky first column (status icon, small top-down drawing, serial; mirrored in Hebrew) and eight column groups (identity, status & readiness, usage, maintenance, compliance, ownership & warranty, equipment, costs), each with a dropdown to collapse it to one column or pick its columns, plus a Columns menu for all of them. Rows open in place to show the latest services, open malfunctions and assigned items. Search, status / type / department / location filters, "due within 30 days" and "open malfunctions", multi-column sort (Shift-click) and group by type or department with collapsible groups. Expiries and the next service show a countdown, orange within 30 days and red when overdue. Costs cover the last 12 months and the last 3 months (maintenance = services + repairs, fuel, total). Clicking a row flies into the vehicle with the dashboard's transition; Back returns to the table with its filters and scroll position. Saved views are shared: anyone can save one and everyone can pick it; its creator or an admin renames, updates or deletes it; each user stars the view the table opens with. Excel: the current view (these rows and columns, usage split into km and hours columns) or the whole fleet as one workbook (Vehicles, one sheet per record type, assigned items), in the active language, right to left in Hebrew. Phones show the same table with a narrower sticky column, groups collapsed to one column and the filters in a sheet.
- API: `GET /api/fleet/table` (every vehicle with its computed columns, never a start code or its flag), `GET /api/fleet/records/:kind` (every record of a kind across the fleet, for the workbook), `GET|POST /api/fleet/views`, `PUT|DELETE /api/fleet/views/:id`, `fleetViewId` in `/api/me/preferences`.
- Database (additive migration `phase5_saved_views`): `SavedView` table, `UserPreference.fleetViewId`. New package: `@tanstack/react-virtual` (web). The table, its model and the workbook code load only when the fleet table opens.
- Seed: two shared views ("Due within 30 days", "Machines by department").
- Tests: 75 api tests (7 new: no start code or flag in the table or the fleet-wide export; 12- and 3-month costs, counts, latest service and fill-up, 30-day economy; fleet-wide records with serials; view permissions for creator, other users and admins; settings validation; default view per user, cleared when the view is deleted), 6 new web tests (search, filters, due soon, natural sort with empty values last, grouping in Hebrew, collapsed groups, settings in the URL incl. Hebrew and tampered links, Excel columns in Hebrew), 45 Playwright tests (11 new: search / filters / reload / grouping, sort and column groups, opened row, row → vehicle → Back keeps filters and focus, saving, defaulting and deleting a view, both exports read back incl. Hebrew right to left, a 500-vehicle fleet draws under 60 rows and scrolls to the last, viewer sees others' views but can't delete them, no start codes in the table API). Screenshots in `docs/screenshots/phase-5/`.
- Deferred: receipts in the cost columns (Phase 6), editing in the table and bulk actions (Later).

### Phase 4 — 2026-10-26

- Shipped: the ten record panels are working. Service, malfunctions, fluids, fuel, movements, inspections and notes each have a sortable, filterable table (stacked cards on phones), add / edit forms in a side sheet (full screen on phones) checked with the shared zod rules, delete with a 30 s Undo bar, and photo / PDF attachments with camera capture on phones. Ownership & warranty is one form with attachments; documents and quotes list and export (adding them is Phase 6). Fuel panel: economy chart per fill-up (km/L or L per engine hour) with sudden drops marked and filterable. Every panel exports to Excel in the active language (Hebrew sheets right to left). Admins can set the status by hand with a reason and go back to automatic.
- API: `GET|POST /api/vehicles/:serial/records/:kind`, `PUT|DELETE /…/:id`, `POST /…/:id/restore`, `GET /api/vehicles/:serial/fuel-economy`, `GET|PUT /api/vehicles/:serial/ownership`, `PUT /api/vehicles/:serial/status-override`, `GET /api/vehicles/:serial/documents|quotes`, `POST /api/attachments`, `GET /api/attachments/:id` (and `/thumb`), `DELETE /api/attachments/:id`, `POST /api/attachments/:id/restore`. Every record write saves the record, its Event, the vehicle's vitals (usage, location, next service, expiries) and its status in one transaction; an hourly sweep (and one at start-up) catches tests and insurance that expire on their own.
- Database (additive migration `phase4_record_events`): event types RECORD_EDITED / RECORD_DELETED / RECORD_RESTORED, `Event.hiddenAt`, `Attachment.deletedAt`. New packages: `@fastify/multipart`, `sharp` (api); `recharts`, `exceljs`, `@tanstack/react-table` v8 (web, loaded only when a panel opens or Export is pressed).
- Seed: fill-ups follow a steady economy with a little noise, sized to about one tank; PU-901 and EX-103 each have one planted sudden drop; 8 fake attachments (a sample invoice image and a sample certificate PDF, marked as not real).
- Tests: 68 api tests (28 new: every A7 status rule, the override, the hourly sweep; add / list / edit / delete / Undo with their events for all seven kinds; viewer and note permissions; validation by field; vitals side effects; sort, filter, search, paging; fuel drop flag; ownership; quote visibility on the vehicle; no start code in any record, export or ownership response; uploads by content type, size limit, signed-out refusal, path escape), 6 new shared tests (economy and drop maths), 5 new web tests (form bodies, Excel headers, units, RTL), 36 Playwright tests (10 new: add with a photo / edit / delete / Undo, red after a critical malfunction, fuel chart drop, Excel export read back in EN and HE, override, ownership, viewer limits). `pnpm check:arm64` now also checks sharp. Screenshots in `docs/screenshots/phase-4/`.
- Deferred: adding receipts and quotes (Phase 6), the fleet-wide multi-sheet export (Phase 5), a screen to bring back records deleted more than 30 s ago (Later).

### Phase 3 — 2026-10-26

- Shipped: industrial colours (black/grey dark, medium grey light, machine yellow and red accents). Vehicle page: Serial / VIN / License in mono numerals with click to copy; pinned vitals with a "Customize vitals" picker (add, remove, reorder, reset) saved per user; masked start code with a permission-checked, rate-limited, audited reveal that hides itself after 30 s; Side | Isometric choice saved per user; four callout lines on the side drawing (numbered dots plus a list on phones); activity sidebar with filters, scroll paging and paging back to a linked older event; assigned items table with Assign / Remove (editors and admins, each writes Events); ten record cards with counts that open into panels (?panel=, Back and Esc close); Prev / Next buttons and arrow keys (mirrored in Hebrew) and jump-to-vehicle search.
- API: `GET /api/vehicles/:serial`, `POST /api/vehicles/:serial/start-code/reveal`, `GET|PUT /api/me/preferences`, `GET /api/items/unassigned`, `POST /api/items/:id/assign|remove`; dashboard tiles carry the plate for the jump search.
- Tests: 40 api tests (start code absent from page, list, dashboard, events and logs; 403 with no audit for admins without the permission; one audit row per reveal; preferences follow the user to a new session; item moves write Events on both vehicles; fuel economy maths), 26 Playwright tests (copy, reveal, viewer denied, vitals persist, callouts, panel Back/Esc, prev/next in EN and HE, jump, paging back to an old event). Screenshots in `docs/screenshots/phase-3/`.
- Deferred: record tables, forms and export (Phase 4); setting a start code and the status override (Phase 7).

### Phase 1 — 2026-10-25

- Shipped: pnpm workspace tooling (ESLint with the literal-string ban, Prettier, TS), dev Postgres compose, `env:init`.
- Shared: enums, derived-status rules (tested), zod schemas, AES-256-GCM start-code helpers (tested).
- API: Prisma schema for every A7 entity (plus UserPreference and PasswordResetToken for later phases), fake seed (16 vehicles, 10/4/2, ~720 events, items, receipts, quotes), argon2id login with DB sessions (30-day sliding), login rate limit per IP + email, Origin check, helmet, role and start-code permission guards, lookups, cursor-paginated vehicle list that never selects start codes.
- Web: app shell with top bar and six empty areas, login page, EN/HE toggle with RTL mirroring (remembered), dark/light theme (dark default), design tokens, self-hosted IBM Plex, `/i18n-check` page.
- Tests: 33 Vitest tests (shared, api, web) and 5 Playwright tests. Screenshots in `docs/screenshots/phase-1/`.
- ARM: `pnpm check:arm64` passes (arm64 Prisma engine is an AArch64 binary; argon2 ships an arm64 prebuilt). `pnpm docker:arm64` could not run in the cloud build environment (no arm64 emulation there); run it on the server or any ARM machine.
- Deferred: production Dockerfiles (Phase 9).

### Phase 0 — 2026-10-25

- Shipped: docs/ARCHITECTURE.md, decisions below, refined PHASES.md (new Phase 10), repo skeleton (pnpm workspaces, .gitignore, .env.example).
- Deferred: backup location (Phase 10); Docker on the server not yet confirmed (Phase 9).

## Decisions

<!-- Stack or design decisions with a one-line reason. -->

- Server is Ubuntu on ARM64: all images and native modules must have arm64 builds; Phase 1 checks the api builds for arm64.
- Docker on the server is unconfirmed: Phase 9 verifies or installs Docker Engine + Compose v2.
- Public domain with HTTPS via Caddy: users connect from phones outside the office network.
- 20–30 users, plan for heavy use: cursor pagination, indexes, code splitting, thumbnails, perf budgets (ARCHITECTURE → Performance).
- Data isn't highly sensitive: keep the security basics in A10, no extra hardening.
- Password reset by admin-generated one-time link shared over WhatsApp: no SMTP server available. Email can be added later.
- Excel import page added to Phase 7: Sagi has existing Excel sheets.
- Backups moved to a new Phase 10: location to be decided later.
- Stack in CLAUDE.md unchanged.
- Price quotes (2026-10-26, from Sagi): every user, viewers included, can add quotes. Levels: standard (creator + admins, default), public (everyone), admins only (sensitive). Only admins change the level; admins see all. Enforced server-side in Phase 6 (SPEC 5.6). Defaults to confirm with Sagi: new quotes start standard; a creator loses sight of their quote once it's admins-only; public quotes are read-only for non-creators.
- Pinned to well-established majors (TypeScript 5.9, Vite 7, Vitest 3, ESLint 9, Prisma 6): newer majors exist but are fresh; upgrade deliberately later.
- Login rate limit keyed by IP + email: 20–30 users may share one office IP, so a per-IP limit would lock out everyone at once.
- Phase 2 (2026-10-26, from Sagi): ripple uses fade + shrink (no blur); phones stack KPIs, then the grid, then the timeline; SVG stroke animation (draw-in) is allowed and will be revisited.
- Quote visibility field added in Phase 2 (`Quote.visibility`, default STANDARD) so the timeline already hides QUOTE_LINKED events for quotes a user can't see. `Quote.createdById` stays optional until Phase 6 adds the quote screens.
- Second visual style (top photo crossfading to a side photo) comes with uploads in Phase 7, using Sagi's own or dealer-permitted photos only, never manufacturer-site photos. `HeroVisual` is the slot that will take the photos; vehicles without photos keep the drawing.
- Transition budget measured in the page on the production build: about 1.15 s from click until every animation has finished (the e2e test checks stage-mount to settled ≤ 1.1 s on the dev server).
- `packages/shared` is marked side-effect free, so the web bundle only takes the enums it uses (zod stays on the server for now): dashboard JS is 234 KB gzipped.
- Isometric view (2026-10-26, Sagi: the CSS-tilted flat layers didn't look good): each type now also has a small 3D model (boxes, extruded profiles, wheels) projected to an isometric SVG with shaded faces. The transition still tilts the flat top view with CSS 3D (SPEC 5.2 step 3) and hands over to the 3D drawing at the end of the tilt. Pickup side profile shortened.
- Drawings (2026-10-26, Sagi): the real fleet is pickups, 30-tonne class excavators, 20-tonne class wheel loaders and one equipment trailer, and no backhoe. These were drawn first, and `trailer` (an enclosed, caravan-like box trailer) was added as a vehicle type (SPEC A4, glossary נגרר ציוד). Types are modelled once in 3D (metres); their top and side views are generated from the model, except the pickup's, which are hand-drawn. Excavator top views use the arm folded so grid tiles stay readable; the isometric and side views show it extended.
- The Side | Isometric toggle on the vehicle page is in Phase 2 (it decides the last step of the transition); the rest of the vehicle page is Phase 3.
- Colours (2026-10-26, from Sagi): dark theme black and dark grey; light theme a medium-dark grey page with light grey panels; accents machine yellow and red. "Has issues" moved from amber to orange so it never reads as the yellow accent; red stays for "Inoperable". Yellow is too light for text on light grey, so accent text uses a deep ochre (`--fh-accent-ink`).
- Callouts (2026-10-26, from Sagi): engine hours (odometer on road vehicles), VIN, last location, last fuel. The list is one array in `apps/web/src/vehicle/callouts.ts`; any vehicle value can be a callout. A callout with no value (fuel on a trailer) is left out.
- Drawing names (2026-10-26, Sagi saw a compressor drawing under "Backhoe loader"): each drawing now names the type it shows (`represents`), and the registry files it under that name only, so a drawing can't appear under another type. The compressor got its own type (`compressor`, מדחס נייד). Types without a drawing of their own (the backhoe loader) show the generic "other" drawing, a plain crate. The `/drawings` page labels each drawing with the type name users see. The seed has no backhoes any more: two Caterpillar 966 / 330 class machines replace them, and OT-991 became the compressor CP-991.
- Prev / Next order comes from the dashboard tiles already in memory (grid order: type, then serial), so no neighbours endpoint was needed. Navigating replaces the history entry, so Back still leaves the vehicle pages in one step.
- Record panels show the latest events of that kind until Phase 4 brings the full tables.
- Admins need the separate "view start codes" permission to reveal a code; the admin role alone isn't enough.
- Phase 4 (2026-10-26, from Sagi): viewers may add notes and edit or delete their own; every other record needs an editor. Undo lasts 30 seconds. A sudden fuel drop is a fill-up at least 25% worse than the median of the five before it (needs three earlier fill-ups); the numbers are constants in `packages/shared/src/fuel.ts`.
- Deleting a record only marks it deleted and hides its timeline entries (`Event.hiddenAt`); the timeline logs the delete and any restore. Editing a record also updates its own timeline entry so it never shows old values.
- Attachments are recognised by their first bytes (JPEG, PNG, WebP, PDF), up to `UPLOAD_MAX_MB` (20 MB); photos get a 320 px WebP thumbnail. Uploading follows the same rule as editing the record. Receipts (documents) are read-only here until Phase 6.
- Excel file names are ASCII (`PU-901 fuel 2026-10-26.xlsx`): Chromium dropped Hebrew download names in testing. The sheet itself is in the active language.
- The admin status override moved up from Phase 7 to Phase 4, since A7's override rule is part of the status tests.
- Record panels, forms, zod, the chart and ExcelJS load only when a panel opens, so the dashboard bundle doesn't grow.
- Phase 5 (2026-10-26, from Sagi): saved views are shared, everyone can pick any view; its creator or an admin changes or deletes it. Costs in the fleet table cover the last 12 months and the last 3 months.
- The fleet table loads every vehicle in one request and searches, filters, sorts and groups in the browser: tens of vehicles, so it answers instantly; rows are still virtualized so it stays smooth on phones as the fleet grows.
- The fleet table joins the dashboard's persistent layout (`FleetStage`), so the fly-in from a row never unmounts; the vehicle page's Back leads to whichever of the two it was opened from.
- The table's settings live in the URL (`?view=` plus `?s=` for unsaved changes), so Back, reload and shared links keep them. A view's "(changed)" mark shows when the screen differs from the saved view.
- Maintenance cost in the table = service and repair (malfunction) costs, the same rule as the vehicle page's "maintenance cost this year". Receipts join in Phase 6.
- Phase 6 (2026-10-27, from Sagi): new quotes start Standard; creators keep seeing their quote when an admin makes it Admins only, but it is then locked (only admins edit or delete it); public quotes are read-only for non-creators; viewers can add receipts as suggestions that editors and admins approve; unlinked receipts count in the cost columns. Approving or ordering a quote needs an editor or admin.
- Phase 7 (2026-10-27, from Sagi): a re-import updates only the cells the sheet fills; the import covers vehicles, the seven record types and equipment (not receipts or quotes); the photo style shows on the vehicle page only; SVG drawings allowed, cleaned with DOMPurify; users are turned off, never deleted; editors can edit the lists too.
- The account's language and theme win over the device's, so a phone and a PC look the same; "follow this device" is the default until a user picks one.
- Tile drop (2026-10-27, Sagi): the tilted, turning top view still looked flat, so a tile only grows about 10% and glows while a file or item is over it. (The 3D isometric drawings only model the side facing the viewer, so they can't spin a full turn either.)
- Start codes stay out of the fleet table completely, including the "has a start code" flag (SPEC A7).
- Phase 8 (2026-10-28, Sagi): the fake seed's typed text is Hebrew. Typed text is always shown with its own direction (`<bdi>`, or isolates inside translated sentences); only codes are forced left to right.
- Intl formatters are built once per language and options (`lib/intl.ts`): lists format hundreds of dates per render.
- Hebrew tone is neutral everywhere (SPEC A8); the remaining plural instructions ("נסו שוב", "בחרו"…) were rewritten after Phase 8.
- Phones to tune for: Android 3–4 years old and iPhones 2–3 years old (Sagi, 2026-10-28).
- API is bundled with esbuild (workspace code inlined, npm packages external) so `packages/shared` stays plain TypeScript with no build step.
- Phase 9 (2026-10-29, Sagi): the server isn't available yet; installing it is handed off to the server IT team, so this phase delivers everything in the repo plus a handoff. Domain for now: fleet.tfisolutions.com. The server has at least 2 GB of RAM. The first admin is Sagi.
- Images are built on the server itself (no registry), so they come out arm64 there; a private repo is cloned with a read-only deploy key.
- The first admin gets a one-time set-password link from `create-admin`, so no password passes through a terminal or chat.
- 2026-11-22 (Sagi): live engine hours stay out of the timeline, like live fuel. Panels can be arranged on the dashboard and the vehicle page (Sagi's choice), saved per user, not per device. Search covers every text field except start codes.
- Revisions 1 (2026-11-04, from the fleet manager via Sagi): "malfunction icons" = the vehicle's status badge and the Activity list; resize = the report window and the table columns; fuel place is a list plus free text, who and provider typed with suggestions; Diesel and Petrol 95 to start; mandatory switches don't apply to Excel imports; malfunctions get a progress log. Round 2 assumptions (in the plan doc): work cards are their own record kind, editors and admins add them; tools are bucket and hammer (Sagi, 2026-11-05); work cards can gather existing services; the vehicle report is printed to PDF by the browser; extra fields are for location changes only, up to three.
- 2026-11-22 (Sagi, second list): cards open to viewers (notes, wiggle tests) let viewers change only their own entries; a vehicle field without its own level follows the vehicle card; the hour rule applies to engine-hour vehicles, the date rule to the next service, annual test, insurance and certified-inspector check.

## Later

<!-- Ideas and out-of-scope findings, to revisit after Phase 9. -->

- Phone version for Tzahi synced with the laptop: waits for the server (Sagi, 2026-12-29)
- Photo-style vehicles keep their photo when a tool is set (only the drawings change); live engine hours from the ingest are not added to the hours history

- Import, from the real fleet sheet (2026-12-29): the engine-hours log as its own target (with the hours history); fluids' hours and "done by" columns; malfunction category and handler; the transposed technical spec tab; the vehicle × item checklist tab; consumables as receipts; extra columns (fuel code, fuel card, status, readiness) into admin extra fields; a car type for SUVs such as a Tiguan
- Windows laptop: opening the laptop's site from other devices on the office network (firewall rule, non-secure cookies over plain http); old .xls files in the import (save as .xlsx or CSV for now)

- Current fuel: a tank size per vehicle (litres ↔ percent when only one is sent); a fill-up record setting the level to full; a low-fuel alert or timeline entry when a live level crosses 20%; a fuel level chart from the reading history; more live values (location) through the same ingest (engine hours done 2026-11-22)

- Dashboard KPI cards at 390 px: "Open malfunctions" and "Spent this month" sit tight against their numbers, and the shekel sign touches the digit (seen on the empty fleet)
- Excel import of the new work card, movement and extra fields; extra fields on other record kinds
- Excel import and export of the transport log; transport costs in the fleet cost totals
- Count location-change costs in the fleet cost totals (only the vehicle report sums them now)

- Auto-fill receipt date, vendor and total from the photo (SPEC 5.5)
- Installable PWA (home-screen icon on phones)
- Email delivery for password resets (SMTP)
- A "recently deleted" screen to bring back records after the 30 s Undo (they stay in the database)
- iPhone HEIC photos (the camera button already sends JPEG)
- Strip location data (EXIF GPS) from uploaded phone photos
- Edit cells directly in the fleet table, and bulk actions (e.g. move several vehicles at once)
- Pin a saved view for everyone as the team default (today each user stars their own)
- Compress photos and receipts, and auto-edit them to look scanned (crop, straighten, contrast), to save space (Sagi, 2026-10-27)
- Import: when a row has a cell that can't be read (e.g. a bad date), show the other fields' checks too, not only the read error
- Reset page: send `Referrer-Policy: no-referrer` so the token never leaves in a referrer
- A date picker of our own (DD/MM everywhere) if phones set to US English turn out to be common
- Measure transition frame rates on a real mid-range phone and tune the springs
- Upgrade to newer majors (TypeScript 7, Vite 8, Prisma 7+, ESLint 10) once they settle
