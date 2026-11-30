# GHESI 2021 Lookup Tool

A static web page that matches pasted coordinates, Subunit (SU) codes or Tertiary Planning Unit (TPU) codes to GHESI 2021 geographical units, and exports the matched units and GHESI distributions to Excel. All processing takes place in the browser.

Data can be pasted as a list or uploaded as an Excel (.xlsx, .xls) or CSV file; for uploads, the original columns are kept and the GHESI columns are appended. Results download as Excel or CSV.

| Input | Output levels | Matching method |
|---|---|---|
| Coordinates: Latitude and longitude (WGS84), or Northing and Easting (HK1980) | SSUG, LSUG, STPUG, LTPUG, District Council district | Point-in-polygon on the group and DC boundaries |
| SU code (`11101` or `111/01`) | SSUG, LSUG | Lookup table |
| TPU code (`111`) | STPUG, LTPUG | Lookup table |

## Contents

```
docs/                 the web page (published by GitHub Pages)
  index.html
  app.js
  lib/                proj4.js and SheetJS (bundled, no CDN needed)
  data/
    units.json        GHESI statistics, IDs and names from the Data Download files
    ssug_geom_1.json ...  SSUG boundaries, split into files under 8 MB
    lsug_geom_1.json ...  LSUG boundaries (original vertices, no
    stpug_geom_1.json ... STPUG boundaries  simplification)
    ltpug_geom_1.json ... LTPUG boundaries
    dc_geom_1.json ...    DCD_21C boundaries, as supplied
    manifest.json     list of boundary files
    lookup_table.xlsx (not included – to be added; see below)
tools/build_data.py   rebuilds docs/data from the project files (only needed if the data change)
```

## Publishing on GitHub (browser only)

1. On github.com, create a new **Public** repository and tick "Add a README file".
2. Select **Add file → Upload files**.
3. Drag the `docs` and `tools` folders and `README.md` from the unzipped folder into the upload box, then select **Commit changes**.
4. Go to **Settings → Pages**. Set Source to **Deploy from a branch**, Branch to **main**, folder to **/docs**, then select **Save**.
5. After a few minutes the page is available at `https://<username>.github.io/<repository>/`.

## Adding the lookup table

Name the file `lookup_table.xlsx` and upload it into `docs/data` (open the `docs/data` folder on GitHub, then **Add file → Upload files**). The SU and TPU tabs show "Lookup table not yet added" until then.

The page reads every sheet and recognises these column headers (case-insensitive; other columns are ignored):

| Purpose | Accepted headers |
|---|---|
| SU code | Subunit, SU |
| SU name | Name of Subunit |
| SSUG ID | Small Subunit Group, SSUG |
| LSUG ID | Large Subunit Group, LSUG |
| TPU code | Tertiary Planning Unit, TPU |
| STPUG ID | Small Tertiary Planning Unit Group, STPUG |
| LTPUG ID | Large Tertiary Planning Unit Group, LTPUG |

SU codes may be `11101` or `111/01`. Group IDs must match the Data Download files (e.g. `11324S(A)`). Group names and statistics in the output are taken from the Data Download files.

## Linking from the ArcGIS dashboard

In ArcGIS Experience Builder, add a Button (or Text) widget, set its link to the GitHub Pages address, choose to open it in a new window, then save and publish the experience.

## Method notes

- Latitude/longitude (WGS 84) is converted to HK 1980 Grid (EPSG:2326) with the 7-parameter transformation "Hong Kong 1980 to WGS 84 (1)".
- Group IDs, names and statistics follow `Excel Files for Data Download/GHESI_(*).xlsx`. Fourteen SSUGs and five LSUGs with no study households are not listed there; they are reported with category "N/A" and blank deciles.
- In the supplied shapefiles, 34 SSUG and 1 LSUG "(A)" polygons carry a different ID from the Data Download files, with the same parts listed in a different order (e.g. shapefile `11325S(A)` "[113/25] & [113/24]" is `11324S(A)` "[113/24] & [113/25]"). These polygons are reported under the Data Download ID; the polygons themselves are unchanged.
- The DC layer (`DCD_21C`) is used as supplied and linked to the statistics by `DC_CODE`.
- Coordinates are stored to 0.01 m. In a test of 6,532 points, results matched a spatial join on the original shapefiles at every level.

## Rebuilding the data

Only needed if the source data change. With Python 3.10+:

```
pip install pandas openpyxl geopandas shapely pyogrio
python tools/build_data.py --src "<GHESI project folder>" --out docs/data
```

## Editing the texts on the website

The introduction, privacy statement, names beside the level tick boxes, output notes, footer and the Notes sheet of the Excel download are read from `docs/content/remarks.txt`. Editing that file and pushing it to GitHub changes the website; no other file needs to be touched.

## Adding the SU/TPU lookup table

Save the table as `lookup_table.xlsx` (exact file name) in `docs/data/`, then commit and push. Required columns: Subunit, Small Subunit Group, Large Subunit Group; for the TPU tab also Tertiary Planning Unit, Small Tertiary Planning Unit Group and Large Tertiary Planning Unit Group. Group codes must match the codes in the GHESI Data Download file (for example 11324S(A)).
