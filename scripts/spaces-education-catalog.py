"""Build the offline profile and Reach indexes from public data. No student records."""
from collections import Counter
from csv import DictReader
from io import TextIOWrapper
import json
from pathlib import Path
import re
from urllib.request import urlopen
import xml.etree.ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / 'artifacts/spaces-ux/live'
CATALOG = ROOT / 'src/renderer/src/spaces/catalog'
CACHE.mkdir(parents=True, exist_ok=True)


def source(filename, url):
    path = CACHE / filename
    if not path.exists():
        with urlopen(url, timeout=80) as response:
            data = response.read()
        path.write_bytes(data)
    return path


def clean(text):
    return ' '.join(re.sub('[,;]+', ' ', text).split()).strip()


def display(name):
    if name.isupper():
        name = name.title()
        name = re.sub(r'\b(Of|And|For|At|The|In)\b', lambda m: m[1].lower() if m.start() else m[1], name)
        name = re.sub(r'\b(Hs|Stem|Steam|Iii|Ii|Iv|Jrotc|Isd|K-12|Usa|Us|Ib|Cte)\b', lambda m: m[1].upper(), name)
        name = name.replace("'S ", "'s ")
    return name


def save(filename, rows, cap=None):
    table = {}
    for name, note, alias in rows:
        name = clean(name)
        if not 1 < len(name) <= 120 or name.startswith(('=', '+', '-', '@')):
            continue
        table.setdefault((name.casefold(), note), '\t'.join((name, note, alias)).rstrip())
        if len(table) == cap:
            break
    assert len(table) >= 1000, filename
    (CATALOG / (filename + '.tsv')).write_text('\n'.join(table.values()) + '\n', encoding='utf-8')
    print(filename, len(table))


def subjects():
    seeds = {'Computer science': 'cs|comp sci|compsci', 'Machine learning': 'ml',
             'Artificial intelligence': 'ai', 'Embedded systems': '', 'Embedded computing': '',
             'Natural language processing': 'nlp', 'Human-computer interaction': 'hci',
             'Electrical engineering': 'ee', 'Computer vision': 'cv', 'Computer engineering': 'ce',
             'Biomedical engineering': 'bme', 'Neural networks': '', 'Software engineering': 'swe',
             'Robotics': '', 'Data science': '', 'Bioinformatics': '', 'Cybersecurity': '',
             'Neuroscience': '', 'Public health': '', 'Deep learning': '', 'Quantum computing': ''}
    for term, alias in seeds.items():
        yield term, '', alias
    for page in range(1, 27):
        records = json.loads(source(f'concepts-{page}.json',
            f'https://api.openalex.org/concepts?per_page=200&page={page}&sort=works_count:desc&select=id,display_name,works_count').read_bytes())
        for record in records if isinstance(records, list) else records['results']:
            name = record['display_name']
            if len(name) >= 3 and '://' not in name and not re.search(r'[\t@]', name):
                yield name, '', ''


def onet(name):
    return json.loads(source(f'{name}-31.1.json',
        f'https://www.onetcenter.org/dl_files/database/db_31_1_json/{name}.json').read_bytes())['row']


def roles():
    for title in ['Professor', 'Researcher', 'Principal Investigator', 'Research Assistant',
                  'Postdoctoral Fellow', 'Undergraduate Research Assistant', 'Lab Manager',
                  'Software Engineer', 'Software Engineering Intern', 'Research Intern',
                  'Machine Learning Engineer', 'Technical Recruiter', 'Data Scientist', 'PhD Student',
                  'Recruiter', 'Product Designer', 'Project Lead', 'Team Member', 'Volunteer']:
        yield title, '', ''
    # Round-robin across occupations so a cap does not discard whole industries.
    titles = {}
    for row in onet('sample_of_reported_titles'):
        titles.setdefault(row['onetsoc_code'], []).append(row['reported_job_title'])
    for index in range(max(map(len, titles.values()))):
        for group in titles.values():
            if len(group) > index:
                title = group[index]
                alias = re.search(r' \(([\w-]{2,7})\)$', title)
                yield title, '', alias[1] if alias else ''


def skills():
    seeds = ['Python', 'C++', 'C#', 'JavaScript', 'TypeScript', 'SQL', 'MATLAB', 'TensorFlow',
             'PyTorch', 'Data analysis', 'Research design', 'Excel', 'Figma', 'Public speaking',
             'Statistical modeling', 'Data visualization', 'Literature review', 'Scientific writing',
             'Microscopy', 'CAD', 'Computer programming', 'Project management', 'React', 'Rust',
             'Swift', 'Laboratory research', 'Arduino', '3D printing', 'Technical writing']
    for name in seeds:
        yield name, '', ''
    rows = onet('software_skills')
    for field in ['element_name', 'workplace_example']:
        for name, _ in Counter(row[field] for row in rows).most_common():
            # A Reach keyword cannot contain an address or link marker.
            if not re.search(r'@|://|www\.', name, re.I):
                yield name, '', ''


def school_rows():
    with ZipFile(source('nces2025.zip', 'https://nces.ed.gov/ccd/data/zip/ccd_sch_029_2526_w_0a_050626.zip')) as archive:
        path = next(name for name in archive.namelist() if name.endswith('.csv'))
        for row in DictReader(TextIOWrapper(archive.open(path), encoding='utf-8-sig')):
            if row['G_12_OFFERED'] != 'Yes' or row['SY_STATUS'] not in ('1', '3', '4', '5', '8'):
                continue
            name = display(row['SCH_NAME'])
            town = display(row['LCITY'])
            alias = 'Paul Wharton|Paul R Wharton' if name == 'Wharton High School' and town == 'Tampa' else ''
            yield name, town + ', ' + row['ST'], alias


def worksheet(path):
    with ZipFile(path) as archive:
        strings = [''.join(t.text or '' for t in el.findall('.//{*}t'))
                   for el in ET.fromstring(archive.read('xl/sharedStrings.xml'))]
        sheet = ET.fromstring(archive.read('xl/worksheets/sheet2.xml'))
        for row in sheet.findall('.//{*}row')[1:]:
            cells = {}
            for cell in row.findall('{*}c'):
                value = cell.findtext('{*}v', '')
                cells[cell.get('r')[0]] = strings[int(value)] if cell.get('t') == 's' else value
            if cells.get('A') and cells.get('B'):
                yield cells['A'], cells['B']


save('topics', subjects(), 5000)
save('roles', roles(), 5000)
save('skills', skills(), 5000)
schools = list(school_rows())
# Chunk large tables so the app can load them on demand.
for i in range(3):
    save('schools-' + str(i+1), schools[i::3])
cip = source('cip.xlsx', 'https://nces.ed.gov/ipeds/cipcode/Files/CIP2020_SOC2018_Crosswalk.xlsx')
sced = source('courses.xlsx', 'https://nces.ed.gov/sites/default/files/national-forum-education-statistics-nfes/document/2025/11/SCEDv13File_508.xlsx')
save('programs', ((s.rstrip('.').removesuffix(', General'), '', code) for code, s in worksheet(cip)))
save('course-names', ((s, 'SCED ' + code.zfill(5), code.zfill(5)) for s, code in worksheet(sced)))
