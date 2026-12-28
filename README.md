# GeoAI Milano

A free, open-source 3D map of Milan. The goal: draw a border, describe a
building, park or warehouse, and see it there in 3D.

**Now:** 237,410 real building units, all of Milan, a search for
addresses and coordinates, a tool to draw and measure a site, and a text box
or form that puts a detailed building, park or warehouse on it, and a day of
public transport. It also measures what surrounds a site.
Buildings have a realistic look, without photos, and 248,253 public trees stand
in their real places. It suggests designs for a site, free or with an AI, counts the sun that
a design takes from its neighbours, and puts the results in a one-page report.

## Run
Open `index.html` in a recent browser. The background map needs internet.

## Realistic view
**Realistic** switches between a realistic city and the yellow survey view, whose
colours show heights. Phones start with the survey view, which is lighter.
- **Real:** outlines and heights, from the city survey, and which parts belong to
  one building.
- **Not real:** colours, windows, balconies, shops, roof tiles and slopes. The app
  draws them. Each of the 65,429 buildings gets a likely type (old plaster, modern
  flats, glass offices, industrial, low shop, shed) from its size, height and
  distance from the Duomo, so single buildings can be wrong. Twelve landmarks are
  set by hand. See `pipeline/city_looks.py` and `city.js`.
- **Shadows:** direction and length are calculated from the surveyed heights and the
  real sun of 9 December. Compared with a separate calculation (pvlib) around the
  Duomo at seven hours, 98.8 to 99.9% of the ground is the same; the rest is almost
  all at the edges. The ground is taken as flat. From close by, shadows also fall on
  walls, roofs, trees and created objects (`shade.js`); that check covers the ground only.
  Their darkness is chosen by the app.
- **The Duomo** has its own model in `duomo.js`. From the city survey: its place,
  outline, buttresses and the heights of roofs, dome and piers. The outline overlaps
  the survey by 97%, and 90% of the roof area is within 1 m of its height. The
  Madonnina stands at the published 108.5 m. Judged by eye from photos: windows, doors,
  spires, flying arches, statues and all ornament. Clicking it still shows the
  survey. If a site hides or cuts a part of it, the plain survey blocks return.
- From far away, small low parts are left out.

## Trees
**Trees** shows the trees managed by the city (list of 31 March 2026), in the
realistic view. Click a tree for its species and size.
- **Real:** position, species, height and crown width. In a sample of 60,000,
  0.08% stand inside a surveyed building, so the positions fit.
- **Estimated:** 2,971 trees (1.2%) have a missing or impossible size. They get
  the middle value of similar trees, and say so when clicked.
- **Possibly old:** 22% have the same recorded size, 5 m high with a 2 m crown.
  Many were planted recently; others may have grown since.
- **Missing:** private gardens and courtyards.
- **Drawn by the app:** leaves, trunk and crown shape, in summer green.

Trees give way to what you create. `trees.js` draws them;
`pipeline/build_trees.py` builds the files from the city's CSV.

## Find a place
Type and press Enter:
- an address or a name: `Via Torino 20`, `Stazione Centrale`
- latitude and longitude: `45.4642, 9.19` or `45°27'51"N 9°11'24"E`
- UTM 32N metres (EPSG:7791 or 32632): `514853 5034537`

