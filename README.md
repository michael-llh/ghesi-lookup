# GHESI 2021 Lookup Tool

A static web page that maps Geocode (coordinates), addresses, Subunit (SU) or Tertiary Planning Unit (TPU) to GHESI 2021 geographical units, and exports the mapped units and GHESI distributions to Excel or CSV. Geocode, Subunit and Tertiary Planning Unit lookups run entirely in the browser. The Address tab sends the address text (not the file) to the Address Lookup Service of the Government of the HKSAR.

Data can be pasted as a list or uploaded as an Excel (.xlsx, .xls) or CSV file. For uploads, the sheet, the header row and the column(s) to use can be chosen; the original columns are kept and the mapped units and GHESI columns are appended. Each tab keeps its own pasted text and uploaded file. Results download as Excel or CSV. By default, figures come from the published GHESI Data Download files. Optionally, a separate GHESI Excel file (sheets DC, LTPUG, STPUG, LSUG and SSUG) can be loaded under "Use a custom GHESI data file (optional)"; its figures then replace the published ones, and the Notes sheet of the Excel download records the file name under "Data source".

| Tab | Input | Output levels | Mapping method |
|---|---|---|---|
| Geocode | Latitude and Longitude (WGS84), or Northing and Easting (HK1980) | DCD, LTPUG, STPUG, LSUG, SSUG | Point-in-polygon on the Subunit and DCD boundaries; the four groups come from the lookup table |
| Address | Textual addresses, in English or Chinese (up to 1,000 per run) | DCD, LTPUG, STPUG, LSUG, SSUG | Best match from the Address Lookup Service (Building CSUID, Address, Match score, Geocode), then as for Geocode; low-confidence matches (score below 50) are flagged |
| Tertiary Planning Unit | TPU (`111`) | LTPUG, STPUG | Lookup table |
| Subunit | SU (`11101` or `111/01`) | LSUG, SSUG | Lookup table |

## Contents

```
docs/                 the web page (published by GitHub Pages)
  index.html
  app.js
  lib/                proj4.js and SheetJS (bundled, no CDN needed)
  data/
    units.json        GHESI statistics, IDs and names from the Data Download files
    su_geom_1.json ...    Subunit (SU_21C) boundaries, split into files under 8 MB (original vertices, no simplification)
    lookup_table.xlsx     Lookup Table of Geographical Units (Subunit to SSUG, LSUG, STPUG, LTPUG)
    dc_geom_1.json ...    DCD_21C boundaries, as supplied
    manifest.json     list of boundary files
tools/build_data.py   rebuilds docs/data from the project files (only needed if the data change)
```


## Lookup table

`docs/data/lookup_table.xlsx` is the Lookup Table of Geographical Units. The tabs read it: a point (from Geocode or Address) is mapped to its Subunit and District Council District, and SSUG, LSUG, STPUG and LTPUG are taken from the table. To replace it, save the new file under the same name in `docs/data`, keeping the column headings (Subunit, Small Subunit Group, Large Subunit Group, Small Tertiary Planning Unit Group, Large Tertiary Planning Unit Group).

## Linking from the ArcGIS dashboard

In ArcGIS Experience Builder, add a Button (or Text) widget, set its link to the GitHub Pages address, choose to open it in a new window, then save and publish the experience.

## Method notes

- Latitude/longitude (WGS 84) is converted to HK 1980 Grid (EPSG:2326) with the 7-parameter transformation "Hong Kong 1980 to WGS 84 (1)".
- Group IDs, names and statistics follow `Excel Files for Data Download/GHESI_(*).xlsx`. Fourteen SSUGs and five LSUGs with no study households are not listed there; they are reported with category "N/A" and blank deciles.
- In the supplied shapefiles, 34 SSUG and 1 LSUG "(A)" polygons carry a different ID from the Data Download files, with the same parts listed in a different order (e.g. shapefile `11325S(A)` "[113/25] & [113/24]" is `11324S(A)` "[113/24] & [113/25]"). These polygons are reported under the Data Download ID; the polygons themselves are unchanged.
- Address lookups use `https://www.als.gov.hk/lookup`; the best suggestion is used and the returned location is mapped like a Geocode input. Match scores are those of the service and can be unreliable for vague input.
- The DC layer (`DCD_21C`) is used as supplied and linked to the statistics by `DC_CODE`.
- Coordinates are stored to 0.0001 m, as in the source shapefiles. In tests of 16,900 points, including points 2 to 5 mm either side of a boundary, Subunit results matched a spatial join (geopandas, within) on the original shapefiles without any difference.

## Rebuilding the data

Only needed if the source data change. With Python 3.10+:

```
pip install pandas openpyxl geopandas shapely pyogrio
python tools/build_data.py --src "<GHESI project folder>" --out docs/data
```

## Editing the texts on the website

The introduction of each tab, the grey examples, names beside the level tick boxes, footer and the Notes sheet of the Excel download are read from `docs/content/remarks.txt`. Editing that file and pushing it to GitHub changes the website; no other file needs to be touched.

