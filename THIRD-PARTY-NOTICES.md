# Third-party notices

## Tabulator

The Hybrid example includes Tabulator 6.5.3.
Tabulator uses the MIT license.
The complete notice is in [vendor/tabulator/LICENSE](vendor/tabulator/LICENSE).
The vendor manifest records the upstream package URL and file hashes.
The export process preserves these files without modification.

## Shared providers

The provider build in `providers/` downloads these packages from npm.
This source release does not contain them.
Each built provider package contains the upstream license file.

| Package | Version | License | Notice in the built package |
| --- | --- | --- | --- |
| monaco-editor | 0.57.0 | MIT | LICENSE.txt and Monaco's ThirdPartyNotices.txt |
| axe-core | 4.11.0 | MPL-2.0 | LICENSE.txt |
| dompurify | 3.5.1 | MPL-2.0 or Apache-2.0 | LICENSE.txt |

monaco-editor bundles its own copy of DOMPurify (3.4.15, MPL-2.0 or Apache-2.0).
Monaco's ThirdPartyNotices.txt covers it.

The charts provider (`inlay-provider-charts` 1.3.5) is built by its own project and copied into the release unchanged.
Each profile folder in it carries the license files listed here.

| Package | Version | License | Notice in the built package |
| --- | --- | --- | --- |
| echarts (Apache ECharts) | 6.1.0 | Apache-2.0 | LICENSE-echarts.txt and NOTICE-echarts.txt |
| zrender | bundled with ECharts 6.1.0 | BSD-3-Clause | LICENSE-zrender.txt |
| tslib | bundled with ECharts 6.1.0 | 0BSD | LICENSE-tslib.txt |
| d3-geo (projection formulas, ported) | 3 | ISC | LICENSE-d3.txt |
| echarts-gl (3D profile only) | 2.1.0 | BSD-3-Clause | LICENSE-echarts-gl.txt |
| claygl (3D profile only) | 1.3.0 | BSD-2-Clause | LICENSE-claygl.txt |
| Unicode CLDR windowsZones table (Windows time zone names) | bundled | Unicode-3.0 | LICENSE-unicode-cldr.txt |

The maps and 3D profiles also carry NOTICE-maps.txt for the map data:
US Census Bureau boundaries (public domain), Natural Earth (public domain),
and, where present, GeoNames postal codes (CC BY 4.0, changed as that notice describes).

The three.js provider (`inlay-provider-three` 1.0.3) is built by its own project and copied into the release unchanged.

| Package | Version | License | Notice in the built package |
| --- | --- | --- | --- |
| three | 0.187.0 | MIT | LICENSE-three.txt |

The Nexus provider (`inlay-provider-nexus` 1.2.2) is built by its own project and copied into the release unchanged.
It is Simia LLC's own work under the Apache License 2.0 and holds no third-party code; its NOTICE.txt says so.

The provider build uses esbuild 0.28.2 (MIT).
esbuild is a build tool and is not included in the provider packages.

## Separate products

Call and Ferry remain separately installed products.
Their own distributions define their licenses and distribution terms.
See [Dependencies](docs/DEPENDENCIES.md).
Inlay does not include their source in this release.
