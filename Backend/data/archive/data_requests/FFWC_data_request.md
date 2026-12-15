# DRAFT, not sent: data-access request to FFWC

To: Flood Forecasting and Warning Centre (FFWC), BWDB, api.support@bwdb.gov.bd
From: [name], [role], [organisation / project]
Date: [date]

Subject: Request for FFWC API access and historical observations

Dear FFWC team,

We build Rokkha ([one line: flood early-warning and rescue coordination for Bangladesh, status]). We currently read
the public page "Table of Observed Water Levels" once a day, keep every day we see in an archive, and show it with its
source and date. We would like to move to an official, supported channel.

We request:
1. **API access** to observed and forecast water levels (registration and key), with the documentation, update times,
   rate limits and terms of use.
2. **Historical observed water levels** per station (daily, ideally the full 06:00 series and any other times), as far
   back as FFWC can provide, and the **forecast water levels as issued** (each issue date and lead time), so we can
   measure forecast skill.
3. **Station metadata**: official IDs, coordinates, datum, danger levels and their dates of change.
4. Whether **0.00** on the public page means a missing reading, and what time zone the 06:00 values use.
5. Whether we may **show FFWC values** in a public app, and the attribution you want.

We will not redistribute raw data without permission and will credit FFWC. The public page is the only source we use
until you reply. We do not use any credentials found on the website.

Contact: [name, email, phone]

Thank you.

---
Additional points to add (from the TASK 05 package audit; not sent):

6. In the public observed table, **about 76% of readings on 13 Dec 2026 were `0.00`** (177 of 232). Does `0.00` mean "no reading", a gauge that is dry, or a measured zero? We store it as suspect, not as zero.
7. Does the River Situation bulletin's third value (the "RHWL") mean the **record high water level**, and from which period?
8. The bulletin and the table give **no station IDs or coordinates**. Please share the FFWC station list with the matching BWDB IDs and coordinates.
9. Are the daily bulletins and the 5-day forecast bulletins **archived** anywhere (so that past issues, not only the latest file, can be read)?
