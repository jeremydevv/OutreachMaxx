# Search suggestions

The renderer searches these files locally. No typing, contacts or profile data is sent to an autocomplete service. Rebuild the tables with `node scripts/spaces-catalog.mjs` using the public downloads in the ignored artifact cache.

- Institution names, country codes and domain aliases come from [Hipo’s university directory](https://github.com/Hipo/university-domains-list), under the [MIT license](Hipo-LICENSE.txt). Duplicates and unsupported delimiters are normalized. Listing a school does not establish a relationship with a contact.
- City, region and country suggestions use [GeoNames](https://www.geonames.org/export/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The generator selects names and region codes from the cities15000, admin1CodesASCII and countryInfo files, orders cities by population and removes duplicate labels. The tables omit coordinates and population.

Course suggestions in `courses.ts` use a selection of [Florida high school numbers](https://www.fldoe.org/policy/articulation/ccd/2026-2027-course-directory.stml) and common college numbers for [dual enrollment](https://www.fldoe.org/file/7744/Attachment-A-DEEquivalencyList.pdf), including [UF courses](https://catalog.ufl.edu/UGRD/academic-programs/general-education/general-education.pdf). Display names are shortened for a student profile. Schools may use different titles and numbering. This list does not assign credit or validate enrollment.

Run `python3 scripts/spaces-education-catalog.py` to regenerate the additional TSVs. It uses cached public downloads or fetches missing files. The shipped application requires no catalog service or sign-in.

- [OpenAlex concepts](https://openalex.org/) supply subject names, supplemented with common academic abbreviations. The metadata is available under CC0.
- [O*NET® Database 31.1](https://www.onetcenter.org/database.html) from USDOL/ETA supplies reported job titles and software skill examples. Titles are sampled across occupations. Skills are ranked by frequency. Both sets are normalized, deduplicated and augmented with student and research terms. See the [license and modification notice](../../../../../resources/licenses/Search-catalogs.txt).
- NCES data includes [the public school directory](https://nces.ed.gov/ccd/psu_rev.asp) filtered for schools offering grade 12, [CIP 2020](https://nces.ed.gov/ipeds/cipcode/) program names and [SCED](https://nces.ed.gov/forum/sced.asp) course titles. The school index keeps only names and locality. Duplicate names may correspond to several schools. A selection supplies a label, never evidence of enrollment.
