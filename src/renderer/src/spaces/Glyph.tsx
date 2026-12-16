import { Icon, type IconName } from '../components/Icon'

// Align product-specific glyphs with the app's 24-unit optical grid.
const marks = {
  annotate:
    'M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2v-4M7 17l.8-3.7 6-6a2.1 2.1 0 0 1 3 3l-6 6L7 17Zm6-9 3 3',
  issue: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 4v6m0 3v.25',
  praise: 'M12 20C6 16 3 12.4 3 8.8 3 4 9 2.4 12 7c3-4.6 9-3 9 1.8 0 3.6-3 7.2-9 11.2Z',
  grip: 'M8.5 5h.25m6.25 0h.25m-6.75 7h.25m6.25 0h.25m-6.75 7h.25m6.25 0h.25',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  panel: 'M6 4h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V7q0-3 3-3ZM14 4v16m3-12h1m-1 3h1',
  contactCard:
    'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM6 16q.4-2.8 3.5-2.8T13 16m-5.5-7a2 2 0 1 0 4 0 2 2 0 0 0-4 0M15 9h3m-3 4h3',
  choice: 'm7.25 9 3.8-3.85q.95-.95 1.9 0L16.75 9m-9.5 6 3.8 3.85q.95.95 1.9 0l3.8-3.85',
  duplicate: 'M8 8h11q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2ZM16 5q0-2-2-2H5Q3 3 3 5v9q0 2 2 2',
  link: 'M9 15l6-6m-2-3 1.6-1.6a3.55 3.55 0 0 1 5 5L17 12m-4 6-2 2a4.25 4.25 0 1 1-6-6l2-2',
  phone: 'M6 3a2 2 0 0 0-2 1.5C2 12 12 22 19.5 20a2 2 0 0 0 1.5-2v-2l-5-2-2 2q-4-2-6-6l2-2-2-5Z',
  lock: 'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v1',
  repeat: 'M19 8V3m0 5h-5m5 0a8 8 0 0 0-14 1m0 7v5m0-5h5m-5 0a8 8 0 0 0 14-1',
  return: 'M20 5v8q0 2-2 2H4m5-5-5 5 5 5',
  book: 'M12 6Q7 3 3 5v14q4-2 9 1 5-3 9-1V5q-4-2-9 1v14',
  stack: 'm12 3 10 5-10 5L2 8zM3 12l9 4.5 9-4.5m-18 4 9 4.5 9-4.5',
  eye: 'M2 12Q12-2 22 12Q12 26 2 12Zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  compass: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0Zm4 5 3-7 7-3-3 7z',
  sort: 'M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4',
  radar: 'M20.5 9a9 9 0 1 1-6-5.75M16.85 10.9A5 5 0 1 1 13 7.1M12 12l8.5-8.5M16 3.5h4.5V8',

  minus: 'M5 12h14',
  inbox: 'M3 14l3-9h12l3 9v5H3zM3 14h5l2 2h4l2-2h5',
  folder: 'M3 5h7l2 2h9v12H3zM3 10h18',
  flask: 'M9 3h6M10 3v7L4 19q-.8 2 1.5 2h13q2.2 0 1.5-2l-6-9V3M8 14h8M11 17h.1',
  cap: 'M2 9l10-5 10 5-10 5zM6 11v6l6 3 6-3v-6M22 9v7',
  briefcase: 'M3 7h18v13H3zM9 7V4h6v3M3 11l9 3 9-3M12 12v4',
  contacts:
    'M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M6 7a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M16 4a3.4 3.4 0 0 1 0 6.5M18 14q4 1 3 6',
  board: 'M4 4h16v16H4zM9 4v16M15 4v16M9 11h6M15 15h5M4 8h5',
  target: 'M20.5 10A9 9 0 1 1 14 3.3M16.7 11A5 5 0 1 1 13 7.1M12 12l6-6M17 7V4l4-2v3l-2 2Z',
  tag: 'M3 4h9l9 9-8 8-10-10zM8 8h.1',
  upRight: 'M5 19 19 5M7 5h12v12',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  back: 'M20 12H4m6-6-6 6 6 6',
  expand:
    'M5.5 4h13Q21 4 21 6.5v11q0 2.5-2.5 2.5h-13Q3 20 3 17.5v-11Q3 4 5.5 4ZM7 9l3 3-3 3m6-6 3 3-3 3',
  profileEdit: 'm4 16-.8 4.8 4.8-.9L20 8a2.83 2.83 0 0 0-4-4L4 16Zm9.5-9.5 4 4M12 20h8',
  collapse: 'M3 4h18v16H3zM9 4v16',
  sliders:
    'M4 7h5m4 0h7M4 17h9m4 0h3M9 7a2 2 0 1 1 4 0 2 2 0 1 1-4 0M13 17a2 2 0 1 1 4 0 2 2 0 1 1-4 0',
  filter: 'M3 5h18M6 12h12M9 19h6',
  history: 'M4 10a8 8 0 1 1 .5 5M4 5v5h5M12 7v5l3 1.5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  dots: 'M5 12h.3M12 12h.3M19 12h.3',
  bookmark: 'M6 4h12v17l-6-4-6 4z',
  flag: 'M5 21V4h13l-2 4 2 4H5',
  checkCircle: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  shield: 'M12 3 4 6v6q0 6 8 9 8-3 8-9V6zM8.5 12l2 2 5-5',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5M12 8h.1',
  bolt: 'M13 2 4 14h7l-1 8 10-13h-8z',
  file: 'M6 3h8l4 4v14H6zM13 3v5h5M9 12h6M9 16h5',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  reply: 'M9 6l-6 6 6 6M3 12h10q7 0 8 7',
  memory:
    'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM9 9h6v6H9zM9 2v2m6-2v2M9 20v2m6-2v2M2 9h2m-2 6h2m16-6h2m-2 6h2',
  caution: 'M10 4a2.3 2.3 0 0 1 4 0l8 14a2 2 0 0 1-1.8 3H3.8a2 2 0 0 1-1.8-3zM12 9v4m0 4h.01',
  pause: 'M8 5v14M16 5v14',
  calendar: 'M4 6h16v14H4zM8 3v5M16 3v5M4 11h16',
  location: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0M10 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  pin: 'M7 4h10l-1 2v4l3 3v1H5v-1l3-3V6zM12 14v7',
  school: 'M2 8l10-5 10 5H2M5 11v6m5-6v6m4-6v6m5-6v6M3 20h18',
  arrowDown: 'M12 4v16m-6-6 6 6 6-6',
  arrowUp: 'M12 20V4m-6 6 6-6 6 6',
  wand: 'm4 18 11-11 3 3L7 21zM12 10l3 3M6 3v6M3 6h6m10 8v6m-3-3h6M18 2v4m-2-2h4',
  tagPlus: 'M3 4h9l9 9-8 8-10-10zM8 8h.1M17 4h5m-2.5-2.5v5',
  undo: 'M4 10h10a5 5 0 0 1 0 10H9M10 4l-6 6 6 6',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5'
} as const
export type GlyphName = keyof typeof marks | IconName
export function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }): React.JSX.Element {
  if (!(name in marks)) return <Icon name={name as IconName} size={size} />
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={name === 'dots' ? 3.5 : 1.75}
    >
      <path d={marks[name as keyof typeof marks]} />
    </svg>
  )
}
