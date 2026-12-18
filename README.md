# ParkSaathi
**Find a Spot. Skip the Jam.**

A community-powered parking discovery platform that helps drivers find verified, underutilized side-lane parking in Nagpur.

Built for **Junction 2027, Round 1**. Problem statement: *Hidden Parking in Nagpur's Side Lanes*.

**Live demo:** https://parksaathi-two.vercel.app

## The problem
Usable parking exists in side lanes near congested main roads, but drivers cannot easily find it or trust it. They circle the main road or park on it, which adds to the congestion.

## What ParkSaathi does
- Shows verified side-lane parking on an interactive map (Leaflet + OpenStreetMap)
- Search by destination or use your location, with vehicle-type, availability and distance filters
- Details for each location: capacity, free spaces, restrictions, last-updated time and directions
- Anyone can submit a community report, with no login needed
- Reports are reviewed by an admin or verifier before they change the map
- Admin dashboard: stats, report review, location management and verification history

## Trust and safety rules
- **Freshness:** availability older than 15 minutes is shown as **Outdated**, never as available
- **Unknown stays unknown:** missing data is never shown as confirmed availability
- **Not colour-only:** every status has a text label as well as a colour
- **Community reports are not facts** until an admin approves them
- **Only verified locations** appear publicly, and restrictions are always shown
- **Row Level Security** blocks unauthorized writes at the database level
- Only the public (publishable) key is used in the frontend. The service-role key is never exposed.

## Tech stack
HTML, CSS and vanilla JavaScript, Leaflet.js with OpenStreetMap, Supabase (PostgreSQL, Auth, Row Level Security), deployed on Vercel. No paid APIs or hardware.

## Project structure
- `index.html`, `find-parking.html`, `report-parking.html`, `admin-login.html`, `admin-dashboard.html`
- `css/`: stylesheets
- `js/`: application logic
- `database/schema.sql`: tables, security policies and demo data

## Run it yourself
1. Create a free Supabase project.
2. In the SQL Editor, run `database/schema.sql`.
3. Create a user under Authentication, then run:
   `update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR_EMAIL');`
4. Put your Project URL and publishable key in `js/config.js`.
5. Open the project with VS Code Live Server, or deploy on Vercel.

## Pilot assumptions (please read)
- **The three listed locations are demo data**, placed in Sitabuldi, Dharampeth and Sadar for the hackathon. They are not physically verified parking lots.
- The 15-minute freshness window is a starting assumption, not a guarantee of real-time availability.
- For a real pilot we would physically verify each lane and confirm legal parking permission before approving it.
- No real pilot measurements have been taken yet. Any figures shown in the demo are simulated.

## Known limitations
- The report spam limit in the browser is only a basic deterrent. Production needs server-side rate limiting.
- Availability depends on reports and verifier updates. There are no sensors.
- Reservations and payments are out of scope for the MVP.

## Future scope
Multilingual interface (Marathi, Hindi, English), parking-demand heatmaps, availability prediction from history, notifications, a municipal reporting dashboard and QR-based verification.

## Team
[Team name] | [Member names] | [Contact email]