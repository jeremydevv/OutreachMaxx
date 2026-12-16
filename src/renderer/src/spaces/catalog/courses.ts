import type { Suggestion } from '../TokenField'

// Common Florida course numbers. Names are concise descriptions for a profile, not
// transcript equivalencies. Keep both catalogs available at dual-enrollment schools.
function catalog(rows: Record<string, string>, highSchool = false): Suggestion[] {
  return Object.entries(rows).map(([code, value]) => ({
    value,
    note: highSchool ? 'FL · ' + code : code,
    aliases: code.replaceAll(' ', '').toLowerCase(),
    icon: 'book'
  }))
}

const school = catalog(
  {
    '1001420': 'AP English Language and Composition',
    '1001430': 'AP English Literature and Composition',
    '1200330': 'Algebra 2',
    '1200340': 'Algebra 2 Honors',
    '1202300': 'Calculus Honors',
    '1202305': 'AP Precalculus',
    '1202310': 'AP Calculus AB',
    '1202320': 'AP Calculus BC',
    '1202340': 'Precalculus Honors',
    '1202375': 'IB Precalculus',
    '1201325': 'IB Math Analysis and Approaches 1',
    '1201330': 'IB Math Analysis and Approaches 2',
    '1209300': 'IB Math Applications and Interpretation 1',
    '1209305': 'IB Math Applications and Interpretation 2',
    '1210300': 'Probability and Statistics Honors',
    '1210320': 'AP Statistics',
    '1210330': 'AICE Statistics AS',
    '1212300': 'Discrete Mathematics Honors',
    '1700300': 'Research 1',
    '1700310': 'Research 2',
    '1700320': 'Research 3',
    '1700500': 'AP Seminar',
    '1700510': 'AP Research',
    '2000321': 'AICE Biology AS',
    '2000323': 'AICE Biology A Level',
    '2000330': 'Biology 2 Honors',
    '2000340': 'AP Biology',
    '2000350': 'Anatomy and Physiology',
    '2000360': 'Anatomy and Physiology Honors',
    '2000440': 'Genetics Honors',
    '2000500': 'Bioscience 1 Honors',
    '2000805': 'IB Biology 1',
    '2000810': 'IB Biology 2',
    '2001320': 'Earth and Space Science Honors',
    '2001330': 'Meteorology Honors',
    '2001341': 'Environmental Science Honors',
    '2001370': 'IB Environmental Systems and Societies 1',
    '2001380': 'AP Environmental Science',
    '2001381': 'AICE Environmental Management AS',
    '2002340': 'Experimental Science 1 Honors',
    '2002350': 'Experimental Science 2 Honors',
    '2002510': 'Marine Science 1 Honors',
    '2002515': 'AICE Marine Science AS',
    '2002530': 'Marine Science 2 Honors',
    '2002535': 'AICE Marine Science A Level',
    '2002800': 'IB Marine Science 1',
    '2003350': 'Chemistry 1 Honors',
    '2003360': 'Chemistry 2 Honors',
    '2003370': 'AP Chemistry',
    '2003371': 'AICE Chemistry AS',
    '2003373': 'AICE Chemistry A Level',
    '2003390': 'Physics 1 Honors',
    '2003410': 'Physics 2 Honors',
    '2003421': 'AP Physics 1',
    '2003422': 'AP Physics 2',
    '2003425': 'AP Physics C · Electricity and Magnetism',
    '2003430': 'AP Physics C · Mechanics',
    '2003431': 'AICE Physics AS',
    '2003433': 'AICE Physics A Level',
    '2003805': 'IB Chemistry 1',
    '2003810': 'IB Chemistry 2',
    '2003840': 'IB Physics 1',
    '2003845': 'IB Physics 2',
    '2100330': 'AP US History',
    '2102360': 'AP Microeconomics',
    '2102370': 'AP Macroeconomics',
    '2106420': 'AP US Government and Politics',
    '2107350': 'AP Psychology',
    '2109420': 'AP World History'
  },
  true
)

const college = catalog({
  'ENC 1101': 'English Composition I',
  'MAC 1105': 'College Algebra',
  'MAC 2311': 'Calculus I',
  'STA 2023': 'Statistical Methods',
  'BSC 2010': 'General Biology I',
  'CHM 2045': 'General Chemistry I',
  'ENC 1102': 'English Composition II',
  'MAC 1114': 'Trigonometry',
  'MAC 1140': 'Precalculus Algebra',
  'MAC 1147': 'Precalculus with Trigonometry',
  'MAC 2233': 'Business Calculus',
  'MAC 2312': 'Calculus II',
  'MAC 2313': 'Calculus III',
  'MAP 2302': 'Differential Equations',
  'MAS 4105': 'Linear Algebra',
  'BSC 2011': 'General Biology II',
  'BSC 2085': 'Human Anatomy and Physiology I',
  'BSC 2086': 'Human Anatomy and Physiology II',
  'CHM 2046': 'General Chemistry II',
  'CHM 2210': 'Organic Chemistry I',
  'CHM 2211': 'Organic Chemistry II',
  'PHY 2048': 'Physics with Calculus I',
  'PHY 2049': 'Physics with Calculus II',
  'PHY 2053': 'General Physics I',
  'PHY 2054': 'General Physics II',
  'COP 3502C': 'Programming Fundamentals I',
  'COP 3503C': 'Programming Fundamentals II',
  'COP 3530': 'Data Structures and Algorithms',
  'COT 3100': 'Discrete Structures',
  'POS 2041': 'American Government',
  'PSY 2012': 'Introduction to Psychology',
  'AMH 2010': 'US History to 1877',
  'AMH 2020': 'US History since 1877',
  'ECO 2013': 'Principles of Macroeconomics',
  'ECO 2023': 'Principles of Microeconomics',
  'SPC 2608': 'Public Speaking',
  'SYG 2000': 'Introduction to Sociology',
  'AST 1002': 'Astronomy',
  'EVR 1001': 'Environmental Science'
})
const other = [
  'AP Computer Science A',
  'AP Computer Science Principles',
  'Algebra 1 Honors',
  'Geometry Honors',
  'Biology 1 Honors',
  'Introduction to Neuroscience',
  'Research Methods',
  'Data Structures',
  'Organic Chemistry',
  'AP Human Geography',
  'AP Spanish Language and Culture'
]
const featured = [
  'AP Biology',
  'AP Statistics',
  'AP Research',
  'AP Psychology',
  'AP Calculus AB',
  'Chemistry 1 Honors'
]
school.sort((a, b) => (featured.indexOf(a.value) >>> 0) - (featured.indexOf(b.value) >>> 0))
export function courseSuggestions(level: string): (Suggestion | string)[] {
  return level === 'High school'
    ? [...school, ...college, ...other]
    : [...college, ...school, ...other]
}