Coordinates are read in your browser. Address text is sent to the public
[Nominatim](https://operations.osmfoundation.org/policies/nominatim/) service
of OpenStreetMap, which allows one request per second for the whole site. A
busy site needs its own address service.

## Draw a site
Draw a border or a rectangle, from 10 m² to 1 km². The panel shows its area,
its border length and the surveyed buildings inside. **Hide buildings inside**
clears the site; buildings that cross the border are cut there. **Copy for
QGIS** copies an expression that gives the same area in QGIS.

Areas are flat UTM 32N areas (EPSG:7791). The ellipsoidal area that QGIS shows
by default is about 0.08% larger. In four test sites, the covered area was
within 0.2% of the original city layer; only slivers under 7 m² were missed.

## Look around a site
**Look around** measures the 250 m around a site (dashed line), without the site:
- **Buildings** (city survey): heights next door (within 30 m) and nearby, and the
  share of land that is built. The typical height is the one that half of the
  built area stays below. "Floors" assumes 3.2 m each.
- **Public transport** (timetable): the nearest metro station, and the lines and
  trips that stop within 500 m of the middle of the site, 8:00 to 9:00.
- **Green areas, parks, water, railways, streets** (OpenStreetMap): only as
  complete as OpenStreetMap is. Courtyard gardens are often missing.

Distances are straight lines, not walks. Comparisons such as "higher than 70% of
places in Milan" use the same measures at 5,000 random buildings
(`pipeline/city_scale.py`). Checked against a separate calculation in Python at
four sites in the city: heights and trips equal, built-up share within 0.3 points.

## Design suggestions
With a site drawn, get three designs with reasons and measured numbers. Show one,
switch, or remove it. There are two sources:
- **Suggest 3 designs, free:** simple rules (`design.js`), no AI and no key. Sites
  above 1.2 hectares get several blocks on a grid.
- **Ask an AI:** it reads your wish and the measured surroundings: border,
  neighbours, heights, trees, streets and public transport. Models and prices
  are at the top of `design.js`.
  - **Open models** (default): free through [OpenRouter](https://openrouter.ai/), up to
    50 requests a day. You sign in there; no key is copied. The app reads which free
    models exist and tries up to three. The companies that run them may learn from
    what you send, and OpenRouter may first ask you to allow that in its
    [privacy settings](https://openrouter.ai/settings/privacy).
  - **Claude:** paid per request, from [platform.claude.com](https://platform.claude.com/).
    The app shows the cost.

Mistral was offered before. Its free plan stopped including API use in autumn 2026.
Gemini is not offered: Google's terms allow only its paid service in apps that
people in the European Economic Area can use.

**Your key** stays in your browser and is sent only to the company that made it. By
default it is forgotten when the tab closes. "Remember on this computer" stores it
for all pages of the same web address, so do not use that on a shared computer.
Never put a key in this repository.

**The app checks every design**, whoever made it. Buildings stay inside the border
and do not overlap; if needed they are moved, made smaller or left out, and the app
says so. Height, floor area, kept trees and the distance to the next building are
measured. In 240 random proposals, a separate geometry program found no mistake.
Under 10 m from a neighbour, the app warns (DM 1444/1968). Other planning rules are
**not** checked. The reasons written by an AI can be wrong.

## Create something
With a site drawn, choose **Building**, **Park** or **Warehouse**. Give an exact
size, or fill the whole site. The app finds a free spot inside the border, lined
up with its sides unless you give an angle (degrees, anticlockwise from east).
If the object does not fit, it says which size would. Buildings and warehouses
never overlap, and a park gives way to what stands on it.

### From a sentence
Write, for example, *A 60 x 30 m warehouse, 10 m high, and a park with 50 trees
around it*. The sentence fills in the form, so both give the same result.
- **Simple reader** (`reader.js`): always on, English and Italian, no AI. It
  says which values it chose itself and which numbers it did not understand.
- **AI** (`ai.js`, optional): an open model, Qwen2.5 1.5B Instruct, that runs in
  the visitor's browser with WebLLM. It is downloaded once, about 1 GB, from
  Hugging Face (its program comes from GitHub), and needs a browser with WebGPU.
  The text is not sent anywhere. The AI only fills in the form, and numbers that
  are not in the text are ignored. Small models make mistakes: check the result.

### How they look
Drawn by `scene.js`:
- **Building:** a row of windows on every floor, an entrance on the longest side
  and a flat or pitched roof. With a pitched roof, floors give the wall height
  and the roof comes on top.
- **Park:** grass, paths and trees. Leave **Trees** empty for a natural number.
- **Warehouse:** a pitched roof and loading doors on a long side. The height you
  give is the highest point of the roof. In a park, the doors get a paved yard.

Windows, doors and trees are illustrations, not a design.

**Download GeoJSON** saves everything you created, with sizes in metres. Sizes
are UTM 32N grid metres; on the ground they are about 0.04% longer. These are
ideas, not real plans: no planning rules are checked.

## Sun for the neighbours
**Measure the sun** counts the hours of direct sun on the surveyed buildings around a
site, before and after the design, on 21 December, 21 March and 21 June.
- **Method** (`sunhours.js`): points every 3 m on the outside walls, one sun position
  every 10 minutes, sun at least 5° high. Buildings up to 700 m away are checked.
  The hours of a building part are the average of its points.
- **Colours** show parts that lose or gain 10 minutes or more. Parts with less than
  50 m² of outside wall are coloured, but not counted or listed.
- **Check:** 210 wall points of one test site, 154 of them with a change, were
  calculated again with other tools (pvlib and shapely on the original survey). 98.7% of
  the values agree within 10 minutes; the largest difference is 40 minutes.
- **Limits:** flat ground, clear sky, no trees, no reflected light, and no buildings
  outside Milan's survey. Good for an early idea, not an official sunlight study.

## One-page report
**Make the report** puts on one page: the view before and after, sizes, surroundings,
sun for the neighbours and café suitability, with sources and limits. The numbers are
the app's own. **Print or save as PDF** uses the browser's print window; nothing is sent
anywhere. See `report.js`.

## Café suitability
**Check the area** on a site, or **Café areas** for the whole city. Scores come from
[DAQIQ](https://github.com/hafizsarwary/DAQIQ), the master's thesis of Miguel Angel
Avila Santos and Hafizullah Sarwary ([thesis](https://hdl.handle.net/10589/258137)).
- 971 hexagons of about 10 ha. All scores and ranks are copied unchanged by
  `pipeline/build_cafe.py`; nothing is calculated again in the app.
- A site across several hexagons shows its share in each. Places without a score say so.
- It is about cafés only and describes the area, not the building. The model learned
  where cafés already are, so a high score does not predict success.
- See `cafe.js`. The data keeps DAQIQ's MIT licence: `data/DAQIQ-LICENSE.txt`.

## Change, undo and save
- **Edit:** click something you created, or press Edit in the list. Change its size,
  floors, height, roof, trees, turn or colour, or type how far to move it. **Move on
  the map** lets you drag it. A change that crosses the border of the site or
  another building of yours is refused. Shapes that fill the site cannot be moved.
- **Undo and redo:** the buttons, or Ctrl+Z and Ctrl+Y. Up to 100 steps, until the
  page is closed.
- **Automatic save:** sites and objects are kept in this browser and come back at the
  next visit. Clearing the browser's data deletes them. With the app open in two
  tabs, the last change wins.
- **Save to a file, Open a file:** a small JSON file with exact shapes, to keep or to
  send. A file is fully checked before it is opened. The cards of the suggested
  designs are not in it, only what stands on the map. API keys and sign-ins are never
  saved with a design.
- See `work.js`, and `edit` in `create.js`.

## Public transport
**Transport** plays the metro, trams and buses of Wednesday 9 December 2026
from the timetable. It is not live. Click a vehicle for its next stop, or a stop
for its next departures.
- **Positions** between stops are estimated, with a smooth start and stop.
- **Vehicles** are drawn by the app: jointed trams and metro trains that bend with
  the track, and buses. Colours follow the line or the kind of vehicle, not ATM's
  real paint, and every metro has six cars. From far away they are drawn larger.
- **Waiting time** is estimated too: the timetable gives only one time for each
  stop. Vehicles leave at that time and arrive before it: metro 25 s, tram 20 s,
  bus 15 s earlier. The wait is shorter when stops are close or time is short.
- **Routes:** most shapes in the source feed were damaged and repaired in the
  earlier project Milano After Dark. Compared with the city's buildings, they
  were about 7 m too far north and 2 to 3 m too far west, and are moved back
  here. Official stops, not used to find the shift, confirm it.
- **1,728 of 23,535 trips** have no reliable route. They count for departures at
  stops, but are not drawn.
- **Metro** trains are drawn over the city, because their depth is not known.
- Far away, vehicles are drawn larger than life.

Rebuild with `python pipeline/build_transport.py path/to/data.json.gz`, using
the data file of Milano After Dark.

## Time of day

One bar sets the time for the daylight, the city lights and the public transport.
Drag it, press Play, or press Now. It shows Wednesday 9 December 2026, the day of
the timetable, so sunrise is 07:50 and sunset 16:40.

Real data:
- The sun's height and direction, calculated for Milan (NOAA formula). Shadows follow it.
- How bright each area is at night: NASA Black Marble, a satellite picture from
  2016 with pixels of about 500 m. It is the same picture at every hour. If it
  cannot load, all areas get the same light and the time bar says so. The darkest and
  brightest 5% of the city set the scale, so differences are easier to see.
- Which vehicles run, and the first and last hour of each kind, from the timetable.

Estimated by the app:
- Which windows are lit and when. The share of lit windows by hour is a guess for
  homes, offices and shops.
- Street lamps. Milan publishes no open lamp positions, so lights stand every 28 m
  along OpenStreetMap streets.
- The light on landmarks and on vehicles.

The bar appears with Realistic or Transport. Without Realistic the time changes the
transport only. `light.js` holds all of this.

## Realistic picture
**Save this 3D view** downloads what you see. **Make the picture** sends the view,
without labels and lines, to FLUX.2 klein 4B, an open image AI (Apache 2.0) that
runs at Pollinations, an open-source service. The result can be compared with the
3D view and downloaded with a note that it is an AI picture.
- Every visitor signs in at Pollinations with their own account and pays from their
  own balance. The app asks for a limit of $1, 7 days and this one model only.
  There is no key in this code, and the sign-in is forgotten when the tab closes.
- New accounts can earn a small free balance. It is not unlimited.
- The AI can change details, so the picture is an impression, not a measurement.
- It needs the website: signing in does not work from a double-clicked file.
- See `picture.js` and `signin.html`.

## Publish free with GitHub Pages
1. Create a public repository and upload everything in this folder.
2. Settings > Pages > Deploy from a branch > `main` and `/ (root)` > Save.

## Data and accuracy
City buildings: Comune di Milano, Database Topografico (DBT) 2020, layer
UN_VOL (EPSG:7791, nominal scale 1:1,000). Checked against the source file:
- **Complete:** all 237,743 units except 35 underground and 298 without a height.
- **Outlines:** within 0.1 m of the source in a sample of 6,217 units.
- **Heights:** surveyed roof elevation minus base. 99.58% agree with the city's
  `UN_VOL_AV` field within 1 m; the other 1,007 are marked as uncertain. This
  includes 3,417 porticoes, whose height is taken from `UN_VOL_AV` itself.
- **Adapted:** the ground is flat and roofs are flat. Raised parts start at their
  height above the local ground. Buildings changed after spring 2020 are missing.

Grey buildings outside Milan: OpenStreetMap, less certain.

## Rebuild the data
Download DBT 2020 from the
[Milan open data portal](https://dati.comune.milano.it/dataset/6c60b571-5143-4a1b-a125-23b062da474a), then:

    pip install geopandas tippecanoe
    python pipeline/build_city.py path/to/UN_VOL.shp
    python pipeline/city_scale.py path/to/UN_VOL.shp
    python pipeline/city_looks.py path/to/UN_VOL.shp

## Loading
Each of the 430 city tiles is a small file in `data/city/`, so only the area in
view is downloaded. Walls and roofs are built in background workers
(`pipeline/city-worker.js`, bundled into `vendor/city-worker.js`; the commands
are in `pipeline/libs.js`). The yellow survey view loads only when it is shown.

## Licences
- Code: MIT (see `LICENSE`).
- Buildings: Comune di Milano, Creative Commons Attribution. The portal shows
  both CC BY 4.0 and CC BY 2.5 IT; both allow reuse with credit.
- Trees: Comune di Milano, dataset DS2484, CC BY 4.0, adapted.
- Timetable: AMAT / ATM, published by the Comune di Milano, Creative Commons Attribution, adapted.
- Night lights: NASA Earth Observatory, Black Marble 2016, through NASA GIBS (free to use).
- Background map: OpenFreeMap, OpenMapTiles, data (c) OpenStreetMap contributors (ODbL).
- MapLibre GL JS: BSD-3-Clause. Titillium Web: OFL-1.1.
  Terra Draw and polygon-clipping: MIT. vector-tile and pbf: BSD-3-Clause.
  earcut: ISC. WebLLM: Apache-2.0.
- AI model, not included here: Qwen2.5 1.5B Instruct, Apache-2.0. See `vendor/`.
